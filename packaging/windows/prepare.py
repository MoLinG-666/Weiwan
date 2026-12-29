"""Prepare compressed RCDATA resources for the standalone Win64 launcher."""
from pathlib import Path
from hashlib import sha256
import zlib,sys,shutil,zipfile
here=Path(__file__).resolve().parent
base=Path(sys.argv[1]).resolve()
src=base/'sources'
out=base/'win'
out.mkdir(parents=True,exist_ok=True)
with zipfile.ZipFile(src/'webview.nupkg') as w:
    for name in ['build/native/include/WebView2.h','build/native/x64/WebView2Loader.dll','LICENSE.txt']:
        (out/Path(name).name).write_bytes(w.read(name))
(out/'EventToken.h').write_text('#include <eventtoken.h>\n')
shutil.copy2(base/'icons/book.ico',out/'book.ico')
# A single opaque filmstrip keeps the launcher independent of codecs.
from PIL import Image
spread=Image.open(here.parents[1]/'apps/web/public/opening.webp')
strip=Image.new('RGB',(320*10,292*6),'#f8f4ed')
assert spread.n_frames == 60
for i in range(spread.n_frames):
    spread.seek(i)
    frame=spread.convert('RGBA').resize((320,292), Image.Resampling.LANCZOS)
    strip.paste(frame, (320*(i%10),292*(i//10)),frame)
strip.save(out/'arrival.bmp')
notices=[here.parents[1]/'LICENSE',base/'bundle/THIRD_PARTY.txt',src/'node24.24.LICENSE',out/'LICENSE.txt',src/'zlib-1.3.1/LICENSE']
(out/'Notices.txt').write_bytes(b'\xef\xbb\xbf'+b'\r\n\r\n'.join(p.read_bytes() for p in notices))
resources=''
defs=''
for i,(name,srcfile) in enumerate([
        ('node.exe',src/'node.exe'),
        ('reader.cjs',base/'bundle/reader.cjs'),
        ('fonts.bin',base/'bundle/fonts.bin'),
        ('WebView2Loader.dll',out/'WebView2Loader.dll'),
        ('Notices.txt',out/'Notices.txt')],start=201):
    raw=srcfile.read_bytes()
    digest=sha256(raw).digest()
    block=out/(name+'.z')
    cache=out/(name+'.sha256')
    if not (block.is_file() and cache.is_file() and cache.read_text()==digest.hex()):
        block.write_bytes(zlib.compress(raw,6))
        cache.write_text(digest.hex())
    print(name,len(raw),block.stat().st_size,flush=True)
    resources+=str(i)+' RCDATA "'+block.name+'"\n'
    defs+='{L"'+name+'",'+str(i)+','+str(len(raw))+',{'+','.join(str(b) for b in digest)+'}},\n'
(out/'payload.h').write_text(defs)
shutil.copyfile(here/'app.manifest',out/'app.manifest')
(out/'book.rc').write_text((here/'book.rc').read_text()+resources)
