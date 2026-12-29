import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const [major, minor] = process.versions.node.split('.').map(Number)
if (major < 20 || (major === 20 && minor < 19)) {
  console.error('请安装 Node.js 20.19 或以上版本，建议使用 Node.js 22 或 24。')
  process.exit(1)
}
const win = process.platform === 'win32'
function npm(args) {
  const result = spawnSync(win ? 'npm.cmd' : 'npm', args, { stdio: 'inherit', shell: win })
  if (result.error) console.error(result.error.message)
  if (result.status !== 0) process.exit(result.status ?? 1)
}
const installation = 'node_modules/.weiwan-install'
const version = process.versions.modules + '-' + statSync('package-lock.json').mtimeMs
if (
  !existsSync(installation) ||
  readFileSync(installation, 'utf8') !== version ||
  !existsSync('node_modules/better-sqlite3')
) {
  console.log('准备本地依赖…')
  npm(['ci', '--include=dev', '--no-audit', '--no-fund'])
  mkdirSync('node_modules', { recursive: true })
  writeFileSync(installation, version)
}
function newer(path, ts) {
  const info = statSync(path)
  if (info.isDirectory()) return readdirSync(path).some((f) => newer(join(path, f), ts))
  return info.mtimeMs > ts
}
const buildTargets = [
  'apps/server/dist/index.js',
  'packages/shared/dist/index.js',
  'apps/web/dist/index.html',
]
const inputs = [
  'package.json',
  'tsconfig.json',
  'apps/server/package.json',
  'apps/server/tsconfig.json',
  'apps/web/package.json',
  'apps/web/tsconfig.json',
  'packages/shared/package.json',
  'packages/shared/tsconfig.json',
  'apps/server/src',
  'apps/web/src',
  'apps/web/public',
  'apps/web/index.html',
  'apps/web/vite.config.ts',
  'apps/web/tailwind.config.cjs',
  'apps/web/postcss.config.cjs',
  'packages/shared/src',
  'package-lock.json',
  'tsconfig.base.json',
]
if (
  buildTargets.some((p) => !existsSync(p)) ||
  inputs.some((p) => newer(p, Math.min(...buildTargets.map((p) => statSync(p).mtimeMs))))
) {
  console.log('正在构建未完书局…')
  npm(['run', 'build'])
}
const child = spawn(process.execPath, ['apps/server/dist/index.js'], { stdio: 'inherit' })
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => child.kill(sig))
child.on('exit', (code) => process.exit(code ?? 0))
