// Preload with node --import only in the isolated test server. Block external requests.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
assert.equal(process.env.WEIWAN_FIXTURE_PAINTER, '1')
globalThis.fetch = async (url, init) => {
  if (new URL(url).hostname === 'paint.example.com') {
    assert.equal(new URL(url).pathname, '/v1/images/generations')
    assert.equal(JSON.parse(init.body).model, 'paper-illustration')
    return Response.json({
      data: [{ b64_json: readFileSync('apps/web/public/jacket-beacon.webp').toString('base64') }],
    })
  }
  assert.equal(new URL(url).pathname, '/v1/image_generation')
  const image = readFileSync('apps/web/public/jacket-beacon.webp').toString('base64')
  return Response.json({ base_resp: { status_code: 0 }, data: { image_base64: [image] } })
}
