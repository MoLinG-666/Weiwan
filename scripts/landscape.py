"""Original layered woodcut for the library masthead. Regenerate with Pillow and NumPy."""
import math as m
import random as r
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageChops, ImageOps
r.seed(71)
rng=np.random.default_rng(701)
K=3
W,H=1280,336
def col(h):return tuple(bytes.fromhex(h))
im=Image.new('RGB',(W*K,H*K));d=ImageDraw.Draw(im,'RGBA')
def pts(ps):return [(round(x*K),round(y*K)) for x,y in ps]
def poly(ps,c):d.polygon(pts(ps),fill=c)
def line(ps,c,w=1):d.line(pts(ps),fill=c,width=max(1,round(w*K)),joint='curve')
def oval(x,y,rx,ry,c):d.ellipse(pts([(x-rx,y-ry),(x+rx,y+ry)]),fill=c)
def mix(a,b,t):return tuple(int(x+(y-x)*t) for x,y in zip(a,b))
for y in range(H*K):
 c=mix(col('b7c6e1'),col('ffe4c6'),min(1,y/(K*228)))
 d.line((0,y,K*W,y),fill=c)
# Sun and diffuse clouds
for i in range(25): oval(1026,115,105-2*i,105-2*i,(255,221,151,6))
oval(1026,115,58,58,col('df5538'))
for i in range(160):
 x=r.randint(350,W);y=r.randint(0,175);w=r.expovariate(.024)+4
 oval(x,y,w,r.random()*2.5,(255,251,215,r.randint(12,57)))
for i in range(40):
 x=r.randint(810,1210);y=r.randint(20,128)
 if 970<x<1080:continue
 oval(x,y,r.randint(10,84),r.uniform(.15,1.9),(255,251,221,r.randint(85,170)))
# Fractal mountain profiles and contours
def ridge(anchors,rough):
 def bisect(a,b,t):
  x,y=a;X,Y=b
  if X-x<2:return [a]
  c=((x+X)/2,(y+Y)/2+r.uniform(-1,1)*t)
  return bisect(a,c,t*.63)+bisect(c,b,t*.63)
 return sum([bisect(a,b,rough*max(.6,min(2,(b[0]-a[0])/50))) for a,b in zip(anchors,anchors[1:])],[])+[anchors[-1]]
def hill(anchors,base,c,shade,rough=6,trees=False):
 curve=ridge(anchors,rough)
 poly(curve+[(curve[-1][0],base),(curve[0][0],base)],c)
 if trees:
  for x,y in curve:
   if r.random()<.28:continue
   h=r.uniform(2,10)
   poly([(x-h*.25,y+1),(x,y-h),(x+h*.22,y+2)],c)
 for x,y in curve:
  if r.random()<.55:continue
  ht=min(max(0,base-y),r.uniform(4,30))
  line([(x,y+1),(x-ht*.53,y+ht*.61),(x-ht*.7,y+ht)],shade+(r.randint(20,60),),.5)
 for i in range(13):
  height=3+i*i*.48
  line([(x-height*.42,y+height+r.random()) for x,y in curve if y+height<base],shade+(20,),.35)
for idx,(a,b) in enumerate([('c5bfd0','fce6d6'),('a4acc6','ecdfc1'),('798caf','f0e3c4')]):
 anchors=[(x,r.randint(80+idx*38,169+idx*21) + (1-idx)*max(0,75-abs(x-1010))*.56) for x in range(360,1361,50)]
 hill(anchors,247,col(a),col(b),8)
 for j in range(37):
  x=r.randint(355,W);y=r.randint(144+idx*27,237)
  oval(x,y,r.uniform(10,155),r.uniform(1,5),(252,240,212,r.randint(30,100)))
# Silver river
for y in range(228*K,H*K):
 c=mix(col('fbebc8'),col('9cb5d8'),(y/K-228)/108)
 d.line((0,y,K*W,y),fill=c)
for i in range(2000):
 x=r.randrange(420,W);y=r.uniform(228,H);w=min(76,r.expovariate(.12))
 line([(x,y),(x+w,y+r.uniform(-.3,.3))],r.choice([(254,249,218,133),(71,102,155,93),(245,222,179,123)]),.48)
for i in range(220):
 x=r.gauss(1020,20);y=r.uniform(228,336)
 line([(x,y),(x+r.expovariate(.06),y)],(255,237,190,r.randint(90,230)),.82)
hill([(350,145),(547,177),(606,111),(677,160),(725,160),(792,211),(815,231),(895,244)],246,col('506994'),col('ded4af'),6,True)
hill([(1042,232),(1090,220),(1135,199),(1190,158),(1257,107),(1300,125)],235,col('465c88'),col('efd6a4'),7,True)
def pines(x,y,h,c):
 line([(x,y),(x+.08*h,y-.75*h),(x+.04*h,y-h)],c,max(1,h*.042))
 for i in range(9):
  t=.98-i*.082
  k=x+.06*h+(1 if i%2 else -1)*(.12+(1-t)*.28)*h*r.uniform(.45,1)
  f=y-t*h
  line([(x+.06*h,f+.19*h),(k,f)],c,h*.027)
  for j in range(6):
   oval(k+r.uniform(-.12,.12)*h,f+r.uniform(-.04,.04)*h,h*r.uniform(.04,.14),h*r.uniform(.02,.075),c)
def shore(ps,b,c,n=12):
 path=ridge(ps,3)
 poly(path+[(ps[-1][0],b),(ps[0][0],b)],c)
 for i in range(n):
  x,y=r.choice(path);pines(x,y+2,r.uniform(6,23),c)
 for i in range(40):
  x=r.uniform(ps[0][0],ps[-1][0])
  oval(x,b+r.random()*5,r.uniform(1,18),.48,c+(120,))
shore([(724,260),(793,239),(875,209),(922,232),(965,258)],261,col('2e456f'),34)
def pagoda(x,y,s):
 ink=col('182d50')
 def q(data):return [(x+i*s,y+j*s) for i,j in data]
 for i in range(4):
  y-=14*s
  w=16-i*2
  poly(q([(-w*.62,14),(w*.62,14),(w*.56,0),(-w*.56,0)]),ink)
  for j in (-1,0,1):
   poly(q([(j*4-1,3),(j*4+1,3),(j*4+1,9),(j*4-1,9)]),col('ffc279'))
  poly(q([(-w*1.5,-3),(-w,-1),(-w*.6,-5),(0,-13),(w*.6,-5),(w,-1),(w*1.5,-3),(w,2),(-w,2)]),ink)
  line(q([(-w*1.48,-3),(-w,-1),(-w*.45,-6),(0,-13)]),col('efd29a'),.85)
 line(q([(0,-10),(0,-24)]),ink,1.3)
 oval(x,y-17*s,1.5*s,2*s,ink)
pagoda(872,221,1.04)
shore([(1082,270),(1124,251),(1184,204),(1241,208),(1300,164)],272,col('203966'),31)
for i in range(9):
 pines(1175+r.uniform(-16,83),234,r.uniform(29,82),col('203966'))
# Boat, figure and lantern
x,y=1037,291
ink=col('213251')
for i in range(40):
 oval(x+r.uniform(-32,32),y+r.uniform(6,20),r.uniform(1,12),.5,ink+(r.randint(20,130),))
poly([(x-38,y-4),(x-28,y-1),(x+25,y-1),(x+39,y-6),(x+28,y+4),(x-27,y+4)],ink)
oval(x+8,y-3,13,9,ink)
line([(x-26,y-1),(x-30,y-18),(x-23,y-18)],ink,1)
oval(x-24,y-13,2.4,3.7,col('e46632'))
oval(x-11,y-19,2.6,3,ink)
poly([(x-18,y-19),(x-11,y-24),(x-4,y-19)],ink)
poly([(x-12,y-17),(x-6,y-14),(x-3,y),(x-18,y)],ink)
line([(x-22,y-26),(x+2,y+9)],ink,1.2)
# Near cliffs and pines
hill([(340,230),(540,210),(674,235),(815,304),(849,336)],348,col('20355a'),col('c6ccdf'),8,True)
hill([(1060,340),(1137,314),(1170,313),(1252,257),(1300,224)],352,col('162846'),col('8093bc'),5,True)
for x,y,h in [(1243,287,121),(1206,294,78),(1160,327,62),(736,295,88),(800,323,70)]:
 pines(x,y,h,col('162846'))
for x,y,s in [(897,76,.85),(924,59,.63),(864,61,.42),(956,97,.51),(790,99,.38),(1109,117,.67),(1126,103,.39)]:
 poly([(x+i*s,y+j*s) for i,j in [(-12,-4),(-5,-4),(0,0),(5,-6),(13,-8),(6,-4),(1,3),(-5,-2)]],col('263a5c'))
# Paper fibres, fine print grain and a gentle fade behind text
bg=np.array(col('f6eee3'))
arr=np.array(im,dtype=np.float32)
a=np.clip((np.arange(W*K)/K-356)/472,0,1)
a=(a*a*(3-2*a))[None,:,None]
arr=arr*a+bg*(1-a)
noise=rng.normal(0,6,(H*K,W*K,1))+rng.normal(0,2,(H,1,W,1)).repeat(K,axis=1).reshape(H*K,W,1).repeat(K,axis=1)
im=Image.fromarray(np.clip(arr+noise,0,255).astype('uint8')).resize((W*2,H*2),Image.Resampling.LANCZOS)
public=Path(__file__).resolve().parents[1]/'apps/web/public'
im.save(public/'shore.webp',quality=87,method=6)

