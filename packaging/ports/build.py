"""Build Linux and Apple packages with Clang, LLD, llvm-lipo, dpkg-deb and Pillow."""
from pathlib import Path
import sys, os, json, plistlib, shutil, subprocess, zipfile
from PIL import Image
src=Path(__file__).resolve().parent
root=src.parents[1]
version=json.loads((root/'package.json').read_text())['version']
work, dist, bundle, icon=map(lambda s:Path(s).resolve(),sys.argv[1:5])
llvm=Path(os.environ['LLVM'])
dist.mkdir(exist_ok=True,parents=True)
def run(*args):
    subprocess.run(args,check=True)
def copy(a,b):
    b.parent.mkdir(parents=True,exist_ok=True)
    shutil.copy(a,b)
def common(dest,mobile=False):
    copy(root/'LICENSE',dest/'LICENSE')
    for file in ['reader.cjs','fonts.bin','THIRD_PARTY.txt']:
        copy(bundle/file,dest/file)
    if not mobile:
        copy(src/'desktop.cjs',dest/'desktop.cjs')
def archive(folder,filename):
    with zipfile.ZipFile(dist/filename,'w',zipfile.ZIP_DEFLATED,compresslevel=4) as z:
        for item in sorted(folder.rglob('*')):
            if item.is_file():
                z.write(item,item.relative_to(folder.parent))
def plist(file,**extra):
    values=dict(CFBundleName='Weiwan',CFBundleDisplayName='未完书局',CFBundleDevelopmentRegion='zh_CN',
      CFBundleExecutable='Weiwan',CFBundleShortVersionString=version,CFBundleVersion=version,
      CFBundleIdentifier='app.weiwan.reader',CFBundleInfoDictionaryVersion='6.0',CFBundlePackageType='APPL')
    file.write_bytes(plistlib.dumps({**values,**extra}))
def linux():
    staging=work/'deb'
    app=staging/'opt/weiwan'
    common(app)
    node=work/'node-v24.24.0-linux-x64'
    copy(node/'bin/node',app/'node')
    copy(node/'LICENSE',app/'Node-LICENSE.txt')
    copy(src/'linux.sh',app/'weiwan')
    (app/'weiwan').chmod(0o755)
    copy(src/'weiwan.desktop',staging/'usr/share/applications/weiwan.desktop')
    copy(icon,staging/'usr/share/pixmaps/weiwan.png')
    control=staging/'DEBIAN/control'
    control.parent.mkdir(exist_ok=True)
    control.write_text(f"""Package: weiwan
Version: {version}
Section: text
Priority: optional
Architecture: amd64
Depends: libc6 (>= 2.28), libstdc++6, libgcc-s1, xdg-utils
Maintainer: Weiwan Project <weiwan@localhost>
Description: Weiwan interactive novel reader
 Local reading, writing and illustration studio.
""")
    run('dpkg-deb','--root-owner-group','-Zgzip','-z5','--build',staging,dist/'Weiwan-Linux-amd64.deb')
    run('tar','-czf',dist/'Weiwan-Linux-x64.tar.gz','-C',app.parent,'weiwan')
def stub(name,install,target,symbols):
    tbd=work/(name+'.tbd')
    tbd.write_text(f"""--- !tapi-tbd
tbd-version: 4
targets: [ {target} ]
install-name: '{install}'
exports:
  - targets: [ {target} ]
    symbols: [ {', '.join(symbols)} ]
...
""")
    return tbd
def apple(app,ios=False,libs=()):
    executables=[]
    for arch in (['arm64'] if ios else ['arm64','x86_64']):
        platform='ios' if ios else 'macos'
        minimum,sdk=('16.0','18.0') if ios else ('13.5','15.0')
        target=arch+'-'+platform
        obj=work/(target+'.o')
        code=['-fobjc-arc','-fblocks',src/'ios.m'] if ios else [src/'mac.c']
        run(llvm/'clang','-target',arch+'-apple-'+platform+minimum,'-Oz','-fno-stack-protector','-c',*code,'-o',obj)
        system=stub('System','/usr/lib/libSystem.B.dylib',target,
            ['dyld_stub_binder','__NSGetExecutablePath','_execv','_strrchr','_strcpy','_strcat','_unsetenv',
             '_strdup','_malloc','_memcpy','_strlen','_free','_memset','_bzero','__NSConcreteStackBlock','__NSConcreteGlobalBlock','__Block_object_assign','__Block_object_dispose'])
        binary=work/target
        run(llvm/'ld64.lld','-arch',arch,'-platform_version',platform,minimum,sdk,
            '-no_adhoc_codesign' if ios else '-adhoc_codesign','-o',binary,obj,system,*libs)
        executables.append(binary)
    if ios: copy(executables[0],app)
    else:run(llvm/'llvm-lipo','-create',*executables,'-output',app)
    app.chmod(0o755)
def mac():
    app=work/'未完书局.app/Contents'
    res=app/'Resources'
    bins=app/'MacOS'
    bins.mkdir(parents=True,exist_ok=True)
    common(res)
    nodes=[work/('node-v24.24.0-darwin-'+arch) for arch in ['arm64','x64']]
    copy(nodes[0]/'LICENSE',res/'Node-LICENSE.txt')
    run(llvm/'llvm-lipo','-create',*[n/'bin/node' for n in nodes],'-output',bins/'node')
    (bins/'node').chmod(0o755)
    apple(bins/'Weiwan')
    Image.open(icon).save(res/'Book.icns')
    plist(app/'Info.plist',CFBundleIconFile='Book',LSMinimumSystemVersion='13.5',LSUIElement=True)
    archive(app.parent,'Weiwan-Mac-Universal.zip')
def ios():
    app=work/'Payload/Weiwan.app'
    node=work/'libnode_ios_arm64'
    fw=node/'NodeMobile.xcframework/ios-arm64/NodeMobile.framework'
    common(app,True)
    copy(node/'LICENSE',app/'Node-LICENSE.txt')
    copy(src/'libnode-LICENSE.txt',app/'libnode-LICENSE.txt')
    for name in ['NodeMobile','Info.plist']:
        copy(fw/name,app/'Frameworks/NodeMobile.framework'/name)
    def framework(name,classes,symbols=()):
        return stub(name,'/System/Library/Frameworks/'+name+'.framework/'+name,'arm64-ios',
                    ['_OBJC_CLASS_$_'+x for x in classes.split()]+list(symbols))
    libs=[
        stub('objc','/usr/lib/libobjc.A.dylib','arm64-ios',
             ['__objc_empty_cache','_OBJC_METACLASS_$_NSObject']+
             ['_objc_'+x for x in 'alloc autoreleasePoolPop autoreleasePoolPush getProperty msgSend release retain retainAutoreleasedReturnValue setProperty_atomic storeStrong unsafeClaimAutoreleasedReturnValue'.split()]),
        framework('Foundation','NSArray NSBundle NSFileManager NSString NSURL NSURLRequest NSUUID',
                  ['_NSHomeDirectory','_NSStringFromClass','_NSTemporaryDirectory']),
        framework('CoreFoundation','',['___CFConstantStringClassReference']),
        framework('UIKit','UIActivityViewController UIColor UILabel UIResponder UIScreen UIViewController UIWindow',
                  ['_OBJC_METACLASS_$_UIResponder','_UIApplicationMain']),
        framework('WebKit','WKWebView WKWebViewConfiguration'),
        '-rpath','@executable_path/Frameworks',fw/'NodeMobile']
    apple(app/'Weiwan',True,libs)
    img=Image.open(icon).convert('RGBA')
    base=Image.new('RGB',img.size,'#faf6ec')
    base.paste(img,mask=img.getchannel('A'))
    for name,size in [('Book60@2x',120),('Book60@3x',180),('Book76@2x~ipad',152),('Book83@2x~ipad',167)]:
        base.resize((size,size),Image.Resampling.LANCZOS).save(app/(name+'.png'))
    plist(app/'Info.plist',MinimumOSVersion='16.0',LSRequiresIPhoneOS=True,UIDeviceFamily=[1,2],
          UILaunchScreen={},CFBundleSupportedPlatforms=['iPhoneOS'],UIRequiredDeviceCapabilities=['arm64'],
          NSAppTransportSecurity={'NSAllowsLocalNetworking':True},
          NSPhotoLibraryUsageDescription='从相册选择书籍封面',NSCameraUsageDescription='拍摄书籍封面',
          NSPhotoLibraryAddUsageDescription='将生成的插画保存到相册',
          CFBundleIcons={'CFBundlePrimaryIcon':{'CFBundleIconFiles':['Book60']}},
          **{'CFBundleIcons~ipad':{'CFBundlePrimaryIcon':{'CFBundleIconFiles':['Book76','Book83']}}})
    archive(app.parent,'Weiwan-iOS-unsigned.ipa')
if __name__=='__main__':
    {'linux':linux,'mac':mac,'ios':ios}[sys.argv[5]]()
