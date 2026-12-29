"""Verify release archives against staging files. Run after build.py."""
from build import work,dist,bundle,llvm,version
import subprocess,plistlib,tarfile,zipfile
for name,base,entry in [
 ('Weiwan-Mac-Universal.zip','未完书局.app/Contents','MacOS/Weiwan'),
 ('Weiwan-iOS-unsigned.ipa','Payload/Weiwan.app','Weiwan')]:
    ios=name.endswith('.ipa')
    with zipfile.ZipFile(dist/name) as z:
        info=plistlib.loads(z.read(base+'/Info.plist'))
        assert info['CFBundleShortVersionString']==version
        assert entry.endswith(info['CFBundleExecutable'])
        for path in z.namelist():
            assert path.startswith(base+'/') and z.read(path)==(work/path).read_bytes()
        for path in [entry,'Frameworks/NodeMobile.framework/NodeMobile' if ios else 'MacOS/node']:
            file=base+'/'+path
            assert z.getinfo(file).external_attr>>16 & 0o111
            arch=subprocess.check_output([llvm/'llvm-lipo','-archs',work/file],text=True).split()
            assert set(arch)==({'arm64'} if ios else {'arm64','x86_64'})
        for path in ['reader.cjs','fonts.bin']:
            assert z.read(base+('/' if ios else '/Resources/')+path)==(bundle/path).read_bytes()
        print('PASS',name,flush=True)
with tarfile.open(dist/'Weiwan-Linux-x64.tar.gz') as z:
    for item in z:
        if item.isfile():
            assert z.extractfile(item).read()==(work/'deb/opt'/item.name).read_bytes()
    for entry in ['weiwan/node','weiwan/weiwan']:
        assert z.getmember(entry).mode&0o111
print('PASS portable archive matches Linux package staging')
