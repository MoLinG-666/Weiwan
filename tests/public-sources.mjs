// Explicit opt-in only. Uses public terms, a local disposable server and no API keys.
import assert from 'node:assert/strict'
import { api, server } from './driver.mjs'
assert.equal(new URL(server).hostname, '127.0.0.1')
assert.equal(process.env.TEST_PUBLIC, '1')
assert.deepEqual(await api('/llm-profiles'), [])
for (const [web_search, query, domain] of [
  ['wiki', '京杭大运河', 'zh.wikipedia.org'],
  ['wikisource', '史記', 'zh.wikisource.org'],
  ['wikidata', '京杭大运河', 'www.wikidata.org'],
  ['crossref', 'Grand Canal China', 'doi.org'],
]) {
  const info = await api('/llm-profiles/search', 'POST', { query, input: { web_search } })
  assert.equal(info.status, 'found', web_search)
  assert(info.sources.length >= 1 && info.sources.length <= 4)
  for (const hit of info.sources) {
    assert.equal(new URL(hit.url).hostname, domain)
    assert(hit.title && hit.excerpt)
  }
  console.log('PASS', web_search, info.sources.length, info.sources[0].title.slice(0, 75))
}
assert.deepEqual(await api('/llm-profiles'), [])
