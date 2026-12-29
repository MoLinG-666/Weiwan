"""Render the bookshop cat. Rebuild with Pillow, numpy, Noto Serif CJK SC and librsvg 2."""
import ctypes as c
import math
from pathlib import Path
from tempfile import TemporaryDirectory
import numpy as np
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parents[1]
assets = root / 'apps/web/public'
import sys
from math import pi, sin, cos
TAU = 2*pi
def asset(name, w, h):
    return (root/f'art/{name}.svg').read_text().replace('<svg ', f'<svg width="{w}" height="{h}" ',1)
svg = asset('opening',720,656)
r = c.CDLL('librsvg-2.so.2')
p = c.c_void_p
def call(name, result, args, *values):
    fn = getattr(r, name)
    fn.restype, fn.argtypes = result, args
    return fn(*values)

def render(src, path):
    data = src.encode()
    handle = call('rsvg_handle_new_from_data',p,[c.c_char_p,c.c_size_t,p],data,len(data),None)
    assert handle
    pixels = call('rsvg_handle_get_pixbuf',p,[p],handle)
    assert pixels
    assert call('gdk_pixbuf_savev',c.c_int,[p,c.c_char_p,c.c_char_p,p,p,p],
                pixels,bytes(path),b'png',None,None,None)
    image = Image.open(path).convert('RGBA')
    for item in [handle,pixels]:
        call('g_object_unref',None,[p],item)
    return image

def move(src, id, tf):
    return src.replace(f'id="{id}"',f'id="{id}" transform="{tf}"')

def slot(src, id, shape):
    return src.replace(f'<g id="{id}"></g>', shape)

def eyes(x,y,sep,r,dx,dy,open_fraction):
    # The lids travel over a round iris. Neither pupil nor catchlight is squashed.
    out = ''
    for n,cx in enumerate([x-sep,x+sep]):
        out+=f'<g transform="translate({cx} {y}) scale({r/16})" stroke="none">'
        if open_fraction < .06:
            out+='<path d="M-12 1 Q0 9 12 1" fill="none" stroke="#ffd48a" stroke-width="2.7" stroke-linecap="round"/>'
        else:
            a=19*open_fraction
            out+=f"""<defs><clipPath id="lid{n}"><ellipse rx="15" ry="16"/>
              </clipPath><clipPath id="blink{n}"><rect x="-16" y="{2-a}" width="32" height="{2*a}"/></clipPath></defs>
              <g clip-path="url(#lid{n})"><g clip-path="url(#blink{n})">
              <ellipse rx="15" ry="16" fill="#ffcf7d"/>
              <path d="M-15 0Q-2-19 15 0V16H-15Z" fill="#ffebaa"/>
              <g transform="translate({dx} {dy})">
                <ellipse rx="8.6" ry="10.2" fill="#211d27"/>
                <circle cx="-3.2" cy="-4.7" r="3.1" fill="#fffef2"/>
                <circle cx="3.4" cy="4.4" r="1.35" fill="#ffce88"/>
              </g></g></g>"""
        out+='</g>'
    return out

def ease(x):
    x=min(1,max(0,x))
    return x*x*(3-2*x)

def turn(t):
    if not 0<t<1:
        return ''
    # The spine never moves. As the free edge crosses the spine the sheet
    # changes curvature and exposes the reverse side with its own ruling.
    a=pi*t
    w=121*cos(a)
    lift=3*sin(a)
    curl=16*sin(2*a)
    def curve(f):
        y=209+37*f
        x=180+w*(1+.09*f)
        tip=182+43*f-lift
        return (f'Q{180+w*.47+curl} {y-38+f*6-lift+10*sin(a)} {x} {tip}', x, tip, y)
    top,x,y,_=curve(0)
    _,u,v,base=curve(1)
    lines=''
    for f in [.35,.54,.73]:
        c,_,_,h=curve(f)
        lines+=f'<path d="M180 {h}{c}" stroke="#b38459" fill="none" stroke-width="1.25" opacity=".66"/>'
    return f"""<path fill="#7f4a28" opacity=".2" d="M180 210Q{180+w*.44} 182 {x} 190L{u} 226Q{180+w*.54} 216 180 246Z"/>
    <path fill="{'#fff9e5' if t<.5 else '#ffe7af'}" stroke="#2c2023" stroke-width="1.85" stroke-linejoin="round"
      d="M180 209{top}L{u} {v}Q{180+w*.47+curl} {base-32-lift+10*sin(a)} 180 246Z"/>{lines}"""

title=ImageFont.truetype('/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc',81,index=2)
def opening(t,path):
    phase=t*TAU
    page=ease((t-.075)/.40)
    src=svg
    for tag,tf in [
        ('head',f'translate(0 {1.9*cos(phase)-5.4*sin(pi*page)}) rotate({2*cos(phase)} 180 163)'),
        ('flight',f'translate({-6*cos(phase)} {sin(2*phase)*2})'),
        ('clouds',f'translate({4*sin(phase)} 0)'),
        ('lantern',f'rotate({6*sin(phase)} 38 89)'),
        ('lantern2',f'rotate({5*sin(phase-.8)} 324 79)'),
        ('right',f'translate(0 {-10*sin(pi*ease(t/.32))})'),
        ('left',f'translate(0 {-10*sin(pi*ease((t-.22)/.33))})')]:
        src=move(src,tag,tf)
    blink=ease(abs(t-.55)*18)
    src=slot(src,'eyes',eyes(180,135,28,16,3*cos(phase-.53),2.8-3.6*sin(pi*page),blink))
    src=slot(src,'lights',''.join(f'<use xlink:href="#star" transform="translate({x} {y}) scale({s*(1+.47*sin(phase*2+i*1.8))})"/>' for i,(x,y,s) in enumerate([(100,88,.63),(146,38,.45),(268,82,.67),(242,45,.42),(85,111,.38)])))
    src=slot(src,'page',turn(page))
    im=render(src,path)
    draw=ImageDraw.Draw(im)
    for i,ch in enumerate('未完书局'):
        draw.text((209+92*i,596),ch,font=title,anchor='mm',fill='#2c2227')
    return im

def film(draw,still_name,name,count,delay,static=0):
    with TemporaryDirectory() as tmp:
        path=Path(tmp)/'art.png'
        still=draw(static,path)
        w,h=still.size
        rng=np.random.default_rng(39)
        # Grain is fixed relative to the paper, not regenerated at every frame.
        fine=rng.normal(0,5,(h,w)).astype('int16')
        flecks=np.clip((fine-10)*9,0,100)
        def print_frame(img):
            if name=='opening':
                paper=Image.new('RGB',img.size,'#f8f4ed')
                paper.paste(img,mask=img.getchannel('A'))
                img=paper
            a=np.array(img,dtype='int16')
            offset=(fine+flecks)*(a[:,:,2]<216)
            a[:,:,:3]+=offset[:,:,None]
            return Image.fromarray(a.clip(0,255).astype('uint8'))
        still=print_frame(still)
        if '--proof' in sys.argv:
            out=Path(sys.argv[-1])
            for n in [0,8,16,24,33]:
                print_frame(draw(n/count,path)).save(out/f'{name}{n}.png')
            return
        still.save(assets/(still_name+'.webp'),quality=93,method=5)
        if '--still' in sys.argv:
            return
        frames=[print_frame(draw(i/count,path)) for i in range(count)]
        target=assets/(name+'.webp')
        frames[0].save(target,save_all=True,append_images=frames[1:],duration=delay,loop=0,quality=87,method=3)
        with Image.open(target) as encoded:
            print(name,encoded.n_frames,'frames',target.stat().st_size,'bytes',flush=True)
            assert encoded.n_frames==count

if __name__=='__main__' and '--writer' not in sys.argv:
    film(opening,'still','opening',60,50)

inkling=asset('inkling',800,488)
def writer(t,path):
    # The point traces exactly the path printed below. Return above the page.
    end=.71
    phase=t*TAU
    def line(s):
        a=s*TAU
        return 84+55*s+4*sin(a*3.5),184+5*s-(3+1.8*cos(a))*sin(3.5*a+.5)-1.6*sin(a*6)
    u=min(1,t/end)
    x,y=line(u)
    lifted=ease((t-end)/(1-end))
    x+=(line(0)[0]-x)*lifted
    y+=(line(0)[1]-y)*lifted-16*sin(pi*lifted)
    angle=16-(x-84)*.32+1.6*sin(phase*3)
    src=move(inkling,'grip',f'translate({x} {y})')
    src=move(src,'pen',f'rotate({angle}) scale(.92 .82)')
    # Rotate around the nib: shift the front paw by the same amount as the barrel.
    a=math.radians(angle)
    shift=47*sin(a)
    src=move(src,'fingers',f'translate({shift} {47-47*cos(a)})')
    wx=x+shift+11
    wy=y-47*cos(a)
    arm=f"""<path fill="#242128" d="M212 139 C208 177 192 181 176 174 Q{(wx+176)*.5} 168 {wx} {wy+13}
      C{wx-14} {wy+4} {wx-10} {wy-18} {wx+8} {wy-17} Q{wx+27} {wy-11} 199 119Z"/>
      <path stroke-width="2" stroke="#f0c794" d="M{wx+18} {wy+14}l8 4M{wx+26} {wy+12}l8 4"/>"""
    src=slot(src,'wrist',arm)
    src=move(src,'face',f'translate(0 {1.6*sin(phase*3)-3*sin(pi*lifted)}) rotate({2*cos(phase)} 212 118)')
    src=slot(src,'eyes',eyes(211,89,29,16.4,-2.85+(x-84)*.035,3.15,ease(abs(t-.8125)*16)))
    src=move(src,'tail',f'rotate({6*sin(phase)} 313 163)')
    src=move(src,'drops',f'translate(0 {3*sin(phase*2)})')
    points=' '.join('%0.2f,%0.2f'%line(u*k/75) for k in range(76))
    src=slot(src,'trail',f'<polyline points="{points}" opacity="{1-ease((t-.86)/.14)}" stroke-width="2.7"/>')
    return render(src,path)

if __name__=='__main__' and '--reader' not in sys.argv:
    film(writer,'inkling','writing',48,65,.36)
