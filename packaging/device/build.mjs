// Compile the application and a fixed resource index. Serve the large offline
// fonts from a sibling file so V8 never has to parse or retain them as base64.
import { build } from 'esbuild'
import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve, join, extname, relative } from 'node:path'
import { gzipSync } from 'node:zlib'
const here = fileURLToPath(new URL('./', import.meta.url))
const root = resolve(here, '../..')
const out = resolve(process.argv[2] || 'dist/device')
const web = join(root, 'apps/web/dist')
process.chdir(root)
mkdirSync(out, { recursive: true })
const pages = {}
const fonts = []
let offset = 0
const mime = {
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
}
function add(path, type, contents) {
  pages[path] = [type, Buffer.from(contents).toString('base64')]
}
for (const name of readdirSync(web, { recursive: true })) {
  const ext = extname(name)
  if (!mime[ext]) continue
  if (ext === '.json' && !/^samples\/(Tide|Tomorrow)\.json$/.test(name.replaceAll('\\', '/'))) {
    throw Error('Unexpected JSON in static assets: ' + name)
  }
  const content = readFileSync(join(web, name))
  if (ext === '.woff2') {
    const end = offset + content.length
    pages['/' + name] = [mime[ext], { start: offset, end: end - 1 }]
    fonts.push(content)
    offset = end
  } else if (name === 'index.html')
    add(
      '/',
      mime[ext],
      content.toString('utf8').replace('<head>', '<head>\n<script src="/bridge.js"></script>'),
    )
  else add('/' + name.replaceAll('\\', '/'), mime[ext], content)
}
if (!pages['/'] || fonts.length !== 8) throw Error('Build apps/web with all offline fonts first')
writeFileSync(join(out, 'fonts.bin'), Buffer.concat(fonts))
add('/bridge.js', mime['.js'], readFileSync(join(here, 'bridge.js')))
add(
  '/closed',
  mime['.html'],
  '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>未完书局</title><body style="background:#faf8f4;color:#23385c;font:18px/1.9 sans-serif;padding:12vh 8vw"><h1>未完书局</h1><p>请从应用图标重新打开书架。</p></body></html>',
)
const built = await build({
  entryPoints: [join(here, 'entry.cjs')],
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  outfile: join(out, 'reader.cjs'),
  minify: true,
  keepNames: true,
  legalComments: 'inline',
  metafile: true,
  write: false,
  define: { 'import.meta.url': '__bundleURL' },
  banner: { js: "const __bundleURL = require('node:url').pathToFileURL(__filename).href;" },
  plugins: [
    {
      name: 'device',
      setup(b) {
        b.onResolve({ filter: /^better-sqlite3$/ }, () => ({ path: join(here, 'sqlite.cjs') }))
        b.onResolve({ filter: /^(weiwan-pages|dotenv)$/ }, (args) => ({
          path: args.path,
          namespace: 'resource',
        }))
        b.onLoad({ filter: /.*/, namespace: 'resource' }, (args) => ({
          contents:
            args.path === 'dotenv'
              ? 'module.exports={config(){}}'
              : 'module.exports=' + JSON.stringify(pages),
          loader: 'js',
        }))
      },
    },
  ],
})
const code = built.outputFiles[0].contents
writeFileSync(join(out, 'reader.cjs'), code)
writeFileSync(join(out, 'reader.cjs.gz'), gzipSync(code, { level: 9 }))
const deps = new Set()
for (const f of Object.keys(built.metafile.inputs)) {
  if (f.startsWith('node_modules/')) {
    const names = f.split('/')
    deps.add(names.slice(0, names[1].startsWith('@') ? 3 : 2).join('/'))
  }
  if (/\.env$|\.sqlite|\.key$/.test(f)) throw Error(f)
}
for (const name of [
  'react',
  'react-dom',
  'scheduler',
  'zustand',
  'use-sync-external-store',
  'lucide-react',
  'diff',
  'zod',
  'tailwindcss',
]) {
  if (existsSync('node_modules/' + name)) deps.add('node_modules/' + name)
}
const docs = [readFileSync(join(web, 'font-license.txt'), 'utf8')]
for (const dep of [...deps].sort()) {
  const meta = JSON.parse(readFileSync(join(dep, 'package.json'), 'utf-8'))
  const file = readdirSync(dep).find((s) => /^licen[cs]e(?:\.md|\.txt)?$/i.test(s))
  docs.push(
    [
      meta.name + ' ' + meta.version,
      meta.license,
      file ? readFileSync(join(dep, file), 'utf8') : meta.repository?.url,
    ]
      .filter(Boolean)
      .join('\n'),
  )
  if (!file) console.log('No bundled license file:', dep)
}
writeFileSync(
  join(out, 'THIRD_PARTY.txt'),
  docs.join('\n\n---------------------------------------------------------------\n\n'),
)
console.log('Ready:', relative(root, out), code.length, 'bytes,', Object.keys(pages).length, 'assets')
