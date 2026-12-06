"""Шрифты системы: подмножество WOFF2 из исходных TTF google/fonts или существующих WOFF2 (PLAN 4.124).

Запуск:
  uv run --with fonttools,brotli python tools/make-fonts.py <папка с TTF или WOFF2>
  uv run --with fonttools,brotli python tools/make-fonts.py --in-place

Для Vedmak Sans (переменный IBM Plex Sans):
  - ось wdth фиксируется на 100 (не используется в CSS);
  - ось wght ограничивается диапазоном 400..700 (начертания 100..399 не используются в CSS).
Для всех шрифтов:
  - остаются латиница, латиница-1, польские/европейские диакритики лора Ведьмака, русская кириллица и №,
    общая пунктуация, дроби, стрелки, математика, геометрические фигуры и знаки;
  - сохраняются OpenType-фичи kern, liga, locl, tnum;
  - удаляются устаревшие GDI-таблицы hdmx и VDMX;
  - зарезервированные имена «Forum» и «Plex» заменены на «Vedmak Display» и «Vedmak Sans»,
    копирайт и лицензия SIL OFL в таблице имён (KEEP) не трогаются.
"""
import os, sys
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

UNICODES = ",".join([
    "U+0020-007E",  # Basic Latin
    "U+00A0-00FF",  # Latin-1 Supplement (German/French/Nordic/symbols)
    # Polish, Czech, French, Welsh Witcher lore letters (ĄąĆćČčĎďĘęĚěŁłŃńŒœŘřŚśŠšŤťŮůŴŵŹźŻżŽž)
    "U+0104-0107,U+010C-010F,U+0118-011B,U+0141-0144,U+0152-0153,U+0158-015B,U+0160-0165,U+016E-016F,U+0174-0175,U+0179-017E",
    "U+0394",       # Greek Δ (used in diff/delta labels)
    "U+0401,U+0410-044F,U+0451,U+2116",  # Russian Cyrillic + №
    "U+2000-206F",  # General Punctuation
    "U+20A0-20CF",  # Currency Symbols
    "U+2150-215F",  # Number Forms (⅓, ⅔, etc.)
    "U+2190-21FF",  # Arrows
    "U+2200-22FF",  # Mathematical Operators
    "U+25A0-25FF",  # Geometric Shapes
    "U+2600-26FF",  # Miscellaneous Symbols
    "U+2700-27BF",  # Dingbats
    "U+FFFD",       # Replacement Character
])
LAYOUT_FEATURES = ["kern", "liga", "locl", "tnum"]
DROP_TABLES = ["hdmx", "VDMX"]
KEEP = {0, 7, 8, 9, 10, 11, 12, 13, 14}  # копирайт, марка, производитель, автор, описание, адреса, лицензия

JOBS = [
    ("Forum-Regular.ttf", "VedmakDisplay.woff2", [("Forum", "Vedmak Display")], None),
    ("IBMPlexSans-Variable.ttf", "VedmakSans.woff2",
     [("IBM Plex Sans", "Vedmak Sans"), ("IBMPlexSans", "VedmakSans"), ("Plex", "Vedmak")],
     {"wdth": 100, "wght": (400, 700)}),
    ("IBMPlexSans-Italic-Variable.ttf", "VedmakSans-Italic.woff2",
     [("IBM Plex Sans", "Vedmak Sans"), ("IBMPlexSans", "VedmakSans"), ("Plex", "Vedmak")],
     {"wdth": 100, "wght": (400, 700)}),
]

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "fonts")
arg = sys.argv[1] if len(sys.argv) > 1 else "."
src = out if arg == "--in-place" else arg

for ttf_name, dst, pairs, axes in JOBS:
    src_path = os.path.join(src, ttf_name)
    if not os.path.exists(src_path):
        src_path = os.path.join(src, dst)
    font = TTFont(src_path)

    opts = subset.Options()
    opts.layout_features = list(LAYOUT_FEATURES)
    opts.drop_tables += DROP_TABLES
    opts.flavor = "woff2"
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=subset.parse_unicodes(UNICODES))
    sub.subset(font)

    if axes and "fvar" in font:
        present_axes = {a.axisTag for a in font["fvar"].axes}
        limits = {k: v for k, v in axes.items() if k in present_axes}
        if limits:
            font = instancer.instantiateVariableFont(font, limits, inplace=True)

    for tbl in DROP_TABLES:
        if tbl in font:
            del font[tbl]

    for rec in font["name"].names:
        if rec.nameID in KEEP:
            continue
        text = rec.toUnicode()
        for a, b in pairs:
            text = text.replace(a, b)
        rec.string = text

    font.flavor = "woff2"
    dst_path = os.path.join(out, dst)
    font.save(dst_path)
    size = os.path.getsize(dst_path)
    print(f"{dst}: {size} B ({size / 1024:.1f} КБ)")
