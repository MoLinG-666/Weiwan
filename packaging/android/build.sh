#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
base="$(realpath "${1:?Pass the build directory}")"
dest="$(realpath -m "${2:?Pass an output APK filename}")"
sdk="${ANDROID_HOME:-$HOME/Android/Sdk}"
ndk="${ANDROID_NDK_HOME:-$sdk/ndk-27}"
tools="$sdk/build-tools/35.0.0"
jar="$sdk/platforms/android-35/android.jar"
keys="${WEIWAN_SIGNING_DIR:-$HOME/.local/share/weiwan/signing}"
if [[ ! -f "$keys/release.p12" || ! -f "$keys/password" ]]; then
  echo "Provide the release keystore and its password in WEIWAN_SIGNING_DIR." >&2
  exit 1
fi
if [[ "${NATIVE_READY:-}" != "1" ]]; then
  python3 "$here/native.py" "$ndk" "$base/sources" "$base/native"
fi
tmp="$(mktemp -d "$base/pack-apk-XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
mkdir -p assets gen classes dex res/drawable-nodpi "$(dirname "$dest")"
cp -R "$here/res/." res/
cp "$base"/icons/book{,_adaptive}.png res/drawable-nodpi/
cp "$here"/../../apps/web/public/{opening,still}.webp res/drawable-nodpi/
cp "$base/bundle/fonts.bin" "$base/bundle/reader.cjs.gz" "$base/bundle/THIRD_PARTY.txt" assets/
cp "$here/../../LICENSE" assets/LICENSE
cp "$base/sources/libnode_android_arm64/LICENSE" assets/Node-LICENSE.txt
cp "$base/sources/laku-license" assets/libnode-LICENSE.txt
for f in "$ndk"/toolchains/llvm/prebuilt/linux-x86_64/NOTICE{,.txt} "$ndk"/NOTICE; do
  if [[ -f "$f" ]]; then cp "$f" assets/NDK-NOTICE.txt; break; fi
done
"$tools/aapt2" compile --dir res -o compiled.zip
"$tools/aapt2" link -0 bin -o base.apk -I "$jar" --manifest "$here/AndroidManifest.xml" --java gen -A assets --min-sdk-version 26 --target-sdk-version 35 compiled.zip
javac -encoding UTF-8 -Xlint:-options -source 8 -target 8 -bootclasspath "$tools/core-lambda-stubs.jar:$jar" -d classes $(find gen "$here/java" -name '*.java')
"$tools/d8" --release --lib "$jar" --min-api 26 --output dex $(find classes -name '*.class')
python3 - "$base" <<'PY'
from pathlib import Path
from zipfile import ZipFile,ZIP_DEFLATED
import sys,os
base=Path(sys.argv[1])
abis=os.environ.get('ABIS','arm64-v8a armeabi-v7a x86_64').split()
with ZipFile('base.apk','a',compression=ZIP_DEFLATED,compresslevel=6) as z:
    z.write('dex/classes.dex','classes.dex')
    for abi in abis:
        for name in ('libc++_shared.so','libnode.so','libreader.so'):
            rel=Path('lib')/abi/name
            z.write(base/'native'/rel,str(rel))
        print('Added',abi,flush=True)
PY
"$tools/zipalign" -f -P 16 4 base.apk aligned.apk
"$tools/apksigner" sign --ks "$keys/release.p12" --ks-key-alias weiwan --ks-pass "file:$keys/password" --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true --v4-signing-enabled false --out signed.apk aligned.apk
"$tools/zipalign" -c -P 16 4 signed.apk
"$tools/apksigner" verify --verbose --print-certs signed.apk
"$tools/aapt" dump badging signed.apk | grep -E '^(package|application-label:|sdkVersion|targetSdkVersion|uses-permission:|native-code|launchable-activity)'
mv signed.apk "$dest"
ls -lh "$dest"
