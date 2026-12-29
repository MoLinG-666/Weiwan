"""Build a local Linux x64 bundle from an installed and built workspace."""
from pathlib import Path
import argparse
import json
import platform
import shutil
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('output', type=Path)
parser.add_argument('--node-license', type=Path, default=Path('/usr/share/doc/nodejs/LICENSE'))
args = parser.parse_args()
assert platform.system() == 'Linux' and platform.machine() == 'x86_64'
node = Path(subprocess.check_output(['node', '-p', 'process.execPath'], text=True).strip())
assert args.node_license.is_file(), 'Specify the LICENSE corresponding to the Node runtime.'
packages = json.loads((ROOT / 'package-lock.json').read_text())['packages']
with tempfile.TemporaryDirectory() as directory:
    target = Path(directory) / 'Weiwan'
    target.mkdir()
    for name in ['apps/server/dist', 'apps/web/dist', 'packages/shared/dist', 'docs']:
        shutil.copytree(ROOT / name, target / name)
    for name in ['README.md', 'LICENSE', '.env.example', 'apps/server/package.json', 'packages/shared/package.json']:
        shutil.copy2(ROOT / name, target / name)
    (target / 'data').mkdir(mode=0o700)
    (target / 'runtime').mkdir()
    shutil.copy2(node, target / 'runtime/node')
    shutil.copy2(args.node_license, target / 'runtime/LICENSE')
    modules = target / 'node_modules'
    (modules / '@weiwan').mkdir(parents=True)
    (modules / '@weiwan/shared').symlink_to('../../packages/shared', target_is_directory=True)
    for path, metadata in packages.items():
        if not path.startswith('node_modules/') or metadata.get('dev') or metadata.get('link'):
            continue
        if metadata.get('optional') and not (ROOT / path).is_dir():
            continue
        if path == 'node_modules/better-sqlite3':
            for name in ['lib', 'build/Release']:
                (target / path / name).mkdir(parents=True, exist_ok=True)
            shutil.copytree(ROOT / path / 'lib', target / path / 'lib', dirs_exist_ok=True)
            for name in ['package.json', 'LICENSE', 'README.md', 'build/Release/better_sqlite3.node']:
                shutil.copy2(ROOT / path / name, target / path / name)
        else:
            shutil.copytree(ROOT / path, target / path, dirs_exist_ok=True)
    start = target / 'start.sh'
    start.write_text('''#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec ./runtime/node apps/server/dist/index.js
''')
    start.chmod(0o755)
    (target / '使用说明.txt').write_text('''未完书局 · Linux x64 便携版
解压后在此目录运行 ./start.sh，打开 http://127.0.0.1:4317 。
应用只监听本机。可直接点开书架中的「精选试读」，需要创作时再去「设置」添加模型。
无需安装 npm 依赖，模型需自行连接。适用于兼容本机 Node.js 运行时的 Linux x64 glibc 环境。
数据在本目录 data/ 内。更新版本前请从设置导出书架备份。
详情见 README.md。源码开发命令只适用于源码包。
''')
    args.output.parent.mkdir(exist_ok=True, parents=True)
    with tarfile.open(args.output, mode='w:gz', compresslevel=6) as archive:
        archive.add(target, arcname=target.name)
    print(args.output, args.output.stat().st_size)
