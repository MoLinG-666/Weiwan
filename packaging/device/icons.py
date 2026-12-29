"""Render the project's own SVG at app icon scale, using librsvg and Pillow."""
from pathlib import Path
import ctypes as c
import io
import sys
from PIL import Image
folder = Path(sys.argv[1])
folder.mkdir(parents=True, exist_ok=True)
svg = (Path(__file__).resolve().parents[2] / 'apps/web/public/mark.svg').read_bytes()
svg = svg.replace(b'<svg ', b'<svg width="1024" height="1024" ')
r = c.CDLL('librsvg-2.so.2')
def call(name, result, args, *values):
    fn = getattr(r, name)
    fn.restype, fn.argtypes = result, args
    return fn(*values)
p = c.c_void_p
handle = call('rsvg_handle_new_from_data', p, [c.c_char_p, c.c_size_t, p], svg, len(svg), None)
pixels = call('rsvg_handle_get_pixbuf', p, [p], handle)
assert handle and pixels
icon = folder / 'book.png'
assert call('gdk_pixbuf_savev', c.c_int, [p,c.c_char_p,c.c_char_p,p,p,p],pixels,bytes(icon),b'png',None,None,None)
image = Image.open(icon).convert('RGBA')
image.save(folder/'book.ico',sizes=[(s,s) for s in [16,20,24,32,40,48,64,128,256]])
image.resize((256,256),Image.Resampling.LANCZOS).save(icon, optimize=True)
adaptive = Image.new('RGBA',(432,432),'#b64129')
small = image.resize((280,280), Image.Resampling.LANCZOS)
adaptive.alpha_composite(small,(76,76))
adaptive.save(folder/'book_adaptive.png',optimize=True)
