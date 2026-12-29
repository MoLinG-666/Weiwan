"""Rebuild the offline SC web fonts from Debian fonts-noto-cjk (SIL OFL)."""
from functools import partial
from pathlib import Path
import uharfbuzz as hb
from io import BytesIO
import sys

from fontTools import subset
from fontTools.ttLib import TTFont, woff2

woff2.brotli.compress = partial(woff2.brotli.compress, quality=7)
out = Path(__file__).resolve().parents[1] / 'apps/web/public'
# Make coverage independent of which characters happened to appear in UI copy.
# Ship everyday text first. Load the matching extension face only on demand.
common = {ord(c) for h in range(161, 248) for l in range(161, 255)
          for c in bytes([h, l]).decode('gb2312', 'ignore')}
for lo, hi in [(0x20, 0x24f), (0x300, 0x52f), (0x1e00, 0x1eff), (0x2000, 0x22ff),
               (0x2460, 0x27ff), (0x3000, 0x31ff), (0xfe10, 0xfe6f), (0xff01, 0xffef)]:
    common.update(range(lo, hi + 1))
# Frequently used simplified characters missing from GB 2312, names and units.
common.update(map(ord, '们吗嗯哦哟唉呢吧哪嘿喂呗嘛哒囧喵噢欸啥哇唔嘞嗷诶喔咦咖啡奶茶祎珺玥瑜璟堃镕喆晗熠昕翊萱霖宸滢梓曦栩桐芮岚奕曌睿熙钰淼瑶煜鑫钧邢祺弈瑾雯愣骁晖噪灰橙祐霁颢冉珂髙裏臺裡麼體萬與龍齊門風書寫詩話時區網開頭發現個長點爲愛貓紅濃鏡搜尋查詢線'))
extra = set(range(0x3400, 0xa000)) | set(range(0xf900, 0xfb00)) | set(range(0x20000, 0x32400))
extra -= common

def build(face, weight, extended):
    kind = 'Song' if face == 'Serif' else 'Hei'
    suffix = '-ext' if extended else ''
    family = 'Weiwan ' + kind + (' Extended' if extended else '')
    full = family + ' ' + weight
    ps = family.replace(' ', '') + '-' + weight
    output = out / (kind.lower() + '-' + weight.lower() + suffix + '.woff2')
    src='/usr/share/fonts/opentype/noto/Noto' + face + 'CJK-' + weight + '.ttc'
    if extended:
        original=hb.Face(Path(src).read_bytes(),2)
        chars=extra.intersection(original.unicodes)
        plan=hb.SubsetInput()
        plan.unicode_set.update(chars)
        plan.flags=hb.SubsetFlags.NO_HINTING | hb.SubsetFlags.NO_LAYOUT_CLOSURE
        plan.layout_feature_tag_set.clear()
        plan.name_id_set.update(range(26))
        result=hb.subset(original,plan)
        font=TTFont(BytesIO(result.blob.data),recalcTimestamp=False,recalcBBoxes=False)
        assert set(font.getBestCmap())==chars
        print('Subset',family,weight,len(chars),flush=True)
    else:
        font=TTFont(src,fontNumber=2,recalcTimestamp=False)
        chars=common.intersection(font.getBestCmap())
        options=subset.Options()
        options.hinting=False
        options.name_IDs=['*']
        options.layout_features=['kern','liga','clig','mark','mkmk','ccmp']
        sub=subset.Subsetter(options=options)
        sub.populate(unicodes=chars)
        sub.subset(font)
    for item in font['name'].names:
        value = {1: family, 3: ps, 4: full, 6: ps, 16: family, 18: full}.get(item.nameID)
        if value:
            item.string = value.encode(item.getEncoding())
    info = font['CFF '].cff
    top = info[info.fontNames[0]]
    info.fontNames[0] = ps
    top.FamilyName = family
    top.FullName = full
    font.flavor = 'woff2'
    font.save(output.with_suffix('.part'))
    output.with_suffix('.part').replace(output)
    print(full, len(chars), output.stat().st_size, flush=True)

for face in ['Sans', 'Serif']:
    for weight in ['Regular', 'Bold']:
        if not [v for v in sys.argv[1:] if v!='--ext'] or face + weight in sys.argv[1:]:
            if '--ext' not in sys.argv:
                build(face, weight, False)
            build(face, weight, True)
