"""Print the hand-drawn SVG at 3x, adding paper grain and slight ink bleed.
Dependencies: Pillow, numpy and librsvg 2.
"""
from pathlib import Path
import ctypes as c
import tempfile
import numpy as np
from PIL import Image
root = Path(__file__).resolve().parents[1]
import sys
prints = {'afternoon': (510, 284), 'inkling': (400, 244), 'radio': (360, 226)}
name = sys.argv[1] if len(sys.argv) > 1 else 'afternoon'
if name == 'inkling':
    # The pen, connected wrist and gaze now share the animation rig.
    from opening import film, writer
    film(writer, 'inkling', 'writing', 48, 65, .36)
    sys.exit(0)
width, height = prints[name]
svg = (root / 'art' / (name + '.svg')).read_bytes().replace(
    b'<svg ', f'<svg width="{width*6}" height="{height*6}" '.encode(), 1)
r=c.CDLL('librsvg-2.so.2')
def call(name, result, args, *values):
    fn = getattr(r, name)
    fn.restype, fn.argtypes = result, args
    return fn(*values)
p=c.c_void_p
handle=call('rsvg_handle_new_from_data',p,[c.c_char_p,c.c_size_t,p],svg,len(svg),None)
pixels=call('rsvg_handle_get_pixbuf',p,[p],handle)
assert handle and pixels
with tempfile.TemporaryDirectory() as temp:
    path=Path(temp)/'print.png'
    assert call('gdk_pixbuf_savev',c.c_int,[p,c.c_char_p,c.c_char_p,p,p,p],pixels,bytes(path),b'png',None,None,None)
    printart=Image.open(path).convert('RGBA')
w,h=printart.size
rng=np.random.default_rng(27)
def texture(d):
    return np.asarray(Image.fromarray(rng.normal(size=(h//d,w//d)).astype('float32')).resize((w,h),Image.Resampling.BICUBIC))
def warp(z):
    return np.rint(z+texture(14)*1.1+texture(4)*0.94+texture(55)*1.6).astype('int32')
y,x=np.ogrid[0:h,0:w]
art=np.array(printart)[warp(y).clip(0,h-1),warp(x).clip(0,w-1)]
grain=texture(3)
paper=texture(9)
art[:,:,3]=(art[:,:,3].astype('float32')-np.maximum(0,grain*25+paper*8)-np.maximum(0,grain-1.5)*165).clip(0,255).astype('uint8')
for i in range(3):
    art[:,:,i]=(art[:,:,i].astype('float32')+grain*8+paper*5).clip(0,255).astype('uint8')
Image.fromarray(art).resize((width*5//2, height*5//2),Image.Resampling.LANCZOS).save(root/'apps/web/public'/(name + '.webp'),quality=89)
