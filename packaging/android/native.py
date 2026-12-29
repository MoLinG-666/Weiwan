"""Build 16 KiB page-compatible JNI libraries with NDK r27 or newer."""
from pathlib import Path
import sys, subprocess, shutil
ndk, archives, output = [Path(x).resolve() for x in sys.argv[1:4]]
llvm = ndk / 'toolchains/llvm/prebuilt/linux-x86_64'
here = Path(__file__).resolve().parent
targets = [
    ('x86_64','x64','x86_64-linux-android'),
    ('arm64-v8a','arm64','aarch64-linux-android'),
    ('armeabi-v7a','arm','arm-linux-androideabi'),
]
for abi, name, arch in targets:
    dest = output / 'lib' / abi
    dest.mkdir(parents=True,exist_ok=True)
    lib = archives / ('libnode_android_'+name) / 'lib'
    triple = 'armv7a-linux-androideabi' if name=='arm' else arch
    subprocess.run([llvm/'bin/clang++','--target='+triple+'26','-std=c++17','-Os','-shared','-fPIC','-fvisibility=hidden',
                    '-Wl,-z,max-page-size=16384,-z,relro,-z,now,--no-undefined,-soname,libreader.so',
                    here/'engine.cpp','-o',dest/'libreader.so','-L'+str(lib),'-lnode'],check=True)
    shutil.copyfile(lib/'libnode.so', dest/'libnode.so')
    shutil.copyfile(llvm / 'sysroot/usr/lib' / arch / 'libc++_shared.so',dest/'libc++_shared.so')
    for item in dest.glob('*.so'):
        subprocess.run([llvm/'bin/llvm-strip','--strip-unneeded',item],check=True)
        ph=subprocess.check_output([llvm/'bin/llvm-readelf','-lW',item],text=True)
        # Only 64-bit Android ABIs support a 16 KiB kernel page size.
        alignment = 4096 if abi=="armeabi-v7a" else 16384
        assert all(int(line.split()[-1],16)>=alignment for line in ph.splitlines() if line.strip().startswith('LOAD ')),item
    print('Native',abi,'OK',flush=True)
