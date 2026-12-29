"""Small original book jackets. Rebuild with Pillow and NumPy."""
from pathlib import Path
from math import sin, cos, pi
import random as r
import numpy as np
from PIL import Image, ImageDraw

r.seed(198)
rng = np.random.default_rng(73)
out = Path(__file__).resolve().parents[1] / 'apps/web/public'
W, H = 420, 600
ivory = '#fff3c6'
ink = '#132344'

def base(colors):
    global image, d
    image = Image.new('RGB', (W, H))
    d = ImageDraw.Draw(image, 'RGBA')
    for y in range(H):
        t = min(1, max(0, (y - 152) / 325))
        a, b = (colors[0], colors[1]) if t < .5 else (colors[1], colors[2])
        t = t * 2 - (0 if t < .5 else 1)
        rgb = tuple(round(x + (z - x) * t) for x, z in zip(bytes.fromhex(a), bytes.fromhex(b)))
        d.line((0, y, W, y), fill=rgb)

def sun(x, y, rad, color):
    d.ellipse((x-rad, y-rad, x+rad, y+rad), fill=color)

def grain(name):
    n = rng.normal(0, 6, (H, W, 1)) + rng.normal(0, 2, (H, 1, 1))
    arr = np.asarray(image, dtype=float) + n
    im = Image.fromarray(np.uint8(np.clip(arr, 0, 255)))
    im.save(out / ('jacket-' + name + '.webp'), quality=87)

def clouds():
    for _ in range(65):
        x, y = r.randint(-120, W+60), r.randint(266, 446)
        w = r.randint(10, 186)
        d.ellipse((x,y,x+w,y+r.randint(1,7)), fill=(255,240,195,r.randint(12,54)))

def waves(y, color):
    d.rectangle((0,y,W,H),fill=color)
    for _ in range(470):
        x, z = r.randint(-65,W), r.randint(y,H)
        w = r.randint(1,94)
        d.line((x,z,x+w,z),fill=r.choice([(254,236,196,r.randint(12,103)), (6,31,49,54)]),width=r.randint(1,3))

def ridge(y, color, ampl, phase, grain=7):
    profile = [(x, y - ampl*(.84*sin(x*.023+phase)+.76*sin(x*.007-1.15*phase)+.35*sin(x*.051-phase))-r.randint(0,grain)) for x in range(-4, W+10, 3)]
    d.polygon([(0,H),*profile,(W,H)], fill=color)
    return profile

def birds(x,y):
    for i in range(4):
        x, y = x+r.randint(18,42), y+r.randint(-15,15)
        s = r.randint(7,12)
        d.line([(x-s,y-4),(x-3,y-2),(x,y+1),(x+4,y-3),(x+s,y-6)], fill=ink, width=2)

base(('203456','5c729e','ecd6a7'))
sun(290,360,74,ivory)
clouds()
ridge(434,'#7a8aad',17,0)
waves(447,'#384e77')
for i in range(53):
    x,y = r.randint(246,311),r.randint(447,585)
    d.line((x,y,x+r.randint(4,48),y), fill=(255,240,172,r.randint(55,155)),width=2)
d.polygon([(0,486),(67,435),(156,423),(214,453),(234,496),(312,518),(374,592),(420,594),(420,600),(0,600)],fill=ink)
d.polygon([(118,431),(133,294),(159,294),(176,431)],fill='#e5d3a9')
d.polygon([(118,431),(133,294),(141,294),(139,433)],fill='#7b81a2')
d.polygon([(128,337),(164,322),(166,350),(125,365)],fill='#ab452f')
d.rectangle((122,294,171,306),fill=ink)
d.rectangle((129,268,163,293),fill='#f9d583',outline=ink,width=5)
d.polygon([(118,270),(146,245),(174,270)],fill=ink)
d.line((146,230,146,250),fill=ink,width=4)
d.polygon([(150,277),(420,225),(420,312)],fill=(255,239,164,62))
for y in (317,375,406):
    d.rectangle((147,y,154,y+12),fill=ink)
birds(215,305)
grain('beacon')

base(('442f40','ae5c52','f6b86d'))
sun(137,362,78,'#ffde98')
clouds()
ridge(428,'#ac6355',19,.2)
for j, color in enumerate(['#854951','#52303b','#291f31']):
    x=-20
    while x<W:
        w=r.randrange(25,76)
        y=r.randint(371+j*48,467+j*42)
        d.rectangle((x,y,x+w,H),fill=color)
        if r.random()<.78:
            d.polygon([(x-7,y),(x+w//2,y-r.randint(10,31)),(x+w+7,y)],fill=color)
        for u in range(9,w-10,12):
            for v in range(y+14,y+66,19):
                if r.random()<.38:
                    d.rectangle((x+u,v,x+u+5,v+9),fill=r.choice(['#f2b674','#c98361']))
        x+=w
for x,y in [(74,383),(310,257)]:
    d.line((x,y,x+4,600),fill='#201e2a',width=9)
    d.line((x-29,y+30,x+29,y+30),fill='#201e2a',width=7)
    for n in range(-2,3):
        d.line((x+12*n,y+20,x+12*n,y+30),fill='#201e2a',width=3)
for j in range(3):
    pts=[(x,280+8*j+(310-x)*.52+44*sin((310-x)*pi/235)) for x in range(-10,440)]
    d.line(pts,fill='#30232b',width=3)
birds(84,255)
grain('city')

base(('17253f','334366','95839d'))
for _ in range(180):
    x,y=r.randint(0,W),r.randint(0,468)
    sun(x,y,r.uniform(.3,2.4),(255,246,230,r.randint(35,210)))
for i in range(100):
    sun(251,358,122-i,'#151e35' if i>8 else (242,180,123,9))
d.ellipse((149,256,353,460),outline='#ffd094',width=4)
d.ellipse((18,315,429,409),outline=(247,210,151,152),width=2)
d.line((251,210,251,503),fill=(255,237,175,90),width=2)
sun(251,254,8,ivory)
sun(70,328,13,'#ffcb9a')
for i,c in enumerate(['#696589','#4c506f','#2d3551','#182339','#101928']):
    ridge(436+i*38,c,25+i*5,i*.7)
grain('eclipse')

base(('412636','ac5b4a','e2cb8f'))
sun(150,356,91,'#f7e2aa')
clouds()
for i,c in enumerate(['#cf9062','#b9603e','#833b30','#4f2934']):
    ridge(402+i*51,c,24,.6+i*1.5,13)
    for _ in range(62):
        x=r.randint(0,W)
        y=435+i*47-24*sin(x*.016+i)
        h=r.randint(24,65)+i*5
        for k in range(4):
            w=3+k*2
            z=y-h+k*h/5
            d.polygon([(x,z),(x-w,z+h*.52),(x+w,z+h*.52)],fill=c)
for j in range(2):
    x=317+j*61
    d.line([(x+7,600),(x,371),(x-36,176)],fill='#311f2d',width=8+j*6)
    for i in range(7):
        y=203+i*27
        u=x-36+(y-176)*.17
        for k in range(3):
            v=u+r.randint(-89,86)
            z=y+r.randint(-49,42)
            d.line((u,y,v,z),fill='#372132',width=3)
            d.ellipse((v-26,z-10,v+27,z+10),fill=(70,30,41,186))
birds(47,297)
grain('forest')
