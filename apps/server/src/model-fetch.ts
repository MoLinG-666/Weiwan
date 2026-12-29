import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { Readable } from 'node:stream'

type ServiceRequest = {
  method: 'POST' | 'GET'
  headers: Record<string, string>
  body?: string
  signal: AbortSignal
  redirect: 'error'
}

// Some Windows socket providers reject the pre-connect option used by undici.
// Only switch transports if that socket never connected. A request that reached
// the service must not be replayed here, especially during streaming.
export async function modelFetch(url: URL, init: ServiceRequest) {
  try {
    return await fetch(url, init)
  } catch (e) {
    const cause = (e as { cause?: NodeJS.ErrnoException })?.cause
    if (process.platform !== 'win32' || cause?.code !== 'UNKNOWN' || cause.syscall !== 'connect') throw e
    init.signal.throwIfAborted()
    return requestOnce(url, init)
  }
}

export function requestOnce(url: URL, init: ServiceRequest, pinned?: { address: string; family: number }) {
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest
  return new Promise<Response>((resolve, reject) => {
    const req = send(
      url,
      {
        method: init.method,
        signal: init.signal,
        agent: false,
        ...(pinned && {
          autoSelectFamily: false,
          family: pinned.family,
          lookup: (_name, _opts, done) => done(null, pinned.address, pinned.family),
        }),
        headers: {
          ...init.headers,
          ...(init.body !== undefined && { 'Content-Length': Buffer.byteLength(init.body) }),
          'Accept-Encoding': 'identity',
        },
      },
      (res) => {
        const status = res.statusCode ?? 502
        if (status < 200 || status >= 600 || (status >= 300 && status < 400)) {
          res.destroy()
          reject(new Error('模型接口返回了意外状态 ' + status + '，请核对地址'))
          return
        }
        const empty = status === 204 || status === 205
        if (empty) res.resume()
        resolve(
          new Response(empty ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), {
            status,
            headers: { 'Content-Type': res.headers['content-type'] ?? 'application/json' },
          }),
        )
      },
    )
    req.once('error', reject)
    req.end(init.body)
  })
}
