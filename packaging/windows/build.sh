#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
base="$(realpath "${1:?Pass the build directory}")"
dest="$(realpath -m "${2:?Pass an output EXE filename}")"
cc="${WIN_CC:-x86_64-w64-mingw32-gcc-posix}"
z="$base/sources/zlib-1.3.1"
if [[ "${WIN_RES_READY:-}" != "1" ]]; then
  python3 "$here/prepare.py" "$base"
  cd "$base/win"
  x86_64-w64-mingw32-windres --preprocessor="$cc" --preprocessor-arg=-E --preprocessor-arg=-xc -J rc -O coff book.rc book.res
  "$cc" -Os -DZ_SOLO -c "$z"/{adler32,crc32,inffast,inflate,inftrees,zutil}.c -I"$z"
fi
cd "$base/win"
mkdir -p "$(dirname "$dest")"
"$cc" -Os -s -finput-charset=UTF-8 -municode -mwindows -static -DZ_SOLO -I"$z" -isystem . \
  -Wl,--dynamicbase,--nxcompat,--high-entropy-va,--subsystem,windows:6.02 -o "$dest" \
  "$here/launcher.c" book.res adler32.o crc32.o inffast.o inflate.o inftrees.o zutil.o \
  -lole32 -luuid -lbcrypt -lshell32 -luser32 -lgdi32
x86_64-w64-mingw32-objdump -p "$dest" | grep -E '(DLL Name|Subsystem[[:space:]]|AddressOfEntryPoint)'
ls -lh "$dest"
