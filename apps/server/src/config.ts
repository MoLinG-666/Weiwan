import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import dotenv from 'dotenv'
export const root = fileURLToPath(new URL('../../../', import.meta.url))
dotenv.config({ path: resolve(root, '.env') })
export const dataDir = resolve(root, process.env.NOVEL_DATA_DIR || 'data')
export const port = Number(process.env.PORT || 4317)
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}
export function check(value: unknown, message: string, status = 400): asserts value {
  if (!value) throw new HttpError(status, message)
}
export const now = () => new Date().toISOString()
export const uid = () => crypto.randomUUID()
export const json = (v: unknown) => JSON.stringify(v)
export const parse = <T = unknown>(s: string): T => JSON.parse(s) as T
export const errText = (e: unknown) => (e instanceof Error ? e.message : '未知错误')
