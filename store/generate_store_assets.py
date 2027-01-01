#!/usr/bin/env python3
"""DARKLINK store assets — drawn from the real app design system.

Source of truth: app/src/theme.ts («ليل هادي» dark / «فاتح هادي» light,
purple #7C3AED->#A855F7 for active/important only, thin-line icons, no UI
emoji, exactly 4 tabs: الرئيسية · المحادثات · البحث · البروفايل) and the
tab order/labels in app/src/app/(tabs)/_layout.tsx + i18n/locales.ts.
No removed features are shown. Fictional names; abstract artwork only.
Outputs: screenshots/*.png (1080x1920), feature-graphic.png (1024x500),
icon-512.png (512x512, resized from the existing app icon).
"""
import math
import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
LOGO = os.path.join(HERE, "..", "site", "assets", "logo.png")
ICON = os.path.join(HERE, "..", "app", "assets", "icon.png")

AR_B = "/usr/share/fonts/truetype/noto/NotoSansArabic-Bold.ttf"
AR_S = "/usr/share/fonts/truetype/noto/NotoSansArabic-SemiBold.ttf"
AR_R = "/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf"
LAT_B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
LAT_R = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

# theme.ts palettes (calm family)
DARK = dict(bg=(11, 11, 18), text=(244, 242, 255), muted=(155, 151, 179),
            faint=(110, 106, 135), surface=(26, 24, 38), surface2=(34, 31, 50),
            primary=(124, 58, 237), accent=(168, 85, 247), pale=(196, 181, 253),
            tab=(28, 26, 42), tab_active_bg=(52, 34, 92), divider=(38, 35, 55),
            sky=(125, 211, 252))
LIGHT = dict(bg=(251, 250, 253), text=(23, 20, 31), muted=(110, 106, 135),
             faint=(138, 134, 163), surface=(240, 238, 246), surface2=(233, 230, 242),
             primary=(124, 58, 237), accent=(168, 85, 247), pale=(221, 214, 254),
             tab=(255, 255, 255), tab_active_bg=(237, 231, 252), divider=(232, 230, 240),
             sky=(14, 165, 233))

W, H = 1080, 1920
PHONE = (70, 330, 1010, 1886)  # x0,y0,x1,y1 — UI card inside the caption frame


def font(path, size):
    return ImageFont.truetype(path, size)


def tw(d, s, f, rtl=True):
    b = d.textbbox((0, 0), s, font=f, direction="rtl" if rtl else "ltr",
                   language="ar" if rtl else "en")
    return b[2] - b[0]


def text_r(d, x, y, s, f, fill, rtl=True):
    """Draw text right-aligned at x (RTL start edge), top at y."""
    w = tw(d, s, f, rtl)
    d.text((x - w, y), s, font=f, fill=fill,
           direction="rtl" if rtl else "ltr", language="ar" if rtl else "en")
    return w


def text_c(d, cx, y, s, f, fill, rtl=True):
    w = tw(d, s, f, rtl)
    d.text((cx - w / 2, y), s, font=f, fill=fill,
           direction="rtl" if rtl else "ltr", language="ar" if rtl else "en")
    return w


def wrap(d, s, f, max_w):
    words, lines, cur = s.split(), [], ""
    for wd in words:
        trial = (cur + " " + wd).strip()
        if tw(d, trial, f) <= max_w or not cur:
            cur = trial
        else:
            lines.append(cur)
            cur = wd
    if cur:
        lines.append(cur)
    return lines


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def vgrad(size, top, bottom):
    w, h = size
    img = Image.new("RGB", (1, h))
    for y in range(h):
        img.putpixel((0, y), lerp(top, bottom, y / max(h - 1, 1)))
    return img.resize((w, h))


def diag_grad(size, c1, c2):
    w, h = size
    base = vgrad(size, c1, c2)
    overlay = Image.new("RGB", size, c2)
    mask = Image.linear_gradient("L").resize(size).rotate(35, expand=False)
    return Image.composite(overlay, base, mask.point(lambda v: int(v * 0.55)))


def rounded_mask(size, r):
    m = Image.new("L", size, 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size[0] - 1, size[1] - 1], r, fill=255)
    return m


def paste_rounded(base, img, xy, r):
    base.paste(img, xy, rounded_mask(img.size, r))


# ---------- thin-line icons (drawn, no emoji) ----------
def icon(d, name, cx, cy, s, color, width=4):
    h = s / 2
    if name == "home":
        d.line([(cx - h, cy), (cx, cy - h), (cx + h, cy)], fill=color, width=width, joint="curve")
        d.line([(cx - h * 0.72, cy - h * 0.18), (cx - h * 0.72, cy + h),
                (cx + h * 0.72, cy + h), (cx + h * 0.72, cy - h * 0.18)],
               fill=color, width=width, joint="curve")
    elif name == "plane":
        pts = [(cx - h, cy + h * 0.1), (cx + h, cy - h), (cx + h * 0.25, cy + h),
               (cx - h * 0.05, cy + h * 0.35), (cx - h, cy + h * 0.1)]
        d.line(pts, fill=color, width=width, joint="curve")
        d.line([(cx - h * 0.05, cy + h * 0.35), (cx + h, cy - h)], fill=color, width=width)
    elif name == "search":
        d.ellipse([cx - h, cy - h, cx + h * 0.55, cy + h * 0.55], outline=color, width=width)
        d.line([(cx + h * 0.4, cy + h * 0.4), (cx + h, cy + h)], fill=color, width=width + 1)
    elif name == "person":
        d.ellipse([cx - h * 0.42, cy - h, cx + h * 0.42, cy - h * 0.16], outline=color, width=width)
        d.arc([cx - h * 0.85, cy - h * 0.05, cx + h * 0.85, cy + h * 1.25], 180, 360,
              fill=color, width=width)
    elif name == "bell":
        d.arc([cx - h * 0.75, cy - h, cx + h * 0.75, cy + h * 0.7], 180, 360, fill=color, width=width)
        d.line([(cx - h * 0.75, cy - h * 0.15), (cx - h * 0.95, cy + h * 0.55),
                (cx + h * 0.95, cy + h * 0.55), (cx + h * 0.75, cy - h * 0.15)],
               fill=color, width=width, joint="curve")
        d.ellipse([cx - 4, cy + h * 0.72, cx + 4, cy + h * 0.72 + 8], fill=color)
    elif name == "heart":
        pts = []
        for i in range(41):
            t = i / 40 * 2 * math.pi
            x = 16 * math.sin(t) ** 3
            y = 13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)
            pts.append((cx + x / 17 * h, cy - y / 17 * h))
        d.line(pts, fill=color, width=width, joint="curve")
    elif name == "comment":
        d.rounded_rectangle([cx - h, cy - h * 0.8, cx + h, cy + h * 0.55], 10,
                            outline=color, width=width)
        d.line([(cx - h * 0.45, cy + h * 0.55), (cx - h * 0.45, cy + h),
                (cx + h * 0.1, cy + h * 0.55)], fill=color, width=width, joint="curve")
    elif name == "repost":
        d.arc([cx - h, cy - h * 0.85, cx + h, cy + h * 0.85], 300, 150, fill=color, width=width)
        d.arc([cx - h, cy - h * 0.85, cx + h, cy + h * 0.85], 120, 330, fill=color, width=width)
        d.polygon([(cx + h * 0.55, cy - h * 1.05), (cx + h * 1.05, cy - h * 0.55),
                   (cx + h * 0.35, cy - h * 0.45)], fill=color)
        d.polygon([(cx - h * 0.55, cy + h * 1.05), (cx - h * 1.05, cy + h * 0.55),
                   (cx - h * 0.35, cy + h * 0.45)], fill=color)
    elif name == "bookmark":
        d.line([(cx - h * 0.6, cy - h), (cx + h * 0.6, cy - h), (cx + h * 0.6, cy + h),
                (cx, cy + h * 0.45), (cx - h * 0.6, cy + h), (cx - h * 0.6, cy - h)],
               fill=color, width=width, joint="curve")
    elif name == "plus":
        d.line([(cx - h, cy), (cx + h, cy)], fill=color, width=width + 1)
        d.line([(cx, cy - h), (cx, cy + h)], fill=color, width=width + 1)
    elif name == "mic":
        d.rounded_rectangle([cx - h * 0.38, cy - h, cx + h * 0.38, cy + h * 0.35], 12,
                            outline=color, width=width)
        d.arc([cx - h * 0.75, cy - h * 0.35, cx + h * 0.75, cy + h * 0.75], 0, 180,
              fill=color, width=width)
        d.line([(cx, cy + h * 0.75), (cx, cy + h)], fill=color, width=width)
    elif name == "camera":
        d.rounded_rectangle([cx - h, cy - h * 0.7, cx + h, cy + h * 0.8], 10,
                            outline=color, width=width)
        d.ellipse([cx - h * 0.38, cy - h * 0.33, cx + h * 0.38, cy + h * 0.43],
                  outline=color, width=width)
    elif name == "sparkle":
        pts = [(cx, cy - h), (cx + h * 0.22, cy - h * 0.22), (cx + h, cy),
               (cx + h * 0.22, cy + h * 0.22), (cx, cy + h), (cx - h * 0.22, cy + h * 0.22),
               (cx - h, cy), (cx - h * 0.22, cy - h * 0.22), (cx, cy - h)]
        d.line(pts, fill=color, width=width, joint="curve")
    elif name == "dots":
        for dx in (-h * 0.65, 0, h * 0.65):
            d.ellipse([cx + dx - 4, cy - 4, cx + dx + 4, cy + 4], fill=color)
    elif name == "back":  # RTL back chevron points right
        d.line([(cx - h * 0.4, cy - h * 0.8), (cx + h * 0.45, cy), (cx - h * 0.4, cy + h * 0.8)],
               fill=color, width=width + 1, joint="curve")
    elif name == "check2":
        for off in (-7, 7):
            d.line([(cx - h + off, cy), (cx - h * 0.25 + off, cy + h * 0.6),
                    (cx + h * 0.8 + off, cy - h * 0.6)], fill=color, width=width, joint="curve")
    elif name == "play":
        d.polygon([(cx - h * 0.55, cy - h * 0.8), (cx - h * 0.55, cy + h * 0.8),
                   (cx + h * 0.8, cy)], fill=color)
    elif name == "gear":
        d.ellipse([cx - h * 0.62, cy - h * 0.62, cx + h * 0.62, cy + h * 0.62],
                  outline=color, width=width)
        d.ellipse([cx - h * 0.24, cy - h * 0.24, cx + h * 0.24, cy + h * 0.24],
                  outline=color, width=width)
        for i in range(8):
            a = i * math.pi / 4
            d.line([(cx + math.cos(a) * h * 0.62, cy + math.sin(a) * h * 0.62),
                    (cx + math.cos(a) * h * 0.95, cy + math.sin(a) * h * 0.95)],
                   fill=color, width=width + 3)


def avatar(base, cx, cy, r, letter, c1, c2, ring=None, ring_w=5):
    d = ImageDraw.Draw(base)
    if ring:
        d.ellipse([cx - r - ring_w - 3, cy - r - ring_w - 3,
                   cx + r + ring_w + 3, cy + r + ring_w + 3], outline=ring, width=ring_w)
    img = diag_grad((r * 2, r * 2), c1, c2)
    mask = Image.new("L", (r * 2, r * 2), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, r * 2 - 1, r * 2 - 1], fill=255)
    base.paste(img, (cx - r, cy - r), mask)
    d = ImageDraw.Draw(base)
    f = font(AR_B, int(r * 0.95))
    b = d.textbbox((0, 0), letter, font=f, direction="rtl", language="ar")
    d.text((cx - (b[2] - b[0]) / 2 - b[0], cy - (b[3] - b[1]) / 2 - b[1] - 2),
           letter, font=f, fill=(255, 255, 255), direction="rtl", language="ar")


AV = [((124, 58, 237), (168, 85, 247)), ((37, 99, 235), (56, 189, 248)),
      ((219, 39, 119), (168, 85, 247)), ((5, 150, 105), (56, 189, 248)),
      ((217, 119, 6), (219, 39, 119)), ((109, 40, 217), (37, 99, 235))]


def artwork(size, seed=0):
    """Abstract calm landscape for post/photo tiles — sharp corners, whole image."""
    w, h = size
    palettes = [((46, 16, 101), (168, 85, 247), (196, 181, 253)),
                ((12, 35, 84), (56, 189, 248), (186, 230, 253)),
                ((76, 29, 149), (219, 39, 119), (251, 207, 232)),
                ((19, 78, 74), (45, 212, 191), (204, 251, 241))]
    top, mid, glow = palettes[seed % len(palettes)]
    img = vgrad(size, top, mid)
    d = ImageDraw.Draw(img, "RGBA")
    sx, sy = int(w * (0.68 - 0.12 * seed)), int(h * 0.34)
    for rr, alpha in [(int(w * 0.30), 40), (int(w * 0.20), 70)]:
        d.ellipse([sx - rr, sy - rr, sx + rr, sy + rr], fill=glow + (alpha,))
    d.ellipse([sx - int(w * 0.11), sy - int(w * 0.11), sx + int(w * 0.11), sy + int(w * 0.11)],
              fill=(255, 255, 255, 235))
    import random as _random
    _rng = _random.Random(seed * 977 + w)
    for i in range(26):  # stars
        x = _rng.randrange(max(w - 6, 1))
        y = _rng.randrange(max(int(h * 0.55), 1))
        d.ellipse([x, y, x + 4, y + 4], fill=(255, 255, 255, 160))
    d.polygon([(0, h), (0, int(h * 0.72)), (int(w * 0.34), int(h * 0.52)),
               (int(w * 0.58), int(h * 0.74)), (int(w * 0.8), int(h * 0.6)), (w, int(h * 0.78)),
               (w, h)], fill=(10, 8, 24, 200))
    d.polygon([(0, h), (0, int(h * 0.86)), (int(w * 0.4), int(h * 0.68)),
               (int(w * 0.72), int(h * 0.88)), (w, int(h * 0.8)), (w, h)],
              fill=(6, 5, 16, 235))
    return img


# ---------- phone UI scaffolding ----------
def tab_bar(d, pal, active, box=PHONE):
    x0, y0, x1, y1 = box
    top = y1 - 148
    d.rectangle([x0, top, x1, y1], fill=pal["tab"])
    d.line([(x0, top), (x1, top)], fill=pal["divider"], width=2)
    tabs = [("home", "الرئيسية"), ("plane", "المحادثات"),
            ("search", "البحث"), ("person", "البروفايل")]  # RTL: first on the right
    slot = (x1 - x0) / 4
    for i, (ic, label) in enumerate(tabs):
        cx = x1 - slot * (i + 0.5)
        is_active = i == active
        if is_active:
            d.rounded_rectangle([cx - 86, top + 12, cx + 86, top + 120], 34,
                                fill=pal["tab_active_bg"])
        color = pal["accent"] if is_active else pal["faint"]
        icon(d, ic, cx, top + 46, 44, color, 4)
        text_c(d, cx, top + 76, label, font(AR_S, 27), color)


def status_bar(d, pal, box=PHONE):
    x0, y0, x1, _ = box
    d.text((x0 + 42, y0 + 26), "9:41", font=font(LAT_B, 30), fill=pal["text"])
    for i in range(4):
        bx = x1 - 150 + i * 16
        d.rounded_rectangle([bx, y0 + 52 - i * 7, bx + 9, y0 + 56], 3, fill=pal["text"])
    d.rounded_rectangle([x1 - 74, y0 + 34, x1 - 38, y0 + 56], 6, outline=pal["text"], width=3)
    d.rounded_rectangle([x1 - 70, y0 + 38, x1 - 46, y0 + 52], 3, fill=pal["text"])


def frame(headline, sub):
    """Caption band + empty phone card; returns (img, draw)."""
    img = vgrad((W, H), (16, 10, 34), (11, 11, 18))
    glow = Image.new("RGB", (W, H), (0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([-260, -340, 560, 420], fill=(64, 28, 128))
    gd.ellipse([640, -300, 1340, 380], fill=(46, 18, 96))
    img = Image.blend(img, Image.blend(img, glow.filter(ImageFilter.GaussianBlur(140)), 0.85), 0.9)
    d = ImageDraw.Draw(img)
    text_c(d, W / 2, 74, headline, font(AR_B, 74), (244, 242, 255))
    text_c(d, W / 2, 188, sub, font(AR_R, 40), (196, 181, 253))
    d.rounded_rectangle([PHONE[0] - 3, PHONE[1] - 3, PHONE[2] + 3, PHONE[3] + 3], 52,
                        outline=(124, 58, 237), width=3)
    return img


def finish(img, pal, active_tab, name):
    """Clip UI into the phone card (it was drawn in-place), add tab bar, save."""
    d = ImageDraw.Draw(img)
    tab_bar(d, pal, active_tab)
    # re-clip corners: paint caption colour outside the rounded card
    mask = Image.new("L", (W, H), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [PHONE[0], PHONE[1], PHONE[2], PHONE[3]], 50, fill=255)
    caption_strip = img.crop((0, 0, W, PHONE[1] - 4)).copy()
    outside = vgrad((W, H), (16, 10, 34), (11, 11, 18))
    img.paste(outside, (0, 0), mask.point(lambda v: 255 - v))
    img.paste(caption_strip, (0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([PHONE[0] - 3, PHONE[1] - 3, PHONE[2] + 3, PHONE[3] + 3], 52,
                        outline=(124, 58, 237), width=3)
    # restore caption text that the outside-paste may have covered
    out = os.path.join(HERE, "screenshots", name)
    img.save(out, "PNG")
    print("saved", out, img.size)
    return img


def ui_bg(img, pal):
    d = ImageDraw.Draw(img)
    d.rectangle(PHONE, fill=pal["bg"])
    status_bar(d, pal)
    return d


def home_screen(img, pal, variant=0):
    d = ui_bg(img, pal)
    x0, y0, x1, y1 = PHONE
    # header: DARKLINK centred, bell at the end (left in RTL)
    text_c(d, W / 2, y0 + 96, "D A R K L I N K", font(LAT_B, 40), pal["text"], rtl=False)
    icon(d, "bell", x0 + 66, y0 + 118, 46, pal["text"], 4)
    d.ellipse([x0 + 78, y0 + 92, x0 + 96, y0 + 110], fill=pal["accent"])
    avatar(img, x1 - 66, y0 + 118, 30, "أ", *AV[0])
    d = ImageDraw.Draw(img)
    # stories row (RTL: your story first, on the right)
    names = ["قصتك", "نور", "عمر", "ليلى", "يوسف", "مريم"]
    letters = ["أ", "ن", "ع", "ل", "ي", "م"]
    sy = y0 + 252
    for i, (nm, lt) in enumerate(zip(names, letters)):
        cx = x1 - 96 - i * 148
        if i == 0:
            avatar(img, cx, sy, 52, lt, *AV[0])
            d = ImageDraw.Draw(img)
            d.ellipse([cx - 74, sy + 30, cx - 30, sy + 74], fill=pal["primary"])
            icon(d, "plus", cx - 52, sy + 52, 30, (255, 255, 255), 5)
        else:
            avatar(img, cx, sy, 52, lt, *AV[i % len(AV)], ring=pal["accent"])
            d = ImageDraw.Draw(img)
        text_c(d, cx, sy + 72, nm, font(AR_R, 28), pal["muted"])
    # filter chips — plain text, active in purple
    chips = ["الكل", "لك", "أصدقائي", "محفوظ"]
    cx = x1 - 56
    for i, ch in enumerate(chips):
        f = font(AR_B if i == 0 else AR_R, 34)
        w = text_r(d, cx, sy + 138, ch, f, pal["accent"] if i == 0 else pal["muted"])
        if i == 0:
            d.rounded_rectangle([cx - w, sy + 192, cx, sy + 198], 3, fill=pal["accent"])
        cx -= w + 52
    # post
    py = sy + 232
    author, letter, when = (("نور الهدى", "ن", "قبل ساعتين") if variant == 0
                            else ("عمر فاروق", "ع", "قبل ٢٠ دقيقة"))
    avatar(img, x1 - 84, py + 34, 34, letter, *AV[1 if variant == 0 else 2])
    d = ImageDraw.Draw(img)
    text_r(d, x1 - 138, py, author, font(AR_B, 36), pal["text"])
    text_r(d, x1 - 138, py + 50, when, font(AR_R, 27), pal["faint"])
    icon(d, "dots", x0 + 62, py + 34, 44, pal["muted"], 4)
    caption = ("أحلى حاجة في اليوم إنك تلاقي ناس شبهك،\nوتتكلم على راحتك من غير دوشة."
               if variant == 0 else
               "بدأت أشارك صوري هنا، والمجتمع هادي\nوبيشجع بجد. تجربة مختلفة.")
    yy = py + 100
    for line in caption.split("\n"):
        text_r(d, x1 - 56, yy, line, font(AR_R, 36), pal["text"])
        yy += 54
    img.paste(artwork((x1 - x0 - 112, 470), seed=variant), (x0 + 56, yy + 14))
    d = ImageDraw.Draw(img)
    ay = yy + 14 + 470 + 34
    # actions RTL from the right: like (purple), comment, repost … bookmark at left
    icon(d, "heart", x1 - 84, ay, 48, pal["accent"], 5)
    text_r(d, x1 - 122, ay - 20, "١٢٨", font(AR_S, 32), pal["muted"])
    icon(d, "comment", x1 - 252, ay, 46, pal["muted"], 4)
    text_r(d, x1 - 290, ay - 20, "٢٤", font(AR_S, 32), pal["muted"])
    icon(d, "repost", x1 - 420, ay, 46, pal["muted"], 4)
    text_r(d, x1 - 458, ay - 20, "٩", font(AR_S, 32), pal["muted"])
    icon(d, "bookmark", x0 + 80, ay, 44, pal["muted"], 4)
    # Nova floating button, low above the tab bar (home only)
    ny = y1 - 148 - 86
    d.ellipse([x0 + 44, ny - 44, x0 + 132, ny + 44], fill=pal["primary"])
    icon(d, "sparkle", x0 + 88, ny, 48, (255, 255, 255), 4)


def chat_screen(img, pal):
    d = ui_bg(img, pal)
    x0, y0, x1, y1 = PHONE
    icon(d, "back", x1 - 62, y0 + 118, 42, pal["text"], 4)
    avatar(img, x1 - 142, y0 + 118, 34, "ل", *AV[3])
    d = ImageDraw.Draw(img)
    text_r(d, x1 - 196, y0 + 88, "ليلى حسن", font(AR_B, 38), pal["text"])
    text_r(d, x1 - 196, y0 + 140, "متصلة الآن", font(AR_R, 28), pal["muted"])
    icon(d, "dots", x0 + 62, y0 + 118, 44, pal["muted"], 4)
    d.line([(x0 + 40, y0 + 190), (x1 - 40, y0 + 190)], fill=pal["divider"], width=2)
    text_c(d, W / 2, y0 + 214, "اليوم", font(AR_R, 27), pal["faint"])

    def bubble(y, s, mine, time, seen=False):
        f = font(AR_R, 36)
        lines = wrap(d, s, f, 520)
        bw = max(tw(d, ln, f) for ln in lines) + 56
        bh = len(lines) * 54 + 82
        bx1 = x0 + 56 + bw if mine else x1 - 56
        bx0 = x0 + 56 if mine else x1 - 56 - bw
        fill = pal["primary"] if mine else pal["surface2"]
        d.rounded_rectangle([bx0, y, bx1, y + bh], 30, fill=fill)
        yy = y + 18
        for ln in lines:
            text_r(d, bx1 - 28, yy, ln, f, (255, 255, 255) if mine else pal["text"])
            yy += 54
        tc = pal["pale"] if mine else pal["faint"]
        text_r(d, bx1 - 28, y + bh - 46, time, font(AR_R, 24), tc)
        if mine:
            icon(d, "check2", bx0 + 44, y + bh - 32, 34,
                 pal["sky"] if seen else pal["pale"], 4)
        return y + bh + 30

    y = y0 + 282
    y = bubble(y, "أهلًا! شفت منشورك النهارده، عجبني أوي", False, "٧:٤٢ م")
    y = bubble(y, "شكرًا يا ليلى، ده من ذوقك. كنت بصوّر وقت الغروب", True, "٧:٤٣ م", seen=True)
    # voice message bubble (mine, left)
    d.rounded_rectangle([x0 + 56, y, x0 + 56 + 470, y + 104], 30, fill=pal["primary"])
    d.ellipse([x0 + 84, y + 24, x0 + 140, y + 80], fill=(255, 255, 255))
    icon(d, "play", x0 + 114, y + 52, 34, pal["primary"], 4)
    for i in range(18):
        bx = x0 + 168 + i * 15
        bh = 14 + int(26 * abs(math.sin(i * 1.15)))
        d.rounded_rectangle([bx, y + 52 - bh / 2, bx + 7, y + 52 + bh / 2], 4,
                            fill=(255, 255, 255) if i < 11 else pal["pale"])
    text_r(d, x0 + 500, y + 50, "٠:٢٤", font(AR_R, 24), pal["pale"])
    y += 104 + 34
    y = bubble(y, "الصوت واضح جدًا. هتبعتيلي الصورة الأصلية؟", False, "٧:٤٥ م")
    y = bubble(y, "أكيد، ثواني وأبعتها لك دلوقتي", True, "٧:٤٥ م", seen=True)
    # typing indicator (theirs, right)
    d.rounded_rectangle([x1 - 56 - 150, y, x1 - 56, y + 78], 30, fill=pal["surface2"])
    for i in range(3):
        cx = x1 - 96 - i * 38
        d.ellipse([cx - 9, y + 30, cx + 9, y + 48], fill=pal["muted"])
    text_r(d, x1 - 224, y + 18, "يكتب الآن", font(AR_R, 28), pal["faint"])
    # composer — no box around the text field, just the caret (app rule)
    cy = y1 - 148 - 92
    d.line([(x0 + 40, cy - 26), (x1 - 40, cy - 26)], fill=pal["divider"], width=2)
    icon(d, "camera", x1 - 76, cy + 22, 46, pal["muted"], 4)
    d.line([(x1 - 140, cy - 2), (x1 - 140, cy + 46)], fill=pal["accent"], width=4)
    text_r(d, x1 - 162, cy, "اكتب رسالة", font(AR_R, 34), pal["faint"])
    d.ellipse([x0 + 44, cy - 24, x0 + 136, cy + 68], fill=pal["primary"])
    icon(d, "mic", x0 + 90, cy + 22, 46, (255, 255, 255), 4)


def discover_screen(img, pal):
    d = ui_bg(img, pal)
    x0, y0, x1, y1 = PHONE
    text_r(d, x1 - 56, y0 + 92, "البحث", font(AR_B, 48), pal["text"])
    # search field
    d.rounded_rectangle([x0 + 56, y0 + 182, x1 - 56, y0 + 272], 45, fill=pal["surface"])
    icon(d, "search", x1 - 112, y0 + 227, 42, pal["muted"], 4)
    text_r(d, x1 - 156, y0 + 202, "ابحث عن ناس أو اهتمامات", font(AR_R, 33), pal["faint"])
    text_r(d, x1 - 56, y0 + 316, "اهتمامات رائجة", font(AR_B, 36), pal["text"])
    interests = ["تصوير", "كتب", "موسيقى", "كرة قدم", "رسم", "تقنية"]
    cx, cy = x1 - 56, y0 + 386
    for it in interests:
        f = font(AR_S, 32)
        w = tw(d, it, f) + 56
        if cx - w < x0 + 56:
            cx, cy = x1 - 56, cy + 92
        d.rounded_rectangle([cx - w, cy, cx, cy + 70], 35, fill=pal["surface"])
        text_c(d, cx - w / 2, cy + 12, it, f, pal["text"])
        cx -= w + 24
    py = cy + 140
    text_r(d, x1 - 56, py, "ناس ممكن تعرفهم", font(AR_B, 36), pal["text"])
    people = [("يوسف سامي", "مصوّر هاوٍ من القاهرة", "ي", True),
              ("مريم خالد", "بحب الكتب والرسم", "م", False),
              ("كريم عادل", "مهتم بالتقنية والموسيقى", "ك", False),
              ("هنا وليد", "طالبة فنون جميلة", "ه", True)]
    py += 84
    for i, (nm, bio, lt, following) in enumerate(people):
        avatar(img, x1 - 100, py + 46, 44, lt, *AV[(i + 2) % len(AV)])
        d = ImageDraw.Draw(img)
        text_r(d, x1 - 168, py + 6, nm, font(AR_B, 37), pal["text"])
        text_r(d, x1 - 168, py + 58, bio, font(AR_R, 29), pal["muted"])
        if following:
            text_c(d, x0 + 150, py + 24, "أصدقاء", font(AR_S, 32), pal["muted"])
        else:
            d.rounded_rectangle([x0 + 56, py + 12, x0 + 244, py + 84], 36, fill=pal["primary"])
            text_c(d, x0 + 150, py + 26, "متابعة", font(AR_B, 33), (255, 255, 255))
        py += 150
        if i < len(people) - 1:
            d.line([(x0 + 56, py - 26), (x1 - 56, py - 26)], fill=pal["divider"], width=2)


def profile_screen(img, pal):
    d = ui_bg(img, pal)
    x0, y0, x1, y1 = PHONE
    img.paste(artwork((x1 - x0, 330), seed=1), (x0, y0))
    d = ImageDraw.Draw(img)
    status_bar(d, dict(pal, text=(255, 255, 255)))
    icon(d, "gear", x0 + 66, y0 + 118, 46, (255, 255, 255), 4)
    # circular avatar overlapping the cover
    avatar(img, x1 - 150, y0 + 330, 86, "ن", *AV[1])
    d = ImageDraw.Draw(img)
    d.ellipse([x1 - 244, y0 + 236, x1 - 56, y0 + 424], outline=pal["bg"], width=8)
    text_r(d, x1 - 56, y0 + 448, "نور الهدى", font(AR_B, 46), pal["text"])
    d.text((x0 + 56, y0 + 458), "@nour", font=font(LAT_R, 32), fill=pal["faint"])
    text_r(d, x1 - 56, y0 + 522, "بحب التصوير والهدوء، وبشارك لحظات بسيطة من يومي.",
           font(AR_R, 34), pal["muted"])
    # stats row
    stats = [("٤٨", "منشور"), ("١٫٢ ألف", "متابِع"), ("٣١٠", "أتابعهم")]
    slot = (x1 - x0 - 112) / 3
    for i, (num, label) in enumerate(stats):
        cx = x1 - 56 - slot * (i + 0.5)
        text_c(d, cx, y0 + 606, num, font(AR_B, 42), pal["text"])
        text_c(d, cx, y0 + 662, label, font(AR_R, 29), pal["muted"])
    d.rounded_rectangle([x0 + 56, y0 + 740, x1 - 56, y0 + 824], 42, fill=pal["surface"])
    text_c(d, W / 2, y0 + 758, "تعديل الملف", font(AR_B, 35), pal["text"])
    # profile tabs: posts / saved
    ty = y0 + 884
    for i, label in enumerate(["المنشورات", "المحفوظة"]):
        cx = x1 - 56 - (x1 - x0 - 112) / 4 - i * (x1 - x0 - 112) / 2
        text_c(d, cx, ty, label, font(AR_B if i == 0 else AR_R, 35),
               pal["accent"] if i == 0 else pal["muted"])
    d.rounded_rectangle([x1 - 56 - (x1 - x0 - 112) / 2 + 60, ty + 62,
                         x1 - 116, ty + 68], 3, fill=pal["accent"])
    d.line([(x0 + 56, ty + 66), (x1 - 56, ty + 66)], fill=pal["divider"], width=2)
    # photo grid — sharp corners, whole images
    gy = ty + 96
    cell = (x1 - x0 - 112 - 16) / 3
    for r in range(2):
        for c in range(3):
            gx = int(x1 - 56 - cell * (c + 1) - 8 * c)
            img.paste(artwork((int(cell), int(cell * 1.18)), seed=r * 3 + c + 1),
                      (gx, int(gy + r * (cell * 1.18 + 8))))


def nova_screen(img, pal):
    d = ui_bg(img, pal)
    x0, y0, x1, y1 = PHONE
    icon(d, "back", x1 - 62, y0 + 118, 42, pal["text"], 4)
    d.ellipse([x1 - 196, y0 + 78, x1 - 116, y0 + 158], fill=pal["primary"])
    icon(d, "sparkle", x1 - 156, y0 + 118, 46, (255, 255, 255), 4)
    d.text((x1 - 430, y0 + 88), "Nova AI", font=font(LAT_B, 42), fill=pal["text"])
    text_r(d, x1 - 224, y0 + 146, "متصل الآن", font(AR_R, 28), pal["muted"])
    icon(d, "dots", x0 + 62, y0 + 118, 44, pal["muted"], 4)
    d.line([(x0 + 40, y0 + 196), (x1 - 40, y0 + 196)], fill=pal["divider"], width=2)

    def bubble(y, s, mine):
        f = font(AR_R, 36)
        lines = wrap(d, s, f, 540)
        bw = max(tw(d, ln, f) for ln in lines) + 56
        bh = len(lines) * 54 + 44
        bx1 = x0 + 56 + bw if mine else x1 - 56
        bx0 = x0 + 56 if mine else x1 - 56 - bw
        d.rounded_rectangle([bx0, y, bx1, y + bh], 30,
                            fill=pal["primary"] if mine else pal["surface2"])
        yy = y + 20
        for ln in lines:
            text_r(d, bx1 - 28, yy, ln, f, (255, 255, 255) if mine else pal["text"])
            yy += 54
        return y + bh + 34

    y = y0 + 250
    y = bubble(y, "أهلًا بيك. اسألني عن أي حاجة، أو خليني أساعدك تستخدم التطبيق.", False)
    y = bubble(y, "إزاي أعمل قصة تظهر لأصدقائي بس؟", True)
    y = bubble(y, "من الرئيسية دوس على «قصتك»، اختار الصورة، وبعدين حدّد مين يشوفها: "
                  "الكل أو أصدقائك بس. القصة بتختفي لوحدها بعد ٢٤ ساعة.", False)
    y = bubble(y, "تمام، شكرًا!", True)
    # suggestion chips
    sugg = ["لخّص لي الكلام ده", "اكتب لي منشور", "أفكار لصور"]
    cx = x1 - 56
    for s in sugg:
        f = font(AR_S, 31)
        w = tw(d, s, f) + 52
        d.rounded_rectangle([cx - w, y + 6, cx, y + 76], 35, fill=pal["surface"])
        text_c(d, cx - w / 2, y + 18, s, f, pal["text"])
        cx -= w + 22
    # composer
    cy = y1 - 148 - 92
    d.line([(x0 + 40, cy - 26), (x1 - 40, cy - 26)], fill=pal["divider"], width=2)
    icon(d, "camera", x1 - 76, cy + 22, 46, pal["muted"], 4)
    d.line([(x1 - 140, cy - 2), (x1 - 140, cy + 46)], fill=pal["accent"], width=4)
    text_r(d, x1 - 162, cy, "اسأل المساعد الذكي", font(AR_R, 34), pal["faint"])
    d.ellipse([x0 + 44, cy - 24, x0 + 136, cy + 68], fill=pal["primary"])
    icon(d, "mic", x0 + 90, cy + 22, 46, (255, 255, 255), 4)


def feature_graphic():
    w, h = 1024, 500
    img = vgrad((w, h), (22, 12, 48), (11, 11, 18))
    glow = Image.new("RGB", (w, h), (0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([560, -260, 1160, 320], fill=(76, 32, 150))
    gd.ellipse([-240, 220, 380, 720], fill=(46, 18, 96))
    img = Image.blend(img, glow.filter(ImageFilter.GaussianBlur(90)), 0.75)
    d = ImageDraw.Draw(img)
    # mini phone on the left with a simplified home UI
    px0, py0, px1, py1 = 72, 44, 330, 456
    d.rounded_rectangle([px0 - 3, py0 - 3, px1 + 3, py1 + 3], 36,
                        outline=(124, 58, 237), width=3)
    d.rounded_rectangle([px0, py0, px1, py1], 34, fill=DARK["bg"])
    text_c(d, (px0 + px1) / 2, py0 + 26, "D A R K L I N K", font(LAT_B, 19),
           DARK["text"], rtl=False)
    for i in range(4):
        cx = px1 - 40 - i * 60
        avatar(img, cx, py0 + 104, 21, "نعليم"[i], *AV[i], ring=DARK["accent"], ring_w=3)
    d = ImageDraw.Draw(img)
    img.paste(artwork((px1 - px0 - 36, 150), seed=0), (px0 + 18, py0 + 152))
    d = ImageDraw.Draw(img)
    icon(d, "heart", px1 - 42, py0 + 332, 30, DARK["accent"], 4)
    icon(d, "comment", px1 - 96, py0 + 332, 28, DARK["muted"], 3)
    icon(d, "bookmark", px0 + 42, py0 + 332, 27, DARK["muted"], 3)
    d.rectangle([px0, py1 - 56, px1, py1], fill=DARK["tab"])
    for i, ic in enumerate(["home", "plane", "search", "person"]):
        cx = px1 - (px1 - px0) / 8 - i * (px1 - px0) / 4
        if i == 0:
            d.rounded_rectangle([cx - 27, py1 - 50, cx + 27, py1 - 6], 16,
                                fill=DARK["tab_active_bg"])
        icon(d, ic, cx, py1 - 28, 27, DARK["accent"] if i == 0 else DARK["faint"], 3)
    # logo + words on the right (RTL)
    logo = Image.open(LOGO).convert("RGB").resize((104, 104))
    paste_rounded(img, logo, (w - 72 - 104, 66), 26)
    d = ImageDraw.Draw(img)
    d.text((w - 72 - 104 - 24 - tw(d, "DARKLINK", font(LAT_B, 64), rtl=False), 82),
           "DARKLINK", font=font(LAT_B, 64), fill=(244, 242, 255))
    text_r(d, w - 72, 206, "تواصل بهدوء، على طريقتك", font(AR_B, 52), (244, 242, 255))
    text_r(d, w - 72, 282, "منشورات وقصص ومحادثات خاصة", font(AR_R, 33), (196, 181, 253))
    text_r(d, w - 72, 330, "ومساعد ذكاء اصطناعي بيتكلم عربي", font(AR_R, 33), (196, 181, 253))
    chips = ["الرئيسية", "المحادثات", "البحث", "البروفايل"]
    cx = w - 72
    for ch in chips:
        f = font(AR_S, 26)
        cw = tw(d, ch, f) + 36
        d.rounded_rectangle([cx - cw, 396, cx, 452], 28, fill=(34, 24, 64))
        text_c(d, cx - cw / 2, 406, ch, f, (221, 214, 254))
        cx -= cw + 14
    out = os.path.join(HERE, "feature-graphic.png")
    img.save(out, "PNG")
    print("saved", out, img.size)


def main():
    os.makedirs(os.path.join(HERE, "screenshots"), exist_ok=True)
    shots = [
        ("01-home-dark.png", "مكانك الهادي على النت",
         "منشورات وقصص وناس قريبة من اهتماماتك", DARK, 0,
         lambda im: home_screen(im, DARK, 0)),
        ("02-chat-dark.png", "كلامك بينك وبين اللي بتكلمهم",
         "رسايل نصية وصوتية وصور، بعلامات وصول وقراءة واضحة", DARK, 1,
         lambda im: chat_screen(im, DARK)),
        ("03-discover-dark.png", "اكتشف ناس على ذوقك",
         "ابحث بالاسم أو بالاهتمامات وتابع اللي شبهك", DARK, 2,
         lambda im: discover_screen(im, DARK)),
        ("04-profile-light.png", "بروفايلك على طريقتك",
         "منشوراتك والمحفوظة في مكان واحد", LIGHT, 3,
         lambda im: profile_screen(im, LIGHT)),
        ("05-nova-dark.png", "مساعدك الذكي معاك دايمًا",
         "اسأل بالعربي أو الإنجليزي، صوتًا أو كتابة أو صورة", DARK, 0,
         lambda im: nova_screen(im, DARK)),
        ("06-home-light.png", "ليل هادي وفاتح هادي",
         "وضعان بنفس الهدوء، اختار اللي يريح عينك", LIGHT, 0,
         lambda im: home_screen(im, LIGHT, 1)),
    ]
    for name, head, sub, pal, tab, draw_fn in shots:
        img = frame(head, sub)
        draw_fn(img)
        # caption text is above the phone card; redraw after UI for safety
        d = ImageDraw.Draw(img)
        text_c(d, W / 2, 74, head, font(AR_B, 74), (244, 242, 255))
        text_c(d, W / 2, 188, sub, font(AR_R, 40), (196, 181, 253))
        finish(img, pal, tab, name)
    feature_graphic()
    icon_img = Image.open(ICON).convert("RGB").resize((512, 512))
    icon_img.save(os.path.join(HERE, "icon-512.png"), "PNG")
    print("saved icon-512.png (512, 512)")


if __name__ == "__main__":
    main()
