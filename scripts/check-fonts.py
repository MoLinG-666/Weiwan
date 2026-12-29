"""Check actual cmap coverage and CJK metrics. Requires fontTools and Brotli."""
from pathlib import Path
from fontTools.ttLib import TTFont

assets = Path(__file__).resolve().parents[1] / 'apps/web/public'
samples = '我随便打几个字，为什么一半大一半小？你好世界ABC123鬓霜骤岚鲸橘榴璃雾巷剑侠龙凤龟繁體中文雲霧繚繞風鬱麒麟餘燼'
basic = set(range(0x4e00, 0xa000))
ext_a = set(range(0x3400, 0x4dc0))
for kind in ('hei', 'song'):
    regular = None
    for weight in ('regular', 'bold'):
        covered = set()
        metrics = set()
        for suffix in ('', '-ext'):
            path = assets / f'{kind}-{weight}{suffix}.woff2'
            font = TTFont(path)
            chars = font.getBestCmap()
            assert not covered.intersection(chars)
            covered.update(chars)
            assert font['name'].getDebugName(6).startswith('Weiwan')
            assert font['name'].getDebugName(0)
            upem = font['head'].unitsPerEm
            y = font['hhea']
            metrics.add((upem, y.ascent, y.descent, y.lineGap))
            assert all(font['hmtx'][chars[c]][0] == upem for c in (basic | ext_a).intersection(chars))
        print(kind, weight, 'total', len(covered), 'basic',len(basic & covered),
              'ext A',len(ext_a & covered),'metrics', metrics, flush=True)
        assert len(metrics) == 1
        assert len(covered) >= 30000
        assert len(basic - covered) < 30
        assert len(ext_a - covered) < 30
        assert set(map(ord, samples)) <= covered
        if regular is None:
            regular = covered
        else:
            assert regular == covered
