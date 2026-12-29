// Preload with node --import only in the isolated test server. Block external requests.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
assert.equal(process.env.WEIWAN_FIXTURE_PAINTER, '1')
let attempts = 0
globalThis.fetch = async (url, init) => {
  if (new URL(url).hostname === 'paint.example.com') {
    if (init.method === 'GET') {
      assert.equal(new URL(url).pathname, '/result.webp')
      return ++attempts === 1
        ? new Response('', { status: 503 })
        : new Response(readFileSync('apps/web/public/jacket-beacon.webp'))
    }
    assert.equal(new URL(url).pathname, '/v1/images/generations')
    assert.equal(JSON.parse(init.body).model, 'paper-illustration')
    assert.equal(JSON.parse(init.body).response_format, 'b64_json')
    assert.equal(JSON.parse(init.body).size, '1000x1600')
    return Response.json({ data: [{ url: '/result.webp' }] })
  }
  assert.equal(new URL(url).pathname, '/v1/image_generation')
  const { width, height, aspect_ratio } = JSON.parse(init.body)
  assert.deepEqual([width, height, aspect_ratio], [1280, 960, undefined])
  const image = readFileSync('apps/web/public/jacket-beacon.webp').toString('base64')
  return Response.json({ base_resp: { status_code: 0 }, data: { image_base64: [image] } })
}
