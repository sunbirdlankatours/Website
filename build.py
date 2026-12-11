#!/usr/bin/env python3
"""Builds the Sunbird Lanka Tours website from the files in content/ and static/.

    python build.py

The finished site is written to the _site folder. GitHub runs this automatically
every time you save a change (see .github/workflows/publish.yml), so you normally
never need to run it yourself. Needs only Python 3.8+. With the Pillow package
(pip install pillow, see requirements.txt) photos also get smaller WebP copies.
"""
import datetime
import hashlib
import heapq
import html
import json
import math
import os
import re
import shutil
import sys
from urllib.parse import quote

import business_profile

ROOT = os.path.dirname(os.path.abspath(__file__))
CONTENT = os.path.join(ROOT, "content")
STATIC = os.path.join(ROOT, "static")
OUT = os.path.join(ROOT, "_site")

esc = lambda s: html.escape(str(s or ""), quote=True)  # noqa: E731

# The inquiry box is a Cloudflare Worker (worker/ in this folder) that keeps trip letters and forms,
# and the team's sign-ins, for the admin panel. Its address is inquiry_api in settings.txt; letters and
# forms go there as well as by email. INQUIRY_API=<address> overrides it (for testing), INQUIRY_API=off
# switches it off.
def inquiry_api(s):
    v = (os.environ.get("INQUIRY_API") or s.get("inquiry_api", "")).strip()
    return "" if v.lower() in ("off", "no", "0") else v.rstrip("/")


# A fingerprint of the admin panel's own files (static/admin/). It goes in admin/config.json: a panel that has been
# open for a while asks for config.json again, and a changed fingerprint means a new version was published, so it
# offers to reload (admin.js → checkVersion). admin.py works it out the same way.
def admin_build():
    h = hashlib.sha1()
    folder = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static", "admin")
    for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        p = os.path.join(folder, name)
        if os.path.isfile(p):
            h.update(name.encode("utf-8") + b"\0")
            with open(p, "rb") as f:
                h.update(f.read())
    return h.hexdigest()[:12]


# =============================================================== reading files
def read_lines(path):
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        return [l.rstrip("\n") for l in f]


def unquote_val(v):
    v = v.strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        v = v[1:-1]
    return v


def read_settings(path):
    out = {}
    for l in read_lines(path):
        if not l.strip() or l.lstrip().startswith("#") or ":" not in l:
            continue
        k, v = l.split(":", 1)
        out[k.strip()] = unquote_val(v)
    return out


def read_rows(path):
    """Pipe-separated rows:  a | b | c"""
    rows = []
    for l in read_lines(path):
        if not l.strip() or l.lstrip().startswith("#"):
            continue
        rows.append([c.strip() for c in l.split("|")])
    return rows


def split_row(s):
    return [c.strip() for c in s.split("|")]


def read_menu(path):
    """content/menu.txt: "Label | link | note | photo" lines; an indented line goes in the sheet of the line above,
    an indented "@tour-categories" or "@regions" line fills that sheet from the site's own data, and an indented
    "button: Label | link" line puts a blue button at the foot of that sheet."""
    items = []
    for l in read_lines(path):
        s = l.strip()
        if not s or s.startswith("#"):
            continue
        if s.startswith("@") and l.startswith(" ") and items:
            items[-1]["children"].append({"auto": s[1:].strip().lower()})
            continue
        if s.lower().startswith("button:") and l.startswith(" ") and items:
            label, link = ([c.strip() for c in s[7:].split("|", 1)] + [""])[:2]
            if label and link:
                items[-1]["button"] = (label, link)
            continue
        if "|" not in l:
            continue
        label, link, note, photo = ([c.strip() for c in l.split("|", 3)] + ["", ""])[:4]
        item = {"label": label, "link": link, "note": note, "photo": photo, "children": []}
        if l.startswith(" ") and items:
            items[-1]["children"].append(item)
        else:
            items.append(item)
    return items


def read_md(path):
    """Markdown file with a --- front matter --- block (simple YAML: key: value and lists)."""
    text = open(path, encoding="utf-8").read().replace("\r\n", "\n")
    meta, body = {}, text
    if text.startswith("---\n"):
        end = text.find("\n---", 4)
        head, body = text[4:end], text[end + 4:].lstrip("\n")
        key = None
        for l in head.split("\n"):
            if not l.strip() or l.lstrip().startswith("#"):
                continue
            m = re.match(r"^\s+-\s+(.*)$", l)
            if m and key:
                if not isinstance(meta.get(key), list):
                    meta[key] = []
                meta[key].append(unquote_val(m.group(1)))
                continue
            if ":" in l:
                k, v = l.split(":", 1)
                key = k.strip()
                v = unquote_val(v)
                meta[key] = int(v) if re.fullmatch(r"-?\d+", v) else (v if v != "" else [])
    return meta, body


# =============================================================== markdown
RX_IMG = re.compile(r'!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)')
RX_LINK = re.compile(r"\[([^\]]+)\]\(([^)\s]+)\)(\{([^}]*)\})?")


def inline(t):
    t = html.escape(t, quote=False)

    def img(m):
        alt, src, title = m.group(1), m.group(2), m.group(3)
        return '<img src="%s" alt="%s" loading="lazy">' % (src, esc(alt or title or ""))

    def link(m):
        text, url, cls = m.group(1), m.group(2), m.group(4)
        attrs = ""
        if cls:
            classes = " ".join(c.lstrip(".") for c in cls.split() if c.startswith("."))
            attrs = ' class="%s"' % classes
        if re.match(r"^https?://", url) and "sunbirdtours.lk" not in url:
            attrs += ' target="_blank" rel="noopener"'
        return '<a href="%s"%s>%s</a>' % (url, attrs, text)

    t = RX_IMG.sub(img, t)
    t = RX_LINK.sub(link, t)
    t = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", t)
    t = re.sub(r"(?<![\*\w])\*(?!\s)(.+?)(?<!\s)\*(?![\*\w])", r"<em>\1</em>", t)
    return t


def gallery(par):
    figs = []
    for m in RX_IMG.finditer(par):
        alt, src, title = m.group(1), m.group(2), m.group(3)
        cap = "<figcaption>%s</figcaption>" % esc(title) if title else ""
        figs.append('<figure><img src="%s" alt="%s" loading="lazy">%s</figure>' % (src, esc(alt or title or ""), cap))
    cls = "gallery n%d" % min(len(figs), 4) + (" captions" if "figcaption" in "".join(figs) else "")
    return '<div class="%s">%s</div>' % (cls, "".join(figs))


def markdown(text, shortcode=None):
    """Small Markdown converter: headings, paragraphs, lists, images, links,
    bold/italic, ::: section blocks, ~ kicker lines and {{shortcodes}}."""
    out, par, lst = [], [], None
    sections = 0

    def flush_par():
        if par:
            p = " ".join(par).strip()
            if p and re.fullmatch(r"(\s*" + RX_IMG.pattern + r"\s*)+", p):
                out.append(gallery(p))
            elif p:
                out.append("<p>%s</p>" % inline(p))
            par.clear()

    def flush_list():
        nonlocal lst
        if lst:
            tag, items = lst
            out.append("<%s>%s</%s>" % (tag, "".join("<li>%s</li>" % inline(i) for i in items), tag))
            lst = None

    for raw in text.split("\n"):
        line = raw.rstrip()
        s = line.strip()
        if not s:
            flush_par(); flush_list(); continue
        m = re.match(r"^:::\s*(.*)$", s)
        if m:
            flush_par(); flush_list()
            if m.group(1):
                sections += 1
                out.append('<section class="band %s"><div class="wrap">' % esc(m.group(1)))
            else:
                out.append("</div></section>")
            continue
        m = re.fullmatch(r"\{\{\s*([\w:-]+)\s*\}\}", s)
        if m and shortcode:
            flush_par(); flush_list()
            out.append(shortcode(m.group(1)))
            continue
        if s.startswith("<") and re.match(r"^</?[a-zA-Z]", s):
            flush_par(); flush_list(); out.append(s); continue
        m = re.match(r"^(#{1,6})\s+(.*?)(?:\s*\{#([\w-]+)\})?$", s)
        if m:
            flush_par(); flush_list()
            n = len(m.group(1))
            hid = ' id="%s"' % m.group(3) if m.group(3) else ""
            out.append("<h%d%s>%s</h%d>" % (n, hid, inline(m.group(2)), n))
            continue
        if s.startswith("~ "):
            flush_par(); flush_list()
            out.append('<p class="kicker">%s</p>' % inline(s[2:]))
            continue
        if s in ("---", "***"):
            flush_par(); flush_list(); out.append("<hr>"); continue
        m = re.match(r"^([-*]|\d+\.)\s+(.*)$", s)
        if m and not s.startswith("**"):
            flush_par()
            tag = "ol" if m.group(1)[0].isdigit() else "ul"
            if lst and lst[0] != tag:
                flush_list()
            if not lst:
                lst = (tag, [])
            lst[1].append(m.group(2))
            continue
        if s.startswith("> "):
            flush_par(); flush_list(); out.append("<blockquote><p>%s</p></blockquote>" % inline(s[2:])); continue
        flush_list()
        par.append(s)
    flush_par(); flush_list()
    body = "\n".join(out)
    return body, sections


def wrap_band(body, sections):
    return body if sections else '<section class="band"><div class="wrap">%s</div></section>' % body


REGION_ORDER = ["Cultural Triangle", "Hill country", "South & west coast", "Wildlife parks", "North & east"]
# "More …" heading over the other places in the same region, on a destination page
MORE_IN = {"Cultural Triangle": "More in the Cultural Triangle", "Hill country": "More in the hill country",
           "South & west coast": "More along the coast", "Wildlife parks": "More wildlife parks",
           "North & east": "More in the north and east"}


def is_theme(p):
    """A destinations file that is a theme page ("theme: yes"), see Site and Builder.build_themes."""
    return str(p.get("theme", "")).strip().lower() in ("yes", "true", "1")


def is_draft(t):
    """A tour marked "draft: true": a first draft the team hasn't written yet (see Site: never on the live site)."""
    return str(t.get("draft", "")).strip().lower() in ("true", "yes", "1")


# the live build (GitHub Actions), and the label on a draft: on this computer a draft is simply there, with the label;
# on the live site only its hidden preview is, and the label says so
LIVE = bool(os.environ.get("GITHUB_ACTIONS"))
DRAFT_PILL = '<p class="th-draft">%s</p>' % ("Preview · not on the website yet" if LIVE else "Draft · only on this computer")


def tour_days(t):
    """A tour's length in days, from its duration ("10 days", "1 day"); 0 when it has none."""
    m = re.search(r"\d+", str(t.get("duration", "")))
    return int(m.group(0)) if m else 0


def thin_run(pts, tol):
    """Drop the points of a run [(x, value)] that a straight line would put back within tol (Ramer–Douglas–Peucker)."""
    if len(pts) < 3:
        return pts
    (x0, w0), (x1, w1) = pts[0], pts[-1]
    far, k = 0, 0
    for j in range(1, len(pts) - 1):
        x, w = pts[j]
        off = abs(w - (w0 + (w1 - w0) * (x - x0) / ((x1 - x0) or 1)))
        if off > far:
            far, k = off, j
    if far <= tol:
        return [pts[0], pts[-1]]
    return thin_run(pts[:k + 1], tol)[:-1] + thin_run(pts[k:], tol)


def month_runs(code, ch="G"):
    """The months marked `ch` in a 12-letter season code as short ranges: "Jan – Mar", "Dec – Apr", "All year"."""
    if not code or ch not in code:
        return ""
    if code == ch * 12:
        return "All year"
    runs = []
    for i in range(12):
        if code[i] == ch and code[i - 1] != ch:
            j = i
            while code[(j + 1) % 12] == ch:
                j = (j + 1) % 12
            runs.append(MONTHS[i][:3] if i == j else "%s – %s" % (MONTHS[i][:3], MONTHS[j][:3]))
    return ", ".join(runs)


def tour_themes(t):
    """The category file names a tour lists under "themes:" (a list, or one comma-separated line)."""
    v = t.get("themes") or []
    return [s.strip() for s in (v.split(",") if isinstance(v, str) else v) if s.strip()]


def tour_stops(t):
    """The places a tour stops at, in order and once each, from its day headings
    ("### Day 2 · Colombo → Anuradhapura · The sacred city"). Day tours have none."""
    stops = []
    for h in re.findall(r"^###\s+(.*)$", t.get("body", ""), flags=re.M):
        parts = h.split(" · ")
        if len(parts) > 2:
            for p in parts[1].split("→"):
                p = p.strip()
                if p and p not in stops:
                    stops.append(p)
    return stops


# the language list under the globe: settings.txt "languages:" codes, each in its own words and in English
LANG_NAMES = {
    "en": ("English", "English"), "fr": ("Français", "French"), "de": ("Deutsch", "German"), "it": ("Italiano", "Italian"),
    "es": ("Español", "Spanish"), "nl": ("Nederlands", "Dutch"), "pt": ("Português", "Portuguese"), "ru": ("Русский", "Russian"),
    "ar": ("العربية", "Arabic"), "zh-CN": ("简体中文", "Chinese"), "zh-TW": ("繁體中文", "Chinese (traditional)"),
    "ja": ("日本語", "Japanese"), "ko": ("한국어", "Korean"), "hi": ("हिन्दी", "Hindi"), "pl": ("Polski", "Polish"),
    "sv": ("Svenska", "Swedish"), "da": ("Dansk", "Danish"), "no": ("Norsk", "Norwegian"), "fi": ("Suomi", "Finnish"),
    "cs": ("Čeština", "Czech"), "he": ("עברית", "Hebrew"), "tr": ("Türkçe", "Turkish"), "uk": ("Українська", "Ukrainian"),
}

# =============================================================== weather (monsoon dial, month question)
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December"]

# Where places are (latitude, longitude), for the route maps on tour pages: the stops tours make that have no
# destination page (places with one take their "map:" from there), and the towns and junctions the main roads
# run through. A new stop with no point here or there is left off the map (build.py prints a warning).
MAP_POINTS = {
    "colombo": (6.9271, 79.8612), "chilaw": (7.5758, 79.7953), "puttalam": (8.0362, 79.8283),
    "norochcholai": (8.12, 79.74), "kalpitiya": (8.2295, 79.7590), "nochchiyagama": (8.2667, 80.2083),
    "ambepussa": (7.25, 80.17), "kegalle": (7.2513, 80.3464), "kurunegala": (7.4863, 80.3647),
    "matale": (7.4675, 80.6234), "kekirawa": (8.0378, 80.5980), "habarana": (8.0360, 80.7490),
    "minneriya": (8.03, 80.86), "welikanda": (7.95, 81.22), "pasikudah": (7.9283, 81.5610),
    "batticaloa": (7.7170, 81.7000), "kalmunai": (7.4167, 81.8167), "akkaraipattu": (7.2167, 81.8500),
    "pottuvil": (6.8763, 81.8316), "kantale": (8.3672, 81.0034), "trincomalee": (8.5874, 81.2152),
    "mihintale": (8.3511, 80.5022), "horowpathana": (8.55, 80.87), "medawachchiya": (8.5390, 80.4944),
    "vavuniya": (8.7514, 80.4971), "kilinochchi": (9.3803, 80.3770), "elephant pass": (9.56, 80.41),
    "velanai": (9.635, 79.905), "kurikadduwan": (9.615, 79.805), "nagadeepa": (9.6130, 79.7740),
    "delft": (9.5170, 79.6930), "kinniya": (8.49, 81.19), "mutur": (8.4550, 81.2650), "verugal": (8.25, 81.42),
    "gampola": (7.1643, 80.5696), "ramboda": (7.06, 80.69), "nawalapitiya": (7.05, 80.5333),
    "avissawella": (6.9553, 80.2040), "talawakele": (6.9370, 80.6580), "dalhousie": (6.83, 80.48),
    "adam's peak": (6.8096, 80.4994), "ambewela": (6.88, 80.80), "pattipola": (6.855, 80.83),
    "horton plains": (6.8023, 80.8050), "ohiya": (6.82, 80.84), "welimada": (6.9040, 80.9130),
    "bandarawela": (6.8290, 80.9880), "badulla": (6.9934, 81.0550), "belihuloya": (6.718, 80.770),
    "balangoda": (6.6524, 80.6982), "pelmadulla": (6.62, 80.54), "ratnapura": (6.7056, 80.3847),
    "wellawaya": (6.7370, 81.1030), "monaragala": (6.8728, 81.3507), "siyambalanduwa": (6.909, 81.547),
    "thanamalvila": (6.44, 81.13), "udawalawe": (6.45, 80.89), "embilipitiya": (6.3439, 80.8496),
    "tissamaharama": (6.2788, 81.2870), "palatupana": (6.28, 81.40), "bundala": (6.20, 81.22),
    "hambantota": (6.1241, 81.1185), "ambalantota": (6.12, 81.02), "kalametiya": (6.0833, 80.9333),
    "tangalle": (6.0240, 80.7970), "dikwella": (5.97, 80.69), "matara": (5.9485, 80.5353),
    "unawatuna": (6.0100, 80.2490), "hikkaduwa": (6.1395, 80.1063), "ambalangoda": (6.2355, 80.0538),
    "kalutara": (6.5854, 79.9607), "kalawana": (6.53, 80.40), "sinharaja": (6.41, 80.47),
    "deniyaya": (6.3436, 80.5600), "akuressa": (6.0960, 80.4770),
}
# The main roads, each as the towns it runs through in order. A tour's line follows these from stop to stop (the
# shortest way along them), so it goes round the coast and up through the hills the way you'd really drive.
ROADS = [
    "colombo > negombo > chilaw > puttalam > norochcholai > kalpitiya",
    "puttalam > nochchiyagama > anuradhapura", "nochchiyagama > wilpattu",
    "colombo > ambepussa > kegalle > kandy", "ambepussa > kurunegala > dambulla", "negombo > kurunegala",
    "kurunegala > anuradhapura", "kandy > kurunegala",
    "kandy > matale > dambulla > kekirawa > anuradhapura", "dambulla > sigiriya > habarana",
    "dambulla > habarana > minneriya > polonnaruwa > welikanda > pasikudah > batticaloa > kalmunai > akkaraipattu"
    " > pottuvil > arugam bay",
    "habarana > kantale > trincomalee", "anuradhapura > mihintale > horowpathana > trincomalee",
    "anuradhapura > medawachchiya > vavuniya > kilinochchi > elephant pass > jaffna > velanai > kurikadduwan > nagadeepa",
    "kurikadduwan > delft", "trincomalee > kinniya > mutur > verugal > pasikudah",
    "kandy > gampola > ramboda > nuwara eliya", "gampola > nawalapitiya > hatton",
    "colombo > avissawella > kitulgala > hatton > talawakele > nuwara eliya", "hatton > dalhousie > adam's peak",
    "nuwara eliya > ambewela > pattipola > horton plains > ohiya > haputale",
    "nuwara eliya > welimada > bandarawela > ella > badulla",
    "bandarawela > haputale > belihuloya > balangoda > pelmadulla > ratnapura > avissawella",
    "ella > wellawaya > monaragala > siyambalanduwa > pottuvil",
    "wellawaya > thanamalvila > udawalawe > embilipitiya > pelmadulla",
    "wellawaya > tissamaharama > palatupana > yala",
    "tissamaharama > bundala > hambantota > ambalantota > kalametiya > tangalle > dikwella > matara > mirissa"
    " > weligama > unawatuna > galle > hikkaduwa > ambalangoda > bentota > kalutara > colombo",
    "ambalantota > embilipitiya", "ratnapura > kalawana > sinharaja > deniyaya > akuressa > matara",
]
# Where the hills are, for the shading on the island: soft bumps (latitude, longitude, spread in degrees, height)
# - the central highlands, then single peaks and ridges
HILLS = [(6.95, 80.72, .26, .5), (7.00, 80.77, .07, .55), (6.80, 80.80, .06, .45), (6.81, 80.50, .05, .5),
         (7.42, 80.80, .07, .5), (6.92, 81.10, .06, .4), (6.77, 80.95, .05, .35), (6.45, 80.62, .09, .3),
         (8.12, 80.65, .025, .3), (7.27, 80.62, .05, .2)]
# the route map's frame, in the island map's units (the island is 563.5 × 1000): room around it for the names
TMAP_VB = (-95, -20, 718.5, 1040)
# the destinations map (write_ridge_map): how far the level lines rise over the highest hills (map units), and
# the land's colours - the dry zone, the wet south-west, the tea slopes and the high forest
RIDGE_LIFT = 62
LAND_DRY, LAND_WET, LAND_TEA, LAND_HIGH = "#d2a24c", "#7cb36f", "#3d8a55", "#174f36"


def and_list(items):
    """["a", "b", "c"] -> "a, b and c"."""
    items = list(items)
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1] if items else ""


def parse_months(text, where=""):
    """'Dec-Apr, Jul' -> {11, 0, 1, 2, 3, 6}: month numbers, January = 0. A range may run past December."""
    short = [m[:3].lower() for m in MONTHS]
    out = set()
    for part in str(text or "").replace("–", "-").split(","):
        part = part.strip()
        if not part:
            continue
        ends = [e.strip()[:3].lower() for e in part.split("-", 1)]
        if any(e not in short for e in ends):
            print("Warning: %s has a month I can't read: %s" % (where, part))
            continue
        m, last = short.index(ends[0]), short.index(ends[-1])
        out.add(m)
        while m != last:
            m = (m + 1) % 12
            out.add(m)
    return out


def season_code(best, mixed, where=""):
    """12 letters, January first: G = best time, M = mixed weather, R = rainy / off-season."""
    b, m = parse_months(best, where), parse_months(mixed, where)
    return "".join("G" if i in b else "M" if i in m else "R" for i in range(12))


# Sunny, mixed or rainy from real rain: content/data/weather-thirds.json (made by tools/weather_data.py from 20 years
# of CHIRPS rain records), mm of rain a day on average in each third of every month (early: days 1-10, mid: 11-20,
# late: 21 to the end) at a point in each district and at our destinations. Under SUNNY_MM a day (about 150 mm in a
# month: mostly short afternoon showers) is sunny, RAINY_MM or more (about 270 mm in a month, monsoon rain) is the
# rainy season, and mixed is in between. A whole month goes by its average the same way. (5 and 9 were picked by
# laying the records over the seasons the team knows: they keep those and add what the records show inside them.)
SUNNY_MM, RAINY_MM = 5.0, 9.0


def rain_codes(mm):
    """36 figures of rain (mm a day; January early, mid, late, then February ...) -> (12 letters for the months,
    36 letters for the thirds), G sunny, M mixed, R rainy."""
    letter = lambda x: "G" if x < SUNNY_MM else "R" if x >= RAINY_MM else "M"
    return "".join(letter(sum(mm[m * 3:m * 3 + 3]) / 3) for m in range(12)), "".join(letter(x) for x in mm)


def median(xs):
    xs = sorted(xs)
    return (xs[(len(xs) - 1) // 2] + xs[len(xs) // 2]) / 2


def route_code(codes):
    """The weather along a route from its stops' letters (all for the same month or third): G when it's mostly
    sunny, R when it's mostly rainy, M otherwise (site.js tourWx works it out the same way)."""
    sc = sum(2 if c == "G" else 1 if c == "M" else 0 for c in codes) / len(codes)
    return "G" if sc >= 1.5 else "M" if sc >= 0.9 else "R"


def read_rain(path):
    """The rain file (see SUNNY_MM): each district's point {district: {"at": place, "point": [lat, lon], "rain": [36
    figures]}}, our destinations' own points {name: {"point", "rain"}}, and its credit line; None, {}, "" without it."""
    if not os.path.exists(path):
        return None, {}, ""
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    ok = lambda rows: {k: v for k, v in (rows or {}).items() if len(v.get("rain") or []) == 36 and len(v.get("point") or []) == 2}
    return ok(data.get("districts")), ok(data.get("places")), data.get("credit", "")


# =============================================================== site data
class Site:
    def __init__(self):
        self.s = read_settings(os.path.join(CONTENT, "settings.txt"))
        self.menu = read_menu(os.path.join(CONTENT, "menu.txt"))
        self.tours = self.load_dir("tours")
        # draft tours ("draft: true") are built on this computer, with a Draft label, so the team can read them. The
        # live build (GitHub Actions) keeps them out of the site: each is only a hidden preview at /preview/<its
        # address> (not linked from anywhere, not in the sitemap, not for Google), which the admin panel's Preview
        # button opens. "Publish" in the admin panel sets "draft: false" and the tour joins the site.
        self.draft_tours, self.draft_pages = [], []
        if LIVE:
            self.draft_tours = [t for t in self.tours if is_draft(t)]
            self.tours = [t for t in self.tours if not is_draft(t)]
        # destinations (content/destinations): the places, and the sights inside them. A file with "in: <a place's
        # file name>" is a sight (Nine Arches Bridge, "in: ella"): a page of its own under its place's, but not one
        # of the places on the map and in the lists (see the sights below). A draft ("draft: true") is kept off the
        # live site like a tour: only its hidden preview is there.
        found = self.load_dir("destinations")
        # a theme page ("theme: yes": Waterfalls, Ramayana places) gathers places from all over the island; it is
        # neither a destination on the map nor a sight inside one (Builder.build_themes)
        self.themes = [p for p in found if is_theme(p)]
        self.places = [p for p in found if not str(p.get("in", "")).strip() and not is_theme(p)]
        self.sights = [p for p in found if str(p.get("in", "")).strip() and not is_theme(p)]
        self.draft_places = []
        if LIVE:
            self.draft_places = [p for p in self.places if is_draft(p)]
            self.places = [p for p in self.places if not is_draft(p)]
        self.posts = sorted(self.load_dir("posts"), key=lambda p: p["date"], reverse=True)
        self.pages = self.load_dir("pages")
        # a page marked "draft: true" (like Kurutu gee while it's being made): the same, a hidden preview when live
        if LIVE:
            self.draft_pages = [p for p in self.pages if is_draft(p)]
            self.pages = [p for p in self.pages if not is_draft(p)]
            for p in self.draft_pages:
                p["url"] = "/preview" + p["url"]
        # Kurutu gee: the lines our guests scratched into the wall (content/kurutu-gee.txt). While it has none, a
        # copy of the site on this computer shows the made-up sample lines in sketches/kurutu-gee/ instead, so the
        # wall can be designed; they are never on the live site.
        self.kurutu = read_rows(os.path.join(CONTENT, "kurutu-gee.txt"))
        self.kurutu_sample = False
        sample = os.path.join(ROOT, "sketches", "kurutu-gee", "sample-lines.txt")
        if not self.kurutu and not LIVE and os.path.exists(sample):
            self.kurutu, self.kurutu_sample = read_rows(sample), True
        # special days on the island (content/special-days.txt): the Poya full moons, the New Year and so on, for the
        # traveller's own dates on a tour's itinerary (day_by_day)
        self.special_days = []
        for r in read_rows(os.path.join(CONTENT, "special-days.txt")):
            day, name, note = (r + ["", "", ""])[:3]
            if not re.match(r"^\d{4}-\d\d-\d\d$", day) or not name:
                print("Warning: special-days.txt has a line it can't read: %s" % " | ".join(r))
                continue
            self.special_days.append([day, name, note])
        self.testimonials = read_rows(os.path.join(CONTENT, "testimonials.txt"))
        self.partners = read_rows(os.path.join(CONTENT, "partners.txt"))
        self.representatives = read_rows(os.path.join(CONTENT, "representatives.txt"))
        self.vehicles = read_rows(os.path.join(CONTENT, "vehicles.txt"))
        self.redirects = [[c.strip() for c in l.split("->")] for l in read_lines(os.path.join(CONTENT, "redirects.txt"))
                          if "->" in l and not l.lstrip().startswith("#")]
        for t in self.tours:
            t.setdefault("url", "/%s/" % t["slug"])
        for t in self.draft_tours:
            t["url"] = "/preview" + t.get("url", "/%s/" % t["slug"])
        self.tours.sort(key=lambda t: (t.get("order", 99), t["title"]))
        # tour categories (content/categories); a tour joins one by listing its file name under "themes:"
        self.cats = sorted(self.load_dir("categories"), key=lambda c: (c.get("order", 99), c.get("name", "")))
        for c in self.cats:
            c.setdefault("url", "/tours/%s/" % c["slug"])
        self.cat_by_slug = {c["slug"]: c for c in self.cats}
        for t in self.tours:
            for s in tour_themes(t):
                if s not in self.cat_by_slug:
                    print("Warning: %s lists a theme with no category file: %s" % (t["slug"], s))
        # weather: regions and "what's on" from the page that lists weather_regions (best-time-to-visit.md);
        # each tour's best and mixed months from its own file
        self.weather = None
        # the district map of Sri Lanka (content/data/sri-lanka-map.json: made from geoBoundaries / OpenStreetMap data)
        mp = os.path.join(CONTENT, "data", "sri-lanka-map.json")
        self.map = json.load(open(mp, encoding="utf-8")) if os.path.exists(mp) else None
        wp = next((p for p in self.pages if p.get("weather_regions")), None)
        if wp:
            # each district's weather from the rain records (read_rain), and each region's from its districts: the
            # middle one's rain (so one very wet district, like Ratnapura, doesn't make the region's beaches look
            # rainy). Without the rain file, the months typed in best-time-to-visit.md.
            rain, rain_places, credit = read_rain(os.path.join(CONTENT, "data", "weather-thirds.json"))
            regions, district_region, districts, points = [], {}, {}, []
            # (each keeps its 36 figures of rain too, for the month pages' tables: month_page)
            for name, r in (rain or {}).items():
                c12, c36 = rain_codes(r["rain"])
                districts[name] = {"name": name, "code": c12, "c36": c36, "at": r.get("at", ""), "rain": r["rain"]}
                points.append({"name": r.get("at") or name, "ll": r["point"], "code": c12, "c36": c36, "rain": r["rain"]})
            # every point with rain records (the districts' and our destinations' own): a place goes by the nearest
            for name, r in rain_places.items():
                c12, c36 = rain_codes(r["rain"])
                points.append({"name": name, "ll": r["point"], "code": c12, "c36": c36, "rain": r["rain"]})
            for n, row in enumerate(wp["weather_regions"]):
                name, places, best, mixed, dists = (split_row(row) + [""] * 5)[:5]
                typed = season_code(best, mixed, "weather region " + name)
                ds = [x.strip() for x in dists.split(",") if x.strip()]
                for dist in ds:
                    district_region[dist] = n
                reg = {"name": name, "places": places, "code": typed, "c36": "".join(c * 3 for c in typed)}
                have = [rain[x]["rain"] for x in ds if rain and x in rain]
                if have:
                    reg["rain"] = [median([r[k] for r in have]) for k in range(36)]
                    reg["code"], reg["c36"] = rain_codes(reg["rain"])
                    if reg["code"] != typed:
                        print("Note: best-time-to-visit.md types %s's months as %s; the rain records say %s (used)"
                              % (name, typed, reg["code"]))
                regions.append(reg)
            for dist, n in district_region.items():   # a district with no rain records takes its region's weather
                districts.setdefault(dist, {"name": dist, "code": regions[n]["code"], "c36": regions[n]["c36"], "at": ""})
            events = (list(wp.get("weather_events") or []) + [""] * 12)[:12]
            self.weather = {"url": wp["url"], "regions": regions, "events": events, "district_region": district_region,
                            "districts": districts, "points": points, "credit": credit if rain else ""}
            if self.map:
                names = {d["name"] for d in self.map["districts"]}
                for dist in sorted(set(district_region) - names):
                    print("Warning: best-time-to-visit.md names a district the map doesn't have: %s" % dist)
                for dist in sorted(names - set(district_region)):
                    print("Warning: district %s isn't in any weather region (best-time-to-visit.md)" % dist)
        # temperatures (content/data/temperatures.json): the Department of Meteorology's stations, average day and night
        # in each month, from the Department of Census and Statistics' Statistical Abstract; "places" says which
        # station speaks for each destination. Only the month pages use them.
        tp = os.path.join(CONTENT, "data", "temperatures.json")
        self.temps = json.load(open(tp, encoding="utf-8")) if os.path.exists(tp) else None
        for t in self.tours + self.draft_tours:
            if t.get("best_months"):
                t["season"] = season_code(t.get("best_months"), t.get("mixed_months"), t["slug"])
        self.places.sort(key=lambda p: (p.get("order", 99), p.get("name", "")))
        # destinations: one page each at /destinations/<file name>/. "map" is "latitude, longitude" (the pin on the
        # island), "district" picks the weather (its weather region in best-time-to-visit.md), "region" groups them
        for p in self.places + self.draft_places:
            p.setdefault("url", "/destinations/%s/" % p["slug"])
            if p in self.draft_places:
                p["url"] = "/preview" + p["url"]
            ll = [float(x) for x in str(p.get("map", "")).split(",") if x.strip()]
            p["ll"] = ll if len(ll) == 2 else None
            # its weather: the nearest rain records (its own, for most), else its district's
            dw = self.weather["districts"].get(p.get("district")) if self.weather else None
            near = self.rain_near(p["ll"]) if p["ll"] else None
            p["near"] = near   # (its rain records, for the month pages)
            p["season"] = near["code"] if near else dw["code"] if dw else None
            if self.weather and p.get("district") and not dw:
                print("Warning: %s names a district with no weather: %s" % (p["slug"], p["district"]))
            # the name as itineraries write it ("Wilpattu", not "Wilpattu National Park")
            p["short"] = re.sub(r"\s+National Park$", "", p.get("name", ""))
        # sights: one page each at /destinations/<its place>/<file name>/ (Builder.build_sights), which its place's
        # page leads to. Its pin is its own "map", else its place's; its region and weather are its place's.
        by_slug = {p["slug"]: p for p in self.places + self.draft_places}
        for sg in self.sights:
            sg["in"] = str(sg["in"]).strip().lower()
            parent = sg["parent"] = by_slug.get(sg["in"])
            if not parent:
                print("Warning: sight %s is in “%s”, which isn't a destination: it gets no page" % (sg["slug"], sg["in"]))
                continue
            sg.setdefault("url", "%s%s/" % (parent["url"], sg["slug"]))
            if LIVE and is_draft(sg) and not sg["url"].startswith("/preview/"):
                sg["url"] = "/preview" + sg["url"]
            ll = [float(x) for x in str(sg.get("map", "")).split(",") if x.strip()]
            sg["ll"] = ll if len(ll) == 2 else parent["ll"]
            sg["region"], sg["season"], sg["short"] = parent.get("region"), parent.get("season"), sg.get("name", "")
        # themes: /destinations/<file name>/ (a draft one, on the live site: only its hidden preview)
        self.themes.sort(key=lambda th: (th.get("order", 99), th.get("name", "")))
        for th in self.themes:
            th.setdefault("url", "/destinations/%s/" % th["slug"])
            if LIVE and is_draft(th) and not th["url"].startswith("/preview/"):
                th["url"] = "/preview" + th["url"]
        self.ver = self.asset_version()
        self.year = datetime.date.today().year

    def rain_near(self, ll):
        """The nearest point with rain records to (latitude, longitude): {"name", "ll", "code", "c36"}, or None."""
        pts = self.weather["points"] if self.weather else []
        if not pts or not ll:
            return None
        k = math.cos(math.radians(7.8))   # (a degree of longitude is shorter than one of latitude here)
        return min(pts, key=lambda p: (p["ll"][0] - ll[0]) ** 2 + ((p["ll"][1] - ll[1]) * k) ** 2)

    def load_dir(self, name):
        items = []
        d = os.path.join(CONTENT, name)
        if not os.path.isdir(d):  # git keeps no empty folders: no blog posts yet = no content/posts on GitHub
            return items
        for f in sorted(os.listdir(d)):
            if f.endswith(".md"):
                meta, body = read_md(os.path.join(d, f))
                meta["slug"] = f[:-3]
                meta["body"] = body
                items.append(meta)
        return items

    def asset_version(self):
        h = hashlib.md5()
        for f in ("css/site.css", "js/site.js", "js/kurutu.js"):
            p = os.path.join(STATIC, f)
            if os.path.exists(p):
                h.update(open(p, "rb").read())
        return h.hexdigest()[:8]


# =============================================================== components
# Runs first thing on every page. When the visitor has just clicked a category on the home page's tour
# wheel, that page stored the photo and word it ended on; this puts the same full-screen picture up straight
# away, so the new page opens on it and site.js can then fade it away (no jump between pages).
ARRIVE_SCRIPT = (
    '<script>(function(){try{var t=JSON.parse(sessionStorage.getItem("sbTrip")||"null");'
    'sessionStorage.removeItem("sbTrip");if(!t||Date.now()-t.t>8000)return;'
    'document.documentElement.classList.add("arriving");'
    # (t.blue: left from the phone's white menu, so the screen is logo blue with white words, see site.css .pt-blue)
    'var o=document.createElement("div");o.className="pt pt-in"+(t.kind?" pt-"+t.kind:"")+(t.blue?" pt-blue":"");o.setAttribute("aria-hidden","true");'
    # (with a photo: "arriving-photo" keeps the page's own big photo still, so the two copies line up, see site.css)
    'if(t.img){document.documentElement.classList.add("arriving-photo");'
    'var i=new Image();i.alt="";i.decoding="sync";i.src=t.img;o.appendChild(i)}'
    'var s=document.createElement("div");s.className="pt-shade";o.appendChild(s);'
    'var p=document.createElement("p");p.className="pt-word";'
    'var a=document.createElement("small");a.textContent=t.lead||"";'
    'var e=document.createElement("em");e.textContent=t.word||"";'
    'p.appendChild(a);p.appendChild(e);o.appendChild(p);document.body.appendChild(o)}catch(x){}})();</script>')

# The opening screen: when someone opens the site (not when moving between its pages, which have their own
# circle, nor with the Back button or inside the admin's preview), a pale screen goes up at once and js/hello.js
# puts the logo together on it, then flies it into the header. The full version plays once per visit (tab);
# a reload gets a short one, and devices asking for less motion get a still logo that fades. Never stays up:
# the screen comes down after 9 seconds whatever happens.
# Only on the home page (page(): layout "home"). Someone who opens the site on a tour, a place or any other page
# (from Google, an ad or a shared link) gets that page's own big photo at once: the full logo held their first
# picture back about 3.5 s, and Google measured every page as slow because of it (PageSpeed, 2026-12-04).
# hello.js is written into the page right after this (hello_script), not loaded as a file: a script loaded
# on its own could only run once the browser got round to it, which on a first visit was up to half a second
# after the pale screen appeared (an empty screen that looked stuck). Written in, the logo is in the very
# first picture. It does nothing on the pages where this script put no screen up.
HELLO_SCRIPT = (
    '<script>(function(){try{var h=document.documentElement;if(h.classList.contains("arriving")||window.self!==window.top)return;'
    'var n=performance.getEntriesByType&&performance.getEntriesByType("navigation")[0];if(n&&n.type==="back_forward")return;'
    'var seen=false;try{seen=sessionStorage.getItem("sbHello")==="1";sessionStorage.setItem("sbHello","1")}catch(x){}'
    'var m=matchMedia("(prefers-reduced-motion: reduce)").matches?"calm":seen?"short":"full";window.SBhello={mode:m};'
    'h.classList.add("hl-on","hl-hold","hl-"+m);var o=document.createElement("div");o.className="hl";o.setAttribute("aria-hidden","true");'
    'o.innerHTML=\'<div class="hl-bg"></div>\';document.body.appendChild(o);'
    'var off=function(){h.classList.remove("hl-on","hl-hold");if(o.parentNode)o.parentNode.removeChild(o);'
    # (site.js holds the home film back until this, see "the opening screen" there)
    'try{document.dispatchEvent(new Event("sbhello:gone"))}catch(x){}};'
    'setTimeout(off,9500)}catch(x){}})();</script>')


# Where the law wants a yes before cookies (Google's own list for Consent Mode: the EU and EEA, the UK, Switzerland)
CONSENT_REGIONS = ("AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE "
                   "IS LI NO GB CH").split()
# Google's consent defaults and the visitor's stored choice, run before the Google tag's first command (page()).
# The choice in localStorage "sbConsent" is {a: statistics 0/1, m: ads 0/1, t: when}, written by site.js "cookies".
CONSENT_JS = (
    'var sbAll=function(v){{return{{ad_storage:v,ad_user_data:v,ad_personalization:v,analytics_storage:v}}}};'
    'gtag("consent","default",Object.assign(sbAll("denied"),{{region:{regions}}}));'
    'gtag("consent","default",sbAll("granted"));'
    'gtag("set","ads_data_redaction",true);'
    'try{{var sbC=JSON.parse(localStorage.getItem("sbConsent")||"null");if(sbC&&sbC.t>Date.now()-31536e6){{'
    'var sbG=function(b){{return b?"granted":"denied"}};'
    'gtag("consent","update",{{analytics_storage:sbG(sbC.a),ad_storage:sbG(sbC.m),ad_user_data:sbG(sbC.m),ad_personalization:sbG(sbC.m)}})}}}}catch(e){{}}'
).format(regions=json.dumps(CONSENT_REGIONS, separators=(",", ":")))


def font_preloads():
    """<link rel=preload> lines for the fonts every first screen needs: the serif of the big titles (upright) and
    the body font, in their basic Latin set (static/fonts, files named family-[italic-]id-set.woff2)."""
    folder = os.path.join(STATIC, "fonts")
    names = sorted(os.listdir(folder)) if os.path.isdir(folder) else []
    pick = [n for n in names if n.endswith("-latin.woff2") and "-italic-" not in n
            and (n.startswith("instrument-serif-") or n.startswith("inter-"))]
    return "".join('<link rel="preload" href="/fonts/%s" as="font" type="font/woff2" crossorigin>\n' % n for n in pick)


def hello_script():
    """HELLO_SCRIPT followed by js/hello.js itself."""
    with open(os.path.join(STATIC, "js", "hello.js"), encoding="utf-8") as f:
        code = f.read().strip()
    if "</script" in code.lower():
        raise ValueError("js/hello.js must not contain </script>: it is written into every page")
    return HELLO_SCRIPT + "\n<script>" + code + "</script>"


ICON = {
    "pin": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z"/><circle cx="12" cy="10" r="2.6"/></svg>',
    "clock": '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    "phone": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg>',
    "mail": '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
    # the brand marks (WhatsApp, Facebook, Instagram, Tripadvisor) are the brands' own one-colour logos, unchanged:
    # Simple Icons 13.21.0 (CC0), which takes each from the brand's official page (Meta brand resources, Tripadvisor
    # logo guidelines). Their fill sits on the shape itself, so it wins over the outline style every svg gets.
    "whatsapp": '<svg class="brand" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" stroke="none" d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>',
    "calendar": '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg>',
    "compass": '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5Z"/></svg>',
    "users": '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/></svg>',
    "arrow": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    "globe": '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.4 2.5 3.6 5.5 3.6 9s-1.2 6.5-3.6 9c-2.4-2.5-3.6-5.5-3.6-9S9.6 5.5 12 3Z"/></svg>',
    "shirt": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3 3.5 6l2 4.5L8 9.6V21h8V9.6l2.5.9 2-4.5L15 3a3 3 0 0 1-6 0Z"/></svg>',
    "ticket": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4Z"/><path d="M15 6v2M15 11v2M15 16v2"/></svg>',
    "sun": '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    "cloud-sun": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 2v1.5M2.5 8.5H4M4.4 3.9l1.06 1.06M13.6 3.9l-1.06 1.06M6.4 11.3A3.6 3.6 0 1 1 12.4 7.4"/><path d="M9 20.5h8.5a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.5 1.4A2.8 2.8 0 0 0 9 20.5Z"/></svg>',
    "rain": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 15h10a4 4 0 0 0 .4-8 6 6 0 0 0-11.5 1.8A3.2 3.2 0 0 0 7 15Z"/><path d="m8.5 18-1 3M12.5 18l-1 3M16.5 18l-1 3"/></svg>',
    "chevron-up": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>',
    "chevron-down": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
    "facebook": '<svg class="brand" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" stroke="none" d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z"/></svg>',
    "instagram": '<svg class="brand" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" stroke="none" d="M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077"/></svg>',
    "tripadvisor": '<svg class="brand" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" stroke="none" d="M12.006 4.295c-2.67 0-5.338.784-7.645 2.353H0l1.963 2.135a5.997 5.997 0 0 0 4.04 10.43 5.976 5.976 0 0 0 4.075-1.6L12 19.705l1.922-2.09a5.972 5.972 0 0 0 4.072 1.598 6 6 0 0 0 6-5.998 5.982 5.982 0 0 0-1.957-4.432L24 6.648h-4.35a13.573 13.573 0 0 0-7.644-2.353zM12 6.255c1.531 0 3.063.303 4.504.903C13.943 8.138 12 10.43 12 13.1c0-2.671-1.942-4.962-4.504-5.942A11.72 11.72 0 0 1 12 6.256zM6.002 9.157a4.059 4.059 0 1 1 0 8.118 4.059 4.059 0 0 1 0-8.118zm11.992.002a4.057 4.057 0 1 1 .003 8.115 4.057 4.057 0 0 1-.003-8.115zm-11.992 1.93a2.128 2.128 0 0 0 0 4.256 2.128 2.128 0 0 0 0-4.256zm11.992 0a2.128 2.128 0 0 0 0 4.256 2.128 2.128 0 0 0 0-4.256z"/></svg>',
}

class Builder:
    def __init__(self, site):
        self.site = site
        self.s = site.s
        self.pages_written = []

    # ---------------------------------------------------------- helpers
    def tour_type(self, t):
        return "Day tour" if t.get("category") == "wildlife" else "Bespoke tour"

    def tours_in(self, cat_slug):
        """Tours in a category; tours that list it first under themes: (their main category) come first."""
        tours = [t for t in self.site.tours if cat_slug in tour_themes(t)]
        return sorted(tours, key=lambda t: tour_themes(t).index(cat_slug))

    def category_index(self, skip=None, kicker="", title="", text="", links="", hid=None):
        """Tour categories as an editorial index: numbered serif names in a list, with one large photo beside
        it that changes to the category you point at (site.js). On phones each row shows a small photo instead.
        Used under the tour list on /tours/ ({{tour-categories}}) and as 'Other tour categories' on each category page."""
        cats = [c for c in self.site.cats if c["slug"] != skip]
        if not cats:
            return ""
        rows, photos = [], []
        for i, c in enumerate(cats):
            n = len(self.tours_in(c["slug"]))
            focus = ' style="object-position:%s"' % esc(c["focus"]) if c.get("focus") else ""
            rows.append(
                '<li><a class="ci-row{on}" href="{url}" data-i="{i}" data-line="{line}">'
                '<span class="ci-num">{num:02d}</span><img class="ci-thumb" src="{img}" alt="" loading="lazy"{focus}>'
                '<span class="ci-name">{name}</span><span class="ci-line">{line}</span>'
                '<span class="ci-meta">{n} tour{s}{arrow}</span></a></li>'.format(
                    on=" on" if i == 0 else "", url=c["url"], i=i, line=esc(c.get("tagline")), num=i + 1,
                    img=esc(c.get("image")), focus=focus, name=esc(c.get("name")), n=n, s="" if n == 1 else "s",
                    arrow=ICON["arrow"]))
            photos.append('<img src="%s" alt="" loading="lazy" decoding="async"%s%s>'
                          % (esc(c.get("image")), ' class="on"' if i == 0 else "", focus))
        return (
            '<div class="cat-index"><div class="ci-side">'
            '{kicker}<h2 class="ci-title"{hid}>{title}</h2>{text}'
            '<ol class="ci-list">{rows}</ol>'
            # phones: a thin progress line and "01 / 07" under the swipeable cards (site.js keeps it up to date)
            '<div class="ci-progress" aria-hidden="true"><span class="ci-bar"><i style="width:{first}%"></i></span>'
            '<span class="ci-count">01 / {total:02d}</span></div>{links}</div>'
            '<figure class="ci-photo" aria-hidden="true"><div class="ci-frame">{photos}</div>'
            '<figcaption class="ci-cap">{cap}</figcaption></figure></div>'
        ).format(kicker='<p class="ci-kicker">%s</p>' % esc(kicker) if kicker else "",
                 hid=' id="%s"' % hid if hid else "", title=esc(title),
                 text='<p class="ci-text">%s</p>' % esc(text) if text else "", rows="".join(rows),
                 links='<p class="ci-links">%s</p>' % links if links else "", photos="".join(photos),
                 cap=esc(cats[0].get("tagline")), first=round(100 / len(cats), 2), total=len(cats))

    def card_tour(self, t):
        """A tour as a photo tile: its length and main category, its name and its route sit on the photo
        (site.css .tile). Pointing at it, the photo slowly zooms and the route slides up. data-wx (36 letters, early
        January first) and data-wxm (12, January first): the weather along its route (tour_wx), so the month bar on
        category pages can sort and tag the tiles."""
        stops = tour_stops(t)
        if stops:
            route = " · ".join(stops[:5]) + (" …" if len(stops) > 5 else "")
        else:   # day tours: their tagline instead
            route = (t.get("tagline") or "").replace(" • ", " · ")
        themes = tour_themes(t)
        cat = self.site.cat_by_slug.get(themes[0]) if themes else None
        kick = " · ".join(x for x in ("Day trip" if tour_days(t) == 1 else t.get("duration", ""),
                                      cat.get("name") if cat else "") if x)
        return (
            '<article class="card tour-card tile"{season}><a href="{url}" class="card-link">'
            '<div class="card-img"><img src="{img}" alt="" loading="lazy" decoding="async"></div>'
            '<div class="tile-body"><p class="tile-kick">{kick}</p><h3 class="tile-t">{title}</h3>'
            '{route}<span class="tile-go">View tour{arrow}</span></div></a></article>'
        ).format(url=t["url"], img=esc(t.get("image")), kick=esc(kick), title=esc(t["title"]), arrow=ICON["arrow"],
                 route=('<div class="tile-more"><p class="tile-route">%s<span>%s</span></p></div>' % (ICON["pin"], esc(route))
                        if route else ""),
                 season=' data-wxm="%s" data-wx="%s"' % self.tour_wx(t) if self.tour_wx(t)[0] else "")

    def tour_grid(self, which):
        tours = self.site.tours
        if which in ("bespoke", "wildlife"):
            tours = [t for t in tours if t.get("category") == which]
        elif which in self.site.cat_by_slug:
            tours = self.tours_in(which)
        elif which == "featured":
            # home page: the first tour is a wide feature tile, and when the tiles would leave a gap at the end,
            # one more tile leads to all the tours
            slugs = self.current.get("featured_tours") or []
            by = {t["slug"]: t for t in tours}
            tours = [by[s] for s in slugs if s in by]
            n = len(self.site.tours)
            more = ('<a class="tile-all" href="/tours/"><span class="tile-all-n">%d</span>'
                    '<span class="tile-all-t">See all %d tours</span><span class="tile-all-s">Every one private and tailor-made</span>'
                    '<span class="tile-all-go" aria-hidden="true">%s</span></a>' % (n, n, ICON["arrow"])
                    if len(tours) % 2 == 0 else "")
            return '<div class="grid tiles feature">%s%s</div>' % ("".join(self.card_tour(t) for t in tours), more)
        return '<div class="grid cards3 tiles"%s>%s</div>' % (' id="tours-%s"' % which if which in ("bespoke", "wildlife") else "",
                                                              "".join(self.card_tour(t) for t in tours))

    def moments(self):
        """The moments (tours.md "moments" and "moment_months"): what people come to see, for the tour finder's
        "we'd love ___" and the trip letter. Each: key, say (in the sentence), chip (its button), photo, focus,
        word (the category word it stands in for), and for each month [kind, words]: G sunny or good, S a swap
        (it's on elsewhere then), M mixed, R rainy, O off; ["", ""] where nothing is known."""
        if hasattr(self, "_moments"):
            return self._moments
        page = next((p for p in self.site.pages if p.get("moments")), None)
        out, w, spots = [], self.site.weather, self.map_spots()
        for row in (page or {}).get("moments") or []:
            key, say, chip, photo, focus, word, places, words = (split_row(row) + [""] * 8)[:8]
            if not key or not say:
                continue
            out.append({"key": key, "say": say, "chip": chip or say[:1].upper() + say[1:], "photo": photo, "focus": focus,
                        "word": word.lower(), "places": [x.strip() for x in places.split(",") if x.strip()],
                        "words": [x.strip().replace("’", "'").lower() for x in words.split(",") if x.strip()],
                        "months": [["", ""] for _ in range(12)],
                        "typed": [None] * 12})   # (only the team's own lines from moment_months: day_notes)
        by = {m["key"]: m for m in out}
        for mo in out:
            # the weather at its places (each the nearest rain records'), month by month: "Sunny in Wilpattu in August"
            regs = []
            for pl in mo["places"]:
                xy = spots.get(pl.replace("’", "'").lower())
                if xy is None:
                    print("Warning: the moment %r names a place with no map point: %s" % (mo["key"], pl))
                    continue
                dw = self.wx_at(xy)
                if dw:
                    regs.append((pl, dw["code"]))
            if not w or not regs:
                continue
            where = "there" if len(regs) > 2 else "in " + and_list([pl for pl, _ in regs])
            for m in range(12):
                codes = [(pl, code[m]) for pl, code in regs]
                sun = [pl for pl, c in codes if c == "G"]
                if len(sun) == len(codes):
                    mo["months"][m] = ["G", "Sunny %s in %s" % (where, MONTHS[m])]
                elif sun:
                    mo["months"][m] = ["G", "Sunny in %s in %s" % (and_list(sun[:3] + (["more"] if len(sun) > 3 else [])), MONTHS[m])]
                elif any(c == "M" for _, c in codes):
                    mo["months"][m] = ["M", "Mixed weather %s in %s" % (where, MONTHS[m])]
                else:
                    mo["months"][m] = ["R", "The rainy season %s in %s" % (where, MONTHS[m])]
        for row in (page or {}).get("moment_months") or []:
            key, months, kind, say = (split_row(row) + [""] * 4)[:4]
            if key not in by:
                print("Warning: moment_months names a moment that isn't in moments: %s" % key)
                continue
            k = {"good": "G", "swap": "S", "off": "O"}.get(kind.lower(), "G")
            for m in parse_months(months, "moment_months " + key):
                by[key]["months"][m] = [k, say]
                by[key]["typed"][m] = [k, say]
        self._moments = out
        return out

    def tour_moments(self, t):
        """The keys of the moments a tour has: one of its days stops at one of the moment's places, or its page
        uses one of the moment's words (whole words)."""
        norm = lambda x: x.replace("’", "'").lower()
        stops = [norm(s) for s in tour_stops(t)]
        text = norm(t.get("title", "") + "\n" + t.get("body", ""))
        has = lambda word, where: re.search(r"(?<![\w-])%s(?![\w-])" % re.escape(word), where) is not None
        return [mo["key"] for mo in self.moments()
                if any(has(norm(pl), s) for pl in mo["places"] for s in stops) or any(has(wd, text) for wd in mo["words"])]

    def day_notes(self, places, text):
        """What's on for one day of an itinerary, from the team's own lines in moment_months: the moments the day
        has (it ends at one of their places, or its text uses one of their words: a day that only sets off from
        Kandy isn't a Kandy day), each line as [kind (G good, S
        on elsewhere, O off), the line, 12 letters with x for the months it's for]. A line that names a place on
        the map is kept only for a day at that place, named in its first sentence ("Whale season off Mirissa" not on
        a day at Trincomalee, "Yala often closes ... We'd go to Wilpattu" not on a day at Wilpattu), and
        a moment good in every month (Ayurveda) says nothing about dates, so it's left out."""
        norm = lambda x: x.replace("’", "'").lower()
        names = [norm(p) for p in places]
        plain = norm(re.sub(r"<[^>]+>", " ", text))
        has = lambda word, where: re.search(r"(?<![\w-])%s(?![\w-])" % re.escape(word), where) is not None
        out = []
        for mo in self.moments():
            if all(mo["typed"]) or not any(mo["typed"]):
                continue
            if not (any(has(norm(pl), n) for pl in mo["places"] for n in names[-1:]) or any(has(wd, plain) for wd in mo["words"])):
                continue
            rows = {}
            for m, row in enumerate(mo["typed"]):
                if row:
                    rows.setdefault((row[0], row[1]), ["."] * 12)[m] = "x"
            for (kind, say), mask in rows.items():
                said = norm(say)
                first = said.split(". ")[0]   # (the day's place in the first sentence: "We'd go to Wilpattu" is no Wilpattu line)
                named = [k for k in self.map_spots() if has(k, said)]
                if named and not any(has(n, first) for n in names):
                    continue
                out.append([kind, say, "".join(mask)])
        return out

    # the tour finder's answers (site.js has the same lists, and the trip letter reads them by number: add new
    # ones at the end)
    TF_WHO = ["on my own", "a couple", "a family with kids", "a group of friends", "a family with our parents"]
    TF_LEN = ["a single day", "4 to 6 days", "about a week", "10 to 12 days", "two weeks or more"]
    TF_LEN_DAYS = [(1, 1), (2, 6), (7, 8), (9, 13), (14, 99)]   # the days each length takes in (site.js LEN)

    def tour_finder(self):
        """{{tour-finder}}: the whole of /tours/ in one place, in two parts.
        The sentence: the first time on the page in a visit, "We're ___, travelling in ___, and we'd love ___.
        We've got ___." fills the screen over blurred trip photos and is filled in one quick question at a time.
        What they'd love are moments (moments(): the Ella train, a leopard, whales...), since people dream of
        places and sights, not categories; the length comes last, so its question can say how long the tours with
        those moments take.
        The planner: on "Show my tours" each answer leaves the sentence and flies down into its own field in the
        planner (site.js): who's coming and how long (two drop-downs), the month (a strip of the twelve months with
        their weather) and the moments (round photo chips). Changing a field re-sorts the tours at once.
        Under the fields, a slim band says what the month is like: the sunniest regions, and each moment picked with
        what it's like then ("The whales are off Trincomalee now"), with a link to the month-by-month weather page
        (where the map is). The tours take the full width under it. Multi-day tours and day trips have a tab each;
        nothing is greyed out: the best match comes first, and every card says how it fits ("5 of 7 stops sunny in
        August"). Without JavaScript it is a plain list in the usual tour order."""
        tours, w = self.site.tours, self.site.weather
        words_of = lambda t: [self.site.cat_by_slug[s].get("word") for s in tour_themes(t) if s in self.site.cat_by_slug]
        cap = lambda x: x[:1].upper() + x[1:]
        routes = [self.route_stops(t) for t in tours]
        wx_page = next((p for p in self.site.pages if p.get("weather_regions")), None)
        mos = self.moments()
        # the places with rain records the tours' stops go by, each with its weather (12 letters for the months, 36 for
        # the thirds)
        wxp = sorted({d["name"]: d for _, ds in routes for d in ds if d}.values(), key=lambda d: d["name"])
        dnames = [d["name"] for d in wxp]
        data = {"words": [mo["key"] for mo in mos], "months": MONTHS, "who": self.TF_WHO, "len": self.TF_LEN,
                # each tour: title, url, photo, days, length, trip words (its categories'), weather code (its
                # best_months), summary, the tour page's big photo (fetched as soon as a tour is clicked), its stops,
                # their weather (numbers in "wxp"), and the moments it has
                "tours": [[t["title"], t["url"], t.get("image", ""), tour_days(t), t.get("duration", ""), words_of(t),
                           t.get("season", ""), t.get("summary", ""), t.get("hero_image") or t.get("image", ""),
                           routes[i][0], [dnames.index(d["name"]) if d else None for d in routes[i][1]],
                           self.tour_moments(t)] for i, t in enumerate(tours)],
                "wxp": [[d["name"], d["code"], d["c36"]] for d in wxp],
                "regions": [[r["name"], r["places"], r["code"], r["c36"]] for r in w["regions"]] if w else [],
                "events": w["events"] if w else [],
                # each moment: its words in the sentence, its button, the category word it stands in for, and what
                # it's like in each month; and its photo, for the chips and behind the full-screen sentence
                "mo": {mo["key"]: [mo["say"], mo["chip"], mo["word"], mo["months"]] for mo in mos},
                "photos": {mo["key"]: [mo["photo"], mo["focus"]] for mo in mos},
                # the weather icons on the tours' cards: sunny, mixed, rainy
                "icons": {"G": ICON["sun"], "M": ICON["cloud-sun"], "R": ICON["rain"]}}
        rows, day_anchor = [], False
        for i, t in enumerate(tours):
            days, rid = tour_days(t), ""
            if days == 1 and not day_anchor:   # the old "Day tours" link (/tours/#wildlife) lands here
                rid, day_anchor = ' id="wildlife"', True
            length = "Day trip" if days == 1 else ("%d days · %d nights" % (days, days - 1) if days else t.get("duration", ""))
            stops = routes[i][0]
            rows.append(
                '<li class="tl-row" data-i="{i}" data-day="{day}"{rid}><a class="tl-link" href="{url}" data-pt-lead="{lead}">'
                '<img class="tl-thumb" src="{img}" alt="" loading="lazy">'
                '<span class="tl-main"><span class="tl-t">{title}</span>'
                '<span class="tl-meta"><span>{length}</span>{words}</span>{route}'
                '<span class="tl-wx" hidden></span><span class="tl-why" hidden></span></span>'
                '<span class="tl-ms"><span class="tl-ms-bar" aria-hidden="true">{strip}</span>{best}</span>'
                '<span class="tl-go" aria-hidden="true">{arrow}</span></a></li>'.format(
                    i=i, day=1 if days == 1 else 0, rid=rid, url=t["url"], img=esc(t.get("image")), title=esc(t["title"]),
                    lead=esc("Day trip" if days == 1 else t.get("duration", "")), length=esc(length),
                    words="".join("<span>%s</span>" % esc(cap(x)) for x in words_of(t)),
                    route=('<span class="tl-route">%s</span>' % " <i>→</i> ".join(esc(s) for s in stops)) if len(stops) > 1 else "",
                    # each month's first letter sits in its square, and the best months are written out underneath
                    strip="".join('<i class="%s">%s</i>' % (c, MONTHS[m][0]) for m, c in enumerate(t.get("season", ""))),
                    best=('<span class="tl-ms-best"><b>Best</b> %s</span>' % esc(month_runs(t["season"])))
                    if month_runs(t.get("season", "")) else "", arrow=ICON["arrow"]))
        n_day = sum(1 for t in tours if tour_days(t) == 1)
        chips = "".join(
            # a small square, so the smallest WebP copy does (not a full-screen one); the intro's boxes use this same file
            '<button type="button" class="tp-w" data-w="{w}" aria-pressed="false"><span class="tp-av"><img src="{img}" alt=""{focus} '
            'sizes="132px" loading="lazy"></span><span class="tp-wl">{label}</span></button>'.format(
                w=esc(mo["key"]), img=esc(mo["photo"]), label=esc(mo["chip"]),
                focus=' style="object-position:%s"' % esc(mo["focus"]) if mo["focus"] else "") for mo in mos)
        opts = lambda first, items: '<option value="-1">%s</option>%s' % (first, "".join(
            '<option value="%d">%s</option>' % (k, esc(cap(x))) for k, x in enumerate(items)))
        # the blanks are spans acting as buttons (not <button>s), so a long answer wraps with the sentence
        blank = '<span class="tf-b empty" role="button" tabindex="0" data-q="{q}" aria-label="{label}">{ph}</span>'
        return (
            '<div class="tf" data-tf>'
            # the first time on this page in a visit, the sentence fills the screen by itself, over blurred trip
            # photos, before any tour shows (site.js lifts it away on "Show my tours"). This runs before the page
            # is drawn, so the planner never flashes up first. Coming back to the page (Back from a tour, or Tours in
            # the menu) keeps the answers and goes straight to the planner, as does the old "Day tours" link
            # (#wildlife). Reloading the page starts again: the answers and the month are wiped and the sentence
            # shows, empty. If site.js doesn't arrive, the plain list comes back after a few seconds.
            '<script>(function(){{try{{var ss=sessionStorage,h=document.documentElement,'
            'nv=performance.getEntriesByType&&performance.getEntriesByType("navigation")[0];'
            'if(nv?nv.type==="reload":performance.navigation&&performance.navigation.type===1)'
            '["sbTf","sbTfS","sbMonth"].forEach(function(k){{ss.removeItem(k)}});'
            # (an answer from the Tours menu's question, ?who=N#find, always opens the sentence, to ask the next question)
            'if(location.hash==="#wildlife"||ss.getItem("sbTf")&&!(location.hash==="#find"&&/[?&]who=/.test(location.search)))'
            '{{h.classList.add("tf-after");document.body.classList.remove("over-photo");return}}'
            'h.classList.add("tf-intro","tf-dark");'
            '"scrollRestoration" in history&&(history.scrollRestoration="manual");'
            'setTimeout(function(){{if(!window.sbTfReady)h.classList.remove("tf-intro","tf-dark")}},6000)}}catch(e){{}}}})();</script>'
            '<div class="tf-bg" aria-hidden="true"></div>'
            '<div class="tf-top" id="find">'
            '<p class="ci-kicker">Find your tour</p>'
            # the moments are asked before the length, so the length question can say how long their tours take
            # (each answer and the comma or full stop after it sit in a .tf-nb, so the stop never drops to a line of its own)
            '<p class="tf-say" aria-live="polite"><span class="tf-me">We’re</span> <span class="tf-nb">{b0},</span> travelling in '
            '<span class="tf-nb">{b1},</span> and <span class="tf-we">we’d</span> love <span class="tf-nb">{b3}.</span> '
            '<span class="tf-got">We’ve</span> got <span class="tf-nb">{b2}.</span></p>'
            '<div class="tf-ask"><div class="tf-ask-head"><p class="tf-q">Who’s coming?</p><p class="tf-step">1 of 4</p></div>'
            '<p class="tf-hint" hidden></p>'
            '<div class="tf-chips" role="group" aria-label="Answers"></div>'
            '<p class="tf-tools"><button type="button" class="tf-skip">Skip this one</button>'
            '<button type="button" class="tf-reset" hidden>Start again</button>'
            '<button type="button" class="btn gold tf-show">Show all {n} tours{arrow}</button></p></div>'
            # the other way in, on the same screen: straight to a kind of trip (the category pages, which are also
            # where Google sends "sri lanka beach holidays" and the like)
            '<nav class="tf-browse" aria-label="Browse by kind of trip"><p class="tf-browse-t">Know what you want? '
            'Browse by kind of trip</p><ul class="tf-browse-l">{browse}</ul></nav>'
            '</div>'
            '<div class="tp" id="bespoke">'
            '<div class="tp-bar" role="group" aria-label="Your trip">'
            '<div class="tp-f tp-f-who"><label class="tp-lab" for="tp-who">Who’s coming</label>'
            '<span class="tp-sel"><select id="tp-who">{who}</select></span></div>'
            '<div class="tp-f tp-f-len"><label class="tp-lab" for="tp-len">How long</label>'
            '<span class="tp-sel"><select id="tp-len">{len}</select></span></div>'
            # when: a slider through the year in thirds of a month (early, mid, late; site.js draws it), and "Not sure"
            '<div class="tp-f tp-f-when"><span class="tp-lab" id="tp-when">When</span>'
            '<div class="tp-when"><div class="sl" data-sl></div>'
            '<button type="button" class="tp-m tp-any" aria-pressed="true"><span class="tp-m-l">Not sure</span></button></div></div>'
            # the moments: photo boxes in one row that slides sideways (the ones picked come first)
            '<div class="tp-f tp-f-love"><p class="tp-lab" id="tp-love">You’d love</p>'
            '<div class="tp-words" id="tp-words" role="group" aria-labelledby="tp-love">{chips}</div>'
            # how long our tours with the moments picked take
            '<p class="tp-hint" aria-live="polite" hidden></p></div>'
            '</div>'
            # the month in words: what it's like, and each moment picked then
            '<div class="tp-wx" aria-live="polite"><div class="tp-wx-top"><p class="tp-wx-m">Pick your month</p>'
            '<p class="tp-wx-s">Two monsoons, one island: one side of Sri Lanka is always sunny.</p>{wx_go}</div>'
            '<p class="tp-wx-on" hidden></p><ul class="tp-mo" hidden></ul></div>'
            '<div class="tp-head">'
            '<div class="tp-tabs" role="tablist" aria-label="Kind of tour">'
            '<button type="button" class="tp-tab" role="tab" aria-selected="true" data-t="0">Multi-day tours <span>{n_multi}</span></button>'
            '<button type="button" class="tp-tab" role="tab" aria-selected="false" data-t="1">Day trips <span>{n_day}</span></button></div>'
            '<p class="tf-count" aria-live="polite"></p>'
            '<p class="tp-acts"><button type="button" class="tp-clear" hidden>Clear</button>'
            '<button type="button" class="tp-share">Share this list</button>'
            '<a class="btn gold tf-go" href="/contact-us/#plan">Plan this trip{arrow}</a></p>'
            '</div>'
            '<div class="tl">'
            # after the first three tours, once they've answered something: their own trip written back, and the
            # offer to hand-make it (site.js puts it in place, fills in their answers and shows it on multi-day tours)
            '<ol class="tl-list">{rows}'
            '<li class="tl-own" hidden><div class="tl-own-in"><p class="kicker tl-own-k">Made by hand, for you</p>'
            '<p class="tl-own-you"></p>'
            '<p class="tl-own-say">These tours come close. The best one for you is the one we make for you.</p>'
            '<p class="tl-own-s">Every itinerary we send is made by hand, by our team, for the people going. '
            'Send us your trip and we’ll shape it around you.</p></div>'
            '<a class="btn gold tf-go" href="/contact-us/#plan">Make my trip by hand{arrow}</a></li></ol>'
            '<div class="tl-end"><p class="tl-end-say">Not quite it? Every trip we plan is made for the people going.</p>'
            '<a class="btn gold tf-go" href="/contact-us/#plan">Send us your sentence{arrow}</a></div>'
            '</div></div>'
            '<script type="application/json" class="tf-data">{data}</script></div>'
        ).format(b0=blank.format(q=0, label="Who’s coming", ph="who?"),
                 b1=blank.format(q=1, label="When you’re travelling", ph="when?"),
                 b2=blank.format(q=2, label="How long you have", ph="how long?"),
                 b3=blank.format(q=3, label="What you’d love", ph="what?"),
                 arrow=ICON["arrow"], n=len(tours), n_multi=len(tours) - n_day, n_day=n_day,
                 browse="".join('<li><a class="tf-bc" href="{u}" aria-label="{name}, {k} tours">{name}<span class="tf-bc-n" aria-hidden="true">{k}</span></a></li>'.format(
                     u=c["url"], name=esc(c.get("name") or c.get("title", "")), k=len(self.tours_in(c["slug"])))
                     for c in self.site.cats if self.tours_in(c["slug"])),
                 who=opts("Anyone", self.TF_WHO), len=opts("Any length", self.TF_LEN), chips=chips,
                 wx_go=('<a class="tp-wx-go" href="%s">Weather month by month%s</a>' % (wx_page["url"], ICON["arrow"]))
                 if wx_page and wx_page.get("url") else "",
                 rows="".join(rows), data=json.dumps(data, ensure_ascii=False).replace("</", "<\\/"))

    def place_cards(self, which):
        places = self.site.places
        if which == "featured":
            slugs = self.current.get("featured_places") or []
            by = {p["slug"]: p for p in places}
            places = [by[s] for s in slugs if s in by]
            return '<div class="grid cards4">%s</div>' % "".join(self.place_card(p) for p in places)
        # all places on /destinations/: the island with a pin for each on one side (big screens), and the places
        # grouped by region beside it. Pointing at a place lights up its pin (site.js).
        groups = []
        for region in self.regions():
            ps = [p for p in places if p.get("region") == region]
            codes = {p["season"] for p in ps}
            best = month_runs(codes.pop()) if len(codes) == 1 and None not in codes else ""
            groups.append(
                '<section class="di-region" id="{id}"><header class="di-head"><h3 class="di-name">{name}</h3>'
                '<p class="di-meta">{n} place{s}{best}</p></header><div class="di-cards">{cards}</div></section>'.format(
                    id=re.sub(r"[^a-z]+", "-", region.lower()).strip("-"), name=esc(region), n=len(ps),
                    s="" if len(ps) == 1 else "s", best=('<span>%sBest %s</span>' % (ICON["sun"], best)) if best else "",
                    cards="".join(self.place_card(p) for p in ps)))
        if which == "list":   # {{places:list}}: the groups alone, under the big map ({{place-map}})
            return '<div class="dest-index solo"><div class="di-regions">%s</div></div>' % "".join(groups)
        return ('<div class="dest-index"><div class="di-map">%s</div><div class="di-regions">%s</div></div>'
                % (self.isle(), "".join(groups)))

    def regions(self):
        """Destination regions (content/destinations: "region"), roughly the way a first trip travels round the
        island: the ancient cities, the hills, the coast, the parks, then the north and east. A new region
        name goes at the end."""
        out = []
        for p in self.site.places:
            if p.get("region") and p["region"] not in out:
                out.append(p["region"])
        return sorted(out, key=lambda r: REGION_ORDER.index(r) if r in REGION_ORDER else len(REGION_ORDER))

    def place_show(self):
        """{{place-show}} on the home page: the main places, one at a time, full screen. Each has its own big wide
        photo behind, its name in the big serif over a fan of three of its attraction photos (small portraits,
        404 x 536, shown about that size, like prints), and its tagline and best months under them. It is built as
        a 3D scene: the photo far behind, the prints at different depths and the name floating in front, all
        inside a "camera" (.sx-cam) that site.js turns with the pointer, drifts when idle and moves in as you
        scroll; a change of place flies the camera through the scene. The places
        are named along the bottom; site.js changes place from those, the arrows, a swipe or the keyboard, and
        moves on by itself every few seconds while the section is on screen. "See all destinations" sits on the
        right. Everything is set in content/pages/home.md (place_show and place_show_title)."""
        p = self.current
        by = {q["slug"]: q for q in self.site.places}
        shows = []
        for row in p.get("place_show") or []:
            slug, bg, focus, cards = (split_row(row) + [""] * 4)[:4]
            q = by.get(slug)
            if not q:
                print("Warning: home.md place_show names a place that isn't in content/destinations: %s" % slug)
                continue
            photos = re.findall(r"!\[([^\]]*)\]\(([^)\s]+)", q.get("body", ""))   # the Top attractions photos: (name, file)
            want = [c.strip().lower() for c in cards.split(",") if c.strip()]
            picked = [ph for w in want for ph in photos if ph[0].lower() == w][:3]
            for ph in photos:   # fewer than three named (or a name not found): the first ones fill in
                if len(picked) >= 3:
                    break
                if ph not in picked:
                    picked.append(ph)
            shows.append((q, bg or q.get("image"), focus, picked))
        if not shows:
            return ""
        n = len(shows)
        bgs, slides, tabs = [], [], []
        for k, (q, bg, focus, picked) in enumerate(shows):
            best = month_runs(q["season"]) if q.get("season") else ""
            pos = ' style="object-position:%s"' % esc(focus) if focus else ""
            # only the first place's photos load with the page; site.js loads the others once the section is near
            bgs.append('<img %s="%s" alt=""%s%s>' % ("src" if k == 0 else "data-src", esc(bg), ' class="on" loading="lazy"' if k == 0 else "", pos))
            # each print has a glare that slides across it as the camera turns
            cards = "".join('<span class="sx-card" style="--c:%d"><img %s="%s" alt="%s" width="404" height="536"%s><i class="sx-glare"></i></span>' % (
                c, "src" if k == 0 else "data-src", esc(src), esc(name), ' loading="lazy"' if k == 0 else "")
                for c, (name, src) in enumerate(picked))
            # the name letter by letter, so it can come into focus one letter after another
            letters = "".join('<span style="--i:%d">%s</span>' % (j, "&nbsp;" if ch == " " else esc(ch)) for j, ch in enumerate(q["name"]))
            slides.append(
                '<a class="sx-slide{on}" href="{url}" data-k="{k}" aria-label="{name}: {tag}"{hid}>'
                '<span class="sx-cards">{cards}</span><h3 class="sx-name" aria-label="{name}"><span aria-hidden="true">{letters}</span></h3>'
                '<span class="sx-line"><em>{tag}</em>{best}</span></a>'.format(
                    on=" on" if k == 0 else "", url=q["url"], k=k, name=esc(q["name"]), tag=esc(q.get("tagline", "")),
                    hid="" if k == 0 else ' aria-hidden="true" tabindex="-1"', cards=cards, letters=letters,
                    best=('<span>%sBest %s</span>' % (ICON["sun"], esc(best))) if best else ""))
            tabs.append('<li><button type="button" class="sx-tab{on}" data-k="{k}"{cur}><span class="sx-n">{n:02d}</span>{name}</button></li>'.format(
                on=" on" if k == 0 else "", k=k, n=k + 1, name=esc(q["name"]), cur=' aria-current="true"' if k == 0 else ""))
        title = p.get("place_show_title") or "Places our guests love"
        return (
            '<section class="place-show" aria-roledescription="carousel" aria-labelledby="sx-title" data-sx>'
            '<div class="sx-bgs" aria-hidden="true">{bgs}</div><div class="sx-shade" aria-hidden="true"></div>'
            '<div class="wrap sx-head"><h2 class="sx-title" id="sx-title"><span class="sx-k">Destinations</span>{title}</h2>'
            '<p class="sx-count" aria-hidden="true"><b>01</b> / {total:02d}</p></div>'
            '<div class="sx-stage"><div class="sx-cam">{slides}</div></div>'
            '<div class="wrap sx-bar"><ol class="sx-tabs" style="--n:{n}">{tabs}</ol>'
            '<div class="sx-nav"><button type="button" class="sx-prev" aria-label="Previous place">{arrow}</button>'
            '<button type="button" class="sx-next" aria-label="Next place">{arrow}</button>'
            '<a class="btn ghost sx-all" href="/destinations/">See all {count} destinations</a></div></div>'
            '</section>'
        ).format(bgs="".join(bgs), title=inline(title), total=n, slides="".join(slides), n=n, tabs="".join(tabs),
                 arrow=ICON["arrow"], count=len(self.site.places))

    def place_card(self, p):
        return ('<a class="place-card" href="{url}" data-slug="{slug}"><img src="{img}" alt="" loading="lazy">'
                '<span class="pc-text"><strong>{name}</strong><small>{tag}</small></span></a>').format(
                    url=p["url"], slug=p["slug"], img=esc(p.get("image")), name=esc(p.get("name")), tag=esc(p.get("tagline", "")))

    def pin_xy(self, ll):
        """Latitude/longitude -> position on the island map, as percentages of its width and height."""
        mp = self.site.map
        pr = mp["projection"]
        return ((ll[1] - pr["lon0"]) * pr["cos"] * pr["scale"] / mp["width"] * 100,
                (pr["lat1"] - ll[0]) * pr["scale"] / mp["height"] * 100)

    def isle(self, here=None):
        """The island of Sri Lanka (an image written by build_places) with a pin for every destination.
        On a destination page (here=that place) only its own pin is named; the others are small dots."""
        if not self.site.map:
            return ""
        pins = []
        for p in self.site.places:
            if not p["ll"]:
                continue
            x, y = self.pin_xy(p["ll"])
            where = 'style="left:%.2f%%;top:%.2f%%"' % (x, y)
            if here is None:
                pins.append('<a class="isle-pin" href="%s" %s data-slug="%s"><span>%s</span></a>' % (p["url"], where, p["slug"], esc(p["name"])))
            elif p is here:
                pins.append('<span class="isle-pin here" %s><span>%s</span></span>' % (where, esc(p["name"])))
            else:
                pins.append('<span class="isle-dot" %s></span>' % where)
        # a sight (or a draft place, on the live site) isn't one of the places: its own pin, named
        if here is not None and not any(p is here for p in self.site.places) and here.get("ll"):
            x, y = self.pin_xy(here["ll"])
            pins.append('<span class="isle-pin here" style="left:%.2f%%;top:%.2f%%"><span>%s</span></span>' % (x, y, esc(here["name"])))
        return ('<figure class="isle%s"%s><img src="/img/sri-lanka.svg" alt="" width="%d" height="%d">%s</figure>'
                % ("" if here is None else " small", ' aria-hidden="true"' if here is not None else ' aria-label="Map of Sri Lanka"',
                   self.site.map["width"], self.site.map["height"], "".join(pins)))

    def place_match(self, p, text):
        return re.search(r"(?<![\w-])%s(?![\w-])" % re.escape(p["short"]), text, flags=re.I) is not None

    def place_links(self, text, skip=()):
        """A day's place as written in its heading ("Kandy", "Kandy or Ella", "Trincomalee"), with every name that
        has a destination page made a link to it, except pages in skip (already linked on an earlier day). Names
        without a page stay plain words. site.js remembers the tour on the click, so the place's page can lead back."""
        hits = []
        for p in self.site.places:
            if p["url"] in skip:
                continue
            m = re.search(r"(?<![\w-])%s(?![\w-])" % re.escape(p["short"]), text, flags=re.I)
            if m and not any(m.start() < e and s < m.end() for s, e, _ in hits):
                hits.append((m.start(), m.end(), p["url"]))
        out, at = [], 0
        for s, e, url in sorted(hits):
            out.append(text[at:s] + '<a class="day-place" href="%s">%s</a>' % (url, text[s:e]))
            at = e
        return "".join(out) + text[at:]

    # ---------------------------------------------------------- the route map beside a tour's opening words
    def map_xy(self, ll):
        """Latitude/longitude -> a point in the island map's own units (563.5 × 1000)."""
        pr = self.site.map["projection"]
        return (ll[1] - pr["lon0"]) * pr["cos"] * pr["scale"], (pr["lat1"] - ll[0]) * pr["scale"]

    def map_spots(self):
        """Every named point on the map, by its lower-case name: the destinations (their "map:" line), then
        MAP_POINTS (the other stops, and the towns the roads run through)."""
        if not hasattr(self, "_spots"):
            spots = {p["short"].lower(): p["ll"] for p in self.site.places if p["ll"]}
            spots.update({p["name"].lower(): p["ll"] for p in self.site.places if p["ll"]})
            for k, ll in MAP_POINTS.items():
                spots.setdefault(k, ll)
            self._spots = {k: self.map_xy(ll) for k, ll in spots.items()}
        return self._spots

    def road_net(self):
        """ROADS as a network: for each town, the towns next to it along a road and how far."""
        if not hasattr(self, "_roads"):
            spots, net = self.map_spots(), {}
            for road in ROADS:
                towns = [t.strip() for t in road.split(">")]
                for a, b in zip(towns, towns[1:]):
                    if a not in spots or b not in spots:
                        print("Warning: ROADS in build.py names a town with no map point: %s" % (a if a not in spots else b))
                        continue
                    d = math.dist(spots[a], spots[b])
                    net.setdefault(a, []).append((b, d))
                    net.setdefault(b, []).append((a, d))
            self._roads = net
        return self._roads

    def road_way(self, a, b):
        """The towns along the roads from place a to place b, shortest way first (a and b included); just [a, b]
        when either isn't on a road."""
        net = self.road_net()
        if a not in net or b not in net:
            return [a, b]
        best, back, todo = {a: 0}, {}, [(0, a)]
        while todo:
            d, t = heapq.heappop(todo)
            if t == b:
                break
            if d > best.get(t, 1e18):
                continue
            for u, step in net[t]:
                if d + step < best.get(u, 1e18):
                    best[u], back[u] = d + step, t
                    heapq.heappush(todo, (d + step, u))
        if b not in back:
            return [a, b]
        way = [b]
        while way[-1] != a:
            way.append(back[way[-1]])
        return way[::-1]

    def map_points(self, name, quiet=False):
        """The map point(s) for a place as a day heading writes it: "Kandy", "Dambulla & Minneriya" (both),
        "Kandy or Ella" (the first), as (name, lower-case key). [] when it's not on the map (the airport).
        quiet: no warning for a place that isn't on the map (tour_route already gave it)."""
        name = name.replace("’", "'").strip()
        if " or " in name:
            name = name.split(" or ")[0]
        out = []
        for part in [x.strip() for x in name.split("&")]:
            if part.lower() in self.map_spots():
                out.append((part, part.lower()))
            elif not quiet and part.lower() not in ("airport", "south coast", "north coast", "east coast", "west coast"):
                print("Warning: no map point for the tour stop %r (add it to MAP_POINTS in build.py)" % part)
        return out

    def tour_route(self, t):
        """The places a tour stops at, in the order of its days, as (name, key); a place repeats when the tour
        comes back to it. Day tours have no day headings: their places are the ones the title names, in its order
        ("Sigiriya & Dambulla Day Trip"), else the first one the text names. A day trip "from Colombo" (or
        Negombo), as its title or tagline says, starts there, so its map shows the drive out too."""
        route = []
        for h in re.findall(r"^###\s+(.*)$", t.get("body", ""), flags=re.M):
            parts = h.split(" · ")
            if len(parts) > 2:
                for w in parts[1].split("→"):
                    for pt in self.map_points(w):
                        if not route or route[-1][1] != pt[1]:
                            route.append(pt)
        if not route and tour_days(t) == 1:
            start = re.search(r"\bfrom (colombo|negombo)\b", "%s %s" % (t["title"], t.get("tagline", "")), re.I)
            start = start.group(1).lower() if start else None
            for text, every in ((t["title"], True), (t.get("body", "")[:600], False)):
                where = lambda name: re.search(r"(?<![\w-])%s(?![\w-])" % re.escape(name), text, re.I)
                hit = sorted((where(p["short"]).start(), p["short"]) for p in self.site.places
                             if p["ll"] and where(p["short"]))
                hit = hit or sorted((where(k).start(), k.title()) for k in MAP_POINTS if where(k))
                hit = [n for _, n in hit if n.lower() != start]
                if hit:
                    route = [(n, n.lower()) for n in (hit if every else hit[:1])]
                    break
            if route and start:
                route.insert(0, (start.title(), start))
        return route

    def coast_rings(self):
        """The coast and the district borders as rings of points (the district shapes are "M x y l dx dy ..." paths)."""
        if not hasattr(self, "_rings"):
            self._rings = [ring for _, ring in self.district_rings()]
        return self._rings

    def region_at(self, xy):
        """The weather region (its number in best-time-to-visit.md) of a point on the island map: the region of the
        district it lies in, or of the nearest district for a point just off the coast. None without weather."""
        name = self.district_at(xy) if self.site.weather else None
        return self.site.weather["district_region"].get(name) if name else None

    def wx_at(self, xy):
        """The weather at a point on the island map: the nearest point with rain records (Site.rain_near), or
        without those its district's. {"name", "code" (12 letters), "c36" (36)}, or None."""
        w = self.site.weather
        if not w:
            return None
        if w["points"] and self.site.map:
            if not hasattr(self, "_wx_xy"):
                self._wx_xy = [(self.map_xy(p["ll"]), p) for p in w["points"]]
            return min(self._wx_xy, key=lambda q: (q[0][0] - xy[0]) ** 2 + (q[0][1] - xy[1]) ** 2)[1]
        return w["districts"].get(self.district_at(xy))

    def district_at(self, xy):
        """The district a point on the island map lies in, or the nearest one for a point just off the coast (None
        without the map)."""
        if not self.site.map:
            return None
        memo = self.__dict__.setdefault("_districts_seen", {})
        if xy not in memo:
            memo[xy] = self.find_district(xy)
        return memo[xy]

    def find_district(self, xy):
        x, y = xy
        inside, near = {}, (1e18, None)
        for name, ring in self.district_rings():
            for p, q in zip(ring, ring[1:] + ring[:1]):
                if (p[1] > y) != (q[1] > y) and x < p[0] + (y - p[1]) * (q[0] - p[0]) / (q[1] - p[1]):
                    inside[name] = not inside.get(name, False)
                d = (p[0] - x) ** 2 + (p[1] - y) ** 2
                if d < near[0]:
                    near = (d, name)
        return next((n for n, on in inside.items() if on), near[1])

    def district_rings(self):
        """Each district's outline as rings of points, with the district's name: [(name, ring)]."""
        if hasattr(self, "_drings"):
            return self._drings
        rings = []
        for dist in self.site.map["districts"]:
            ring, x, y, cmd = [], 0.0, 0.0, "M"
            toks = re.findall(r"[MmLlHhVvZz]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?", dist["d"])
            i = 0
            while i < len(toks):
                if toks[i].isalpha():
                    cmd = toks[i]
                    i += 1
                    if cmd in "Zz":
                        if len(ring) > 2:
                            rings.append((dist["name"], ring))
                        ring = []
                    continue
                if cmd in "Mm":
                    if len(ring) > 2:
                        rings.append((dist["name"], ring))
                    x, y = (float(toks[i]), float(toks[i + 1])) if cmd == "M" else (x + float(toks[i]), y + float(toks[i + 1]))
                    ring, cmd, i = [(x, y)], ("L" if cmd == "M" else "l"), i + 2
                    continue
                if cmd in "Ll":
                    x, y = (float(toks[i]), float(toks[i + 1])) if cmd == "L" else (x + float(toks[i]), y + float(toks[i + 1]))
                    i += 2
                elif cmd in "Hh":
                    x, i = (float(toks[i]) if cmd == "H" else x + float(toks[i])), i + 1
                else:
                    y, i = (float(toks[i]) if cmd == "V" else y + float(toks[i])), i + 1
                ring.append((x, y))
            if len(ring) > 2:
                rings.append((dist["name"], ring))
        self._drings = rings
        return rings

    def land_spans(self, y):
        """Where a level line across the map at height y is on land, west to east, as [a, b] pairs: where it
        crosses the coast, pairs of crossings per ring, joined across district borders."""
        spans = []
        for ring in self.coast_rings():
            xs = sorted(p[0] + (y - p[1]) * (q[0] - p[0]) / (q[1] - p[1])
                        for p, q in zip(ring, ring[1:] + ring[:1]) if (p[1] <= y < q[1]) or (q[1] <= y < p[1]))
            spans += list(zip(xs[0::2], xs[1::2]))
        spans.sort()
        joined = []
        for a, b in spans:
            if joined and a <= joined[-1][1] + 1.5:
                joined[-1][1] = max(joined[-1][1], b)
            else:
                joined.append([a, b])
        return joined

    def land_height(self, x, y):
        """How high the land is at a point of the map (0 the plains .. 1 the highest hills), from the soft bumps in HILLS."""
        if not hasattr(self, "_bumps"):
            self._bumps = [(self.map_xy((lat, lon)), s * self.site.map["projection"]["scale"], a) for lat, lon, s, a in HILLS]
        return min(1.0, sum(a * math.exp(-((x - p[0]) ** 2 + (y - p[1]) ** 2) / (2 * s * s)) for p, s, a in self._bumps))

    def land_colour(self, x, y):
        """The island's colour at a point of the map, as (r, g, b): warm sand in the dry north and east, fresh green
        in the wet south-west (roughly south-west of a line from Chilaw to Tangalle), then tea green and deep
        forest green as the land rises into the hills."""
        pr = self.site.map["projection"]
        lat, lon = pr["lat1"] - y / pr["scale"], x / (pr["cos"] * pr["scale"]) + pr["lon0"]

        def smooth(v, lo, hi):
            t = max(0.0, min(1.0, (v - lo) / (hi - lo)))
            return t * t * (3 - 2 * t)

        def mix(c1, c2, t):
            return tuple(c1[i] + (c2[i] - c1[i]) * t for i in range(3))

        dry, wet, tea, high = [tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) for c in (LAND_DRY, LAND_WET, LAND_TEA, LAND_HIGH)]
        h = self.land_height(x, y)
        c = mix(dry, wet, smooth((7.6 - lat) * .8 + (80.6 - lon) * 1.6, .3, 1.4))
        c = mix(c, tea, smooth(h, .12, .38))
        return mix(c, high, smooth(h, .38, .75))

    def ridge_lift(self, x, y):
        """Where a point of the island shows on the ridge map (write_ridge_map): raised by the land's height."""
        return x, y - self.land_height(x, y) * RIDGE_LIFT

    def write_ridge_map(self):
        """The island for the destinations map ({{place-map}}): level lines that rise where the land rises
        (RIDGE_LIFT at the highest hills), each nearer line hiding the ones behind it, so the hill country stands
        up out of the plains. Each line takes the land's colours along it (land_colour), and pale lines ripple out
        into the sea as on the tour maps. /img/sri-lanka-ridges.svg, and /img/sri-lanka-ridges-sun.svg: the same
        lines in yellows, which show through around the place being pointed at or chosen (site.js)."""
        mp = self.site.map
        vx, vy, vw, vh = TMAP_VB
        gap = 8.0
        fills, lines, grads = [], [], []
        y = gap / 2
        while y < mp["height"]:
            for a, b in self.land_spans(y):
                if b - a < 4:
                    continue
                n = max(2, int((b - a) / 3) + 1)
                pts = thin_run([self.ridge_lift(a + (b - a) * j / (n - 1), y) for j in range(n)], .12)
                line = " ".join("%.1f %.1f" % p for p in pts)
                # behind the line, down to where it would lie flat: paper, hiding the lines further back
                fills.append("M%sL%.1f %.1fL%.1f %.1fZ" % (line, b, y + 1, a, y + 1))
                # the line's colours: sampled along it, keeping only the stops a straight blend can't put back
                k = max(2, int((b - a) / 14) + 1)
                xs = [a + (b - a) * j / (k - 1) for j in range(k)]
                cols = [self.land_colour(x, y) for x in xs]
                keep = {0, k - 1}
                for ch in range(3):   # red, green, blue
                    keep |= {xs.index(x) for x, _ in thin_run([(x, c[ch]) for x, c in zip(xs, cols)], 4)}
                keep = sorted(keep)
                gid = "r%d" % len(grads)
                grads.append('<linearGradient id="%s" gradientUnits="userSpaceOnUse" x1="%.1f" x2="%.1f" y1="0" y2="0">%s</linearGradient>' % (
                    gid, a, b, "".join('<stop offset="%.3f" stop-color="#%02x%02x%02x"/>' % (
                        (xs[j] - a) / (b - a), *(int(round(v)) for v in cols[j])) for j in keep)))
                lines.append((gid, line))
            y += gap
        cx, cy = self.map_xy((6.95, 80.75))
        sea_x, sea_y = mp["width"] / 2, mp["height"] / 2
        sea = (
            '<radialGradient id="f"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#fff" stop-opacity=".7"/>'
            '<stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>'
            '<mask id="m" maskUnits="userSpaceOnUse" x="{x}" y="{y}" width="{w}" height="{h}">'
            '<ellipse cx="{ex}" cy="{ey}" rx="{rx}" ry="{ry}" fill="url(#f)"/></mask>'
        ).format(x=vx, y=vy, w=vw, h=vh, ex=sea_x, ey=sea_y, rx=sea_x + 120, ry=sea_y + 90)
        sea_lines = '<path d="%s" stroke="#29abe2" stroke-width="1" stroke-opacity=".24" mask="url(#m)"/>' % "".join(
            "M%g %.1fH%g" % (vx, gap / 2 + k * gap, vx + vw) for k in range(int(vy / gap) - 1, int((vy + vh) / gap) + 1))
        # each line is drawn after the paper behind it, row by row from the north, so a nearer line hides the far ones
        rows = "".join('<path fill="#fff" stroke="none" d="%s"/><path stroke="url(#%s)" d="M%s"/>' % (f, g, l)
                       for f, (g, l) in zip(fills, lines))
        rows_sun = "".join('<path fill="#fff" stroke="none" d="%s"/><path d="M%s"/>' % (f, l) for f, (_, l) in zip(fills, lines))
        head = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="%g %g %g %g">' % TMAP_VB
        with open(os.path.join(OUT, "img", "sri-lanka-ridges.svg"), "w", encoding="utf-8") as f:
            f.write(head + '<defs>%s%s</defs>%s<g fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">%s</g></svg>'
                    % (sea, "".join(grads), sea_lines, rows))
        with open(os.path.join(OUT, "img", "sri-lanka-ridges-sun.svg"), "w", encoding="utf-8") as f:
            f.write(head + '<defs><radialGradient id="s" gradientUnits="userSpaceOnUse" cx="%.0f" cy="%.0f" r="560">'
                    '<stop offset="0" stop-color="#d27400"/><stop offset=".3" stop-color="#e59406"/><stop offset=".62" stop-color="#f0b414"/>'
                    '<stop offset="1" stop-color="#f6c62a"/></radialGradient></defs>'
                    '<g fill="none" stroke="url(#s)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">%s</g></svg>'
                    % (cx, cy, rows_sun))

    def write_lines_map(self):
        """The island drawn as fine engraved lines, shared by every tour's map: /img/sri-lanka-lines.svg in blues
        (deep blue in the hills, pale toward the coast, with pale lines rippling out into the sea) and
        /img/sri-lanka-lines-sun.svg, the same island in yellows, which shows through where the pointer is.
        Each line is a thin ribbon cut to the coast: it swells where the land rises and tapers to a point at
        both ends, the way an engraver's line does."""
        mp = self.site.map
        vx, vy, vw, vh = TMAP_VB
        height = self.land_height

        gap, thin, thick = 7.0, 2.1, 5.8
        ribbons = []
        y = gap / 2
        while y < mp["height"]:
            for a, b in self.land_spans(y):
                if b - a < 4:
                    continue
                n = max(2, int((b - a) / 4) + 1)
                pts = []
                for j in range(n):
                    x = a + (b - a) * j / (n - 1)
                    taper = min(1.0, (x - a) / 4, (b - x) / 4)
                    pts.append((x, (thin + (thick - thin) * height(x, y)) * (.5 + .5 * taper)))
                pts = thin_run(pts, .05)
                top = " ".join("%.1f %.2f" % (x, y - w / 2) for x, w in pts)
                bottom = " ".join("%.1f %.2f" % (x, y + w / 2) for x, w in reversed(pts))
                ribbons.append("M%sL%sZ" % (top, bottom))
            y += gap
        land = "".join(ribbons)
        cx, cy = self.map_xy((6.95, 80.75))
        sea_x, sea_y = mp["width"] / 2, mp["height"] / 2

        def art(stops, sea):
            return (
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}"><defs>'
                '<radialGradient id="g" gradientUnits="userSpaceOnUse" cx="{cx:.0f}" cy="{cy:.0f}" r="560">{stops}</radialGradient>'
                '{sea_defs}</defs>{sea}<path fill="url(#g)" d="{land}"/></svg>'
            ).format(vb="%g %g %g %g" % TMAP_VB, cx=cx, cy=cy, land=land, stops="".join(
                '<stop offset="%s" stop-color="%s"/>' % s for s in stops),
                sea_defs=('<radialGradient id="f"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#fff" stop-opacity=".7"/>'
                          '<stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>'
                          '<mask id="m" maskUnits="userSpaceOnUse" x="{x}" y="{y}" width="{w}" height="{h}">'
                          '<ellipse cx="{ex}" cy="{ey}" rx="{rx}" ry="{ry}" fill="url(#f)"/></mask>').format(
                    x=vx, y=vy, w=vw, h=vh, ex=sea_x, ey=sea_y, rx=sea_x + 120, ry=sea_y + 90) if sea else "",
                sea=('<path d="%s" stroke="#29abe2" stroke-width="1" stroke-opacity=".3" mask="url(#m)"/>' % "".join(
                    "M%g %.1fH%g" % (vx, gap / 2 + k * gap, vx + vw) for k in range(int(vy / gap) - 1, int((vy + vh) / gap) + 1)))
                if sea else "")

        os.makedirs(os.path.join(OUT, "img"), exist_ok=True)
        for name, stops, sea in (("sri-lanka-lines.svg", (("0", "#16498c"), (".3", "#1d6cb2"), (".62", "#2394d4"), ("1", "#36abe2")), True),
                                 ("sri-lanka-lines-sun.svg", (("0", "#d27400"), (".3", "#e59406"), (".62", "#f0b414"), ("1", "#f6c62a")), False)):
            with open(os.path.join(OUT, "img", name), "w", encoding="utf-8") as f:
                f.write(art(stops, sea))

    def tour_map(self, t):
        """The engraved island (write_lines_map) with the tour's own route on it: a gold line that draws itself
        along the roads (ROADS) from stop to stop in the order of the days, and a dot and a name at each place
        (the start in sky blue). Names go out to sea on the coasts and dodge each other where places are close.
        Pointing at the island lights it up in yellow around the pointer (site.js moves the round mask)."""
        mp = self.site.map
        if not mp:
            return ""
        vx, vy, vw, vh = TMAP_VB
        W = mp["width"]
        path, marks, names, _ = self.route_art(t)
        # a small north arrow in the sea at the bottom right
        north = ('<g class="tm-north" transform="translate(%g %g)"><path d="M0 -26 7 4 0 -2 -7 4Z"/><text y="22" text-anchor="middle">N</text></g>'
                 % (W + 10, mp["height"] - 30))
        label = "Map of Sri Lanka" + (": " + ", ".join(names) if names else "")
        return (
            '<figure class="tmap"><svg viewBox="{vb}" role="img" aria-label="{label}"><defs>'
            '<radialGradient id="tm-glow"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#fff"/>'
            '<stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>'
            '<mask id="tm-spot" maskUnits="userSpaceOnUse" x="{vx}" y="{vy}" width="{vw}" height="{vh}">'
            '<circle class="tm-spot" cx="0" cy="0" r="0" fill="url(#tm-glow)"/></mask></defs>'
            '<image class="tm-art" href="/img/sri-lanka-lines.svg" x="{vx}" y="{vy}" width="{vw}" height="{vh}"/>'
            '<image class="tm-art tm-sun" href="/img/sri-lanka-lines-sun.svg" x="{vx}" y="{vy}" width="{vw}" height="{vh}" mask="url(#tm-spot)"/>'
            '{line}{marks}{north}</svg><figcaption class="tm-credit">{credit}</figcaption></figure>'
        ).format(vb="%g %g %g %g" % TMAP_VB, label=esc(label), vx=vx, vy=vy, vw=vw, vh=vh, marks=marks, north=north,
                 line=('<path class="tm-edge" d="%s" pathLength="1"/><path class="tm-line" d="%s" pathLength="1"/>' % (path, path))
                 if path else "", credit=esc(mp.get("credit", "")))

    def route_art(self, t, fs=20, ls=1.2, weather=False):
        """A tour's route on the island map (in its own units): the line along the roads (ROADS) from stop to stop
        in the order of the days, smoothed, and a dot and a name at each place, at its first visit (the start in sky
        blue). weather: each stop also says its weather region (data-r), for the island on /tours/.
        Returns (path, marks, names, regions): the line ("" for a single place), the dots and names as SVG, and the
        places' names and weather regions in order."""
        route, spots = self.tour_route(t), self.map_spots()
        # the line: along the roads between stops, then smoothed (Catmull-Rom turned into curves the browser can
        # draw). Each bend is kept shorter than the hop it's on, so short hops between close towns don't loop.
        pts, at = [], []   # the points the line goes through, and where each stop is among them
        for i, (_, key) in enumerate(route):
            way = [key] if i == 0 else self.road_way(route[i - 1][1], key)[1:]
            for k in way:
                xy = spots[k]
                if not pts or math.dist(pts[-1], xy) > 2:
                    pts.append(xy)
            at.append(len(pts) - 1)
        path, along = "", [0.0]

        def bend(dx, dy, most):
            size = math.hypot(dx, dy) / 6
            k = min(1, most / size) if size else 0
            return dx / 6 * k, dy / 6 * k

        if len(pts) > 1:
            path = "M%.1f %.1f" % pts[0]
            for i in range(len(pts) - 1):
                p0, p1, p2 = pts[max(i - 1, 0)], pts[i], pts[i + 1]
                p3 = pts[min(i + 2, len(pts) - 1)]
                hop = math.dist(p1, p2)
                a, b = bend(p2[0] - p0[0], p2[1] - p0[1], hop * .4), bend(p3[0] - p1[0], p3[1] - p1[1], hop * .4)
                path += "C%.1f %.1f %.1f %.1f %.1f %.1f" % (p1[0] + a[0], p1[1] + a[1], p2[0] - b[0], p2[1] - b[1], p2[0], p2[1])
                along.append(along[-1] + hop)
        total = along[-1] or 1
        # one dot and name per place, at its first visit
        stops, seen = [], set()
        for (name, key), i in zip(route, at):
            if key not in seen:
                seen.add(key)
                stops.append((name, spots[key][0], spots[key][1], along[i] / total))
        names = self.name_spots([(name.upper(), x, y) for name, x, y, _ in stops], fs, ls, snug=True)
        marks, regions = [], []
        for k, ((name, x, y, d), best) in enumerate(zip(stops, names)):
            r = self.region_at((x, y)) if weather else None
            regions.append(r)
            marks.append('<g class="tm-stop{start}" style="--d:{d:.3f}"{r}><circle cx="{x:.1f}" cy="{y:.1f}" r="{rad}"/>'
                         '<text x="{tx:.1f}" y="{ty:.1f}" text-anchor="{a}">{txt}</text></g>'.format(
                             start=" start" if k == 0 else "", d=d, x=x, y=y, rad=8 if k == 0 else 6.5,
                             r=' data-r="%s"' % r if r is not None else "",
                             tx=best[0], ty=best[1], a=best[2], txt=esc(name.upper())))
        return path, "".join(marks), [s[0] for s in stops], regions

    def name_spots(self, dots, fs, ls=1.2, cw=.66, g=13, room=0, keep=9, clear=False, snug=False):
        """Where to write each name beside its dot on the engraved island, as (x, y, text-anchor) in TMAP_VB units.
        A name tries the side out to sea first, then the other side, above, below and the corners, and takes the
        first spot that doesn't cover another name or dot. dots: [(name as written, x, y)]; cw: a letter's width
        as a share of the font size (.66 for capitals); room: how far past the map's sides a name may reach;
        keep: how far a name stays from the other dots. clear: for crowded maps - the most crowded places choose
        first, and a name whose nearest dot isn't its own (so it could be read as another place's) is avoided.
        snug: names measured a little closer (narrow spaces, margin may cross the map's edge), for the tour maps."""
        vx, vy, vw, vh = TMAP_VB
        vx, vw = vx - room, vw + 2 * room
        W = self.site.map["width"]
        boxes = [(x - keep, y - keep, x + keep, y + keep) for _, x, y in dots]
        out = [None] * len(dots)
        order = list(range(len(dots)))
        if clear:
            order.sort(key=lambda k: -sum(math.hypot(x - dots[k][1], y - dots[k][2]) < 90 for _, x, y in dots))

        def gap_to(b, px, py):   # how far a point is from a name's box
            return math.hypot(max(b[0] - px, 0, px - b[2]), max(b[1] - py, 0, py - b[3]))

        for k in order:
            txt, x, y = dots[k]
            # snug (the tour maps): a space counts about a third as wide as a capital, so "ARUGAM BAY" fits over its
            # dot by the east coast instead of crowding Ella's name
            w = sum((cw * fs if ch != " " or not snug else .3 * fs) + ls for ch in txt)
            sides = [(x + g, y + fs * .36, "start"), (x - g, y + fs * .36, "end")]
            if x < W * .4:
                sides.reverse()
            cands = sides + [(x, y - g - 2, "middle"), (x, y + g + fs * .78, "middle"), (x + g, y - fs * .55, "start"),
                             (x + g, y + fs * 1.15, "start"), (x - g, y - fs * .55, "end"), (x - g, y + fs * 1.15, "end")]

            def box(c):
                x0 = c[0] if c[2] == "start" else c[0] - w if c[2] == "end" else c[0] - w / 2
                return (x0 - 3, c[1] - fs * .8, x0 + w + 3, c[1] + fs * .15)

            def cost(b):
                # (snug: the name itself must stay on the map; its 3-unit margin, which keeps names apart, may not)
                m = 3 if snug else 0
                c = 0 if vx <= b[0] + m and b[2] - m <= vx + vw and vy <= b[1] and b[3] <= vy + vh else 1e6
                for j, q in enumerate(boxes):
                    if j == k:   # its own dot: just not on top of it
                        q = (x - 9, y - 9, x + 9, y + 9)
                    ox, oy = min(b[2], q[2]) - max(b[0], q[0]), min(b[3], q[3]) - max(b[1], q[1])
                    if ox > 0 and oy > 0:
                        c += ox * oy
                if clear:
                    own = gap_to(b, x, y)
                    c += sum(400 for j, (_, ox, oy) in enumerate(dots) if j != k and gap_to(b, ox, oy) < own + 8)
                return c

            best = min(cands, key=lambda c: cost(box(c)))
            boxes.append(box(best))
            out[k] = best
        return out

    def place_blurb(self, p, most=200):
        """The first sentence (or two, when the first is short) of a place's opening words, as plain text."""
        para = next((x for x in re.split(r"\n\s*\n", p.get("body", "").strip())
                     if x.strip() and not x.lstrip().startswith(("[", "!", "*", "-", "#", ":"))), "")
        text = re.sub(r"\[([^\]]*)\]\([^)]*\)(\{[^}]*\})?", r"\1", para)
        text = " ".join(re.sub(r"[*_]", "", text).split())
        out = ""
        for s in re.findall(r"[^.!?]+[.!?]+(?=\s|$)", text):
            if out and len(out) + len(s) > most:
                break
            out += s
            if len(out) >= 90:
                break
        return out.strip() or text[:most]

    def place_map(self):
        """{{place-map}} on /destinations/: every destination on the ridge-lines island (write_ridge_map). Pointing at
        a place lights it up, and the island turns yellow around it; choosing it (a click or a tap) shows its card
        beside the map: photo, a few words, best months, three sights, the tours that stop there and the places
        close by. On phones the card is a sheet from the bottom. Without JavaScript the pins and the list beside
        the map are plain links to the place pages (site.js)."""
        mp = self.site.map
        if not mp:
            return ""
        vx, vy, vw, vh = TMAP_VB
        places = [p for p in self.site.places if p["ll"]]
        real = [self.map_xy(p["ll"]) for p in places]
        # pins where the places are (not raised with the hills: raised, the hill towns crowd together and their names
        # get muddled), pushed apart a little where two would sit on top of each other (Weligama and Mirissa are 4 km apart)
        pts, apart = [list(xy) for xy in real], 26
        for _ in range(60):
            for i in range(len(pts)):
                for j in range(i + 1, len(pts)):
                    dx, dy = pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]
                    dist = math.hypot(dx, dy) or .01
                    if dist < apart:
                        k = (apart - dist) / 2 / dist
                        pts[i][0] -= dx * k
                        pts[i][1] -= dy * k
                        pts[j][0] += dx * k
                        pts[j][1] += dy * k
        # names: capitals on big screens, and bigger plain names on phones, where the map is small
        big = self.name_spots([(p["short"].upper(), x, y) for p, (x, y) in zip(places, pts)], 18, room=60, keep=14, clear=True)
        small = self.name_spots([(p["short"], x, y) for p, (x, y) in zip(places, pts)], 30, 0, .56, 15, room=36, keep=18, clear=True)
        pins = []
        for p, (x, y), a, b in zip(places, pts, big, small):
            pins.append(
                '<a class="pm-pin" href="{url}" data-slug="{slug}" data-x="{x:.1f}" data-y="{y:.1f}" aria-label="{name}" data-pt="{name}">'
                '<circle class="pm-hit" cx="{x:.1f}" cy="{y:.1f}" r="20"/><circle class="pm-ring" cx="{x:.1f}" cy="{y:.1f}" r="8"/>'
                '<circle class="pm-dot" cx="{x:.1f}" cy="{y:.1f}" r="7.5"/>'
                '<text class="pm-big" x="{ax:.1f}" y="{ay:.1f}" text-anchor="{aa}">{up}</text>'
                '<text class="pm-small" x="{bx:.1f}" y="{by:.1f}" text-anchor="{ba}">{short}</text></a>'.format(
                    url=p["url"], slug=p["slug"], x=x, y=y, name=esc(p["name"]), ax=a[0], ay=a[1], aa=a[2],
                    up=esc(p["short"].upper()), bx=b[0], by=b[1], ba=b[2], short=esc(p["short"])))
        north = ('<g class="tm-north" transform="translate(%g %g)"><path d="M0 -26 7 4 0 -2 -7 4Z"/><text y="22" text-anchor="middle">N</text></g>'
                 % (mp["width"] + 10, mp["height"] - 30))
        # beside the map: the places by region (before anything is chosen), and one card per place
        start = "".join(
            '<div class="pm-reg"><p class="pm-reg-n">{r}</p><ul>{items}</ul></div>'.format(r=esc(region), items="".join(
                '<li><a href="{url}" data-slug="{slug}">{name}</a></li>'.format(url=p["url"], slug=p["slug"], name=esc(p["short"]))
                for p in places if p.get("region") == region))
            for region in self.regions())
        cards = []
        for p, xy in zip(places, real):
            main = p.get("image")
            sights = [(esc(alt or "").strip(), src) for alt, src in re.findall(r"!\[([^\]]*)\]\(([^)\s]+)", p.get("body", "")) if src != main][:3]
            tours = self.place_tours(p)
            near = sorted((math.dist(xy, q_xy), q) for q, q_xy in zip(places, real) if q is not p)
            near = [q for dist, q in near[:3] if dist < 130]
            best = month_runs(p["season"]) if p["season"] else ""
            cards.append(
                '<article class="pm-place" data-slug="{slug}" aria-labelledby="pm-{slug}">'
                '<button type="button" class="pm-back" aria-label="Back to all places"><span class="pm-back-t">{arrow}All places</span>'
                '<span class="pm-x" aria-hidden="true">×</span></button>'
                '<div class="pm-top"><span class="pm-ph"><img src="{img}" alt="" loading="lazy"></span>'
                '<div class="pm-head"><p class="pm-kick">{region}</p><h3 class="pm-name" id="pm-{slug}">{name}</h3>'
                '<p class="pm-tag">{tag}</p>{best}</div></div>'
                '<p class="pm-say">{say}</p>'
                '{sights}{tours}'
                '<div class="pm-end"><p class="pm-go"><a class="btn" href="{url}">Explore {name}{arrow}</a></p>'
                '{near}</div></article>'.format(
                    slug=p["slug"], url=p["url"], img=esc(main), region=esc(p.get("region", "")), name=esc(p["name"]),
                    tag=esc(p.get("tagline", "")), arrow=ICON["arrow"], say=esc(self.place_blurb(p)),
                    best=('<p class="pm-best">%sBest %s</p>' % (ICON["sun"], best)) if best else "",
                    sights=('<div class="pm-block"><p class="pm-label">Top sights</p><ul class="pm-sights">%s</ul></div>' % "".join(
                        '<li><span class="pm-sph"><img src="%s" alt="" loading="lazy"></span><span class="pm-sn">%s</span></li>'
                        % (esc(src), alt) for alt, src in sights)) if sights else "",
                    tours=('<div class="pm-block"><p class="pm-label">{n} tour{s} stop{s2} here</p><ul class="pm-tours">{rows}</ul>{more}</div>'.format(
                        n=len(tours), s="" if len(tours) == 1 else "s", s2="s" if len(tours) == 1 else "",
                        rows="".join('<li><a href="{u}"><span class="pm-tt">{t}</span><span class="pm-td">{d}</span></a></li>'.format(
                            u=t["url"], t=esc(t["title"]), d="Day trip" if tour_days(t) == 1 else esc(t.get("duration", "")))
                            for t in tours[:3]),
                        # (the page-change screen names where it goes, "Tours that visit / Kandy", not "and 2 more")
                        more=('<a class="pm-more" href="%s#tours" data-pt-lead="Tours that visit" data-pt="%s">and %d more</a>'
                              % (p["url"], esc(p["name"]), len(tours) - 3)) if len(tours) > 3 else ""))
                    if tours else '<div class="pm-block"><p class="pm-label">Tours</p><p class="pm-none">No set tour stops here yet. '
                                  'We can plan the days around it.</p></div>',
                    near=('<p class="pm-near"><span>Close by</span>%s</p>' % "".join(
                        '<button type="button" data-go="%s">%s</button>' % (q["slug"], esc(q["short"])) for q in near)) if near else ""))
        return (
            '<div class="pmap">'
            '<figure class="pm-map"><svg viewBox="{vb}" role="group" aria-label="Map of Sri Lanka with our {n} destinations">'
            '<defs><radialGradient id="pm-glow"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="#fff"/>'
            '<stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>'
            '<mask id="pm-mask" maskUnits="userSpaceOnUse" x="{vx}" y="{vy}" width="{vw}" height="{vh}">'
            '<circle class="pm-spot" cx="0" cy="0" r="0" fill="url(#pm-glow)"/></mask></defs>'
            '<image class="pm-art" href="/img/sri-lanka-ridges.svg" x="{vx}" y="{vy}" width="{vw}" height="{vh}"/>'
            '<image class="pm-art" href="/img/sri-lanka-ridges-sun.svg" x="{vx}" y="{vy}" width="{vw}" height="{vh}" mask="url(#pm-mask)"/>'
            '<g class="pm-pins">{pins}</g>{north}</svg>'
            '<figcaption class="tm-credit">{credit}</figcaption></figure>'
            '<div class="pm-side"><div class="pm-start"><p class="pm-hint"><span class="pm-hint-dot" aria-hidden="true"></span>'
            'Choose a place on the map</p><div class="pm-regions">{start}</div></div>{cards}</div>'
            '</div>'
        ).format(vb="%g %g %g %g" % TMAP_VB, n=len(places), vx=vx, vy=vy, vw=vw, vh=vh, pins="".join(pins), north=north,
                 credit=esc(mp.get("credit", "")), start=start, cards="".join(cards))

    def place_tours(self, p):
        """Tours that stop at place p: a day heading names it ("Day 4 · Kandy → Ella · …"); for tours without
        day headings (the day tours), the name is in the title. Most days there first."""
        found = []
        for t in self.site.tours:
            heads = [h.split(" · ") for h in re.findall(r"^###\s+(.*)$", t["body"], flags=re.M)]
            places = [h[1] for h in heads if len(h) > 2]
            days = sum(1 for w in places if self.place_match(p, w))
            if days or (not places and self.place_match(p, t["title"])):
                found.append((-days, t.get("order", 99), t))
        return [t for _, _, t in sorted(found, key=lambda f: f[:2])]

    def month_strip(self, code):
        names = {"G": "best", "M": "mixed", "R": "rainy"}
        return ('<div class="mstrip" role="img" aria-label="Weather through the year: best %s">%s</div>'
                '<p class="mstrip-key"><span class="G">Best</span><span class="M">Mixed</span><span class="R">Rainy</span></p>') % (
            esc(month_runs(code)), "".join('<span class="%s" title="%s: %s">%s</span>' % (c, MONTHS[i], names[c], MONTHS[i][0])
                                         for i, c in enumerate(code)))

    def card_post(self, p):
        return (
            '<article class="card post-card"><a class="card-link" href="{url}"><div class="card-img"><img src="{img}" alt="" loading="lazy"></div>'
            '<div class="card-body"><p class="card-type">{date}{cat}</p><h3>{title}</h3><p>{summary}</p><span class="more">Read more {arrow}</span></div></a></article>'
        ).format(url=esc(p["url"]), img=esc(p.get("image")), date=self.nice_date(p["date"]),
                 cat=(" · " + esc(p["category"])) if p.get("category") else "", title=esc(p["title"]),
                 summary=esc(p.get("summary", "")), arrow=ICON["arrow"])

    def post_cards(self, which):
        posts = self.site.posts[:3] if which == "latest" else self.site.posts
        return '<div class="grid cards3">%s</div>' % "".join(self.card_post(p) for p in posts)

    @staticmethod
    def nice_date(d):
        try:
            return datetime.date.fromisoformat(d).strftime("%d %B %Y").lstrip("0")
        except ValueError:
            return d

    def slider(self):
        slides = []
        for n, row in enumerate(self.current.get("slides") or []):
            c = split_row(row) + ["", "", "", "", ""]
            h = "h1" if n == 0 else "h2"
            slides.append(
                '<div class="slide{act}" style="background-image:url(\'{img}\')"><div class="wrap">'
                '<p class="kicker">{k}</p><{h}>{t}</{h}><p class="slide-btns"><a class="btn gold" href="{link}">{btn}</a>'
                '<a class="btn ghost" href="/contact-us/#plan">Plan My Trip</a></p></div></div>'.format(
                    act=" active" if n == 0 else "", img=esc(c[0]), k=esc(c[1]), h=h, t=esc(c[2]), btn=esc(c[3]), link=esc(c[4])))
        dots = "".join('<button type="button" aria-label="Slide %d"%s></button>' % (i + 1, ' class="active"' if i == 0 else "")
                       for i in range(len(slides)))
        return '<section class="slider" aria-label="Highlights">%s<div class="dots">%s</div></section>' % ("".join(slides), dots)

    def home_hero(self):
        """The big first screen on the home page (settings live in content/pages/home.md)."""
        p = self.current

        def parts(key, n):
            return (split_row(p.get(key) or "") + [""] * n)[:n]

        first, accent, last = parts("hero_title", 3)
        btn_text, btn_link = parts("hero_button", 2)
        title = "".join(('<span>%s</span>' % esc(first) if first else "",
                         ' <em>%s</em>' % esc(accent) if accent else "",
                         ' <span>%s</span>' % esc(last) if last else ""))
        facts = "".join('<li><strong>%s</strong>%s</li>' % tuple(esc(x) for x in (split_row(r) + [""])[:2])
                        for r in (p.get("hero_facts") or []))
        place = p.get("hero_place")
        # optional looping film over the photo (hero_video_files in home.md). Each row is one version of the film,
        # cut in two parts: site.js plays the first row this device can play smoothly (the last row for each
        # screen is the plain one every device plays), downloading part 1 at once and part 2 while part 1 plays
        video, places = "", ""
        files = []
        for r in (p.get("hero_video_files") or []):
            screen, size, fps, codec, kbps, part1, part2 = (split_row(r) + [""] * 7)[:7]
            w, _, h = size.partition("x")
            files.append([screen, int(w or 0), int(h or 0), float(fps or 30), codec, int(kbps or 0), part1, part2])
        if not files and p.get("hero_video"):
            # the older, simpler setting: one whole file for computers and one for phones
            files = [["wide", 1920, 1080, 30.0, "avc1.640028", 2000, p.get("hero_video"), ""],
                     ["tall", 720, 1280, 30.0, "avc1.640028", 1200, p.get("hero_video_phone") or p.get("hero_video"), ""]]
        if files:
            video = ('<video class="hh-video" muted playsinline preload="none" aria-hidden="true" tabindex="-1"'
                     " data-files='%s'></video>" % esc(json.dumps(files)))
            rows = [(split_row(r) + [""])[:2] for r in (p.get("hero_video_places") or [])]
            if rows:
                places = " data-places='%s'" % esc(json.dumps([[float(r[0] or 0), r[1]] for r in rows], ensure_ascii=False))
        foot = ""
        if facts or place:
            foot = '<div class="hh-foot">%s%s</div>' % (
                '<ul class="hh-facts">%s</ul>' % facts if facts else "",
                '<p class="hh-place"%s>%s<span>%s</span></p>' % (places, ICON["pin"], esc(place)) if place else "")
        wa = self.s.get("whatsapp")
        return (
            '<section class="hero-home" aria-label="Welcome">'
            '<div class="hh-media">'
            '<picture>{wide_src}<img class="hh-photo" src="{img}" alt="{alt}" style="--focus:{focus};--focus-wide:{focus_wide}" fetchpriority="high" decoding="async"></picture>'
            '{video}</div>'
            '<div class="hh-shade"></div>'
            '<div class="wrap hh-inner">'
            '<p class="hh-kicker">{kicker}</p>'
            '<h1 class="hh-title">{title}</h1>'
            '<p class="hh-text">{text}</p>'
            '<p class="hh-btns"><a class="btn gold" href="{link}">{btn}{arrow}</a>{wa}</p>'
            '{foot}'
            '</div>'
            '</section>'
        ).format(
            img=esc(p.get("hero_photo_phone") or p.get("image")),
            wide_src=('<source media="(min-width: 761px)" srcset="%s">' % esc(p.get("image"))) if p.get("hero_photo_phone") else "",
            alt=esc(p.get("hero_photo_alt")), focus=esc(p.get("hero_focus") or "50% 50%"),
            focus_wide=esc(p.get("hero_focus_wide") or p.get("hero_focus") or "50% 50%"),
            kicker=esc(p.get("hero_kicker")), title=title,
            text=esc(p.get("hero_text")), link=esc(btn_link or "/contact-us/#plan"), btn=esc(btn_text or "Plan your trip"),
            arrow=ICON["arrow"],
            wa=('<a class="btn ghost" href="https://wa.me/%s" target="_blank" rel="noopener">%sWhatsApp us</a>'
                % (esc(wa), ICON["whatsapp"])) if wa else "",
            foot=foot, video=video,
        )

    # ---------------------------------------------------------- weather: month question, monsoon dial, month guide
    # (the facts live in content/pages/best-time-to-visit.md and in each tour's best_months / mixed_months)
    def weather_data(self):
        """The weather facts as JSON for site.js: month names, regions, what's on, and each tour's months."""
        w = self.site.weather
        mp = self.month_pages()
        data = {"months": MONTHS, "guide": w["url"], "events": w["events"],
                # each region: name, places, its months (12 letters) and its thirds of a month (36)
                "regions": [[r["name"], r["places"], r["code"], r["c36"]] for r in w["regions"]],
                "tours": [[t["title"], t["url"], t["season"]] for t in self.site.tours if t.get("season")],
                # each month's own page ("" while it has none): "Read the January guide" goes there
                "pages": [mp.get(m, "") for m in range(12)]}
        return '<script type="application/json" id="sb-weather">%s</script>' % (
            json.dumps(data, ensure_ascii=False).replace("</", "<\\/"))

    def tours_for(self, m, limit):
        """Tours at their best in month m (multi-day tours first, as in the tour order)."""
        return [t for t in self.site.tours if t.get("season") and t["season"][m] == "G"][:limit]

    def sunny_line(self, m):
        sunny = [r["name"] for r in self.site.weather["regions"] if r["code"][m] == "G"]
        return "Sunniest: " + ", ".join(sunny) if sunny else "Showers almost everywhere"

    def month_scores(self, tours):
        """For a group of tours, how many have sunny weather along their route (tour_wx) in each month and in each
        third of a month, and how many have any weather at all: (12 numbers, 36 numbers, n)."""
        wx = [self.tour_wx(t) for t in tours if self.tour_wx(t)[0]]
        return ([sum(1 for c, _ in wx if c[m] == "G") for m in range(12)],
                [sum(1 for _, c in wx if c[k] == "G") for k in range(36)], len(wx))

    def month_bar(self, tours):
        """'When are you travelling?' above a category's tours: the tour finder's when-slider (site.js whenSlider),
        the year in thirds of a month, the same on every page that asks for a month. Moving it puts the tours that
        suit the month first (site.js); "Any month" puts them back in their usual order. data-g and data-g3: for each
        month and each third of a month, how many of the tours have sunny weather along their route then."""
        if not self.site.weather:
            return ""
        g12, g36, n = self.month_scores(tours)
        return (
            '<div class="month-bar" data-grid="#cat-tours" data-n="{n}" data-g="{gs}" data-g3="{g3}">'
            '<div class="mb-head"><p class="mb-ask">When are you travelling?</p>'
            '<button type="button" class="mb-any" data-m="-1" aria-pressed="true">Any month</button>'
            '<a class="mb-guide" href="{url}">Month-by-month guide{arrow}</a></div>'
            '<div class="mb-when"><div class="sl"></div></div>'
            '<div class="mb-foot"><p class="mb-note" aria-live="polite">Pick your month and we’ll put the tours that suit it first.</p></div>'
            '</div>'
        ).format(url=self.site.weather["url"], arrow=ICON["arrow"], n=n, gs=",".join(map(str, g12)), g3=",".join(map(str, g36)))

    def month_ask(self, c):
        """Full-screen 'When are you travelling?' on the category's own photo. site.js opens it only when the visitor
        has just clicked through from another page of this site and hasn't picked a month yet - never for someone
        arriving straight from Google (search engines penalise pages that open with a pop-up).
        The month is the tour finder's when-slider in white (site.js whenSlider), the same on every page that asks
        for a month. Moving it says how many of the tours are at their best and which parts of the island are
        sunniest (site.js); "Show my tours" then lifts the question away and the tours below are sorted for it."""
        if not self.site.weather:
            return ""
        focus = ' style="object-position:%s"' % esc(c["focus"]) if c.get("focus") else ""
        g12, g36, n = self.month_scores(self.tours_in(c["slug"]))
        return (
            '<div class="month-ask" role="dialog" aria-modal="true" aria-labelledby="ma-title" data-n="{n}" data-g="{gs}" data-g3="{g3}" hidden>'
            '<img class="ma-photo" src="{img}" alt=""{focus}><div class="ma-shade"></div>'
            '<div class="ma-box"><p class="ma-kicker">{name}</p>'
            '<h2 class="ma-title" id="ma-title">When are you <em>travelling?</em></h2>'
            '<p class="ma-text">Sri Lanka has two monsoons, so one side of the island is always sunny. '
            'Pick your month and we will put the tours that suit it first.</p>'
            '<div class="ma-when"><div class="sl"></div></div>'
            '<p class="ma-say"></p>'
            '<p class="ma-foot"><button type="button" class="ma-skip">Not sure yet</button>'
            '<button type="button" class="btn gold ma-go" hidden>Show my tours{arrow}</button></p></div></div>'
        ).format(n=n, gs=",".join(map(str, g12)), g3=",".join(map(str, g36)), img=esc(c.get("image")), focus=focus, name=esc(c.get("name")),
                 arrow=ICON["arrow"])

    def dial_info(self, m):
        """The changing part of the panel beside the monsoon map for month m (site.js redraws it the same way)."""
        w, labels = self.site.weather, {"G": "Sunny", "M": "Mixed", "R": "Rainy"}
        regions = "".join('<li><span class="dr-name">{n}<small>{p}</small></span><span class="dr-st {c}">{l}</span></li>'.format(
            n=esc(r["name"]), p=esc(r["places"]), c=r["code"][m], l=labels[r["code"][m]]) for r in w["regions"])
        tours = " · ".join('<a href="%s">%s</a>' % (t["url"], esc(t["title"])) for t in self.tours_for(m, 6))
        guide = "" if self.current.get("url") == w["url"] else w["url"]   # on the guide page itself, just jump down
        # the month's own page when it has one (site.js does the same with "pages")
        link = self.month_pages().get(m) or "%s#%s" % (guide, MONTHS[m].lower())
        if link == self.current.get("url"):   # (on that month's own page: down to its table)
            link = "#rain"
        return (
            '<ul class="dial-regions">{regions}</ul>'
            '<p class="dial-k">What’s on</p><p class="dial-on">{on}</p>'
            '<p class="dial-k">Tours at their best</p><p class="dial-tours">{tours}</p>'
            '<a class="dial-more" href="{link}">{label}{arrow}</a>'
        ).format(regions=regions, on=esc(w["events"][m]), tours=tours or "Ask us: we will plan around the weather.",
                 link=link, label=("%s, place by place" if link == "#rain" else "Read the %s guide") % MONTHS[m], arrow=ICON["arrow"])

    def island_map(self, m):
        """Sri Lanka's 25 districts as an SVG, each coloured by its own weather in month m (G sunny, M mixed,
        R rainy; for site.js, data-c holds all twelve months and data-c3 the 36 thirds of a month: early, mid and
        late January first), with the province borders drawn over them and rain falling only over the rainy
        districts."""
        mp, w = self.site.map, self.site.weather
        if not mp:
            return ""
        paths, rainy = [], []
        for dist in mp["districts"]:
            dw = w["districts"].get(dist["name"]) or {"code": "M" * 12, "c36": "M" * 36}
            s = dw["code"][m]
            pid = "dm-" + re.sub(r"[^a-z]+", "-", dist["name"].lower()).strip("-")
            if s == "R":
                rainy.append(pid)
            paths.append('<path class="dm-d {s}" id="{id}" data-c="{c}" data-c3="{c3}" data-name="{n}" data-prov="{p}" d="{d}">'
                         '<title>{n} District, {p} Province</title></path>'.format(
                             s=s, id=pid, c=dw["code"], c3=dw["c36"], n=esc(dist["name"]), p=esc(dist["province"]), d=dist["d"]))
        W, H = mp["width"], mp["height"]
        return (
            '<svg class="dial-map" viewBox="0 0 {w} {h}" role="img" aria-label="Map of Sri Lanka’s 25 districts and 9 '
            'provinces, coloured by the weather in the chosen month">'
            '<defs><clipPath id="dm-rain-clip">{uses}</clipPath></defs>'
            '<g class="dm-districts">{paths}</g>'
            '<g class="dm-rain" clip-path="url(#dm-rain-clip)">{drops}</g>'
            '<path class="dm-prov" d="{prov}"/></svg>'
        ).format(w=W, h=int(H), uses="".join('<use href="#%s"/>' % u for u in rainy), paths="".join(paths),
                 drops=self.rain_drops(), prov=mp["province_lines"])

    def rain_drops(self):
        """Raindrops for the weather maps: small rings that open and fade at scattered spots, like drops landing on
        water. They cover the whole island; each map clips them to its rainy districts. Positions and start times are
        spread out evenly with the golden ratio, so they look random but are the same on every build."""
        W, H, GOLD = self.site.map["width"], self.site.map["height"], 0.6180339887
        drops = []
        for k in range(70):
            x = (k * GOLD % 1) * (W - 30) + 15
            y = ((k + 0.5) / 70) * (H - 30) + 15
            drops.append('<circle class="dm-drop" cx="%.0f" cy="%.0f" r="%d" style="animation-delay:%.2fs"/>'
                         % (x, y, 20 + (k * 7) % 11, (k * GOLD * 2.8) % 2.8))
        return "".join(drops)

    def route_stops(self, t):
        """A tour's places in the order of its days, once each, and the weather at each (wx_at: "5 of 7 stops sunny
        in late August" on /tours/): (names, weathers). Day tours have their one place."""
        spots, names, wxs, seen = self.map_spots(), [], [], set()
        for name, key in self.tour_route(t):
            if key not in seen:
                seen.add(key)
                names.append(name)
                wxs.append(self.wx_at(spots[key]))
        return names, wxs

    def tour_wx(self, t):
        """How a tour's weather goes through the year, from its stops' (route_code): (12 letters for the months, 36
        for the thirds). A tour with no stops on the map goes by its own best_months."""
        if not hasattr(self, "_tour_wx"):
            self._tour_wx = {}
        if t["slug"] not in self._tour_wx:
            ds = [d for d in self.route_stops(t)[1] if d]
            if ds:
                out = ("".join(route_code([d["code"][m] for d in ds]) for m in range(12)),
                       "".join(route_code([d["c36"][k] for d in ds]) for k in range(36)))
            else:
                s = t.get("season") or ""
                out = (s, "".join(c * 3 for c in s))
            self._tour_wx[t["slug"]] = out
        return self._tour_wx[t["slug"]]

    def planner_data(self):
        """/data/planner.json: what the admin panel's Planner counts the gaps with, made the tour finder's way so the
        two can't drift apart: the finder's moments, lengths and who's coming; each tour's days, category words,
        moments and weather along its route (tour_wx); every destination's weather (a planned tour's weather comes
        from its places) and the weather regions. The Planner applies the finder's own rules to them (site.js rank)."""
        w = self.site.weather
        words_of = lambda t: [self.site.cat_by_slug[s].get("word") for s in tour_themes(t) if s in self.site.cat_by_slug]
        return {"months": MONTHS, "who": self.TF_WHO,
                "len": [[n, lo, hi] for n, (lo, hi) in zip(self.TF_LEN, self.TF_LEN_DAYS)],
                "words": [c.get("word") for c in self.site.cats if c.get("word")],
                "moments": [[mo["key"], mo["chip"]] for mo in self.moments()],
                "tours": [{"title": t["title"], "slug": t["slug"], "days": tour_days(t), "words": words_of(t),
                           "moments": self.tour_moments(t), "wx": self.tour_wx(t)[0]} for t in self.site.tours
                          if not is_draft(t)],   # (a draft is still a planned tour in the Planner: not counted twice)
                "places": [[p.get("name") or p["slug"], p["slug"], p.get("season") or ""] for p in self.site.places],
                "regions": [[r["name"], r["places"], r["code"]] for r in w["regions"]] if w else [],
                "built": datetime.date.today().isoformat()}

    def monsoon_dial(self, start=0, fixed=False):
        """{{monsoon-dial}}: the map of Sri Lanka inside a ring of the twelve months, each month's slice cut in three
        by small marks (early, mid, late). A small sun travels round the ring to the chosen part of a month, the
        districts turn sunny, mixed or rainy, and the panel beside it shows what's on and the tours at their best.
        Choosing: a month's name (its part stays), dragging the sun or clicking the ring, the Early · Mid · Late
        switch under the month's name, arrow keys, and on the home page the scroll wheel (site.js). Opens on January
        (start: another month); site.js turns it to the visitor's month (or today), except with fixed (a month's own
        page), where it stays on that month."""
        if not self.site.weather:
            return ""
        m0 = start
        months = "".join(
            '<button type="button" class="dial-m{on}" style="--i:{i}" data-m="{i}" aria-label="{n}" aria-pressed="{p}">{s}</button>'.format(
                on=" on" if i == m0 else "", i=i, n=n, p="true" if i == m0 else "false", s=n[:3]) for i, n in enumerate(MONTHS))
        # the marks on the ring: between the months (half-way between two names), and between early, mid and late
        ticks = "".join('<i class="dial-tk%s" style="--a:%ddeg"></i>' % (" m" if k % 3 == 0 else "", k * 10 - 15) for k in range(36))
        credit = " · ".join(x for x in (self.site.weather.get("credit"), self.site.map.get("credit") if self.site.map else "") if x)
        return (
            '<div class="dial-wrap" data-dial{fix}>'
            '<div class="dial" role="group" aria-label="Choose a month"><span class="dial-ring" aria-hidden="true"></span>'
            '<span class="dial-ticks" aria-hidden="true">{ticks}</span>'
            '<span class="dial-sun" aria-hidden="true"><i title="Drag me round the year"></i></span>{months}{map}<p class="dial-tip" hidden></p></div>'
            '<div class="dial-info" aria-live="polite"><div class="dial-head"><p class="dial-name">{name}</p>'
            '<p class="dial-part" role="group" aria-label="Which part of the month" hidden>'
            '<button type="button" data-p="0" aria-pressed="false">Early</button><button type="button" data-p="1" aria-pressed="true">Mid</button>'
            '<button type="button" data-p="2" aria-pressed="false">Late</button></p></div><p class="dial-sum">{sum}</p>'
            '<p class="dial-legend"><span class="G">Sunny</span><span class="M">Mixed</span><span class="R">Rainy</span></p>'
            '<div class="dial-detail">{info}</div></div></div>'
            '{credit}{data}'
        ).format(months=months, ticks=ticks, map=self.island_map(m0), name=MONTHS[m0], sum=esc(self.sunny_line(m0)), info=self.dial_info(m0),
                 fix=' data-start="%d"' % m0 if fixed else "",
                 credit='<p class="map-credit">%s</p>' % esc(credit) if credit else "", data=self.weather_data())

    def island_dial(self):
        """{{island-dial}} on the home page: the monsoon map in its own section. Scrolling with a mouse or
        trackpad over the map turns the months (site.js); on phones you tap them.
        Its words are in content/pages/home.md (dial_kicker, dial_title, dial_text, dial_text_phone)."""
        if not self.site.weather:
            return ""
        p = self.current
        return (
            '<section class="island-dial" aria-labelledby="id-title"><div class="id-stick"><div class="wrap">'
            '<div class="id-head"><p class="ci-kicker">{kicker}</p><h2 id="id-title">{title}</h2>'
            '<p class="id-text"><span class="id-desk">{text}</span><span class="id-phone">{phone}</span></p></div>'
            '{dial}</div></div></section>'
        ).format(kicker=esc(p.get("dial_kicker") or "When to go"), title=esc(p.get("dial_title") or "There is always a sunny side"),
                 text=esc(p.get("dial_text") or ""), phone=esc(p.get("dial_text_phone") or p.get("dial_text") or ""),
                 dial=self.monsoon_dial())

    def ella_ride(self, p=None):
        """{{ella-ride}} on the home page: a wide train window onto the hill country line. The sky, the mountains,
        the tea hills and the trackside drift past on their own, each at its own speed (site.css .er-*), and the
        invitation to ride the whole way, scroll by scroll, on /ella-train/ (static/ella-train/) sits on the view
        itself. The pictures are the ride's own; site.js loads them once the section is near and lets them move
        only while it is on screen.
        Its words are in content/pages/home.md (ride_kicker, ride_title, ride_text, ride_time). A sight's page shows
        it too, with "train_ride: yes" (build_sights passes its words as p)."""
        p = p or self.current
        base = 0.7   # how fast the trackside passes, in window heights a second; the rest move slower, as in the ride
        layers = (   # name, picture, width, height, top and height (in window heights), speed (share of the trackside's)
            ("sky", "sky-loop.webp", 1764, 1018, -0.06, 1.12, 0.012),
            ("far", "far-loop.webp", 1733, 1018, -0.07, 1.08, 0.06),
            ("mid", "mid-loop-home.webp", 1548, 820, 0.27, 0.96, 0.24),
            # the trackside starts above the window, so its trees and poles run off the top edge instead of ending in view
            ("near", "near-loop-blur.webp", 1314, 679, -0.1, 1.14, 1),
        )
        view = []
        for name, src, w, h, top, hgt, k in layers:
            # four copies end to end (each picture is a seamless loop, so its end runs on into its start);
            # sliding the strip half its length brings it back to where it started
            secs = 2 * hgt * w / h / (base * k)
            imgs = "".join('<img data-src="/ella-train/img/%s" alt="" width="%d" height="%d">' % (src, w, h) for i in range(4))
            view.append('<div class="er-l er-%s" style="top:%.1f%%;height:%.1f%%"><div class="er-s" style="--d:%.1fs">%s</div></div>'
                        % (name, top * 100, hgt * 100, secs, imgs))
        stations = (("Kandy", .02), ("Hatton", .19), ("Nanu Oya", .38), ("Pattipola", .53), ("Haputale", .79), ("Ella", .965))
        route = "".join('<li style="left:%.1f%%">%s</li>' % ((at - .02) / (.965 - .02) * 100, esc(n)) for n, at in stations)
        # the train ends the home page, so the page's last words and its "Plan my trip" sit under it (ride_end)
        end = ""
        if p.get("ride_end"):
            e_title, e_text, e_btn, e_link = (split_row(p["ride_end"]) + [""] * 4)[:4]
            end = ('<div class="er-end"><h2>{t}</h2>{x}<p><a class="btn gold" href="{l}">{b}</a></p></div>').format(
                t=inline(e_title), x=('<p>%s</p>' % esc(e_text)) if e_text else "",
                l=esc(e_link or "/contact-us/#plan"), b=esc(e_btn or "Plan my trip"))
        return (
            '<section class="band ella-ride" aria-labelledby="er-title"><div class="wrap">'
            '<div class="er-win"><div class="er-scene" aria-hidden="true">{view}</div><span class="er-glass"></span>'
            '<div class="er-text"><p class="kicker">{kicker}</p><h2 id="er-title">{title}</h2><p>{text}</p>'
            '<p class="er-btns"><a class="btn gold" href="/ella-train/">Ride the train</a>'
            '<a class="btn ghost" href="/destinations/ella/">Explore Ella</a></p></div>'
            '<span class="er-chip">{time}</span></div>'
            '<div class="er-route" aria-hidden="true"><span class="er-track"><i class="er-loco"></i></span><ol>{route}</ol></div>'
            '{end}</div></section>'
        ).format(end=end, kicker=esc(p.get("ride_kicker") or "The hill country line"),
                 title=inline(p.get("ride_title") or "Take the train to *Ella*"),
                 text=esc(p.get("ride_text") or ""), time=esc(p.get("ride_time") or "Kandy → Ella"),
                 view="".join(view), route=route)

    def month_guide(self):
        """{{month-guide}}: the year planner. The weather regions are rows and the twelve months columns side by side,
        each square gold (best), sand (mixed) or blue (rainy), so the good seasons read as bands of colour. Under it,
        the chosen month in detail: where to go, what's on and the tours at their best. All twelve months are in
        the page (what search engines read, and what shows without JavaScript); site.js shows one at a time and
        slides a frame to the chosen column. Each month keeps its own address (#january ...)."""
        w = self.site.weather
        if not w:
            return ""
        labels = {"G": "Best", "M": "Mixed", "R": "Rainy"}
        head = "".join('<button type="button" class="yp-m" data-m="{i}" aria-label="{n}" aria-pressed="false">{a}<span>{b}</span></button>'.format(
            i=i, n=n, a=n[0], b=n[1:3]) for i, n in enumerate(MONTHS))
        rows = "".join(
            '<p class="yp-region"><strong>{name}</strong><small>{places}</small></p>{cells}'.format(
                name=esc(r["name"]), places=esc(r["places"]), cells="".join(
                    '<span class="yp-c {c}" data-m="{i}" title="{name} in {n}: {l}"></span>'.format(
                        c=c, i=i, name=esc(r["name"]), n=MONTHS[i], l=labels[c].lower()) for i, c in enumerate(r["code"])))
            for r in w["regions"])
        months = []
        for m, name in enumerate(MONTHS):
            order = sorted(w["regions"], key=lambda r: "GMR".index(r["code"][m]))
            wx = "".join('<li><span class="ypm-dot {c}"></span><span class="ypm-r">{n}</span><span class="ypm-s">{l}</span></li>'.format(
                c=r["code"][m], n=esc(r["name"]), l=labels[r["code"][m]]) for r in order)
            tours = self.tours_for(m, 4)
            tl = "".join(
                '<li><a href="{url}"><img src="{img}" alt="" loading="lazy"><span><strong>{t}</strong><small>{d}</small></span></a></li>'.format(
                    url=t["url"], img=esc(t.get("image")), t=esc(t["title"]), d=esc(t.get("duration", ""))) for t in tours)
            page = self.month_pages().get(m)
            months.append(
                '<article class="yp-month" id="{id}" data-m="{m}">'
                '<header class="ypm-head"><p class="ypm-n">{num:02d} / 12</p><h3>{title}</h3></header>'
                '<div class="ypm-cols"><div><p class="ci-kicker">The weather</p><ul class="ypm-wx">{wx}</ul></div>'
                '<div><p class="ci-kicker">What’s on</p><ul class="ypm-on">{on}</ul></div>'
                '<div><p class="ci-kicker">Tours at their best</p>{tours}</div></div>{more}</article>'.format(
                    id=name.lower(), m=m, num=m + 1, name=name, wx=wx,
                    title=('<a href="%s">Sri Lanka in %s</a>' % (page, name)) if page else "Sri Lanka in " + name,
                    more=('<p class="ypm-more"><a href="%s">The full %s guide: rain and temperatures, place by place%s</a></p>'
                          % (page, name, ICON["arrow"])) if page else "",
                    on="".join("<li>%s</li>" % esc(e.strip()) for e in w["events"][m].split(" · ") if e.strip()),
                    tours=('<ul class="ypm-tours">%s</ul>' % tl) if tl else
                          '<p class="ypm-none">Ask us: we will plan a trip around the weather.</p>'))
        return (
            '<div class="yp" data-yp>'
            '<div class="yp-grid" role="group" aria-label="The weather in each region, month by month">'
            '<span class="yp-corner" aria-hidden="true"></span>{head}{rows}<span class="yp-frame" aria-hidden="true"></span></div>'
            '<p class="mstrip-key yp-key"><span class="G">Best</span><span class="M">Mixed</span><span class="R">Rainy</span></p>'
            '<div class="yp-detail"><div class="ypm-nav"><button type="button" class="ypm-prev" aria-label="Previous month">{arrow}</button>'
            '<button type="button" class="ypm-next" aria-label="Next month">{arrow}</button></div>'
            '<div class="yp-months">{months}</div></div></div>'
        ).format(head=head, rows=rows, months="".join(months), arrow=ICON["arrow"])

    # ---------------------------------------------------------- a page for each month (/best-time-to-visit-sri-lanka/<month>/)
    # content/pages/sri-lanka-in-<month>.md, with layout: "month" and month: 1 to 12. The team writes the words: the
    # short answer (the first "##" and its text), "## Where to go in <month>" with a "###" for each weather region
    # (named as in best-time-to-visit.md), and "## FAQ" with a "###" for each question. Everything with a number in it
    # comes from the data, so it can't drift from the dial: the rain (content/data/weather-thirds.json, 20 years of
    # records), the temperatures (content/data/temperatures.json, the Department of Meteorology's stations), what's on
    # (best-time-to-visit.md and special-days.txt) and the tours at their best. The rain table and the answers are
    # plain text in the page, for search engines and AI answers, which read text and don't turn dials.
    MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    HILL_STATIONS = ("Nuwara Eliya", "Bandarawela", "Badulla")

    def month_pages(self):
        """{month 0-11: its page's address}. A draft counts on this computer (so it can be looked at) but not on the
        live site, where a draft is only a hidden preview (Site), so nothing links to it until it's published."""
        if not hasattr(self, "_month_pages"):
            self._month_pages = {}
            for p in self.site.pages:
                m = p.get("month")
                if p.get("layout") == "month" and isinstance(m, int) and 1 <= m <= 12:
                    self._month_pages[m - 1] = p["url"]
        return self._month_pages

    def month_rain(self, rain, m):
        """From 36 figures of rain (mm a day): month m's early, mid and late figures and about how many mm fall in
        the whole month."""
        e, mi, la = rain[m * 3:m * 3 + 3]
        return e, mi, la, e * 10 + mi * 10 + la * (self.MONTH_DAYS[m] - 20)

    def place_temp(self, p, m):
        """A destination's usual (day, night, station) in month m, or None (no station close to it in height)."""
        t = self.site.temps or {}
        st = t.get("places", {}).get(p["slug"])
        row = (t.get("stations", {}).get(st) or [None] * 12)[m] if st else None
        return (row[0], row[1], st) if row and row[0] is not None and row[1] is not None else None

    @staticmethod
    def plain(s):
        """HTML -> its text on one line (for the labels for Google)."""
        return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()

    @staticmethod
    def about_mm(x):
        return "under 10 mm" if x < 10 else "about %d mm" % (int(x / 10 + .5) * 10)   # halves up: 25 -> 30

    def month_table(self, m):
        """Every destination's rain early, mid and late in month m (mm a day), about how much in the whole month, and
        its usual day and night temperature, grouped like the destinations, with a line on the driest, the wettest
        and the warmth above it."""
        name, short, lbl = MONTHS[m], MONTHS[m][:3], {"G": "sunny", "M": "mixed", "R": "rainy"}
        letter = lambda x: "G" if x < SUNNY_MM else "R" if x >= RAINY_MM else "M"
        same = lambda a, b: re.sub(r"\s+national park$", "", a.lower().replace("’", "'")) == re.sub(r"\s+national park$", "", b.lower().replace("’", "'"))
        regions = REGION_ORDER + sorted({p.get("region", "") for p in self.site.places} - set(REGION_ORDER))
        groups = []
        for region in regions:
            rows = []
            for p in self.site.places:
                if p.get("region", "") != region or not p.get("near"):
                    continue
                e, mi, la, tot = self.month_rain(p["near"]["rain"], m)
                cells = "".join('<td class="mo-r {c}"><span class="mo-dot" aria-hidden="true"></span>{v:.1f} mm'
                                '<span class="sr"> a day, {l}</span></td>'.format(c=letter(x), v=x, l=lbl[letter(x)])
                                for x in (e, mi, la))
                at = p["near"]["name"]
                tt = self.place_temp(p, m)
                temp = ('<td class="mo-t">{d}° / {n}°{at}</td>'.format(d=round(tt[0]), n=round(tt[1]), at=(
                    "<small>at %s</small>" % esc(tt[2])) if not same(tt[2], p.get("name", "")) else "")
                        if tt else '<td class="mo-t mo-none">–<small>no station this high</small></td>')
                rows.append('<tr><th scope="row"><a href="{url}">{n}</a>{at}</th>{cells}<td class="mo-tot {c}">{tot}</td>{temp}</tr>'.format(
                    url=p["url"], n=esc(p.get("name", p["slug"])), cells=cells, c=letter(tot / self.MONTH_DAYS[m]),
                    tot=esc(self.about_mm(tot)), temp=temp,
                    at="" if same(at, p.get("name", "")) else "<small>rain records: %s</small>" % esc(at)))
            if rows:
                groups.append('<tbody><tr class="mo-gh"><th colspan="6" scope="rowgroup"><span>%s</span></th></tr>%s</tbody>' % (esc(region), "".join(rows)))
        # the line above: the driest and wettest places (one per set of rain records) and the warmth
        by_rec = {}
        for p in self.site.places:
            n = p.get("near")
            if n and (id(n) not in by_rec or same(n["name"], p.get("name", ""))):
                by_rec[id(n)] = p
        totals = sorted((self.month_rain(p["near"]["rain"], m)[3], p.get("name", p["slug"])) for p in by_rec.values())
        say = lambda xs, unit="": ", ".join("%s (%s%s)" % (n, self.about_mm(t), unit if i == 0 else "")
                                             for i, (t, n) in enumerate(xs[:-1])) + " and %s (%s)" % (xs[-1][1], self.about_mm(xs[-1][0]))
        line = ("In %s the driest places are usually %s. The wettest are %s."
                % (name, say(totals[:3], " of rain in the month"), say(totals[::-1][:3]))) if len(totals) >= 6 else ""
        st = (self.site.temps or {}).get("stations", {})
        lows = sorted(round(r[m][0]) for k, r in st.items() if k not in self.HILL_STATIONS and r[m][0] is not None)
        if lows and st.get("Nuwara Eliya") and st.get("Bandarawela"):
            ne, ba = st["Nuwara Eliya"][m], st["Bandarawela"][m]
            line += (" By day it is about %d–%d °C on the coasts and the plains. The hills are cooler: about %d °C in Ella "
                     "and %d °C in Nuwara Eliya, where nights drop to about %d °C."
                     % (lows[0], lows[-1], round(ba[0]), round(ne[0]), round(ne[1])))
        days = "%d–%d" % (21, self.MONTH_DAYS[m])
        credit = " · ".join(x for x in (self.site.weather.get("credit"), (self.site.temps or {}).get("credit")) if x)
        return (
            '<p class="mo-sum">{line}</p>'
            '<div class="mo-tw" tabindex="0" role="region" aria-label="Rain and temperature in {name}, place by place"><table class="mo-table">'
            '<caption class="sr">Rain and temperature in {name}, place by place</caption>'
            '<thead><tr><th scope="col">Place</th><th scope="col">1–10 {s}<small>rain a day</small></th>'
            '<th scope="col">11–20 {s}<small>rain a day</small></th><th scope="col">{days} {s}<small>rain a day</small></th>'
            '<th scope="col">All {name}<small>rain in the month</small></th><th scope="col">Day / night<small>usual °C</small></th></tr></thead>'
            '{groups}</table></div>'
            '<p class="mo-key"><span class="G">Sunny: under {a} mm a day</span><span class="M">Mixed: {a}–{b} mm</span>'
            '<span class="R">Rainy: {b} mm or more</span></p>'
            '<p class="mo-src">The usual weather, not a forecast. {credit}.</p>'
        ).format(line=esc(line), name=name, s=short, days=days, groups="".join(groups), a=int(SUNNY_MM), b=int(RAINY_MM),
                 credit=esc(credit))

    def month_regions(self, m, html_):
        """The written "### region" notes as cards, each with its places and its weather early, mid and late in the
        month (the dial's, from the rain records)."""
        regs = {r["name"].lower(): r for r in self.site.weather["regions"]}
        lbl, cards = {"G": "Sunny", "M": "Mixed", "R": "Rainy"}, []
        for head, text in re.findall(r"<h3[^>]*>(.*?)</h3>\s*(.*?)(?=<h3|\Z)", html_, flags=re.S):
            r = regs.get(self.plain(head).lower())
            chips = ('<p class="mo-chips">%s</p>' % "".join(
                '<span class="mo-chip {c}">{w}: {l}</span>'.format(c=c, w=w, l=lbl[c])
                for w, c in zip(("Early", "Mid", "Late"), r["c36"][m * 3:m * 3 + 3]))) if r else ""
            cards.append('<article class="mo-reg"><h3>{h}</h3>{p}{chips}<div class="mo-reg-t">{t}</div></article>'.format(
                h=head, p=('<p class="mo-reg-p">%s</p>' % esc(r["places"])) if r else "", chips=chips, t=text.strip()))
        return '<div class="mo-regs">%s</div>' % "".join(cards)

    def month_on(self, m):
        """What's on in month m: the guide's lines for it (best-time-to-visit.md) and the special days that fall in
        its next coming (special-days.txt: the Poya full moons, the New Year ...)."""
        events = [e.strip() for e in self.site.weather["events"][m].split(" · ") if e.strip()]
        days = [d for d in self.special_soon() if int(d[0][5:7]) == m + 1]
        days = [d for d in days if d[0][:4] == days[0][0][:4]] if days else []
        nice = lambda d: "{0:%A} {0.day} {0:%B %Y}".format(datetime.date.fromisoformat(d))
        return (
            '<div class="mo-on"><ul class="mo-ev">{ev}</ul>{days}</div>'
        ).format(ev="".join("<li>%s</li>" % esc(e[:1].upper() + e[1:]) for e in events),
                 days=('<div class="mo-days"><p class="mo-days-k">Dates to know</p><ul>%s</ul></div>' % "".join(
                     '<li><time datetime="{d}">{n}</time><strong>{t}</strong>{x}</li>'.format(
                         d=d, n=esc(nice(d)), t=esc(t), x=("<span>%s</span>" % esc(x)) if x else "") for d, t, x in days)) if days else "")

    def month_schema(self, p, faqs, updated):
        """What the page is, for Google and other search engines (schema.org): an article about Sri Lanka in that
        month by us, where it sits (Home › Best time to visit › the month) and its questions and answers."""
        base, w = self.s.get("url", ""), self.site.weather
        url = base + quote(p["url"], safe="/")
        org = {"@type": "TravelAgency", "@id": base + "/#org", "name": self.s.get("site_name"), "url": base + "/"}
        img = p.get("hero_image") or p.get("image") or ""
        graph = [
            {"@type": "Article", "headline": p.get("seo_title") or p["title"], "description": p.get("description"),
             "image": base + img if img.startswith("/") else img, "datePublished": p.get("published") or updated,
             "dateModified": updated, "author": org, "publisher": org, "mainEntityOfPage": url, "inLanguage": "en",
             "about": {"@type": "Country", "name": "Sri Lanka"}},
            {"@type": "BreadcrumbList", "itemListElement": [
                {"@type": "ListItem", "position": 1, "name": "Home", "item": base + "/"},
                {"@type": "ListItem", "position": 2, "name": "Best time to visit Sri Lanka", "item": base + w["url"]},
                {"@type": "ListItem", "position": 3, "name": p["title"], "item": url}]}]
        if faqs:
            graph.append({"@type": "FAQPage", "mainEntity": [
                {"@type": "Question", "name": self.plain(q), "acceptedAnswer": {"@type": "Answer", "text": self.plain(a)}}
                for q, a in faqs]})
        return {"@context": "https://schema.org", "@graph": [{k: v for k, v in g.items() if v} for g in graph]}

    def month_page(self, p, html_):
        """A month's page: (its HTML, its labels for Google). See MONTH_DAYS above for what comes from where."""
        w, m = self.site.weather, int(p["month"]) - 1
        name, mp = MONTHS[m], self.month_pages()
        # the written parts, by their "##" headings: the first is the short answer
        parts = re.findall(r'<h2(?: id="([\w-]+)")?>(.*?)</h2>(.*?)(?=<h2|\Z)', html_, flags=re.S)
        answer = parts[0] if parts else ("answer", "Is %s a good time to visit Sri Lanka?" % name, "")
        where = next((x for x in parts[1:] if self.plain(x[1]).lower().startswith("where to go")), None)
        faq = next((x for x in parts[1:] if self.plain(x[1]).lower() in ("faq", "questions")), None)
        others = [x for x in parts[1:] if x is not where and x is not faq]
        faqs = re.findall(r"<h3[^>]*>(.*?)</h3>\s*(.*?)(?=<h3|\Z)", faq[2], flags=re.S) if faq else []
        updated = str(p.get("updated") or datetime.date.today().isoformat())
        try:
            up = datetime.date.fromisoformat(updated)
        except ValueError:
            up = datetime.date.today()
        st = (self.site.temps or {}).get("stations", {})
        sunny = [r["name"] for r in w["regions"] if r["code"][m] == "G"]
        if len(sunny) == len(w["regions"]):
            facts = [("Sunny", "Almost everywhere")]
        elif sunny:
            facts = [("Sunniest", esc(" · ".join(sunny)))]
        else:   # no region sunny (October, November): the places with the least rain
            least = sorted((self.month_rain(x["near"]["rain"], m)[3], x.get("name", "")) for x in self.site.places if x.get("near"))
            facts = [("Least rain", esc(" · ".join(n for _, n in least[:2])))]
        if st.get("Colombo") and st.get("Nuwara Eliya"):
            facts.append(("By day", "%d° in Colombo · %d° in Nuwara Eliya" % (round(st["Colombo"][m][0]), round(st["Nuwara Eliya"][m][0]))))
        facts.append(("Updated", "{0:%B %Y}".format(up)))
        link = lambda k: mp.get(k) or "%s#%s" % (w["url"], MONTHS[k].lower())
        prev, nxt = (m - 1) % 12, (m + 1) % 12
        tours = self.tours_for(m, 6)
        band = lambda cls, kicker, hid, title, inner, narrow=False: (
            '<section class="band {c}"><div class="wrap{n}">{k}<h2 id="{i}">{t}</h2>{x}</div></section>'
        ).format(c=cls, n=" narrow" if narrow else "", k=('<p class="kicker">%s</p>' % esc(kicker)) if kicker else "",
                 i=hid, t=title, x=inner)
        body = (
            self.screen_hero(p["title"], p.get("tagline"), p.get("hero_image") or p.get("image"), back=(w["url"], "Best time to visit"),
                             facts=facts, focus=p.get("focus"), down=("#page-start", "The short answer"),
                             pill=DRAFT_PILL if is_draft(p) else "")
            + band("mo-answer", "The short answer", answer[0] or "answer", answer[1],
                   '<div class="prose mo-lead">%s</div><p class="mo-upd">Updated %s · %s</p>' % (
                       answer[2].strip(), "{0.day} {0:%B %Y}".format(up),
                       "Rain from 20 years of records, temperatures from the Department of Meteorology’s stations"), narrow=True)
            + band("mist mo-dial", "The monsoon dial", "dial", "Where the sun is in %s" % name,
                   '<p class="mo-intro">Every district in its usual %s weather, from its own rain records. Switch between early, '
                   'mid and late %s, or turn the dial to the months either side.</p>%s' % (name, name, self.monsoon_dial(m, fixed=True)))
            + band("mo-rain", "Place by place", "rain", "Rain and temperature in %s" % name, self.month_table(m))
            + (band("mist mo-where", "Region by region", where[0] or "where", where[1], self.month_regions(m, where[2])) if where else "")
            + "".join(band("mo-more", "", x[0] or "more-%d" % i, x[1], '<div class="prose">%s</div>' % x[2], narrow=True)
                      for i, x in enumerate(others))
            + band("mo-whats-on", "What’s on", "whats-on", "What’s on in %s" % name, self.month_on(m))
            + (band("mist mo-tours", "Our tours", "tours", "Tours at their best in %s" % name,
                    '<div class="grid cards3 tiles">%s</div><p class="mo-all"><a href="/tours/?month=%d#planner">All our tours, best for %s first%s</a></p>'
                    % ("".join(self.card_tour(t) for t in tours), m + 1, name, ICON["arrow"])) if tours else "")
            + (band("mo-faq", "Questions", "questions", "%s questions" % name,
                    '<div class="faq">%s</div>' % "".join("<details><summary>%s</summary><div>%s</div></details>" % (q, a.strip())
                                                         for q, a in faqs), narrow=True) if faqs else "")
            + '<section class="band mist mo-end"><div class="wrap"><nav class="mo-nav" aria-label="Other months">'
              '<a class="mo-prev" href="{pl}">{arrow}<span><small>Before</small>{pn}</span></a>'
              '<a class="mo-year" href="{year}#months">All twelve months</a>'
              '<a class="mo-next" href="{nl}"><span><small>After</small>{nn}</span>{arrow}</a></nav>'
              '<p class="mo-cta"><a class="btn gold" href="/contact-us/#plan" data-month="{m}">Plan my {name} trip{arrow}</a></p>'
              '</div></section>'.format(pl=link(prev), pn=MONTHS[prev], nl=link(nxt), nn=MONTHS[nxt], year=w["url"], arrow=ICON["arrow"],
                                        m=m, name=name)
        )
        return body, self.month_schema(p, faqs, up.isoformat())

    def categories(self):
        cards = []
        for row in self.current.get("categories") or []:
            img, name, link = (split_row(row) + ["", "", ""])[:3]
            cards.append('<a class="cat-card" href="%s"><img src="%s" alt="" loading="lazy"><span>%s</span></a>' % (esc(link), esc(img), esc(name)))
        return '<div class="grid cats">%s</div>' % "".join(cards)

    def trip_wheel(self):
        """'I want a trip full of ___' with a turning wheel of words (settings in content/pages/home.md)."""
        p = self.current
        rows = [(split_row(r) + [""] * 5)[:5] for r in (p.get("trip_wheel") or [])]
        if not rows:
            return ""
        lead = p.get("wheel_text") or "I want a trip full of"
        photos, words = [], []
        for n, (word, img, line, link, focus) in enumerate(rows):
            # start place on the ring (the script keeps it up to date): 0 = the chosen word, -1/1 its neighbours…
            r = n if n <= len(rows) / 2 else n - len(rows)
            slot = max(-3, min(3, r))
            # only the first photo loads with the page; the script loads the others as the wheel turns
            photos.append('<img %s="%s" alt="" decoding="async"%s%s>' % (
                "src" if n == 0 else "data-src", esc(img), ' class="on" loading="lazy"' if n == 0 else "",
                ' style="object-position:%s"' % esc(focus) if focus else ""))
            words.append('<a class="tw-word%s" href="%s" data-line="%s" style="--k:%d;--s:%s"><span>%s</span></a>' % (
                " on" if n == 0 else "", esc(link), esc(line), slot, "1" if r == 0 else (".78" if abs(r) == 1 else ".62"),
                esc(word)))
        first = rows[0]
        return (
            '<section class="trip-wheel" aria-label="Tour categories">'
            '<div class="tw-photos" aria-hidden="true">{photos}</div><div class="tw-shade"></div>'
            '<div class="wrap tw-inner">'
            '<p class="tw-kicker">{kicker}</p>'
            '<div class="tw-row"><p class="tw-lead">{lead}</p>'
            '<div class="tw-wheel" tabindex="0" aria-label="Choose a kind of trip. Use the arrow keys to turn the wheel.">'
            '<span class="tw-ring" aria-hidden="true"></span><div class="tw-rot">{words}</div></div>'
            '<div class="tw-turn"><button type="button" class="tw-prev" aria-label="Previous">{up}</button>'
            '<small><span class="tw-hint-touch">Swipe to change</span><span class="tw-hint-mouse">Click to change</span><span class="tw-hint-scroll" aria-hidden="true">Scroll to rotate</span></small><button type="button" class="tw-next" aria-label="Next">{down}</button></div></div>'
            '<p class="tw-line" aria-live="polite"><span>{line}</span></p>'
            '<p class="tw-btns"><a class="btn gold tw-go" href="{link}"><span>Show me <em>{word}</em></span>{arrow}</a>'
            '<a class="btn ghost tw-mix" href="/tours/#find">Want it all? Mix your own</a></p>'
            '</div></section>'
        ).format(photos="".join(photos), kicker=esc(p.get("wheel_kicker") or "Tour categories"), lead=esc(lead),
                 words="".join(words), up=ICON["chevron-up"], down=ICON["chevron-down"], line=esc(first[2]),
                 link=esc(first[3]), word=esc(first[0]), arrow=ICON["arrow"], all=esc(p.get("wheel_all_link") or "/tours/"))

    # Sri Lanka's coastline, clockwise from Point Pedro: (longitude, latitude) of a few dozen coastal places.
    # Rough on purpose: it is drawn as a soft dotted outline, not used for navigation.
    SL_COAST = [(80.23, 9.83), (80.43, 9.60), (80.55, 9.45), (80.82, 9.27), (80.95, 8.98), (81.23, 8.57),
                (81.43, 8.25), (81.56, 7.93), (81.70, 7.72), (81.82, 7.41), (81.85, 6.87), (81.70, 6.55),
                (81.33, 6.22), (81.12, 6.12), (80.80, 6.02), (80.59, 5.92), (80.22, 6.03), (80.10, 6.14),
                (80.00, 6.42), (79.96, 6.58), (79.85, 6.93), (79.84, 7.21), (79.79, 7.58), (79.73, 8.20),
                (79.87, 8.50), (79.93, 8.85), (80.03, 9.02), (80.11, 9.42), (80.01, 9.62), (79.86, 9.74),
                (80.05, 9.81)]

    def island(self):
        """Dotted outline of Sri Lanka with a route drawn between stops (stops are in content/pages/home.md
        under island_route: "name | longitude | latitude"). The home page script draws the route as you scroll."""
        def xy(lon, lat):  # 1 degree = 100 units; close enough to true shape this near the equator
            return (float(lon) - 79.62) * 100, (9.9 - float(lat)) * 100

        pts = [xy(*p) for p in self.SL_COAST]
        n = len(pts)
        # smooth closed curve through the points (Catmull-Rom turned into Bezier curves)
        d = "M%.1f %.1f" % pts[0]
        for i in range(n):
            p0, p1, p2, p3 = pts[i - 1], pts[i], pts[(i + 1) % n], pts[(i + 2) % n]
            c1 = (p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6)
            c2 = (p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6)
            d += " C%.1f %.1f %.1f %.1f %.1f %.1f" % (c1 + c2 + p2)
        stops = []
        for row in self.current.get("island_route") or []:
            name, lon, lat = (split_row(row) + ["", "", ""])[:3]
            try:
                stops.append((name, float(lon)) + xy(lon, lat))
            except ValueError:
                continue
        legs, marks = [], []
        for i, (a, b) in enumerate(zip(stops, stops[1:])):
            (ax, ay), (bx, by) = a[2:], b[2:]
            dx, dy = bx - ax, by - ay
            bend = 0.22 * (1 if i % 2 == 0 else -1)  # alternate sides so the line looks hand-drawn
            cx, cy = (ax + bx) / 2 - dy * bend, (ay + by) / 2 + dx * bend
            legs.append('<path class="is-leg" pathLength="1" d="M%.1f %.1f Q%.1f %.1f %.1f %.1f"/>' % (ax, ay, cx, cy, bx, by))
        for name, lon, x, y in stops:
            left = lon < 80.3  # west-coast stops get their name on the sea side
            marks.append('<g class="is-stop" transform="translate(%.1f %.1f)"><circle r="3.4"/><text x="%d" y="2.6"%s>%s</text></g>'
                         % (x, y, -7 if left else 7, ' text-anchor="end"' if left else "", esc(name)))
        label = "Map of Sri Lanka with a route through %s" % ", ".join(s[0] for s in stops)
        return ('<svg class="island" viewBox="-4 -4 244 414" role="img" aria-label="%s"><path class="is-coast" d="%s"/>%s%s</svg>'
                % (esc(label), d, "".join(legs), "".join(marks)))

    # ---------------------------------------------------------- About us: a journey in chapters
    def about_open(self, p):
        """The first screen of the About page (layout "about"): one line that inks in word by word over a slowly
        drifting photo (site.js). Words between *stars* in open_line are set in italics; a | starts a new line."""
        words, k = [], 0
        for part in re.split(r"(\*[^*]+\*)", p.get("open_line") or p["title"]):
            em = part.startswith("*") and part.endswith("*")
            for w in part.strip("*").split():
                if w == "|":
                    words.append("<br>")
                    continue
                words.append('<span class="ab-w%s" style="--i:%d">%s</span>' % (" em" if em else "", k, esc(w)))
                k += 1
        return (
            '<section class="ab-open"><div class="ab-open-bg" aria-hidden="true"><img src="{img}" alt=""></div>'
            '<div class="wrap"><p class="ci-kicker">{kicker}</p><h1 class="ab-say">{words}</h1>{note}</div>'
            '<a class="ab-down" href="#who" aria-label="Read on"><span></span></a></section>'
        ).format(img=esc(p.get("image")), kicker=esc(p.get("open_kicker") or "About us"), words=" ".join(words),
                 note=('<p class="ab-note">%s</p>' % esc(p["open_note"])) if p.get("open_note") else "")

    def about_since(self):
        """{{about-since}}: a huge outline year (front matter "since") that drifts behind the chapter, and the
        numbers from the home page's stats, which count up when they come into view (site.js)."""
        items = []
        for r in self.site.pages_by_url["/"].get("stats") or []:
            val, label = (split_row(r) + [""])[:2]
            m = re.match(r"^(\D*)(\d+)(.*)$", val)
            # "02+" keeps its leading zero while it counts; "1500+" doesn't get one
            pad = len(m.group(2)) if m and m.group(2).startswith("0") else 0
            data = (' data-to="%s" data-pad="%d" data-pre="%s" data-suf="%s"' % (int(m.group(2)), pad, esc(m.group(1)), esc(m.group(3)))
                    if m else "")
            items.append('<li><strong%s>%s</strong><span>%s</span></li>' % (data, esc(val), esc(label)))
        year = self.current.get("since") or ""
        return ('<div class="ab-since">%s<ul class="ab-stats">%s</ul></div>'
                % (('<span class="ab-year" aria-hidden="true">%s</span>' % esc(year)) if year else "", "".join(items)))

    def about_chapters(self, body):
        """Tidy the About chapters: "**Title** — text" list items lose the dash (the title sits on its own line),
        and in "How we plan" the heading and button are gathered beside the list, where they stay in view."""
        body = re.sub(r"(<li><strong>[^<]+</strong>)\s+—\s+", r"\1 ", body)

        def side(m):
            inner = m.group(2)
            lists = re.findall(r"<ul>.*?</ul>", inner, flags=re.S)
            rest = re.sub(r"<ul>.*?</ul>", "", inner, flags=re.S)
            return m.group(1) + '<div class="ab-side">%s</div>%s</div></section>' % (rest.strip(), "".join(lists))
        return re.sub(r'(<section class="[^"]*\bchapter plan"><div class="wrap">)(.*?)</div></section>', side, body, flags=re.S)

    def stats(self):
        rows = self.site.pages_by_url["/"].get("stats") or []
        items = "".join('<div><strong>%s</strong><span>%s</span></div>' % tuple(esc(x) for x in (split_row(r) + [""])[:2])
                        for r in rows)
        return '<section class="stats"><div class="wrap">%s</div></section>' % items

    def events(self):
        cards = []
        for row in self.current.get("events") or []:
            img, title, place = (split_row(row) + ["", "", ""])[:3]
            cards.append('<div class="event" style="background-image:url(\'%s\')"><span><strong>%s</strong>%s %s</span></div>'
                         % (esc(img), esc(title), ICON["pin"], esc(place)))
        return '<div class="grid events">%s</div>' % "".join(cards)

    # who a guest travelled with (testimonials.txt "who"): key, filter button, word under the name, and the
    # heading on a tour page while that button is pressed
    GUEST_WHO = [("family", "Families", "Family", "Families who travelled with us"),
                 ("couple", "Couples", "Couple", "Couples who travelled with us"),
                 ("friends", "Friends", "Friends", "Friends who travelled with us"),
                 ("solo", "On their own", "On their own", "Guests who travelled on their own")]
    # a tour page opens on the guests who travelled like the tour's main category suggests (the trips are all
    # tailor-made, so no review is "of" a tour: the heading says who they were, never "reviews of this tour")
    TOUR_GUESTS = {"family-holidays": "family", "honeymoon-luxury": "couple"}
    STAR = ('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.9 6 6.6.8-4.9 4.6 1.2 6.5L12 17.3'
            'l-5.8 3.2 1.2-6.5L2.5 9.4l6.6-.8z"/></svg>')

    def testimonials(self, tour=None):
        """Guests' words (home and About, and on each tour page with `tour`). One big quote at a time (site.js
        turns them); under it every guest's face in a row, newest trip first, with a year mark where the year
        changes; above it "Families / Couples / Friends" buttons (only kinds with 3 or more guests); below it the
        Tripadvisor score from settings.txt.
        On a tour page the guests Rohana marked as close to this tour (the "tours" column) come first, and the
        button for the tour's kind of traveller starts pressed (TOUR_GUESTS); 3 or more marked guests get their
        own "Trips like this" button, pressed first.
        content/testimonials.txt: name | review | photo | from | travelled | who | stars | link | tours"""
        mon = {m: k for k, m in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split(), 1)}

        def when(s):
            m = re.match(r"\s*([A-Za-z]{3})[a-z]*\.?\s+(\d{4})", s or "")
            return (int(m.group(2)), mon.get(m.group(1).lower(), 0)) if m else (0, 0)

        def letter(n):
            m = re.search(r"[A-Za-z]", n)
            return (m.group(0) if m else n[:1]).upper()

        slug = tour["slug"] if tour else None
        rows = []
        for row in self.site.testimonials:
            name, quote_, photo, frm, went, who, stars, link, tours = (row + [""] * 9)[:9]
            if name and quote_:
                near = bool(slug) and slug in [s.strip().lower() for s in tours.split(",")]
                rows.append(dict(name=name, quote=quote_, photo=photo, frm=frm, went=went,
                                 who=who.strip().lower(), stars=stars, link=link, near=near))
        rows.sort(key=lambda r: when(r["went"]), reverse=True)   # newest trip first (a stable sort: same month keeps file order)
        said = {k: one for k, many, one, title in self.GUEST_WHO}
        star = self.STAR
        near = ' data-near=""'
        cards, faces, year = [], [], None
        for i, r in enumerate(rows):
            pic = ('<img src="%s" alt="" loading="lazy">' % esc(r["photo"])) if r["photo"] else \
                '<span class="avatar">%s</span>' % esc(letter(r["name"]))
            meta = " · ".join(x for x in (r["frm"], r["went"], said.get(r["who"], "")) if x) or "Traveller"
            try:
                n = max(0, min(5, int(float(r["stars"]))))
            except ValueError:
                n = 0
            stars = ('<span class="gw-stars" role="img" aria-label="%d out of 5 stars">%s%s</span>'
                     % (n, '<i class="on">%s</i>' % star * n, '<i>%s</i>' % star * (5 - n))) if n else ""
            more = ('<a class="gw-more" href="%s" target="_blank" rel="noopener">Read the full review</a>'
                    % esc(r["link"])) if r["link"] else ""
            # the stars and the link sit under the name, so the guest is one block, not three rows
            cards.append('<figure class="quote" data-who="%s"><blockquote>“%s”</blockquote>'
                         '<figcaption>%s<span><strong>%s</strong><em>%s</em>%s</span></figcaption></figure>'
                         % (esc(r["who"]), esc(r["quote"]), pic, esc(r["name"]), esc(meta),
                            ('<i class="gw-src">%s%s</i>' % (stars, more)) if stars or more else ""))
            y = when(r["went"])[0]
            if y and y != year:
                faces.append('<span class="gw-yr" aria-hidden="true">%d</span>' % y)
                year = y
            faces.append('<button type="button" class="gw-f%s" data-i="%d" data-who="%s"%s aria-label="%s" tabindex="%d">%s</button>'
                         % ("" if r["photo"] else " gw-l", i, esc(r["who"]), near if r["near"] else "",
                            esc(r["name"] + (", " + r["went"] if r["went"] else "")), 0 if i == 0 else -1,
                            ('<img src="%s" alt="" loading="lazy">' % esc(r["photo"])) if r["photo"] else esc(letter(r["name"]))))
        kinds = [(k, many, sum(1 for r in rows if r["who"] == k), title) for k, many, one, title in self.GUEST_WHO]
        kinds = [x for x in kinds if x[2] >= 3]
        close = sum(1 for r in rows if r["near"])
        if close >= 3:
            kinds.insert(0, ("near", "Trips like this", close, "Guests on trips like this one"))
        # which button starts pressed: on a tour page the marked guests, else the tour's kind of traveller
        start = ""
        if tour:
            main = (tour_themes(tour) or [""])[0]
            for k in ("near", self.TOUR_GUESTS.get(main)):
                if any(x[0] == k for x in kinds):
                    start = k
                    break
        btn = '<button type="button" data-who="%s" aria-pressed="%s"%s>%s <span>%d</span></button>'
        say = (lambda t: ' data-title="%s"' % esc(t)) if tour else (lambda t: "")
        who = ('<div class="gw-who" role="group" aria-label="Show reviews from">%s%s</div>'
               % (btn % ("", "true" if not start else "false", say("Guests who travelled with us"), "Everyone", len(rows)),
                  "".join(btn % (k, "true" if k == start else "false", say(title), esc(many), c)
                          for k, many, c, title in kinds))) if kinds else ""
        nav = ('<div class="ab-qnav gw-nav"><button type="button" class="ab-qprev" aria-label="Previous review">%s</button>'
               '<div class="gw-faces" role="group" aria-label="Our guests, newest trip first">%s</div>'
               '<button type="button" class="ab-qnext" aria-label="Next review">%s</button></div>'
               % (ICON["arrow"], "".join(faces), ICON["arrow"])) if len(rows) > 1 else ""
        # phones have no arrows: this line says the row moves (site.js keeps the number in step with the filter)
        if nav:
            nav += '<p class="gw-swipe" aria-hidden="true">Swipe to see all <b>%d</b> guests%s</p>' % (len(rows), ICON["arrow"])
        ta, score, count = self.s.get("tripadvisor"), self.s.get("tripadvisor_rating", ""), self.s.get("tripadvisor_reviews", "")
        rate = ""
        if ta:
            words = ("<strong>%s</strong> out of 5 from %s reviews on Tripadvisor" % (esc(score), esc(count)) if score and count
                     else "Read all our reviews on Tripadvisor")
            rate = ('<p class="gw-rate"><a href="%s" target="_blank" rel="noopener">%s<span>%s</span></a></p>'
                    % (esc(ta), ICON["tripadvisor"], words))
        # the small line that fills while a guest is shown: when it is full the next one comes (site.js)
        clock = '<div class="gw-clock" aria-hidden="true"><i></i></div>' if nav else ""
        return '<div class="gw">%s<div class="quotes">%s</div>%s%s%s</div>' % (who, "".join(cards), clock, nav, rate)

    def tour_guests(self, t):
        """Guests' words on a tour page, between the day-by-day plan and the enquiry form. The heading names who
        the shown guests are (it follows the pressed button, site.js), never "reviews of this tour"."""
        if not self.site.testimonials:
            return ""
        gw = self.testimonials(t)
        m = re.search(r'aria-pressed="true" data-title="([^"]*)"', gw)
        return ('<section class="band guests tour-guests" id="guests"><div class="wrap"><p class="kicker">Guests’ words</p>'
                '<h2 class="gw-title">%s</h2>%s</div></section>' % (m.group(1) if m else "Guests who travelled with us", gw))

    def kurutu_gee(self):
        """{{kurutu-gee}} on /kurutu-gee/ (layout "wall"): the guests' wall. At Sigiriya, travellers scratched little
        verses into the Mirror Wall for hundreds of years; our guests carry on the habit here, at the end of their trip.
        js/kurutu.js draws the wall (glazed plaster, lit by a small sun that follows the pointer, or the phone's tilt)
        and lights the carved words; the words themselves are real text, so Google and the language menu can read them.
        Newest first, a big carved year where the year changes, older years a little fainter. At the end the first
        line (an ancient Sigiri verse: first_line in the page) and "Leave your line", which opens the writing cover.
        content/kurutu-gee.txt: line | name | from | tour | when | english"""
        p = self.current
        mon = {m: k for k, m in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split(), 1)}

        def when(s):
            m = re.match(r"\s*([A-Za-z]{3})[a-z]*\.?\s+(\d{4})", s or "")
            return (int(m.group(2)), mon.get(m.group(1).lower(), 0)) if m else (0, 0)

        def carved(text):
            """Each word its own carved piece (the sun lights them one by one); *word* = italics."""
            return " ".join(('<em class="kg-cut">%s</em>' % esc(w[1:-1])) if len(w) > 2 and w[0] == w[-1] == "*"
                            else '<span class="kg-cut">%s</span>' % esc(w) for w in text.split())

        def lines(t):   # " / " starts a new line in a verse
            return "<br>".join(esc(x.strip()) for x in t.split(" / "))

        tours = {t["slug"]: t for t in self.site.tours}
        rows = []
        for row in self.site.kurutu:
            line, name, frm, tour, went, english = (row + [""] * 6)[:6]
            if line.strip():
                rows.append(dict(line=line.strip(), name=name, frm=frm, tour=tours.get(tour.strip().lower()),
                                 went=went, en=english))
        rows.sort(key=lambda r: when(r["went"]), reverse=True)   # newest trip first
        groups = []
        for r in rows:
            y = when(r["went"])[0]
            if not groups or groups[-1][0] != y:
                groups.append((y, []))
            groups[-1][1].append(r)
        newest = groups[0][0] if groups else 0
        years = []
        for y, items in groups:
            lis = []
            for r in items:
                # each line sits a little crooked, the way people write on a wall: its tilt and drift come from its
                # own words, so it stays the same on every build
                h = int(hashlib.md5(r["line"].encode("utf-8")).hexdigest()[:12], 16)
                n = len(r["line"])
                size = "s" if n <= 48 else "m" if n <= 110 else "l"
                span = {"s": 4, "m": 5, "l": 6}[size]   # of 12 columns on a computer; a line can start anywhere it fits
                who = " · ".join(esc(x) for x in (r["name"], r["frm"]) if x)
                trip = ('<a href="%s">%s</a>' % (esc(r["tour"]["url"]), esc(r["tour"]["title"]))) if r["tour"] else ""
                what = " · ".join(x for x in (trip, esc(r["went"])) if x)
                lis.append('<li class="kg-line kg-%s" style="--c:%d;--s:%d;--mt:%.0fpx;--r:%.2fdeg;--dy:%.0fpx;--dx:%.2frem">'
                           '<blockquote class="kg-verse kg-cut">%s</blockquote><p class="kg-sign kg-cut">%s%s</p>%s</li>'
                           % (size, 1 + (h >> 30) % (13 - span), span, ((h >> 40) % 100) * .7,
                              ((h % 1000) / 1000 - .5) * 4.4, (((h >> 10) % 1000) / 1000 - .5) * 40,
                              (((h >> 20) % 1000) / 1000 - .5) * 2, lines(r["line"]),
                              ('<span>%s</span>' % who) if who else "", ('<span>%s</span>' % what) if what else "",
                              ('<details class="kg-en"><summary>In English</summary><p>%s</p></details>' % esc(r["en"]))
                              if r["en"] else ""))
            years.append('<div class="kg-year" style="--fade:%.2f"><h2 class="kg-yr"><span class="kg-cut">%s</span></h2>'
                         '<ol class="kg-lines">%s</ol></div>'
                         % (max(.72, 1 - (newest - y) * .09) if y else .8, y or "Undated", "".join(lis)))
        if not years:
            years.append('<p class="kg-empty kg-cut">The wall is waiting for its first line.</p>')
        # the first lines: an ancient verse from Sigiriya's Mirror Wall, "Sinhala | what it says | who and when"
        verse, gist, where = (split_row(p.get("first_line") or "") + ["", "", ""])[:3]
        first = ""
        if verse:
            first = ('<div class="kg-first"><p class="kg-k">%s</p><blockquote class="kg-verse kg-cut" lang="si">%s</blockquote>'
                     '%s<p class="kg-sign kg-cut"><span>%s</span></p></div>'
                     % (esc(p.get("first_kicker") or "Where it began"), lines(verse),
                        ('<p class="kg-gist">%s</p>' % lines(gist)) if gist else "", esc(where)))
        elif is_draft(p) or self.site.kurutu_sample:
            first = ('<div class="kg-first kg-slot"><p class="kg-k">Where it began</p><p>The ancient Sigiri verse goes here: '
                     'first_line in content/pages/kurutu-gee.md. Only this computer shows this note.</p></div>')
        dated = [when(r["went"])[0] for r in rows if when(r["went"])[0]]
        count = ("<strong>%d</strong> line%s from our guests%s" % (len(rows), "" if len(rows) == 1 else "s",
                                                                    " since %d" % min(dated) if dated else "")) if rows else ""
        pills = (DRAFT_PILL if is_draft(p) else "") + \
                ('<p class="th-draft kg-sample">Made-up sample lines · only on this computer</p>' if self.site.kurutu_sample else "")
        trips = sorted((t for t in self.site.tours if not is_draft(t)), key=lambda t: t["title"])
        asks = p.get("write_asks") or ["What will you miss?", "What surprised you?", "Sri Lanka in one line"]
        pen = (
            '<div class="kg-pen" id="kg-pen" role="dialog" aria-modal="true" aria-labelledby="kg-pen-h" hidden>'
            '<div class="kg-pen-veil"></div><div class="kg-pen-in">'
            '<button type="button" class="kg-x" aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true">'
            '<path d="M6 6l12 12M18 6 6 18"/></svg></button>'
            '<p class="kg-k" id="kg-pen-h">{head}</p>'
            '<div class="kg-slab"><label class="sr" for="kg-ta">Your line</label>'
            '<textarea id="kg-ta" class="kg-ta" maxlength="240" rows="3" placeholder="{ph}"></textarea>'
            '<div class="kg-carve" aria-hidden="true"></div>'
            '<p class="kg-pen-sign" aria-hidden="true"><span></span><span></span></p></div>'
            '<p class="kg-left"><b>240</b> letters left</p>'
            '<p class="kg-asks"><span>Stuck? Try</span>{asks}</p>'
            '<div class="kg-fields">'
            '<label><span>First name</span><input name="name" autocomplete="given-name" maxlength="40"></label>'
            '<label><span>From</span><input name="from" autocomplete="country-name" maxlength="40" placeholder="Your country"></label>'
            '<label><span>Your trip</span><select name="tour"><option value="">A trip planned just for us</option>{opts}</select></label>'
            '<label><span>When</span><select name="when"></select></label></div>'
            '<div class="kg-pen-foot"><button type="button" class="btn gold kg-go">Scratch it</button>'
            '<p class="kg-pen-note">{note}</p></div>'
            '<p class="kg-pen-msg" role="status" aria-live="polite"></p>'
            '</div><canvas class="kg-dust" aria-hidden="true"></canvas></div>'
        ).format(head=esc(p.get("write_head") or "Your line on the wall"),
                 ph=esc(p.get("write_placeholder") or "What did Sri Lanka leave in you?"),
                 asks="".join('<button type="button">%s</button>' % esc(a) for a in asks),
                 opts="".join('<option value="%s" data-url="%s">%s</option>' % (esc(t["slug"]), esc(t["url"]), esc(t["title"]))
                              for t in trips),
                 note=esc(p.get("write_note") or "Our team reads every line before it goes up on the wall."))
        # "Leave your line" and its writing cover, only with "writing: on" in the page (off until guests' lines can
        # really be saved and approved; until then the team adds the lines to content/kurutu-gee.txt)
        write = ""
        if str(p.get("writing", "")).strip().lower() in ("on", "yes", "true", "1"):
            write = ('<div class="kg-write" id="write"><div class="wrap"><p class="kg-k">{w_k}</p><h2 class="kg-h">{w_t}</h2>'
                     '<p class="kg-p">{w_p}</p><p class="kg-btns"><button type="button" class="btn gold kg-open-pen">{w_b}</button>'
                     '<a class="btn ghost" href="/contact-us/#plan">Plan my trip</a></p></div></div>{pen}').format(
                w_k=esc(p.get("write_kicker") or "Travelled with us?"), w_t=carved(p.get("write_title") or "Leave your *line.*"),
                w_p=esc(p.get("write_text") or ""), w_b=esc(p.get("write_button") or "Write your line"), pen=pen)
        return (
            '<section class="kg" data-sample="{sample}">'
            '<div class="kg-sky" aria-hidden="true"><canvas class="kg-gl"></canvas></div>'
            '<div class="kg-open"><div class="wrap kg-open-in">{pills}<p class="kg-k">{kicker}</p>'
            '<h1 class="kg-title">{title}</h1><p class="kg-tag">{tag}</p><p class="kg-story">{story}</p>'
            '<p class="kg-hint">{sun}<span class="kg-hint-p">{hint}</span><span class="kg-hint-t">{hint_t}</span></p></div>'
            '<div class="wrap kg-open-foot"><p class="kg-count">{count}</p>'
            '<a class="th-down" href="#kg-wall"><span>Read the wall</span><i>{arrow}</i></a></div></div>'
            '<div class="kg-wall" id="kg-wall"><div class="wrap">{years}{first}</div></div>'
            '{write}</section><script src="/js/kurutu.js?v={ver}" defer></script>'
        ).format(sample="1" if self.site.kurutu_sample else "", pills=pills,
                 kicker=esc(p.get("wall_kicker") or "The guests’ wall"),
                 title=carved(p.get("wall_title") or p["title"]), tag=esc(p.get("tagline") or ""),
                 story=esc(p.get("wall_story") or ""), sun=ICON["sun"],
                 hint=esc(p.get("wall_hint") or "Point anywhere: the sun brings the scratches out"),
                 hint_t=esc(p.get("wall_hint_phone") or "Tilt your phone: the sun moves with it"),
                 count=count, arrow=ICON["arrow"], years="".join(years), first=first, write=write, ver=self.site.ver)

    def kurutu_banner(self):
        """{{kurutu-banner}} (About's Guests' words), and on a destination page with "kurutu_banner: yes" under its Top
        attractions (Sigiriya): a slim strip of the wall with the real Mirror Wall photo, one line about the Sigiri
        kurutu gee and a button to /kurutu-gee/. Its words are in that page's banner_ lines. Nothing while the wall
        page isn't built (a draft, on the live site), so the banner can't lead to a missing page."""
        w = next((p for p in self.site.pages if p.get("layout") == "wall"), None)
        if not w:
            return ""
        return ('<aside class="kgb" aria-label="{k}"><figure class="kgb-ph"><img src="{ph}" alt="{alt}" loading="lazy"></figure>'
                '<div class="kgb-text"><p class="kgb-k">{k}</p><p class="kgb-line kg-cut">{line}</p></div>'
                '<a class="btn gold kgb-go" href="{url}">{btn}</a></aside>').format(
            k=esc(w.get("banner_kicker") or "Sigiri kurutu gee"),
            ph=esc(w.get("banner_photo") or "/img/places/mirror-wall-graffiti-destinations.jpg"),
            alt=esc(w.get("banner_photo_alt") or "Old verses scratched into the Mirror Wall at Sigiriya"),
            line=esc(w.get("banner_text") or "For centuries, visitors to Sigiriya scratched little verses into its Mirror Wall. "
                                              "Our guests carry on the habit, on a wall of our own."),
            url=esc(w["url"]), btn=esc(w.get("banner_button") or "Read our wall"))

    def partners(self):
        logos = []
        for row in self.site.partners:
            name, logo, link = (row + ["", "", ""])[:3]
            img = '<img src="%s" alt="%s" loading="lazy">' % (esc(logo), esc(name))
            logos.append('<a href="%s" target="_blank" rel="noopener">%s</a>' % (esc(link), img) if link else "<span>%s</span>" % img)
        return '<div class="partners">%s</div>' % "".join(logos)

    def vehicles(self):
        cards = []
        for row in self.site.vehicles:
            name, model, seats, drive, price = (row + ["", "", "", "", ""])[:5]
            cards.append(
                '<div class="vehicle"><h3>{n}</h3><dl><dt>Model</dt><dd>{m}</dd><dt>Seats</dt><dd>{s}</dd><dt>Type</dt><dd>{d}</dd></dl>{p}'
                '<a class="btn gold small" href="/contact-us/#plan">Book now</a></div>'.format(
                    n=esc(name), m=esc(model), s=esc(seats), d=esc(drive), p=('<p class="price">%s</p>' % esc(price)) if price else ""))
        return '<div class="grid vehicles">%s</div>' % "".join(cards)

    def contact_cards(self):
        s = self.s
        return (
            '<div class="grid contact-cards">'
            '<div class="ccard">{pin}<h3>Our address</h3><p>{company}<br>{addr}</p></div>'
            '<div class="ccard">{phone}<h3>Phone & WhatsApp</h3><p><a href="tel:{pl}">{p}</a><br><a href="tel:{pl2}">{p2}</a><br>'
            '<a href="https://wa.me/{wa}" target="_blank" rel="noopener">Chat on WhatsApp</a></p></div>'
            '<div class="ccard">{mail}<h3>Email</h3><p><a href="mailto:{e}">{e}</a><br><a href="mailto:{e2}">{e2}</a></p><p class="muted">Open {hours}</p></div>'
            '</div>'
        ).format(pin=ICON["pin"], phone=ICON["phone"], mail=ICON["mail"], company=esc(s.get("company")), addr=esc(s.get("address")),
                 pl=esc(s.get("phone_link")), p=esc(s.get("phone")), pl2=esc(s.get("phone2_link")), p2=esc(s.get("phone2")),
                 wa=esc(s.get("whatsapp")), e=esc(s.get("email")), e2=esc(s.get("email2")), hours=esc(s.get("hours")))

    def representatives(self, which=""):
        """Our people abroad (content/representatives.txt), one card each: the photo (or the initials in a circle
        until there is one), the name and title, the place, and a button straight into a WhatsApp chat (and an
        email button when the line has an address). A line that starts with "lead:" (Rohana) shows only where the
        page writes {{representatives:lead}}: first, on a row of its own, with a bigger photo."""
        leads, cards = [], []
        for row in self.site.representatives:
            name, title, place, phone, photo, email = (row + [""] * 6)[:6]
            lead = name.lower().startswith("lead:")
            if lead:
                if which != "lead":
                    continue
                name = name[5:].strip()
            if not name:
                continue
            # the initials, without a "Mr." / "Mrs." / "Dr." in front
            words = [w for w in re.sub(r"^(mr|mrs|ms|miss|dr)\.?\s+", "", name, flags=re.I).split() if w[:1].isalpha()]
            initials = "".join(w[0] for w in words[:2]).upper()
            size = 264 if lead else 160
            pic = ('<img class="rep-ph" src="%s" alt="%s" width="%d" height="%d" loading="lazy">' % (esc(photo), esc(name), size, size) if photo
                   else '<span class="rep-ph rep-none" aria-hidden="true">%s</span>' % esc(initials))
            digits = re.sub(r"\D", "", phone)
            chat = ('<a class="rep-wa" href="https://wa.me/%s" target="_blank" rel="noopener">%s<span>WhatsApp %s</span></a>'
                    % (digits, ICON["whatsapp"], esc(phone))) if digits else ""
            mail = ('<a class="rep-wa rep-mail" href="mailto:%s">%s<span>%s</span></a>' % (esc(email), ICON["mail"], esc(email))
                    if "@" in email else "")
            head = '<h3>{name}</h3>{title}{place}'.format(
                name=esc(name),
                title='<p class="rep-t">%s</p>' % esc(title) if title else "",
                place='<p class="rep-pl">%s%s</p>' % (ICON["pin"], esc(place)) if place else "")
            if lead:
                leads.append('<div class="rep lead">%s<div class="rep-in">%s</div><div class="rep-acts">%s%s</div></div>'
                             % (pic, head, chat, mail))
            else:
                cards.append('<div class="rep">%s<div class="rep-in">%s%s</div></div>'
                             % (pic, head, '<div class="rep-acts">%s%s</div>' % (chat, mail) if mail else chat))
        # the lead card sits on its own above the grid, so the people abroad keep their two wide columns under it
        return "".join(leads) + ('<div class="reps">%s</div>' % "".join(cards) if cards else "")

    def form(self, tour=None):
        opts = ['<option value="">Not sure yet – help me plan</option>']
        for t in self.site.tours:
            sel = " selected" if tour and t["slug"] == tour["slug"] else ""
            opts.append('<option%s>%s</option>' % (sel, esc(t["title"])))
        opts += ["<option>MICE / corporate event</option>", "<option>Vehicle hire</option>", "<option>Accommodation only</option>"]
        subject = "Tour enquiry: %s" % tour["title"] if tour else "Trip plan request"
        return (
            '<form class="plan-form" data-subject="{subject}" novalidate>'
            '<div class="fgrid">'
            '<label>Your name*<input name="name" required autocomplete="name"></label>'
            '<label>Email*<input type="email" name="email" required autocomplete="email"></label>'
            '<label>Phone / WhatsApp<input type="tel" name="phone" autocomplete="tel"></label>'
            '<label>Country<input name="country" autocomplete="country-name"></label>'
            '<label>Arrival date<input type="date" name="arrival_date"></label>'
            '<label>Number of days<input type="number" name="days" min="1" max="60" inputmode="numeric"></label>'
            '<label>Adults<input type="number" name="adults" min="1" max="99" value="2" inputmode="numeric"></label>'
            '<label>Children<input type="number" name="children" min="0" max="99" value="0" inputmode="numeric"></label>'
            '<label class="wide">I’m interested in<select name="tour">{opts}</select></label>'
            '<label class="wide">Tell us about your trip*<textarea name="message" rows="5" required placeholder="Places you’d like to see, travel style, budget, special requests…"></textarea></label>'
            '<input type="checkbox" name="botcheck" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">'
            '</div><p class="form-actions"><button class="btn gold" type="submit">Send my request</button>'
            '<span class="form-note">We reply within 24 hours. Prefer WhatsApp? <a href="https://wa.me/{wa}" target="_blank" rel="noopener">Message us</a></span></p>'
            '<p class="form-status" role="status" aria-live="polite"></p></form>'
        ).format(subject=esc(subject), opts="".join(opts), wa=esc(self.s.get("whatsapp")))

    # the agents' letter's two short lists (the plain agent form has the same travellers a year, with "Not sure yet")
    AGENT_VOLUMES = ["up to 20", "about 20 to 100", "about 100 to 500", "more than 500"]
    AGENT_TRIPS = ["tailor-made private tours", "small group tours", "MICE and incentive trips", "all kinds of trips"]

    def agent_letter(self):
        """{{agent-letter}}: the travel agents' request as a letter to us (/travel-agents/), typed straight into its
        blue words on the page, all on one screen: their agency and country, how many travellers a year and what they'd
        like to work on (two short lists), their website and licence, their email and number, a P.S. and their name.
        "Seal and send" folds it into the same airmail envelope as the trip letter (site.js sendOff) and sends it like
        the agent form (form "Agent form": the admin's "Travel agents", never a Google Ads lead). Without JavaScript, or
        for anyone who prefers it, the plain agent form (agent_form()) is right underneath."""
        def text(name, ph, label, kind="text", auto="", need=False, extra=""):
            return ('<input class="al-b" name="{n}" type="{k}" placeholder="{ph}" aria-label="{lb}"{a}{r}{x}>'.format(
                n=name, k=kind, ph=esc(ph), lb=esc(label), a=' autocomplete="%s"' % auto if auto else "",
                r=" required" if need else "", x=extra))

        def pick(name, ph, label, opts):
            return ('<select class="al-b" name="{n}" aria-label="{lb}"><option value="">{ph}</option>{o}</select>'.format(
                n=name, ph=esc(ph), lb=esc(label), o="".join("<option>%s</option>" % esc(v) for v in opts)))

        b = {
            "agency": text("agency", "your agency’s name", "Your agency’s name", auto="organization", need=True),
            "country": text("country", "your country", "Your country", auto="country-name", need=True, extra=' list="al-countries"'),
            "volume": pick("volume", "how many?", "How many travellers a year", self.AGENT_VOLUMES),
            "what": pick("what", "what kind of trips?", "What you’d like to work on", self.AGENT_TRIPS),
            "website": text("website", "your website", "Your website", auto="url", extra=' inputmode="url"'),
            "licence": text("licence", "IATA, ABTA, ATOL…", "Your licence or membership"),
            "email": text("email", "your email", "Your email", kind="email", auto="email", need=True),
            "phone": text("phone", "your number", "Your WhatsApp number", kind="tel", auto="tel"),
            "ps": '<textarea class="al-b al-ps" name="ps" rows="1" placeholder="anything you’d like to ask us" aria-label="Anything you’d like to ask us"></textarea>',
            "name": text("name", "your name", "Your name", auto="name", need=True),
        }
        return (
            # data-src: the stamp's photo (Sigiriya), for the envelope (site.js); data-src gets the base path too
            '<div class="lt-box al-box">'
            '<div class="lt al" hidden data-src="/img/tours/sigiriya.jpg" data-focus="50% 40%">'
            # (no tip above it: step 1 just above says how it works)
            '<div class="lt-main"><div class="lt-stage">'
            '<article class="lt-paper" aria-label="Your letter to Sunbird Lanka Tours">'
            '<header class="lt-head"><p class="lt-to">To Sunbird Lanka Tours<br>Sri Lanka</p><p class="lt-date"></p></header>'
            '<div class="lt-body">'
            '<p>Dear Sunbird team,</p>'
            '<p>I’m writing from {agency} in {country}. We could send you {volume} travellers a year, '
            'and we’d like to work with you on {what}.</p>'
            '<p>You can find us at {website}, and we’re registered with {licence}.</p>'
            '<p>Please write back to me at {email}, or WhatsApp me on {phone}.</p>'
            '<p class="lt-ps"><span class="lt-ps-k">P.S.</span> {ps}</p>'
            '<p class="lt-sign">Kind regards,<br><span class="lt-name">{name}</span></p>'
            '<input type="checkbox" name="botcheck" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">'
            '</div></article>'
            '{envelope}</div></div>'
            '<datalist id="al-countries"></datalist>'
            '<div class="lt-foot"><button type="button" class="btn gold lt-send">Seal and send</button>'
            '<p class="lt-note">Rather talk? <a href="https://wa.me/{wa}" target="_blank" rel="noopener">WhatsApp us</a> · '
            '<button type="button" class="lt-plain-on">Prefer a plain form?</button></p></div>'
            '<p class="lt-status" role="status" aria-live="polite"></p>'
            '<div class="lt-done" hidden tabindex="-1">'
            '<div class="lt-done-stamp" aria-hidden="true" hidden><div class="lt-stamp"><img alt=""><span>Sri Lanka</span></div></div>'
            '<h3 class="lt-done-t">Your letter is on its way.</h3><p class="lt-done-s"></p>'
            '<p class="lt-done-btns"><a class="btn" href="/tours/">See our tours</a></p>'
            '</div>'
            '</div>'
            '<div class="lt-plain"><p class="lt-back" hidden><button type="button">Back to the letter</button></p>{form}</div>'
            '</div>'
        ).format(wa=esc(self.s.get("whatsapp")), envelope=self.letter_envelope(), form=self.agent_form(), **b)

    def agent_form(self):
        """{{agent-form}}: the travel agents' own form, on /travel-agents/. It goes to the same inquiry box as the
        travellers' forms, marked "Agent form" (site.js). The box keeps only the fields it knows (worker FIELDS), so
        site.js writes the agency, website, licence and travellers a year at the top of the message (each field's
        data-line is its label there). The admin lists these under their own "Travel agents" button, and sending one
        is not a Google Ads lead (the Ads campaign counts travellers)."""
        vol = "".join("<option>%s</option>" % esc(v[0].upper() + v[1:]) for v in ["not sure yet"] + self.AGENT_VOLUMES)
        return (
            '<form class="plan-form agent-form" data-subject="Travel agent request" data-form="Agent form"'
            ' data-thanks="Thank you! We’ve got your details, and one of our team will write to you soon." novalidate>'
            '<div class="fgrid">'
            '<label>Your name*<input name="name" required autocomplete="name"></label>'
            '<label>Agency or company*<input name="agency" required autocomplete="organization" data-line="Agency"></label>'
            '<label>Email*<input type="email" name="email" required autocomplete="email"></label>'
            '<label>Phone / WhatsApp<input type="tel" name="phone" autocomplete="tel"></label>'
            '<label>Country*<input name="country" required autocomplete="country-name"></label>'
            '<label>Website<input type="url" name="website" autocomplete="url" placeholder="www.youragency.com" data-line="Website"></label>'
            '<label>Licence or membership<input name="licence" placeholder="IATA, ABTA, ATOL, ASTA…" data-line="Licence / membership"></label>'
            '<label>Travellers to Sri Lanka a year<select name="volume" data-line="Travellers to Sri Lanka a year">'
            '<option value="">Choose…</option>{vol}</select></label>'
            '<label class="wide">About your agency<textarea name="message" rows="4" placeholder="Where your clients come from, the trips you sell, anything you’d like to ask us…"></textarea></label>'
            '<input type="checkbox" name="botcheck" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">'
            '</div><p class="form-actions"><button class="btn gold" type="submit">Send my details</button>'
            '<span class="form-note">We reply by email, usually within 24 hours. Rather talk? <a href="https://wa.me/{wa}" target="_blank" rel="noopener">WhatsApp us</a></span></p>'
            '<p class="form-status" role="status" aria-live="polite"></p></form>'
        ).format(vol=vol, wa=esc(self.s.get("whatsapp")))

    def letter_envelope(self):
        """The airmail envelope a letter is folded into while it is sent (site.js sendOff; drawn in CSS), shared by the
        trip letter ({{letter}}) and the travel agents' letter ({{agent-letter}})."""
        return (
            # Pale airmail paper with a striped border. Side a: the open envelope (its inside, the flap with its yellow lining, the
            # pocket the letter drops into, with its seams). Side b, once it is turned over, laid out on one margin: who
            # it is from (top left), the stamp with the postmark over it (top right), the address (the largest thing on
            # it) and the airmail label (bottom left). The postmark is in uneven ink (lt-ink).
            '<div class="lt-env" aria-hidden="true"><div class="lt-env-shade"></div><div class="lt-env-card">'
            '<div class="lt-env-a"><div class="lt-env-in"></div>'
            '<div class="lt-env-flap"><i class="lt-flap-in"></i><i class="lt-flap-out"></i></div>'
            '<div class="lt-env-pocket"><i></i><svg viewBox="0 0 160 100" preserveAspectRatio="none">'
            '<path class="lt-seam-f" d="M0 100L80 60L160 100Z"/><path class="lt-seam-h" d="M1.5 100L80 61L158.5 100"/><path d="M0 100L80 60L160 100"/></svg></div></div>'
            '<div class="lt-env-b"><div class="lt-env-face"></div>'
            '<p class="lt-env-from"><b>From</b><span class="lt-from-n"></span><span class="lt-from-c"></span></p>'
            '<p class="lt-env-to"><span>Sunbird Lanka Tours</span><b>Sri Lanka</b></p>'
            '<p class="lt-env-label"><b>Par avion</b><span>By air mail</span></p>'
            # (the postmark lives in the stamp's wrapper, drawn after the stamp: as a sibling, Chrome drew the stamp's
            # photo over it during the send-off)
            '<div class="lt-stamp-w"><div class="lt-stamp"><img alt=""><span>Sri Lanka</span></div>'
            '<svg class="lt-mark" viewBox="0 0 200 100"><defs><filter id="lt-ink" x="-5%" y="-5%" width="110%" height="110%">'
            '<feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" seed="7" result="n"/>'
            '<feColorMatrix in="n" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -2.2 1.75" result="m"/>'
            '<feComposite in="SourceGraphic" in2="m" operator="in"/></filter>'
            '<path id="lt-mark-arc" d="M18.05 61.6A34 34 0 1 1 81.95 61.6"/></defs><g filter="url(#lt-ink)">'
            '<g fill="none" stroke="currentColor" stroke-width="1.7">'
            '<circle cx="50" cy="50" r="44"/><circle cx="50" cy="50" r="29"/>'
            '<path d="M98 31q7-5 14 0t14 0t14 0t14 0t14 0t14 0t14 0M98 44q7-5 14 0t14 0t14 0t14 0t14 0t14 0t14 0'
            'M98 57q7-5 14 0t14 0t14 0t14 0t14 0t14 0t14 0M98 70q7-5 14 0t14 0t14 0t14 0t14 0t14 0t14 0"/></g>'
            '<g fill="currentColor" stroke="none" text-anchor="middle" font-family="Inter, sans-serif" font-weight="600">'
            '<text font-size="10" letter-spacing=".6"><textPath href="#lt-mark-arc" startOffset="50%">SUNBIRDTOURS.LK</textPath></text>'
            '<text class="lt-mark-d" x="50" y="53" font-size="13"></text><text class="lt-mark-y" x="50" y="66" font-size="10.5" font-weight="500"></text></g></g></svg></div>'
            '</div></div></div>'
        )

    def letter(self, tour=None):
        """{{letter}}: the trip request as a letter to us (Contact; and every tour page with `tour`, which writes the
        tour in and starts the days slider at its length). Every blue word is a blank, filled one after another in the
        order of the sentence from one small panel (a bottom sheet on phones): who's coming, their country (picked
        from a list), when, the exact number of days and nights (a slider), what they'd love, their email and number,
        a P.S. and their name. Answers given earlier in the visit (the tour finder, the month question) are already
        written in. It is written full screen, so the letter, the step being answered and "Seal and send" are all on
        one screen ("Plan my trip" links open it that way at once). "Seal and send" folds the letter into
        an airmail envelope in the logo colours, stamps it and sends it off (site.js), by email through Web3Forms,
        and "Send it on WhatsApp instead" opens WhatsApp with the same letter written out. Without JavaScript, or
        for anyone who prefers it, the plain form (form()) is right underneath."""
        s = self.s
        mos = self.moments()   # "what would make it perfect?": the same moments as the tour finder's
        data = {"words": [mo["key"] for mo in mos], "months": MONTHS,
                "mo": {mo["key"]: [mo["say"], mo["chip"], mo["word"]] for mo in mos},
                "photos": {mo["key"]: [mo["photo"], mo["focus"]] for mo in mos},
                "tours": [t["title"] for t in self.site.tours], "tour": tour["title"] if tour else "",
                # on a tour page the days slider starts at the tour's own length (the guest still sets it)
                "days": tour_days(tour) if tour else 0}
        # a span, not a button, so a long answer wraps onto the next line like the words around it (site.js makes
        # Enter and Space work on it as on a button)
        blank = '<span role="button" tabindex="0" class="tf-b lt-b empty" data-q="{q}" aria-haspopup="dialog" aria-expanded="false">{ph}</span>'
        b = {q: blank.format(q=q, ph=ph) for q, ph in (
            ("who", "who’s coming?"), ("country", "your country"), ("when", "when?"), ("len", "for how long?"),
            ("love", "what would make it perfect?"), ("tour", "which tour?"), ("email", "your email"),
            ("phone", "your number (optional)"), ("ps", "anything else you’d like us to know"), ("name", "your name"))}
        pen = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-4-4L4 16v4zM14 6l4 4"/></svg>'
        return (
            '<div class="lt-box">'
            '<div class="lt" hidden>'
            '<p class="lt-tip">{pen}Tap the blue words to write your letter. It takes about a minute.</p>'
            # full screen only: how far along (one dash per step) and the way out
            '<div class="lt-top"><p class="lt-title">Your letter to Sunbird Lanka Tours</p>'
            '<ol class="lt-dots" aria-hidden="true">{dots}</ol>'
            '<button type="button" class="lt-close" aria-label="Close the letter">×</button></div>'
            '<div class="lt-main"><div class="lt-stage">'
            '<article class="lt-paper" aria-label="Your letter to Sunbird Lanka Tours">'
            '<header class="lt-head"><p class="lt-to">To Sunbird Lanka Tours<br>Sri Lanka</p><p class="lt-date"></p></header>'
            '<div class="lt-body">'
            '<p>Dear Sunbird team,</p>'
            '<p><span data-t="me">We’re</span> {who} from {country}, hoping to visit Sri Lanka {when} {len}. '
            '<span data-t="we">We’d</span> love {love}.'
            '<span class="lt-tour-line" hidden> <span data-t="i">We</span> like the look of your {tour}.</span></p>'
            '<p>You can write back to me at {email}, or WhatsApp me on {phone}.</p>'
            '<p class="lt-ps"><span class="lt-ps-k">P.S.</span> {ps}</p>'
            '<p class="lt-sign">Warm wishes,<br><span class="lt-name">{name}</span></p>'
            '<input type="checkbox" name="botcheck" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">'
            '</div></article>'
            '{envelope}</div>'
            '</div>'
            '<div class="lt-foot"><button type="button" class="btn gold lt-start">Start my letter</button>'
            '<p class="lt-note">We reply within 24 hours. <button type="button" class="lt-plain-on">Prefer a plain form?</button></p></div>'
            # full screen only: the step being answered (under the letter on phones, beside it on bigger screens), and
            # at the end "Seal and send"
            '<div class="lt-sheet">'
            '<div class="lt-ask"><div class="lt-sheet-head"><p class="lt-q"></p><p class="lt-step"></p></div>'
            '<div class="lt-pane"></div><p class="lt-err" role="alert"></p>'
            '<p class="lt-sheet-foot"><button type="button" class="lt-prev">Back</button>'
            '<button type="button" class="btn small lt-next">Next</button></p></div>'
            '<div class="lt-ready" hidden><p class="lt-ready-t">Your letter is ready.</p>'
            '<p class="lt-ready-s">Read it over. To change anything, tap a blue word.</p>'
            '<button type="button" class="btn gold lt-send">Seal and send</button>'
            '<a class="lt-wa" href="https://wa.me/{wa}" target="_blank" rel="noopener">{wa_icon}Send it on WhatsApp instead</a>'
            '<p class="lt-status" role="status" aria-live="polite"></p></div>'
            '</div>'
            '<div class="lt-done" hidden tabindex="-1">'
            # their stamp, kept from the envelope that just flew off
            '<div class="lt-done-stamp" aria-hidden="true" hidden><div class="lt-stamp"><img alt=""><span>Sri Lanka</span></div></div>'
            '<h3 class="lt-done-t">Your letter is on its way.</h3><p class="lt-done-s"></p>'
            '<p class="lt-done-btns"><a class="btn" href="/tours/">Browse our tours</a><button type="button" class="lt-again">Write another letter</button></p>'
            '</div>'
            '<script type="application/json" class="lt-data">{data}</script>'
            '</div>'
            '<div class="lt-plain"><p class="lt-back" hidden><button type="button">Back to the letter</button></p>{form}</div>'
            '</div>'
        ).format(pen=pen, wa=esc(s.get("whatsapp")), wa_icon=ICON["whatsapp"], form=self.form(tour), dots="<li></li>" * 8, envelope=self.letter_envelope(),
                 data=json.dumps(data, ensure_ascii=False).replace("</", "<\\/"), **b)

    def shortcode(self, name):
        kind, _, arg = name.partition(":")
        return {
            "slider": lambda: self.slider(),
            "hero": lambda: self.home_hero(),
            "categories": lambda: self.categories(),
            "monsoon-dial": lambda: self.monsoon_dial(),
            "your-dates": lambda: self.guide_dates(),
            "island-dial": lambda: self.island_dial(),
            "ella-ride": lambda: self.ella_ride(),
            "place-show": lambda: self.place_show(),
            "month-guide": lambda: self.month_guide(),
            "trip-wheel": lambda: self.trip_wheel(),
            "island": lambda: self.island(),
            "tours": lambda: self.tour_grid(arg or "all"),
            "tour-finder": lambda: self.tour_finder(),
            "tour-categories": lambda: self.category_index(
                kicker="Tour categories", title="Or choose a kind of trip", hid="categories",
                text="Each one has its own page, with its tours and the months they are best in."),
            "about-since": lambda: self.about_since(),
            "places": lambda: self.place_cards(arg or "all"),
            "place-map": lambda: self.place_map(),
            "place-themes": lambda: self.place_themes(),
            "posts": lambda: self.post_cards(arg or "all"),
            "stats": lambda: self.stats(),
            "events": lambda: self.events(),
            "testimonials": lambda: self.testimonials(),
            "partners": lambda: self.partners(),
            "vehicles": lambda: self.vehicles(),
            "contact-cards": lambda: self.contact_cards(),
            "representatives": lambda: self.representatives(arg),
            "form": lambda: self.form(),
            "agent-form": lambda: self.agent_form(),
            "agent-letter": lambda: self.agent_letter(),
            "letter": lambda: self.letter(),
            "kurutu-gee": lambda: self.kurutu_gee(),
            "kurutu-banner": lambda: self.kurutu_banner(),
        }.get(kind, lambda: "<!-- unknown block %s -->" % esc(name))()

    # ---------------------------------------------------------- layout
    def menu_sheet(self, item):
        """The lines in one menu word's sheet, the "see all" link under them, and whether the photos are tall
        (the place photos are small portraits). "@tour-categories" lists every tour category and "@regions" every
        destination region; other lines come from menu.txt, each with its own photo or its page's photo."""
        rows, more, tall = [], None, False
        page_at = {p["url"]: p for p in self.site.pages}
        for c in item["children"]:
            auto = c.get("auto")
            if auto in ("tour-categories", "categories"):
                rows += [{"label": k["name"], "link": k["url"], "note": k.get("tagline", ""), "photo": k.get("image"),
                          "focus": k.get("focus")} for k in self.site.cats]
                more = ("All %d tours" % len(self.site.tours), item["link"])
            elif auto in ("regions", "destinations"):
                for region in self.regions():
                    names = [p["name"] for p in self.site.places if p.get("region") == region]
                    first = next(p for p in self.site.places if p.get("region") == region)
                    note = ", ".join(names)   # every place by name: people search for places (Kandy, Yala, …)
                    rows.append({"label": region, "link": "/destinations/#" + re.sub(r"[^a-z]+", "-", region.lower()).strip("-"),
                                 "note": note, "photo": first.get("image")})
                more = ("All %d places" % len(self.site.places), item["link"])
                tall = True
            elif auto:
                print("Warning: menu.txt asks for @%s, which isn't a list the site knows (@tour-categories, @regions)" % auto)
            else:
                page = page_at.get(c["link"].split("#")[0]) or {}
                rows.append({"label": c["label"], "link": c["link"], "note": c["note"], "photo": c.get("photo") or page.get("image")})
        if not more and item.get("note"):
            more = (item["note"], item["link"])
        return rows, more, tall

    def menu_ask(self, link):
        """The Tours sheet's way into the tour finder, so people who only point at "Tours" see it is there: its
        first question, "We're ___", with the answers as pills, over the foot of the photo (phones: above the
        lines). Pointing at an answer tries it in the sentence (site.js); clicking it opens the finder's sentence
        with that answer filled in, asking the next question (?who=N#find, which shows the sentence even to someone
        who has been through it before: the little script in tour_finder)."""
        pills = "".join(
            '<li><a class="mp-ask-a" href="{href}?who={k}#find" data-who="{k}" data-pt="{say}" data-pt-lead="Find your tour">{w}</a></li>'.format(
                href=esc(link), k=k, w=esc(w), say=esc(("I’m " if k == 0 else "We’re ") + w)) for k, w in enumerate(self.TF_WHO))
        return ('<div class="mp-ask"><p class="mp-ask-k">Not sure which? Start here</p>'
                '<p class="mp-ask-q"><span><span class="mp-ask-me">We’re</span> <span class="mp-ask-b">who?</span></span></p>'
                '<ul class="mp-ask-l" aria-label="Who’s coming?">{pills}</ul>'
                '<p class="mp-ask-s">Four quick questions, then your best tours</p></div>').format(pills=pills)

    def nav(self, url="", layout=""):
        """The menu. Each menu word with lines under it in menu.txt opens a sheet under the header: numbered lines
        in the big serif on the left, a photo for the line you point at on the right (site.js). On phones the
        same lines fold open under each word. The menu word for the section you are in is marked "here"."""
        if not hasattr(self, "_nav"):
            s = self.s
            wa = '<a class="mp-wa" href="https://wa.me/%s" target="_blank" rel="noopener">%s<span>Questions? Message us on WhatsApp</span></a>' % (
                esc(s.get("whatsapp")), ICON["whatsapp"])
            items, paths = [], []
            for i, it in enumerate(self.site.menu):
                own = [it["link"]]
                if not it["children"]:
                    items.append('<li data-nav="%d" style="--n:%d"><a class="top" href="%s">%s</a></li>' % (i, i, esc(it["link"]), esc(it["label"])))
                    paths.append(own)
                    continue
                rows, more, tall = self.menu_sheet(it)
                own += [r["link"].split("#")[0] for r in rows]
                lines = "".join(
                    '<li style="--i:{k}"><a class="mp-row{on}" href="{link}"><span class="mp-n">{n:02d}</span><span class="mp-t">{label}</span>'
                    '{note}<span class="mp-go">{arrow}</span></a></li>'.format(
                        k=k, on=" on" if k == 0 else "", link=esc(r["link"]), n=k + 1, label=esc(r["label"]), arrow=ICON["arrow"],
                        note='<span class="mp-d">%s</span>' % esc(r["note"]) if r.get("note") else "")
                    for k, r in enumerate(rows))
                photos = "".join(
                    '<img data-src="{src}" alt="" sizes="(min-width: 901px) 34vw, 1px" decoding="async"{cls}{focus}>'.format(
                        src=esc(r["photo"]), cls=' class="on"' if k == 0 else "",
                        focus=' style="object-position:%s"' % esc(r["focus"]) if r.get("focus") else "")
                    if r.get("photo") else "<i></i>" for k, r in enumerate(rows))
                # the sheet that lists the tour categories also asks the tour finder's first question
                ask = self.menu_ask(it["link"]) if any(c.get("auto") in ("tour-categories", "categories") for c in it["children"]) else ""
                items.append(
                    '<li class="has-sub" data-nav="{i}" style="--n:{i}"><a class="top" href="{link}">{label}</a>'
                    '<button class="sub-toggle" type="button" aria-label="Open the {label} menu" aria-expanded="false" aria-controls="mega-{i}"></button>'
                    '<div class="mega-pg" id="mega-{i}"><div class="mp-clip"><div class="wrap mp-in{has_ask}">'
                    '{ask}<ol class="mp-list">{lines}</ol><div class="mp-ph{tall}" aria-hidden="true">{photos}</div>'
                    '<div class="mp-foot">{cta}{more}{wa}</div></div></div></div></li>'.format(
                        i=i, link=esc(it["link"]), label=esc(it["label"]), lines=lines, photos=photos, tall=" tall" if tall else "",
                        ask=ask, has_ask=" has-ask" if ask else "",
                        wa=wa, more='<a class="mp-all" href="%s">%s%s</a>' % (esc(more[1]), esc(more[0]), ICON["arrow"]) if more else "",
                        # menu.txt "button:" line: the blue sun pill, first in the foot (Tours: into the tour finder)
                        cta='<a class="btn gold blue mp-cta" href="%s">%s</a>' % (esc(it["button"][1]), esc(it["button"][0]))
                        if it.get("button") else ""))
                paths.append(own)
            # WhatsApp and the socials in settings.txt as one row of round icons (like the footer's), under the email
            links = ([("https://wa.me/" + s["whatsapp"], "WhatsApp", ICON["whatsapp"])] if s.get("whatsapp") else []) + [
                (s[k], k.title(), ICON[k]) for k in ("facebook", "instagram", "tripadvisor") if s.get(k)]
            foot = ('<div class="nav-foot"><a class="btn gold nav-cta" href="/contact-us/#plan">Plan my trip</a>'
                    '<a class="nf-line" href="mailto:{mail}">{mailicon}{mail}</a>{social}</div>').format(
                mail=esc(s.get("email")), mailicon=ICON["mail"],
                social=('<div class="nf-social">%s</div>' % "".join(
                    '<a href="%s" target="_blank" rel="noopener" aria-label="%s">%s</a>' % (esc(href), label, icon)
                    for href, label, icon in links)) if links else "")
            self._nav = (items, paths, foot)
        items, paths, foot = self._nav
        # the section this page is in: its own address or the start of it, or (tour pages, blog posts) by kind
        here = -1
        for i, own in enumerate(paths):
            if any(p == url or (p.count("/") > 2 or p in ("/tours/", "/destinations/", "/blog/")) and url.startswith(p)
                   for p in own if p and p != "/"):
                here = i
                break
        if here < 0 and layout in ("tour", "post"):
            want = "/tours/" if layout == "tour" else "/blog/"
            here = next((i for i, own in enumerate(paths) if want in own), -1)
        out = list(items)
        if here >= 0:
            out[here] = out[here].replace('<li class="has-sub" data-nav=', '<li class="has-sub here" data-nav=', 1).replace(
                '<li data-nav=', '<li class="here" data-nav=', 1)
        return "<ul>%s</ul>%s" % ("".join(out), foot)

    def footer(self):
        """The footer on every page, in two halves. On the left, in logo blue, "Talk to a person": WhatsApp, the
        phone and the email in big type, with the office address and hours under them. On the right, three short
        columns of links (Plan · Tours · Sunbird); the Tours column lists the tour categories, so it never goes
        out of date. Phones: the two halves stack."""
        s = self.s
        li = lambda href, text: '<li><a href="%s">%s</a></li>' % (esc(href), esc(text))
        plan = "".join([li("/contact-us/#plan", "Plan my trip"), li("/tours/#find", "Find your tour")]
                       + ([li(self.site.weather["url"], "Best time to visit")] if self.site.weather else [])
                       + [li("/transport-and-stays/", "Cars, drivers & stays"), li("/mice/", "MICE & events")])
        tours = "".join([li(c["url"], c.get("name", "")) for c in self.site.cats]
                        + [li("/tours/#wildlife", "Day tours"), li("/tours/", "All %d tours" % len(self.site.tours))])
        sunbird = "".join([li("/about-us/", "Our story"), li("/destinations/", "Destinations"), li("/blog/", "Travel stories"),
                           li("/contact-us/", "Contact us")]
                          # the quiet way in for travel agents (the first place they look), while the page is published
                          + ([li("/travel-agents/", "For travel agents")]
                             if any(p["url"] == "/travel-agents/" for p in self.site.pages) else []))
        # the small print, under the columns: the policy pages, and (with the Google tag) a button that opens the
        # cookie choice again (site.js "cookies")
        legal = " ".join(['<a href="%s">%s</a>' % (u, t) for u, t in (("/privacy-policy/", "Privacy policy"), ("/cookie-policy/", "Cookie policy"),
                                                                      ("/booking-terms-conditions/", "Booking terms"))]
                         + (['<button type="button" data-cookies>Cookie settings</button>'] if s.get("google_tag") else []))
        social = "".join('<a href="%s" target="_blank" rel="noopener" aria-label="%s">%s</a>' % (esc(s[k]), k.title(), ICON[k])
                         for k in ("facebook", "instagram", "tripadvisor") if s.get(k))
        more = " · ".join('<a href="%s">%s</a>' % (esc(h), esc(t)) for h, t in
                          (("tel:" + (s.get("phone2_link") or ""), s.get("phone2")), ("mailto:" + (s.get("email2") or ""), s.get("email2"))) if t)
        return (
            '<footer class="site-footer"><div class="ft">'
            '<div class="ft-talk"><div class="ft-in">'
            '<img class="ft-logo" src="/img/logo-white.png" alt="{name}" width="170" loading="lazy">'
            '<p class="ft-k">Talk to a person</p>'
            '<p class="ft-say">Our own team in Sri Lanka plans every trip, <em>from the first message to the flight home.</em></p>'
            '{wa}'
            '<ul class="ft-big"><li><a href="tel:{pl}">{phone}<span>{p}</span></a></li><li><a href="mailto:{e}">{mail}<span>{e}</span></a></li></ul>'
            '{more}'
            '<p class="ft-where">{pin}<span>{addr}<br>Open {hours}</span></p>'
            '</div></div>'
            '<div class="ft-links"><div class="ft-in">'
            '<nav class="ft-cols" aria-label="Footer">'
            '<div><p class="ft-h">Plan</p><ul>{plan}</ul></div>'
            '<div><p class="ft-h">Tours</p><ul>{tours}</ul></div>'
            '<div><p class="ft-h">Sunbird</p><ul>{sunbird}</ul></div></nav>'
            '<div class="ft-end"><p class="ft-social">{social}</p>'
            '<div class="ft-small"><p class="ft-legal">{legal}</p>'
            '<p class="ft-copy">© {year} {company}. All rights reserved.</p></div></div>'
            '</div></div></div></footer>'
        ).format(name=esc(s.get("site_name")), plan=plan, tours=tours, sunbird=sunbird, social=social, legal=legal,
                 wa=('<p class="ft-wa"><a class="btn gold" href="https://wa.me/%s" target="_blank" rel="noopener">Message us on WhatsApp</a></p>'
                     % esc(s.get("whatsapp"))) if s.get("whatsapp") else "",
                 phone=ICON["phone"], mail=ICON["mail"], pin=ICON["pin"], hours=esc(s.get("hours")),
                 pl=esc(s.get("phone_link")), p=esc(s.get("phone")), e=esc(s.get("email")),
                 more=('<p class="ft-more">Also %s</p>' % more) if more else "",
                 addr=esc(s.get("address")), year=self.site.year, company=esc(s.get("company")))

    def chat_box(self):
        """Our own chat box (settings "chat_box: on"), in place of the Tawk.to bubble. In the bottom corner sits a
        yellow "Chat with us" sun pill; it opens a paper card (a sheet from the bottom on phones). The card's blue top
        has the logo mark, "Ayubowan." and a line that says whether the team is in, with the time in Sri Lanka (the
        office hours from settings "hours"). Under it: a hello from the team, a few starting questions as chips, the
        messages, and a box to write in with a yellow sun to send. When the inquiry box is set (inquiry_api), the card
        is live: it first asks for a name and an email or WhatsApp number (the cb-you form), then site.js sends the
        messages there (data-api) and the team answers in the Sunbird team app. Without it, the card says the chat
        isn't live yet and offers WhatsApp."""
        s = self.s
        m = re.findall(r"(\d{1,2})[.:]?(\d{2})?\s*([AP])\.?\s*M", s.get("hours", "").upper())
        hrs = [(int(h) % 12) + (12 if ap == "P" else 0) for h, _, ap in m]
        opens, closes = (hrs[0], hrs[1]) if len(hrs) == 2 and hrs[0] < hrs[1] else (8, 17)
        chips = ["Help me plan a trip", "How much does a tour cost?", "When's the best time to go?", "A question about a tour"]
        wa = s.get("whatsapp")
        return (
            '<div class="cb" data-open="{o}" data-close="{c}"{wa_attr}{api_attr}>'
            '<section class="cb-card" id="cb-card" role="dialog" aria-labelledby="cb-hi" hidden>'
            '<header class="cb-head">'
            '<span class="cb-mark" aria-hidden="true"><img src="/img/logo.svg" alt="" width="106" height="40"></span>'
            '<div class="cb-who"><p class="cb-kick">{name}</p><h2 class="cb-hi" id="cb-hi">Ayubowan.</h2>'
            '<p class="cb-state"><span class="cb-dot" aria-hidden="true"></span><span class="cb-when">Our team in Sri Lanka</span></p></div>'
            '<button class="cb-x" type="button" aria-label="Close the chat"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>'
            '</header>'
            '<div class="cb-log" role="log" aria-live="polite" aria-label="Messages">'
            '<p class="cb-day">Today</p>'
            '<div class="cb-msg them"><p>Hello and welcome. Ask us anything about Sri Lanka or your trip, and someone from our team will write back to you here.</p>'
            '<span class="cb-by">Sunbird team</span></div>'
            '{who}'
            '<div class="cb-chips">{chips}</div>'
            '</div>'
            '<form class="cb-write" action="#" autocomplete="off">'
            '<label class="sr" for="cb-text">Your message</label>'
            '<textarea id="cb-text" rows="1" maxlength="1000" placeholder="Write a message" enterkeyhint="send"></textarea>'
            '<button class="cb-send" type="submit" aria-label="Send"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>'
            '</form>'
            '{wa_line}'
            '</section>'
            '<button class="cb-open" type="button" aria-controls="cb-card" aria-expanded="false">'
            '<span class="cb-label">Chat with us</span>'
            '<span class="cb-sun" aria-hidden="true">'
            '<svg class="cb-i-chat" viewBox="0 0 24 24"><path d="M4.5 18.5 5.6 15A7.5 7.5 0 1 1 9 18.4Z"/><path d="M9 11h.01M12 11h.01M15 11h.01"/></svg>'
            '<svg class="cb-i-x" viewBox="0 0 24 24"><path d="M7 7l10 10M17 7 7 17"/></svg>'
            '<span class="cb-ping"></span></span>'
            '</button>'
            '</div>\n'
        ).format(
            o=opens, c=closes, name=esc(s.get("site_name")),
            wa_attr=' data-wa="%s"' % esc(wa) if wa else "",
            api_attr=' data-api="%s"' % esc(inquiry_api(s)) if inquiry_api(s) else "",
            # a live chat starts with who they are, so the team can answer even after they've left (site.js)
            who=('<form class="cb-you" novalidate>'
                 '<p class="cb-you-t">First, tell us who you are, so we can answer you even if you leave this page.</p>'
                 '<label for="cb-name">Your name</label>'
                 '<input id="cb-name" name="name" autocomplete="name" autocapitalize="words" maxlength="80">'
                 '<label for="cb-reach">Email or WhatsApp number</label>'
                 '<input id="cb-reach" name="contact" autocomplete="email" inputmode="email" maxlength="120" placeholder="name@gmail.com">'
                 '<p class="cb-you-no" role="alert" hidden></p>'
                 '<button type="submit">Start chat</button>'
                 '</form>') if inquiry_api(s) else "",
            chips="".join('<button type="button" class="cb-chip">%s</button>' % esc(c) for c in chips),
            wa_line=('<p class="cb-alt"><a href="https://wa.me/%s" target="_blank" rel="noopener">%s<span>Prefer WhatsApp? Message us there</span></a></p>'
                     % (esc(wa), ICON["whatsapp"])) if wa else "")

    def hero(self, title, tagline=None, image=None, crumbs=None, facts=None, focus=None):
        style = ' style="background-image:url(\'%s\')%s"' % (esc(image), ";background-position:%s" % esc(focus) if focus else "") if image else ""
        trail = ""
        if crumbs:
            trail = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a>%s</nav>' % "".join(
                ' <span>›</span> <a href="%s">%s</a>' % (u, esc(t)) if u else ' <span>›</span> <span>%s</span>' % esc(t) for t, u in crumbs)
        return '<section class="page-hero%s"%s><div class="wrap">%s<h1>%s</h1>%s%s</div></section>' % (
            "" if image else " plain", style, '<p class="kicker">%s</p>' % esc(tagline) if tagline else "", esc(title), facts or "", trail)

    LEGAL_ORDER = ("/privacy-policy/", "/cookie-policy/", "/booking-terms-conditions/")

    def legal_page(self, p, html_):
        """The policy pages (layout: legal): privacy, cookies, booking terms. A light top with pills to move
        between them (front matter "tab" names each pill), the tagline, the title and "Last updated" (front
        matter "updated", when set). Under it, two columns: on the left "On this page", the sections in order,
        which stays in view while you read (site.js marks the one you're on), with a small "Questions?" card
        under it; on the right the text. Each "### heading" becomes a numbered section heading (a number already
        written in front, "1. Deposits", is taken off and drawn the same way as the others). On phones the list
        is folded shut at the top and the card comes after the text."""
        s = self.s
        toc = []

        def head(m):
            attrs, text = m.group(1), re.sub(r"^\d+\.\s*", "", m.group(2).strip())
            hid = re.search(r'id="([^"]+)"', attrs)
            hid = hid.group(1) if hid else (re.sub(r"[^a-z0-9]+", "-", html.unescape(re.sub(r"<[^>]+>", "", text)).lower()).strip("-") or "part-%d" % (len(toc) + 1))
            toc.append((hid, text))
            return '<h2 id="%s" class="legal-h"><span class="legal-n" aria-hidden="true">%02d</span><span>%s</span></h2>' % (hid, len(toc), text)
        body = re.sub(r"<h3([^>]*)>(.*?)</h3>", head, html_)
        # the pills: these three first, in this order, then any other legal page
        legal = sorted([q for q in self.site.pages if q.get("layout") == "legal"],
                       key=lambda q: (self.LEGAL_ORDER.index(q["url"]) if q["url"] in self.LEGAL_ORDER else 9, q["title"]))
        tabs = "".join('<a href="%s"%s>%s</a>' % (esc(q["url"]), ' aria-current="page"' if q["url"] == p["url"] else "", esc(q.get("tab") or q["title"]))
                       for q in legal)
        items = "".join('<li><a href="#%s"><span class="legal-n">%02d</span><span>%s</span></a></li>' % (h, i + 1, re.sub(r"<[^>]+>", "", t))
                        for i, (h, t) in enumerate(toc))
        wa = s.get("whatsapp")
        return (
            '<section class="legal-hero"><div class="wrap">'
            '{tabs}{tag}<h1>{title}</h1>{date}'
            '</div></section>'
            '<section class="band legal"><div class="wrap legal-grid">'
            '<aside class="legal-side">'
            '{toc}'
            '<div class="legal-ask"><p class="legal-ask-k">Questions?</p>'
            '<p>Our team in Sri Lanka is happy to explain anything on this page.</p>'
            '<p class="legal-ask-go"><a href="mailto:{e}">{mail}<span>Email us<small>{e}</small></span></a>{wa}</p></div>'
            '</aside>'
            '<div class="legal-body">{body}</div>'
            '</div></section>'
        ).format(
            tabs=('<nav class="legal-tabs" aria-label="Our policies">%s</nav>' % tabs) if len(legal) > 1 else "",
            tag=('<p class="kicker">%s</p>' % esc(p["tagline"])) if p.get("tagline") else "", title=esc(p["title"]),
            date=('<p class="legal-date">%s<span>Last updated <time>%s</time></span></p>' % (ICON["clock"], esc(p["updated"]))) if p.get("updated") else "",
            # open to begin with, so it shows without site.js; on phones this line folds it shut before it is drawn
            toc=('<details class="legal-toc" open><summary><span>On this page</span><i>%d sections</i></summary><ol>%s</ol></details>'
                 '<script>if(matchMedia("(max-width: 999px)").matches)document.currentScript.previousElementSibling.open=false</script>'
                 % (len(toc), items)) if toc else "",
            e=esc(s.get("email")), mail=ICON["mail"],
            wa=('<a href="https://wa.me/%s" target="_blank" rel="noopener">%s<span>WhatsApp us</span></a>' % (esc(wa), ICON["whatsapp"])) if wa else "",
            body=body)

    def page_facts(self, p):
        """hero_facts in a page's front matter: "Label | value" rows along the bottom of its full-screen photo. A value
        may name a setting from settings.txt in braces, like {tripadvisor_rating}, so it stays up to date."""
        out = []
        for row in p.get("hero_facts") or []:
            label, value = (split_row(row) + [""])[:2]
            value = re.sub(r"\{(\w+)\}", lambda m: str(self.s.get(m.group(1), "")), value)
            if label and value:
                out.append((label, esc(value)))
        return out

    def screen_hero(self, title, tagline=None, image=None, back=None, facts=None, focus=None, down=("#page-start", "Explore"), pill=""):
        """The first screen of a page, like a tour page's: its photo across the whole screen under the see-through
        header, the tagline in italics and the name big in the middle, and along the bottom a row of facts (if
        any) and a round "scroll down" link. The photo and the words move at different speeds as you scroll
        (site.js). back is (link, name) for the pill at the top left; facts are (label, html) pairs."""
        row = "".join('<div class="th-fact"><dt>%s</dt><dd>%s</dd></div>' % (esc(k), v) for k, v in facts or [])
        return (
            '<section class="tour-hero page-top">'
            '<div class="th-bg" aria-hidden="true"><img src="{img}" alt="" fetchpriority="high"{focus}><i class="th-dim"></i></div>'
            '{back}<div class="wrap th-in">{pill}{tag}<h1 class="th-title{long}">{title}</h1></div>'
            '<div class="wrap"><div class="th-foot{bare}">{facts}<a class="th-down" href="{du}"><span>{dn}</span><i>{arrow}</i></a></div></div>'
            '</section>{anchor}'
        ).format(img=esc(image), focus=' style="object-position:%s"' % esc(focus) if focus else "",
                 back=('<div class="wrap th-top"><a class="th-back" href="%s">%s%s</a></div>' % (esc(back[0]), ICON["arrow"], esc(back[1]))
                       if back else ""),
                 tag=('<p class="th-tag">%s</p>' % esc(tagline)) if tagline else "", title=esc(title), pill=pill,
                 long=" long" if len(title) > 34 else " mid" if len(title) > 20 else "",
                 bare="" if row else " bare", facts=('<dl class="th-facts">%s</dl>' % row) if row else "",
                 du=down[0], dn=esc(down[1]), arrow=ICON["arrow"],
                 anchor='<span id="page-start" class="th-end"></span>' if down[0] == "#page-start" else "")

    def org_schema(self):
        """Who we are, for Google (schema.org TravelAgency, on the home page): name, address, phone, logo and our
        pages elsewhere. No star rating: Google ignores a company's own reviews of itself."""
        s, base = self.s, self.s.get("url", "")
        org = {"@context": "https://schema.org", "@type": "TravelAgency", "@id": base + "/#org",
               "name": s.get("site_name"), "legalName": s.get("company"), "url": base + "/",
               "logo": base + "/img/logo.png", "image": base + "/img/logo.png",
               "description": s.get("description"), "telephone": s.get("phone_link"), "email": s.get("email")}
        # "No. 403, Elakanda Road, Hendala, Wattala 11300, Sri Lanka" -> street, town, postcode
        parts = [p.strip() for p in (s.get("address") or "").split(",") if p.strip()]
        if parts:
            if parts[-1].lower() == "sri lanka":
                parts.pop()
            town = re.match(r"^(.*?)\s+(\d{5})$", parts[-1]) if parts else None
            addr = {"@type": "PostalAddress", "addressCountry": "LK"}
            if town and len(parts) > 1:
                addr.update(streetAddress=", ".join(parts[:-1]), addressLocality=town.group(1), postalCode=town.group(2))
            else:
                addr["streetAddress"] = ", ".join(parts)
            org["address"] = addr
        same = [s.get(k) for k in ("facebook", "instagram", "tripadvisor") if s.get(k)]
        if same:
            org["sameAs"] = same
        return {k: v for k, v in org.items() if v}

    def tour_schema(self, t):
        """What a tour is, for Google (schema.org TouristTrip): its name, words, photo, who runs it and the places
        it stops at, in order (from the day headings; day tours have none)."""
        base = self.s.get("url", "")
        trip = {"@context": "https://schema.org", "@type": "TouristTrip", "name": t["title"],
                "description": t.get("summary"), "url": base + quote(t["url"], safe="/#"),
                "image": (base + t["image"]) if (t.get("image") or "").startswith("/") else t.get("image"),
                "provider": {"@type": "TravelAgency", "@id": base + "/#org", "name": self.s.get("site_name"), "url": base + "/"}}
        stops = tour_stops(t)
        if stops:
            trip["itinerary"] = {"@type": "ItemList", "numberOfItems": len(stops), "itemListElement": [
                {"@type": "ListItem", "position": i + 1, "item": {"@type": "Place", "name": p}} for i, p in enumerate(stops)]}
        return {k: v for k, v in trip.items() if v}

    def page(self, url, title, body, description="", image=None, layout="page", noindex=False, schema=None, head=""):
        s = self.s
        full_title = title if s.get("site_name", "") in title else "%s – %s" % (title, s.get("site_name"))
        og_img = (s.get("url") + image) if image and image.startswith("/") else (s.get("url") + "/img/logo.png")
        langs = [l.strip() for l in s.get("languages", "en").split(",") if l.strip()]
        # the language list under the globe (site.js): each language in its own words, its English name beside it.
        # Choosing one goes through GTranslate's own list (hidden), which stays as it was if site.js doesn't load.
        lang_menu = ('<button type="button" class="lang-btn" aria-haspopup="true" aria-expanded="false" aria-controls="lang-menu" '
                     'aria-label="Language" hidden></button><div class="lang-menu notranslate" id="lang-menu"><p class="lang-h">Read this site in</p>'
                     '<ul>%s</ul><p class="lang-s">Other languages are translated by Google</p></div>') % "".join(
            '<li><button type="button" class="lang-o" data-l="{c}" lang="{c}"><span class="lang-n">{own}</span>{en}</button></li>'.format(
                c=esc(c), own=esc(LANG_NAMES.get(c, (c, c))[0]),
                en='<span class="lang-e" lang="en">%s</span>' % esc(LANG_NAMES[c][1]) if c in LANG_NAMES and LANG_NAMES[c][0] != LANG_NAMES[c][1] else "")
            for c in langs)
        gt = s.get("google_tag")
        own_chat = s.get("chat_box", "").strip().lower() in ("on", "yes", "true", "1")
        tawk = None if own_chat else s.get("tawk_chat")
        cfg ={"key": s.get("web3forms_key", ""), "email": s.get("email", ""), "whatsapp": s.get("whatsapp", "")}
        if inquiry_api(s):
            cfg["api"] = inquiry_api(s) + "/api/inquiries"
        if gt:
            cfg["consent"] = 1   # the Google tag is on: site.js asks the visitor's cookie choice ("cookies")
            if s.get("google_ads_lead"):
                cfg["adsLead"] = s.get("google_ads_lead")   # Google Ads' lead conversion (send_to), with each real lead
        # The fonts are this site's own (static/fonts, their @font-face rules at the top of site.css). The serif
        # (the big titles and the words in the page-change circle) waits for its own letters ("block") instead of
        # first showing a stand-in serif that then snaps over; on a first visit that snap showed in the circle and
        # on the next page's opening screen. The sans fonts keep "swap", so running text never waits. The serif
        # and the body font are asked for at once (preload), before the stylesheet even names them.
        doc = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{desc}">
<link rel="canonical" href="{canon}">
{noindex}<meta property="og:type" content="website">
<meta property="og:site_name" content="{site}">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{desc}">
<meta property="og:url" content="{canon}">
<meta property="og:image" content="{ogimg}">
<meta name="twitter:card" content="summary_large_image">
{ld}<link rel="icon" href="/favicon.png" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
{fonts}<link rel="stylesheet" href="/css/site.css?v={ver}">
{head}{gtag}</head>
<body class="layout-{layout}{over}">
{arrive}
{hello}
<a class="skip" href="#main">Skip to content</a>
<header class="site-header"><div class="wrap">
<a class="logo" href="/"><img class="logo-dark" src="/img/logo.svg" alt="{site}" width="170" height="64"><img class="logo-light" src="/img/logo-white.svg" alt="" width="170" height="64"></a>
<nav id="nav" class="nav" aria-label="Main">{nav}</nav>
<div class="hd-tools"><a class="hd-ic hd-wa" href="https://wa.me/{wa}" target="_blank" rel="noopener" aria-label="WhatsApp {phone}" title="WhatsApp {phone}">{waicon}</a><span class="hd-ic lang" title="Language">{globe}<span class="lang-code notranslate" aria-hidden="true">EN</span>{lang_menu}<span class="gtranslate_wrapper"></span></span></div>
<a class="btn gold header-cta" href="/contact-us/#plan">Plan my trip</a>
<button class="nav-toggle" type="button" aria-expanded="false" aria-controls="nav"><span class="bars"></span><span class="sr">Menu</span></button>
<span class="nav-ink" aria-hidden="true"></span><span class="mega-bg" aria-hidden="true"></span>
</div></header>
<div class="mega-scrim" aria-hidden="true"></div>
<main id="main">
{body}
</main>
{footer}
{chat}<script>window.SB={cfg};</script>
{motion}<script src="/js/site.js?v={ver}" defer></script>
<script>window.gtranslateSettings={{"default_language":"en","languages":{langs},"wrapper_selector":".gtranslate_wrapper","flag_style":"2d"}};</script>
<script src="https://cdn.gtranslate.net/widgets/latest/dropdown.js" defer></script>
{tawk}</body>
</html>
""".format(
            title=esc(full_title), desc=esc(description or s.get("description")), canon=esc(s.get("url", "") + quote(url, safe="/#")),
            noindex='<meta name="robots" content="noindex">\n' if noindex else "", site=esc(s.get("site_name")), ogimg=esc(og_img),
            # the labels for Google (schema.org), when the page has them; "</" kept out so the JSON can't end the script
            ld=('<script type="application/ld+json">%s</script>\n' % json.dumps(schema, ensure_ascii=False).replace("</", "<\\/")
                if schema and not noindex else ""),
            ver=self.site.ver, layout=layout, head=head, fonts=font_preloads(), waicon=ICON["whatsapp"], globe=ICON["globe"], lang_menu=lang_menu,
            # pages that open on a full-screen photo get the see-through header (site.css "the header over a photo")
            over=" over-photo" if body.lstrip().startswith(('<section class="tour-hero', '<section class="kg"')) else "",
            wa=esc(s.get("whatsapp")), phone=esc(s.get("phone")),
            nav=self.nav(url, layout), body=body, footer=self.footer(), arrive=ARRIVE_SCRIPT, hello=hello_script() if layout == "home" else "",
            chat=self.chat_box() if own_chat else "",
            # smooth-scrolling library for the home page motion (see site.js)
            motion=('<script src="https://cdn.jsdelivr.net/npm/lenis@1.1.13/dist/lenis.min.js" defer></script>\n'
                    if layout == "home" else ""), cfg=json.dumps(cfg), langs=json.dumps(langs),
            # the Google tag (analytics, ads) is fetched once the page has loaded and the browser is idle, not while
            # the first screen is still being drawn: its 180 KB of script ran in the middle of that (PageSpeed,
            # 2026-12-04). gtag() works from the start (it only queues), and the tag still reads the page's address
            # (with an ad's click id) when it arrives, so every visit is still counted.
            # Before anything else, Google is told what the visitor allows (Consent Mode v2): in the EU, EEA, UK and
            # Switzerland nothing until they say yes; elsewhere everything until they say no; and over both, the
            # visitor's own choice from the cookie box (site.js "cookies", localStorage "sbConsent", asked again
            # after a year). Ads data is trimmed whenever ad cookies are off.
            gtag=('<script>window.dataLayer=window.dataLayer||[];function gtag(){{dataLayer.push(arguments)}}' + CONSENT_JS.replace("{", "{{").replace("}", "}}") +
                  'gtag("js",new Date());gtag("config","{g}");'
                  '(function(){{var go=function(){{var s=document.createElement("script");s.async=true;s.src="https://www.googletagmanager.com/gtag/js?id={g}";document.head.appendChild(s)}};'
                  'var later=function(){{if(window.requestIdleCallback)requestIdleCallback(go,{{timeout:2000}});else setTimeout(go,200)}};'
                  'if(document.readyState==="complete")later();else addEventListener("load",later,{{once:true}})}})();</script>\n').format(g=esc(gt)) if gt else "",
            tawk=('<script>var Tawk_API=Tawk_API||{{}},Tawk_LoadStart=new Date();(function(){{var s=document.createElement("script");'
                  's.async=true;s.src="https://embed.tawk.to/{t}";s.charset="UTF-8";s.setAttribute("crossorigin","*");document.body.appendChild(s);}})();</script>\n').format(t=esc(tawk)) if tawk else "",
        )
        self.write(url, doc)
        if not noindex:
            self.pages_written.append(url)

    def write(self, url, doc):
        if url.endswith(".html"):
            path = os.path.join(OUT, url.lstrip("/"))
        else:
            path = os.path.join(OUT, *[p for p in url.split("/") if p], "index.html")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(doc)

    # ---------------------------------------------------------- the mask try-on (/mask/)
    MASK_PIECES = ("head", "jaw", "mouth", "wing-l", "wing-r")   # the mask's pictures (static/mask/gini-*.webp)

    def mask_version(self):
        """A stamp for the mask page's own files (static/mask), so a changed one is fetched again."""
        h = hashlib.md5()
        for f in ["mask.css", "mask.js"] + ["gini-%s.webp" % n for n in self.MASK_PIECES]:
            with open(os.path.join(STATIC, "mask", f), "rb") as fh:
                h.update(fh.read())
        return h.hexdigest()[:8]

    def mask_head(self):
        """The mask page's own stylesheet, on top of site.css, and an early start for the mask's pictures."""
        v = self.mask_version()
        return '<link rel="stylesheet" href="/mask/mask.css?v=%s">\n' % v + "".join(
            '<link rel="preload" as="image" href="/mask/gini-%s.webp?v=%s" fetchpriority="low">\n' % (n, v) for n in self.MASK_PIECES)

    def mask_page(self, p, body):
        """The mask try-on (content/pages/mask.md, static/mask/). The first screen is like every page's that opens on
        a photo (.tour-hero, so the header is see-through and the photo drifts as you scroll), but with the mask in
        the middle and its name in the big serif on both sides of it, under its flames. In layers, from the back:
        the photo, the name, the mask (the canvas in #stage), the buttons. "Try it on" makes #stage fill the
        screen, over the header (mask.js, mask.css "mk-on"). Under it the page's own words ("body") beside the
        real masks, then the photo credits."""
        words = (p.get("mask_name") or p["title"]).split()
        means = (p.get("mask_means") or "").split()
        cam = ('<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/>'
               '<circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>')
        hero = (
            '<section class="tour-hero page-top mk" id="mask">'
            '<div class="th-bg" aria-hidden="true"><img src="/mask/masks-soft.webp" alt="" fetchpriority="high"><i class="th-dim"></i></div>'
            '<div class="mk-name"><h1>{name}</h1>{means}</div>'
            # the mask, and the camera or photo with its controls once it's on
            '<div class="mk-stage" id="stage" data-mode="intro">'
            '<canvas id="view" aria-hidden="true"></canvas><video id="cam" playsinline muted></video>'
            '<div class="mk-live" id="live" hidden>'
            '<button class="mk-round mk-close" id="closeBtn" type="button" aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>'
            '<p class="mk-hint" id="hint" role="status" aria-live="polite"></p>'
            '<div class="mk-controls"><span></span>'
            '<button class="mk-shutter" id="shutter" type="button" aria-label="Take photo"><span></span></button>'
            '<button class="mk-round mk-fire" id="fireBtn" type="button" aria-label="Fire on or off" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5.3 1.6 1.2 2.6 2.2 3C10.5 9 11 6 12 3Z"/></svg></button>'
            '</div></div></div>'
            '<div class="wrap th-in"><div class="mk-spot" id="maskSpot" aria-hidden="true"></div>'
            '<p class="th-tag">{tag}</p>'
            '<p class="th-btns"><button class="btn gold" id="startCam" type="button">Try it on</button>'
            '<button class="btn ghost" id="pickPhoto" type="button">{cam}Use a photo</button></p>'
            '<input type="file" id="photoInput" accept="image/*" aria-label="Choose a photo" hidden></div>'
            '<div class="wrap"><div class="th-foot"><p class="mk-note">{note}</p>'
            '<a class="th-down" href="#page-start"><span>About the mask</span><i>{arrow}</i></a></div></div>'
            '</section><span id="page-start" class="th-end"></span>'
        ).format(name=" ".join('<span>%s</span>' % esc(w) for w in words),
                 means='<p class="mk-means">%s</p>' % " ".join("<span>%s</span>" % esc(w) for w in means) if means else "",
                 tag=esc(p.get("tagline") or ""), cam=cam, note=esc(p.get("mask_note") or ""), arrow=ICON["arrow"])
        # over everything: "loading", a message, and the finished photo
        over = (
            '<div class="mk-loading" id="loading" hidden><i aria-hidden="true"></i><p id="loadingText">Loading…</p></div>'
            '<div class="mk-toast" id="toast" role="alert" hidden></div>'
            '<dialog class="mk-card" id="result" aria-labelledby="resultTitle"><h2 id="resultTitle">{done}</h2>'
            '<img id="resultImg" alt="Your photo wearing the mask">'
            '<div class="mk-card-btns"><button class="btn gold" id="shareBtn" type="button" hidden>Share</button>'
            '<a class="btn" id="saveBtn" download="sunbird-gini-raksha.jpg" href="#">Save photo</a>'
            '<button class="btn" id="againBtn" type="button">Take another</button></div>'
            '<p class="mk-tag">Posting it? Tag us <a href="{insta}" target="_blank" rel="noopener">@sunbirdtours.srilanka</a></p></dialog>'
            '<noscript><p class="mk-noscript">This page needs JavaScript to show the mask.</p></noscript>'
        ).format(done=esc(p.get("mask_done") or "Looking fierce!"), insta=esc(self.s.get("instagram") or ""))
        # the page's own words, beside the real masks
        pic = p.get("mask_photo")
        pics = ""
        if pic:
            pics = '<figure class="mk-p1"><img src="%s" alt="%s" loading="lazy">%s</figure>' % (
                esc(pic), esc(p.get("mask_photo_alt") or ""),
                "<figcaption>%s</figcaption>" % esc(p["mask_photo_caption"]) if p.get("mask_photo_caption") else "")
            if p.get("mask_photo_2"):
                pics += '<figure class="mk-p2"><img src="%s" alt="%s" loading="lazy"></figure>' % (
                    esc(p["mask_photo_2"]), esc(p.get("mask_photo_2_alt") or ""))
        about = ('<section class="band mk-about"><div class="wrap mk-grid"><div class="mk-prints">%s</div>'
                 '<div class="mk-words">%s</div></div></section>') % (pics, body)
        # the page's script: "async", so that the site's own script never waits for the 3D library to arrive
        script = ('<script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js"}}</script>'
                  '<script type="module" async src="/mask/mask.js?v=%s"></script>') % self.mask_version()
        return hero + about + self.credits_band(p) + over + script

    # ---------------------------------------------------------- page types
    def build_pages(self):
        self.site.pages_by_url = {p["url"]: p for p in self.site.pages}
        for p in self.site.pages + self.site.draft_pages:
            self.current = p
            body, sections = markdown(p["body"], self.shortcode)
            if p.get("layout") == "month" and self.site.weather:   # a month's own page (month_page)
                body, schema = self.month_page(p, body)
                self.page(p["url"], p.get("seo_title") or p["title"], body, p.get("description"), p.get("hero_image") or p.get("image"),
                          "month", noindex=bool(p.get("noindex")) or is_draft(p), schema=schema)
                continue
            if p.get("layout") not in ("wall", "legal", "mask"):   # "wall" (Kurutu gee): the page is one full-screen wall, no band round it
                body = wrap_band(body, sections)
            if p.get("layout") == "legal":   # the policy pages draw their own top and columns
                body = self.legal_page(p, body)
            elif p.get("layout") == "mask":   # the mask try-on: a first screen of its own
                body = self.mask_page(p, body)
            elif p.get("layout") == "about":
                body = self.about_open(p) + self.about_chapters(body)
            elif p.get("layout") not in ("home", "plain", "wall", "legal"):
                photo = p.get("hero_image") or p.get("image")
                # a full-screen photo first, except on pages without a photo (the legal pages). On /tours/ the first
                # visit opens on the finder's own full-screen sentence instead, which hides this photo (site.css
                # "tf-intro"); coming back, the page opens on the photo like every other page
                if photo:
                    body = self.screen_hero(p["title"], p.get("tagline"), photo, focus=p.get("focus"), facts=self.page_facts(p)) + body
                else:
                    body = self.hero(p["title"], p.get("tagline"), p.get("image"), crumbs=[(p["title"], None)]) + body
            # seo_title: a page's own line for the browser tab and Google, when it should say more than its big title
            self.page(p["url"], p.get("seo_title") or p["title"], body, p.get("description"), p.get("image"), p.get("layout", "page"),
                      noindex=bool(p.get("noindex")) or is_draft(p), schema=self.org_schema() if p["url"] == "/" else None,
                      head=self.mask_head() if p.get("layout") == "mask" else "")

    def day_by_day(self, html_):
        """A tour's "## Itinerary" as its own band: one fold-out row per day, and on wide screens a photo
        beside them that follows the day you are on. Day headings read "Day N · Place · Title"; the place
        can be a route ("Kandy → Ella") or left out ("Day N · Title")."""
        lead, h3, rest = html_.partition("<h3>")
        days = re.findall(r"<h3>(.*?)</h3>(.*?)(?=<h3>|\Z)", h3 + rest, flags=re.S)
        rows, stops, pics, caps = [], [], [], []
        linked = set()   # each place is a link once in the itinerary: on the first day it comes up
        info, at = [], ""   # (for the traveller's own dates: day_info)
        for head, text in days:
            parts = [p.strip() for p in head.split(" · ")]
            label, title = parts[0], parts[-1]
            places = [p.strip() for p in parts[1].split("→")] if len(parts) > 2 else []
            m = re.search(r"\d+", label)
            num = m.group(0) if m else str(len(rows) + 1)
            row, at = self.day_info(head, text, at, len(info))
            info.append(row)
            imgs = re.findall(r'<img src="([^"]+)" alt="([^"]*)"', text)
            text = re.sub(r'<div class="gallery[^"]*">.*?</div>', "", text, flags=re.S).strip()   # photos are shown apart
            # the day's places that have a destination page get a link under the day's text, on the first day only
            # (Kandy on days 1, 2 and 3 linked once, not three times); the names in the heading follow the same rule
            dests = []
            for w in places:
                for d in self.site.places:
                    if d not in dests and d["url"] not in linked and self.place_match(d, w):
                        dests.append(d)
            heads = ['<span>%s</span>' % self.place_links(p, linked) for p in places]
            linked.update(d["url"] for d in dests)
            if dests:
                text += '<p class="day-go">%s</p>' % "".join(
                    '<a href="%s">About %s%s</a>' % (d["url"], esc(d["short"]), ICON["arrow"]) for d in dests)
            for p in places:
                if p not in [s for s, _ in stops] and p.lower() != "airport":
                    stops.append((p, num))
            pics.append(imgs)
            caps.append((label, " → ".join(places)))
            where = ('<span class="day-where">%s%s</span>' % (ICON["pin"], ('<i aria-hidden="true">%s</i>' % ICON["arrow"]).join(heads))
                     if places else "")
            rows.append(
                '<details class="day" id="day-{n}"{data}><summary>'
                '<span class="day-stop" aria-hidden="true"></span>'
                '<span class="day-head"><span class="day-meta"><span class="day-n">{label}</span>{where}</span>'
                '<h3 class="day-title">{title}</h3></span>'
                '<span class="day-plus" aria-hidden="true"></span></summary>'
                '<div class="day-body"><div class="day-in"><div class="day-text">{text}</div>{pics}</div></div></details>'.format(
                    n=num, label=label, where=where, title=title, text=text,
                    data=(' data-where="%s"' % " → ".join(places) if places else ""),   # already escaped by markdown()
                    pics=('<div class="day-pics">%s</div>' % "".join(
                        '<span class="day-pic"><img src="%s" alt="%s" loading="lazy"></span>' % (src, alt)
                        for src, alt in imgs[:2])) if imgs else ""))
        # the photo window beside the days (wide screens): one slide per day, its first photo (a day without
        # one repeats the last). site.js slides them up through the window as you scroll, with parallax.
        slides, last = [], next((p[0][0] for p in pics if p), "")
        for i, p in enumerate(pics):
            last = p[0][0] if p else last
            slides.append('<span class="dbd-slide"><img %s="%s" alt=""></span>' % ("src" if i == 0 else "data-src", last))
        side = ('<div class="dbd-side" aria-hidden="true"><div class="dbd-window">{slides}'
                '<p class="dbd-cap"><span class="dbd-cap-n">{n}</span><span class="dbd-cap-w">{w}</span></p>'
                '<p class="dbd-count"><span class="dbd-count-n">01</span> / {total:02d}</p></div></div>').format(
                    slides="".join(slides), n=caps[0][0] if caps else "", w=caps[0][1] if caps else "",
                    total=int((re.findall(r"\d+", caps[-1][0]) or [len(days)])[-1]) if caps else 0)   # "Days 14–15" -> 15
        first = last
        route = ('<p class="dbd-route">%s</p>' % "".join(
            '<a href="#day-%s">%s</a>' % (n, p) for p, n in stops)) if len(stops) > 1 else ""
        return (
            '<section class="band dbd" id="itinerary"><div class="wrap">'
            '<div class="dbd-top"><div class="dbd-say"><p class="kicker">The itinerary</p><h2>Day by day</h2></div>'
            '<div class="dbd-tools">{route}{lead}{when}<button type="button" class="dbd-all" aria-pressed="false">'
            '<span class="day-plus" aria-hidden="true"></span><span class="dbd-all-t">Open every day</span></button></div></div>'
            '<div class="dbd-grid{solo}">{side}<div class="dbd-days">{rows}</div></div>'
            '</div></section>').format(route=route, lead=lead.strip(), when=self.your_dates(info) if info else "",
                                       side=side if first else "", solo="" if first else " solo", rows="".join(rows))

    def day_info(self, head, text, at, i):
        """One day of an itinerary for the traveller's own dates (site.js "your dates, your days"): [its first and
        last day numbers ("Days 3–7": 3 and 7), the usual weather where they sleep (the last place of the heading
        that's on the map) in 36 thirds of a month, what's on there (day_notes)], and that weather again, for the
        next day: a day without places keeps the day before's. at: the day before's; i: how many days came before."""
        parts = [p.strip() for p in head.split(" · ")]
        label, title = parts[0], parts[-1]
        places = [p.strip() for p in parts[1].split("→")] if len(parts) > 2 else []
        ns = [int(x) for x in re.findall(r"\d+", label)] or [i + 1]
        keys = [k for w in places for _, k in self.map_points(w, quiet=True)]
        wx = self.wx_at(self.map_spots()[keys[-1]]) if keys and self.site.weather else None
        at = wx["c36"] if wx else at
        return [ns[0], ns[-1], at, self.day_notes(places, title + " " + text)], at

    def tour_day_info(self, t):
        """day_info for every day of a tour's itinerary ([] for a day tour), as the travel guide's dates need them."""
        memo = self.__dict__.setdefault("_day_info", {})
        if t["slug"] not in memo:
            body, _ = markdown(t["body"])
            it = re.search(r"<h2>Itinerary</h2>(.*?)(?=<h2>|\Z)", body, flags=re.S)
            info, at = [], ""
            if it:
                lead, h3, rest = it.group(1).partition("<h3>")
                for head, text in re.findall(r"<h3>(.*?)</h3>(.*?)(?=<h3>|\Z)", h3 + rest, flags=re.S):
                    row, at = self.day_info(head, text, at, len(info))
                    info.append(row)
            memo[t["slug"]] = info
        return memo[t["slug"]]

    POYA_NOTE = "A full moon holiday. Temples fill with people in white, and shops and bars don’t sell alcohol"

    def special_soon(self):
        """The special days still to come (content/special-days.txt), each [date, name, what it means]."""
        soon = (datetime.date.today() - datetime.timedelta(days=2)).isoformat()
        return [[day, name, note or (self.POYA_NOTE if name.endswith("Poya") else "")]
                for day, name, note in self.site.special_days if day >= soon]

    def date_controls(self, n, hint):
        """The day they land and the days they stay, as the two "your dates" cards share them (site.js ydCard)."""
        return ('<div class="dbd-when-row"><label class="dbd-dt"><span class="dbd-dt-v">When do you land?</span>'
                '<input type="date" aria-label="The day you land in Sri Lanka"></label>'
                '<div class="dbd-len" role="group" aria-label="Your days in Sri Lanka">'
                '<button type="button" class="dbd-pm" data-k="-1" aria-label="One day fewer">−</button>'
                '<output class="dbd-len-n" aria-live="polite">%d days</output>'
                '<button type="button" class="dbd-pm" data-k="1" aria-label="One day more">+</button></div></div>'
                '<p class="dbd-when-hint">%s</p>' % (n, hint))

    def guide_dates(self):
        """{{your-dates}}, in the travel guide after the monsoon dial: the same "When do you land?" as on the tour pages
        (their dates are shared), then for the stay: the four weather regions day by day (the sunniest first, "your
        sunny side"), what's on (the page's lines for those months and the special days that fall in the stay), our
        tours that suit those dates (site.js ranks them: the sunniest along their route on those very days, a little
        less for every day of the stay left over) and "Send us these dates" (the letter on Contact). The tours'
        days come from their itineraries (tour_day_info), so they agree with the tour pages."""
        w = self.site.weather
        if not w:
            return ""
        tours = []
        for t in self.site.tours:
            info = self.tour_day_info(t)
            if info:
                tours.append([t["title"], t["url"], max(x[1] for x in info), [x[:3] for x in info]])
        shortest = min((x[2] for x in tours), default=0)
        data = {"len": 10, "months": MONTHS, "events": w["events"], "special": self.special_soon(), "tours": tours,
                "regions": [[r["name"], r["places"], r["c36"]] for r in w["regions"]]}
        return (
            '<div class="yd-guide"><div class="dbd-when" hidden>{controls}'
            '<div class="dbd-stay" hidden><p class="dbd-stay-say"></p>'
            '<div class="yd-regs"></div>'
            '<p class="yd-note"><a href="#dial">The usual weather, from 20 years of rain records. Not a forecast.</a></p>'
            '<div class="yd-on"></div>'
            '<div class="yd-tours"><p class="yd-k">Our tours for your dates</p><ol></ol>'
            '<p class="yd-none" hidden>Our tours take {shortest} days or more. We’ll plan a shorter trip for you, by hand, or see '
            '<a href="/tours/?len=0#planner">our day trips</a>.</p>'
            '<p class="yd-more"><a class="yd-all" href="/tours/">All our tours for your dates{arrow}</a></p></div>'
            '<p class="dbd-stay-go"><a class="btn gold dbd-send" href="/contact-us/#plan">Send us these dates{arrow}</a></p>'
            '</div><script type="application/json" class="dbd-data">{data}</script></div></div>'
        ).format(controls=self.date_controls(10, "Add your dates to see where the sun is each day, what’s on and the tours that suit them."),
                 shortest=shortest, arrow=ICON["arrow"], data=json.dumps(data, ensure_ascii=False).replace("</", "<\\/"))

    def your_dates(self, info):
        """The "When do you land?" card above a tour's days (site.js "your dates, your days"): the arrival date and
        the days of the stay (the tour's length to start with), then the stay as a row of days coloured by their
        usual weather, and "Send us these dates". Hidden without JavaScript. Its data: every day's numbers, weather
        and notes (day_by_day), the special days still to come (content/special-days.txt) and the month names.
        The links are real links, so a site in a sub-folder (apply_base_path) gets them right."""
        w, n = self.site.weather, max(x[1] for x in info)
        data = {"days": info, "len": n, "months": MONTHS, "special": self.special_soon(),
                "icons": {"G": ICON["sun"], "M": ICON["cloud-sun"], "R": ICON["rain"]}}
        return (
            '<div class="dbd-when" hidden>{controls}'
            '<div class="dbd-stay" hidden>'
            '<p class="dbd-stay-say"></p>'
            '<div class="dbd-stay-row"></div>'
            '<p class="dbd-stay-wx"><span class="dbd-stay-wt"></span>{guide}</p>'
            '<p class="dbd-stay-fit" hidden><span></span> <a class="dbd-fit" href="/tours/"></a></p>'
            '<p class="dbd-stay-go"><button type="button" class="btn gold dbd-send">Send us these dates{arrow}</button></p>'
            '</div>'
            '<script type="application/json" class="dbd-data">{data}</script></div>'
        ).format(controls=self.date_controls(n, "Add your dates to see each day’s date, its usual weather and what’s on."),
                 arrow=ICON["arrow"],
                 guide=(' <a href="%s#dial">The usual weather, from 20 years of rain records. Not a forecast.</a>' % esc(w["url"])
                        if w else ""),
                 data=json.dumps(data, ensure_ascii=False).replace("</", "<\\/"))

    def faq_details(self, body):
        # FAQ -> collapsible questions
        def faq(m):
            qa = re.findall(r"<h3>(.*?)</h3>\s*(.*?)(?=<h3>|\Z)", m.group(2), flags=re.S)
            return m.group(1) + '<div class="faq">%s</div>' % "".join(
                "<details><summary>%s</summary><div>%s</div></details>" % (q, a) for q, a in qa)
        body = re.sub(r"(<h2>FAQ</h2>)(.*?)(?=<h2>|\Z)", faq, body, flags=re.S)
        return body

    def tour_hero(self, t, cats, down):
        """The first screen of a tour page: the tour's photo across the whole screen, the tagline, the name big in
        the middle, the route and the two ways to ask; along the bottom a row of facts (length, best months, what
        it's good for, how it's run). The header sits over the photo. A wider photo than the card one can be given
        as "hero_image" (the card photos are often small)."""
        img = t.get("hero_image") or t.get("image") or ""
        stops = [s for s in tour_stops(t) if s.lower() != "airport"]
        back = (cats[0]["url"], cats[0]["name"]) if cats else ("/tours/", "All tours")
        wa = "https://wa.me/%s?text=%s" % (esc(self.s.get("whatsapp")), quote("Hi Sunbird, I'm interested in the %s." % t["title"]))
        fact = '<div class="th-fact"><dt>%s</dt><dd>%s</dd></div>'
        facts = [fact % ("Length", esc("Day trip" if tour_days(t) == 1 else t.get("duration", "")))]
        best = month_runs(t.get("season", ""))
        if best:
            facts.append(fact % ("Best time", '%s<span class="th-ms" aria-hidden="true">%s</span>' % (esc(best), "".join(
                '<i class="%s">%s</i>' % (c, MONTHS[m][0]) for m, c in enumerate(t["season"])))))
        words = [(c["url"], c["word"]) for c in cats if c.get("word")]
        if words:
            facts.append(fact % ("Good for", ", ".join(
                '<a href="%s">%s</a>' % (u, esc(w[:1].upper() + w[1:] if i == 0 else w)) for i, (u, w) in enumerate(words))))
        facts.append(fact % ("Travel", "Private &amp; tailor-made"))
        # the Tripadvisor score under the buttons, linking down to the guests' words (tour_guests). It is the
        # company's score, so it stays out of the row of this tour's facts.
        score, count = self.s.get("tripadvisor_rating", ""), self.s.get("tripadvisor_reviews", "")
        rate = ""
        if score and count and self.site.testimonials:
            try:
                n = max(0, min(5, int(round(float(score)))))
            except ValueError:
                n = 5
            rate = ('<p class="th-rate"><a href="#guests"><span class="gw-stars" aria-hidden="true">%s%s</span>'
                    '<span><b>%s</b> out of 5 from %s guest reviews</span></a></p>'
                    % ('<i class="on">%s</i>' % self.STAR * n, '<i>%s</i>' % self.STAR * (5 - n), esc(score), esc(count)))
        return (
            '<section class="tour-hero">'
            '<div class="th-bg" aria-hidden="true"><img src="{img}" alt="" fetchpriority="high"><i class="th-dim"></i></div>'
            '<div class="wrap th-top"><a class="th-back" href="{bu}">{arrow}{bn}</a></div>'
            '<div class="wrap th-in">{draft}{tag}<h1 class="th-title">{title}</h1>{route}'
            '<p class="th-btns"><a class="btn gold" href="#enquire">Enquire about this tour{arrow}</a>'
            '<a class="btn ghost" href="{wa}" target="_blank" rel="noopener">{waicon}Ask on WhatsApp</a></p>{rate}</div>'
            '<div class="wrap"><div class="th-foot"><dl class="th-facts">{facts}</dl>'
            '<a class="th-down" href="{down}"><span>{dn}</span><i>{arrow}</i></a></div></div>'
            '</section>'
        ).format(img=esc(img), bu=back[0], bn=esc(back[1]), arrow=ICON["arrow"], title=esc(t["title"]),
                 draft=DRAFT_PILL if is_draft(t) else "",
                 tag=('<p class="th-tag">%s</p>' % esc(t["tagline"])) if t.get("tagline") else "",
                 route=('<p class="th-route">%s%s</p>' % (ICON["pin"], '<i aria-hidden="true">→</i>'.join(
                     "<span>%s</span>" % esc(s) for s in stops))) if stops else "",
                 wa=wa, waicon=ICON["whatsapp"], rate=rate, facts="".join(facts), down=down,
                 dn="Day by day" if down == "#itinerary" else "The tour")

    def photo_credits(self, t):
        """A tour's "photo_credits:", one line per photo taken from Wikimedia Commons: "what it shows | photographer |
        licence | the photo's Commons page | the licence's page". Their licences (CC BY, CC BY-SA) ask for this line."""
        rows = [(split_row(r) + [""] * 5)[:5] for r in (t.get("photo_credits") or []) if isinstance(r, str) and r.strip()]
        if not rows:
            return ""
        link = lambda u, text: '<a href="%s" rel="noopener">%s</a>' % (esc(u), esc(text)) if u else esc(text)
        return '<p class="photo-credits">Photos from Wikimedia Commons, some cropped: %s.</p>' % "; ".join(
            "%s by %s, %s" % (link(page, what), esc(who), link(lic_url, lic)) for what, who, lic, page, lic_url in rows)

    def build_tours(self):
        if self.site.map:
            self.write_lines_map()
        for t in self.site.tours + self.site.draft_tours:   # (a draft on the live site: its hidden preview)
            self.current = t
            body, _ = markdown(t["body"])
            body = self.faq_details(body)
            cats = [self.site.cat_by_slug[s] for s in tour_themes(t) if s in self.site.cat_by_slug]
            # "You may also like": tours sharing the most categories with this one, then same-type tours to fill up
            mine = set(tour_themes(t))
            main = tour_themes(t)[0] if mine else None
            others = [r for r in self.site.tours if r["slug"] != t["slug"]]
            # most shared categories first; on a tie, tours sharing this tour's main category, then the same kind
            # (day tours suggest day tours)
            shared = sorted((r for r in others if mine & set(tour_themes(r))),
                            key=lambda r: (-len(mine & set(tour_themes(r))), main not in tour_themes(r),
                                           r.get("category") != t.get("category")))
            related = (shared + [r for r in others if r not in shared and r.get("category") == t.get("category")])[:3]
            # the itinerary gets a band of its own between the intro (with the enquiry box) and the rest
            it = re.search(r"<h2>Itinerary</h2>(.*?)(?=<h2>|\Z)", body, flags=re.S)
            intro, days, rest = (body[:it.start()], self.day_by_day(it.group(1)), body[it.end():]) if it else (body, "", "")
            # the credits for photos from elsewhere, small at the end of the last text on the page
            if rest.strip():
                rest += self.photo_credits(t)
            else:
                intro += self.photo_credits(t)
            html_ = (self.tour_hero(t, cats, "#itinerary" if days else "#overview")
                     + '<section class="band tour-open" id="overview"><div class="wrap to-grid"><div class="to-side">'
                       '<p class="kicker to-k">The trip</p>%s</div><article class="prose to-text">%s</article></div></section>'
                     % (self.tour_map(t), intro)
                     + days
                     + ('<section class="band tour-rest"><div class="wrap tour-layout"><article class="prose">%s</article></div></section>' % rest
                        if rest.strip() else "")
                     + self.tour_guests(t)
                     # the trip letter (as on Contact) with this tour written in; the hero's "Enquire about this tour"
                     # opens it full screen (site.js). Without JavaScript the plain form under it shows instead.
                     + '<section class="band mist" id="enquire"><div class="wrap"><p class="kicker">Plan this trip</p><h2>Enquire about the %s</h2>%s</div></section>' % (esc(t["title"]), self.letter(t))
                     + '<section class="band"><div class="wrap"><p class="kicker">You may also like</p><h2>More tours</h2><div class="grid cards3 tiles">%s</div></div></section>'
                     % "".join(self.card_tour(r) for r in related))
            self.page(t["url"], t["title"], html_, t.get("summary"), t.get("image"), "tour", noindex=is_draft(t),
                      schema=self.tour_schema(t))

    def build_categories(self):
        """One page per tour category at /tours/<file name>/: intro text, its tours, then the other categories."""
        for c in self.site.cats:
            self.current = c
            intro, _ = markdown(c["body"])
            tours = self.tours_in(c["slug"])
            facts = [("Tours", "%d tour%s" % (len(tours), "" if len(tours) == 1 else "s")), ("Travel", "Private &amp; tailor-made"),
                     ("Your own", "Driver-guide")]
            html_ = (self.screen_hero(c["title"], c.get("tagline"), c.get("hero_image") or c.get("image"), back=("/tours/", "All tours"),
                                      facts=facts, focus=c.get("focus"), down=("#cat-tours", "See the tours"))
                     + '<section class="band"><div class="wrap"><div class="cat-intro">%s</div>%s'
                       '<div class="grid cards3 tiles" id="cat-tours">%s</div></div></section>' % (
                         intro, self.month_bar(tours), "".join(self.card_tour(t) for t in tours))
                     + self.month_ask(c) + (self.weather_data() if self.site.weather else "")
                     + '<section class="band mist"><div class="wrap">%s</div></section>' % self.category_index(
                         skip=c["slug"], kicker="More ways to travel", title="Other tour categories",
                         links='<a class="btn gold" href="/contact-us/#plan">Plan my trip%s</a>'
                               '<a class="ci-more" href="/tours/">See all tours</a>' % ICON["arrow"]))
            self.page(c["url"], c["title"], html_, c.get("description"), c.get("image"), "page")

    @staticmethod
    def place_parts(html_):
        """A destination's or a sight's file (as HTML) in its parts: the opening text, the short line that leads the
        hidden gems, the gems, the photos under **Top attractions** [(src, name)] and the "**Label:** text" lines
        {label: text}."""
        gems_html = re.search(r"<p><strong>Hidden gems</strong></p>\s*<ul>(.*?)</ul>", html_, flags=re.S)
        gems = re.findall(r"<li>(.*?)</li>", gems_html.group(1), flags=re.S) if gems_html else []
        photos = [(src, re.sub(r"[:\s]+$", "", cap)) for src, cap in
                  re.findall(r'<figure><img src="([^"]+)"[^>]*><figcaption>(.*?)</figcaption></figure>', html_)]
        info = dict(re.findall(r"<p><strong>([^<]+?):</strong>\s*(.*?)</p>", html_, flags=re.S))
        intro = html_
        for rx in (r"<p><strong>Hidden gems</strong></p>\s*<ul>.*?</ul>", r"<p><strong>Top attractions</strong></p>",
                   r'<div class="gallery[^"]*">.*?</div>', r"<p><strong>[^<]+?:</strong>.*?</p>"):
            intro = re.sub(rx, "", intro, flags=re.S)
        # a short plain line just before the gems ("Ella's best-kept secrets await beyond the trails.") leads them
        paras = re.findall(r"<p>.*?</p>", intro, flags=re.S)
        lead = ""
        if paras and "<" not in paras[-1][3:-4] and len(paras[-1]) < 120:
            lead = paras[-1][3:-4]
            intro = intro.replace(paras[-1], "")
        return intro, lead, gems, photos, info

    def sights_in(self, p):
        """The sights inside place p that its page leads to: all of them on this computer; on the live site only
        the published ones (a draft sight is only a hidden preview there, linked from nowhere)."""
        return [s for s in self.site.sights if s.get("parent") is p and not (LIVE and is_draft(s))]

    @staticmethod
    def names_of(sg):
        """A sight's name and its other names ("other_names", by commas), as tours and town pages write them."""
        return [sg.get("name", "")] + [x.strip() for x in str(sg.get("other_names", "")).split(",") if x.strip()]

    @staticmethod
    def name_rx(n):
        """A name as a pattern that finds it in words: any case, a straight or curly apostrophe or none."""
        return r"(?<![\w-])%s(?![\w-])" % re.sub(r"'", "['’]?", re.escape(n.replace("’", "'")))

    def sight_for(self, kids, src, cap):
        """The sight a town page's photo (src, caption) or hidden gem (cap) shows: one of the town's own first, else
        one of another town's (Ella's "Lipton Seat" photo is Haputale's Lipton's Seat)."""
        shown = [s for s in self.site.sights if s.get("parent") and not (LIVE and is_draft(s))]
        for group in (kids, [s for s in shown if s not in kids]):
            for s in group:
                if (src and s.get("image") == src) or any(self.same_name(n, cap) for n in self.names_of(s)):
                    return s
        return None

    @staticmethod
    def same_name(a, b):
        """Two names for one sight ("The Nine Arches Bridge", "Nine Arches Bridge"; "Little Adams Peak")."""
        def bare(x):
            x = re.sub(r"<[^>]+>", "", str(x))
            return re.sub(r"[^a-z0-9]+", "", re.sub(r"^\s*the\s+", "", x, flags=re.I).lower())
        return bare(a) == bare(b)

    def build_places(self):
        """One page per destination at /destinations/<file name>/, made from the parts of its file: the opening
        text, **Hidden gems** (a list), **Top attractions** (photos), and the "**Best time to visit:**",
        "**Where to stay:**" ... lines. The photos are small portraits, so the page is laid out around tall
        pictures (none of them is stretched across the screen). A top attraction or hidden gem with a page of its
        own (a sight, build_sights) leads there; a sight not among them joins the photos."""
        mp = self.site.map
        if mp:
            os.makedirs(os.path.join(OUT, "img"), exist_ok=True)
            self.write_ridge_map()
            with open(os.path.join(OUT, "img", "sri-lanka.svg"), "w", encoding="utf-8") as f:
                f.write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}"><g fill="#d3e4ec" stroke="#f6fafc" '
                        'stroke-width="1.4" stroke-linejoin="round">{d}</g></svg>'.format(
                            w=mp["width"], h=int(mp["height"]), d="".join('<path d="%s"/>' % x["d"] for x in mp["districts"])))
        for p in self.site.places + self.site.draft_places:
            self.current = p
            html_, _ = markdown(p["body"])
            html_ = self.check_marks(html_, is_draft(p), p["slug"])
            intro, lead, gems, photos, info = self.place_parts(html_)
            kids = self.sights_in(p)
            sight_rows = []   # [(src, name, its sight or None)]
            for src, cap in photos:
                sight_rows.append((src, cap, self.sight_for(kids, src, cap)))
            sight_rows += [(k["image"], esc(k["name"]), k) for k in kids
                           if k.get("image") and not any(k is r[2] for r in sight_rows)]
            tours = self.place_tours(p)
            same = [q for q in self.site.places if q.get("region") == p.get("region") and q is not p]
            best = month_runs(p["season"]) if p["season"] else ""
            name = esc(p["name"])

            # 1. opening: the name beside three tall photos
            stack = [p.get("image")] + [s for s, _ in photos if s != p.get("image")]
            hero = (
                '<section class="dest-hero"><div class="wrap dh-grid"><div class="dh-text">'
                '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> <span>›</span> <a href="/destinations/">Destinations</a>'
                ' <span>›</span> <span>{name}</span></nav>{pill}'
                '<p class="ci-kicker">{region}</p><h1>{name}</h1><p class="dh-tag">{tag}</p>'
                '<p class="dh-facts">{best}{count}</p>'
                '<p class="dh-btns"><a class="btn gold" href="/contact-us/#plan">Plan a trip with {name}{arrow}</a>{see}</p></div>'
                '<div class="dh-photos" aria-hidden="true">{stack}</div></div></section>'
            ).format(name=name, region=esc(p.get("region", "Sri Lanka")), tag=esc(p.get("tagline", "")),
                     pill=DRAFT_PILL if is_draft(p) else "",
                     best=('<span>%sBest %s</span>' % (ICON["sun"], best)) if best else "",
                     count=('<span>%s%d tour%s stop%s here</span>' % (ICON["compass"], len(tours), "" if len(tours) == 1 else "s",
                                                                      "s" if len(tours) == 1 else "")) if tours else "",
                     arrow=ICON["arrow"], see='<a class="ci-more" href="#tours">See the tours</a>' if tours else "",
                     stack="".join('<span class="dh-ph"><img src="%s" alt=""%s></span>' % (esc(s), "" if i == 0 else ' loading="lazy"')
                                   for i, s in enumerate(stack[:3])))

            # 2. the opening text, with where it is and when to go beside it
            glance = (
                '<aside class="dest-glance">{map}<div class="dg-when"><p class="ci-kicker">When to go</p>{strip}'
                '<p class="dg-note">{note}</p>{themes}</div></aside>'
            ).format(map=self.isle(p), strip=self.month_strip(p["season"]) if p["season"] else "",
                     note=info.get("Best time to visit", ""), themes=self.theme_line(p))
            body = '<section class="band dest-intro"><div class="wrap di-grid"><div class="prose">%s</div>%s</div></section>' % (intro.strip(), glance)

            # 3. top attractions: a row of tall photos you slide through; one with a page of its own leads there
            if sight_rows:
                body += (
                    '<section class="band dest-sights"><div class="wrap"><div class="ds-head"><div>'
                    '<p class="ci-kicker">Top attractions</p><h2>What to see in {name}</h2></div>'
                    '<div class="ds-nav"><button type="button" class="ds-prev" aria-label="Previous photos">{arrow}</button>'
                    '<button type="button" class="ds-next" aria-label="Next photos">{arrow}</button></div></div>'
                    '<ol class="ds-list">{items}</ol><div class="ds-bar" aria-hidden="true"><i></i></div>{wall}</div></section>'
                ).format(name=name, arrow=ICON["arrow"],
                         # (Sigiriya: the Kurutu gee banner under its Mirror Wall photo, see kurutu_banner)
                         wall=self.kurutu_banner() if str(p.get("kurutu_banner", "")).lower() in ("yes", "true", "1") else "",
                         items="".join(
                    ('<li class="ds-go"><a href="{url}" data-pt="{alt}"><figure><span class="ds-ph"><img src="{src}" alt="{alt}" loading="lazy"></span>'
                     '<figcaption><span class="ds-n">{n:02d}</span><span class="ds-cap">{cap}<small>Visitor guide{arrow}</small></span>'
                     '</figcaption></figure></a></li>' if k else
                     '<li><figure><span class="ds-ph"><img src="{src}" alt="{cap}" loading="lazy"></span>'
                     '<figcaption><span class="ds-n">{n:02d}</span>{cap}</figcaption></figure></li>').format(
                        src=esc(s), cap=c, alt=re.sub(r"<[^>]+>", "", c), n=i + 1, url=k["url"] if k else "", arrow=ICON["arrow"])
                    for i, (s, c, k) in enumerate(sight_rows)))

            # 4. hidden gems: a numbered list ("Name – what it is"); one with a page of its own leads there
            if gems:
                rows = []
                for i, g in enumerate(gems):
                    head, rest = (re.split(r"\s+[–-]\s+", g, maxsplit=1) + [""])[:2]
                    k = self.sight_for(kids, None, head)
                    head = '<a href="%s">%s</a>' % (k["url"], head.strip()) if k else head.strip()
                    rows.append('<li><span class="dg-n">{n:02d}</span><span class="dg-t{solo}">{h}</span>{r}</li>'.format(
                        n=i + 1, solo="" if rest else " solo", h=head, r=('<span class="dg-d">%s</span>' % rest.strip()) if rest else ""))
                body += (
                    '<section class="band dest-gems"><div class="wrap dgm-grid"><div class="dgm-say">'
                    '<p class="ci-kicker">Off the beaten track</p><h2>Hidden gems</h2>{lead}</div>'
                    '<ol class="dgm-list">{rows}</ol></div></section>'
                ).format(lead='<p>%s</p>' % lead if lead else "", rows="".join(rows))

            # 5. good to know: where to stay, eat and shop
            cols = []
            for key, label in (("Where to stay", "Where to stay"), ("Where to eat", "Where to eat"), ("Where to shop", "Where to shop")):
                v = info.get(key, "").strip()
                if not v:
                    continue
                if " · " in v:   # a list of hotels
                    v = '<ul class="dk-list">%s</ul>' % "".join("<li>%s</li>" % re.sub(r"\.{2,}$|…$", "", x).strip() for x in v.split(" · "))
                else:
                    v = "<p>%s</p>" % v
                cols.append('<div class="dk-col"><p class="ci-kicker">%s</p>%s</div>' % (label, v))
            if cols:
                body += ('<section class="band dest-know"><div class="wrap"><h2 class="dk-title">Good to know</h2>'
                         '<div class="dk-grid">%s</div></div></section>' % "".join(cols))

            # 6. tours that stop here
            if tours:
                body += ('<section class="band mist dest-tours" id="tours"><div class="wrap"><div class="dt-head"><p class="ci-kicker">Tours</p>'
                         '<h2>Tours that visit {name}</h2><p class="dt-text">Every tour is private and can be changed: '
                         'more nights here, fewer somewhere else.</p></div><div class="grid cards3 tiles">{cards}</div></div></section>'
                         ).format(name=name, cards="".join(self.card_tour(t) for t in tours))
            else:
                body += ('<section class="band mist dest-tours" id="tours"><div class="wrap"><div class="dt-head"><p class="ci-kicker">Tours</p>'
                         '<h2>Add {name} to your trip</h2><p class="dt-text">None of our set tours stops here yet. Tell us '
                         'you’d like to go and we’ll plan the days around it.</p>'
                         '<p class="dt-btns"><a class="btn gold" href="/contact-us/#plan">Plan my trip{arrow}</a></p></div></div></section>'
                         ).format(name=name, arrow=ICON["arrow"])

            # 7. more places in the same region
            if same:
                body += (
                    '<section class="band dest-more"><div class="wrap"><div class="ds-head"><div>'
                    '<p class="ci-kicker">Nearby</p><h2>{title}</h2></div>'
                    '<a class="ci-more" href="/destinations/">All destinations</a></div>'
                    '<div class="dm-cards">{cards}</div></div></section>'
                ).format(title=esc(MORE_IN.get(p.get("region"), "More in %s" % p.get("region"))),
                         cards="".join(self.place_card(q) for q in same[:4]))
            body += self.credits_band(p)
            first = re.search(r"<p>(.*?)</p>", intro, flags=re.S)
            desc = re.sub(r"<[^>]+>", "", first.group(1)) if first else p.get("tagline", "")
            desc = desc if len(desc) <= 155 else desc[:155].rsplit(" ", 1)[0] + "…"
            self.page(p["url"], "%s, Sri Lanka" % p["name"], hero + body, desc, p.get("image"), "place", noindex=is_draft(p))

    @staticmethod
    def fact_card(label, text):
        """One of the "Visiting …" boxes on a sight's page: an icon for what it answers, its label, its first sentence
        set big when it is short ("Come early.", "About 2 km from Ella."), and the rest under it."""
        low = label.lower()
        icon = ("pin" if re.search(r"get there|getting|reach|where", low) else
                "ticket" if re.search(r"ticket|fee|price|cost|entry", low) else
                "clock" if re.search(r"how long|hard|time needed|duration", low) else
                "sun" if re.search(r"when|best time|season|weather", low) else
                "shirt" if re.search(r"wear|dress|cloth", low) else "compass")
        text, big = text.strip(), ""
        m = re.match(r"(.+?[.!?])((?:</mark>)?)\s+(\S.*)$", text, flags=re.S)
        if m and len(re.sub(r"<[^>]+>", "", m.group(1))) <= 48:
            big, text = re.sub(r"\.$", "", m.group(1)) + m.group(2), m.group(3)
        return ('<div class="sa-card"><span class="sa-ic">%s</span><h3 class="sa-k">%s</h3>%s<p class="sa-t">%s</p></div>'
                % (ICON[icon], esc(label), ('<p class="sa-big">%s</p>' % big) if big else "", text))

    def build_sights(self):
        """One page per sight (a destination file with "in: <its place>", see Site) at /destinations/<place>/<sight>/.
        Its file is written like a destination's, so the admin panel edits it the same way: the opening text, more
        photos under **Top attractions**, and "**Label:** text" lines, which here answer what visitors search for
        ("**How to get there:**", "**When to go:**", "**How long and how hard:**", "**Tickets and tips:**"). The
        short facts at the top are its "time" and "effort". Words in "[check: …]" are ones the team still checks:
        highlighted on this computer and on a draft's preview; a published page that still has one warns."""
        base = self.s.get("url", "")
        for sg in self.site.sights:
            parent = sg.get("parent")
            if not parent:
                continue
            self.current = sg
            draft = is_draft(sg) or is_draft(parent)
            html_, _ = markdown(sg["body"])
            if LIVE and not draft and "[check:" in html_:
                print("Warning: %s is on the website with words still marked [check: ...]" % sg["slug"])
            html_ = re.sub(r"\[check:\s*(.*?)\]",
                           (lambda m: m.group(1)) if LIVE and not draft else
                           (lambda m: '<mark class="chk" title="The team checks this before it goes live">%s</mark>' % m.group(1)),
                           html_, flags=re.S)
            intro, lead, gems, photos, info = self.place_parts(html_)
            if lead and not gems:   # (a short last line only leads the gems when there are some)
                intro += "<p>%s</p>" % lead
            name, pname, purl = esc(sg["name"]), esc(parent["name"]), parent["url"]
            # tours: the ones whose days name the sight, else the ones that stop at its place
            rx = "|".join(self.name_rx(n) for n in self.names_of(sg))
            named = [t for t in self.site.tours if re.search(rx, t["title"] + "\n" + t["body"], flags=re.I)]
            tours = named or self.place_tours(parent)
            best = month_runs(sg["season"]) if sg.get("season") else ""
            stack = [s for s in [sg.get("image")] + [s for s, _ in photos if s != sg.get("image")] if s][:3]
            facts = "".join('<span>%s%s</span>' % (ICON[icon], esc(sg[key])) for key, icon in (("time", "clock"), ("effort", "compass"))
                            if str(sg.get(key, "")).strip())
            facts += ('<span>%sBest %s</span>' % (ICON["sun"], best)) if best else ""

            # 1. opening: the name beside its photos (with no photo yet, the name alone)
            hero = (
                '<section class="dest-hero sight-hero{noph}"><div class="wrap dh-grid"><div class="dh-text">'
                '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> <span>›</span> <a href="/destinations/">Destinations</a>'
                ' <span>›</span> <a href="{purl}">{pname}</a> <span>›</span> <span>{name}</span></nav>{pill}'
                '<p class="ci-kicker">In <a href="{purl}">{pname}</a> · {region}</p><h1>{name}</h1><p class="dh-tag">{tag}</p>'
                '<p class="dh-facts">{facts}</p>'
                '<p class="dh-btns"><a class="btn gold" href="/contact-us/#plan">Plan my trip{arrow}</a>{see}</p></div>'
                '{photos}</div></section>'
            ).format(name=name, pname=pname, purl=purl, region=esc(sg.get("region") or "Sri Lanka"), tag=esc(sg.get("tagline", "")),
                     pill=DRAFT_PILL if draft else "", facts=facts, arrow=ICON["arrow"], noph="" if stack else " no-ph",
                     see='<a class="ci-more" href="#tours">See the tours</a>' if tours else "",
                     photos=('<div class="dh-photos n%d" aria-hidden="true">%s</div>' % (len(stack), "".join(
                         '<span class="dh-ph"><img src="%s" alt=""%s></span>' % (esc(s), "" if i == 0 else ' loading="lazy"')
                         for i, s in enumerate(stack)))) if stack else "")

            # 2. the opening text, with where it is and the weather of its place beside it
            glance = (
                '<aside class="dest-glance">{map}<div class="dg-when"><p class="ci-kicker">When to go</p>{strip}'
                '<p class="dg-note">The weather in {pname} through the year.</p>{themes}</div></aside>'
            ).format(map=self.isle(sg), strip=self.month_strip(sg["season"]) if sg.get("season") else "", pname=pname,
                     themes=self.theme_line(sg))
            body = '<section class="band dest-intro"><div class="wrap di-grid"><div class="prose">%s</div>%s</div></section>' % (intro.strip(), glance)

            # the train window onto the line to Ella (as on the home page), for a sight on the hill country line
            if str(sg.get("train_ride", "")).strip().lower() in ("yes", "true", "1"):
                ride = {"ride_kicker": "The hill country line", "ride_title": "Ride the train to *Ella*",
                        "ride_text": "About seven hours from Kandy through tea country, mountains and misty tunnels. "
                                     "Ride it here first, one scroll at a time.",
                        "ride_time": "Kandy → Ella · about 7 hours"}
                ride.update({k: v for k, v in sg.items() if k.startswith("ride_") and str(v).strip()})
                body += self.ella_ride(ride)

            # 3. what visitors ask: the "**Label:** text" lines, each a fact card
            if info:
                body += ('<section class="band sight-ask"><div class="wrap"><div class="dt-head"><p class="ci-kicker">Before you go</p>'
                         '<h2>Visiting {name}</h2></div><div class="sa-grid">{cards}</div></div></section>').format(
                    name=name, cards="".join(self.fact_card(k, v) for k, v in info.items()))

            # 4. hidden gems nearby, if the file lists any (as on a destination page)
            if gems:
                rows = []
                for i, g in enumerate(gems):
                    head, rest = (re.split(r"\s+[–-]\s+", g, maxsplit=1) + [""])[:2]
                    rows.append('<li><span class="dg-n">{n:02d}</span><span class="dg-t{solo}">{h}</span>{r}</li>'.format(
                        n=i + 1, solo="" if rest else " solo", h=head.strip(), r=('<span class="dg-d">%s</span>' % rest.strip()) if rest else ""))
                body += ('<section class="band dest-gems"><div class="wrap dgm-grid"><div class="dgm-say">'
                         '<p class="ci-kicker">Nearby</p><h2>Hidden gems</h2>{lead}</div><ol class="dgm-list">{rows}</ol></div></section>'
                         ).format(lead='<p>%s</p>' % lead if lead else "", rows="".join(rows))

            # 5. tours
            if tours:
                body += ('<section class="band mist dest-tours" id="tours"><div class="wrap"><div class="dt-head"><p class="ci-kicker">Tours</p>'
                         '<h2>{title}</h2><p class="dt-text">Every tour is private and can be changed: more time here, '
                         'less somewhere else.</p></div><div class="grid cards3 tiles">{cards}</div></div></section>'
                         ).format(title=("Tours that visit %s" % name) if named else ("Tours that stop in %s" % pname),
                                  cards="".join(self.card_tour(t) for t in tours))
            else:
                body += ('<section class="band mist dest-tours" id="tours"><div class="wrap"><div class="dt-head"><p class="ci-kicker">Tours</p>'
                         '<h2>Add {name} to your trip</h2><p class="dt-text">Tell us you’d like to go and we’ll plan the days around it.</p>'
                         '<p class="dt-btns"><a class="btn gold" href="/contact-us/#plan">Plan my trip{arrow}</a></p></div></div></section>'
                         ).format(name=name, arrow=ICON["arrow"])

            # 6. more in its place: the place itself and its other sights
            more = [self.place_card(parent)] + [self.place_card(s) for s in self.sights_in(parent) if s is not sg and s.get("image")][:3]
            body += ('<section class="band dest-more"><div class="wrap"><div class="ds-head"><div><p class="ci-kicker">Nearby</p>'
                     '<h2>More in {pname}</h2></div><a class="ci-more" href="{purl}">All of {pname}</a></div>'
                     '<div class="dm-cards">{cards}</div></div></section>').format(pname=pname, purl=purl, cards="".join(more))
            body += self.credits_band(sg)

            first = re.search(r"<p>(.*?)</p>", intro, flags=re.S)
            desc = re.sub(r"<[^>]+>", "", first.group(1)) if first else sg.get("tagline", "")
            desc = desc if len(desc) <= 155 else desc[:155].rsplit(" ", 1)[0] + "…"
            # for Google: a tourist attraction inside its place, and the way down to it
            spot = {"@type": "TouristAttraction", "name": sg["name"], "url": base + sg["url"], "description": desc,
                    "containedInPlace": {"@type": "Place", "name": "%s, Sri Lanka" % parent["name"], "url": base + purl}}
            if sg.get("image"):
                spot["image"] = base + sg["image"]
            if len([x for x in str(sg.get("map", "")).split(",") if x.strip()]) == 2:   # its own pin, not its town's
                spot["geo"] = {"@type": "GeoCoordinates", "latitude": sg["ll"][0], "longitude": sg["ll"][1]}
            crumbs = {"@type": "BreadcrumbList", "itemListElement": [
                {"@type": "ListItem", "position": i + 1, "name": n, "item": base + u}
                for i, (n, u) in enumerate([("Destinations", "/destinations/"), (parent["name"], purl), (sg["name"], sg["url"])])]}
            self.page(sg["url"], "%s, %s" % (sg["name"], parent["name"]), hero + body, desc, sg.get("image"), "place",
                      noindex=draft, schema={"@context": "https://schema.org", "@graph": [spot, crumbs]})

    # ---------------------------------------------------------- theme pages (Waterfalls, Ramayana places)
    def check_marks(self, html_, draft, slug=None):
        """Words in "[check: …]" are ones the team still checks: highlighted on this computer and on a draft's
        preview; plain words on a published live page, which warns (slug) in the build."""
        if LIVE and not draft and slug and "[check:" in html_:
            print("Warning: %s is on the website with words still marked [check: ...]" % slug)
        return re.sub(r"\[check:\s*(.*?)\]",
                      (lambda m: m.group(1)) if LIVE and not draft else
                      (lambda m: '<mark class="chk" title="The team checks this before it goes live">%s</mark>' % m.group(1)),
                      html_, flags=re.S)

    def shown_themes(self):
        """The theme pages other pages link to (on the live site, not the drafts)."""
        return [th for th in self.site.themes if not (LIVE and is_draft(th))]

    def theme_stops(self, th):
        """A theme file in its parts: the opening text (before the first "### "), then one stop per "### Name"
        heading: its photo (the first picture under it), its words, and its "**Label:** text" lines, shown as
        short facts. Two labels are special: "**Near:** Ella" (the town it is by, linked when it has a page) and
        "**Map:** 6.84, 81.05" (its pin; else the pin of its page or its town). A stop named like one of the
        sights or destinations leads to that page. Worked out once per build: [(intro html, [stop, ...])]."""
        if "_stops" in th:
            return th["_intro"], th["_stops"]
        draft = is_draft(th)
        parts = re.split(r"^###[ \t]+(.+?)[ \t]*$", th["body"], flags=re.M)
        intro, _ = markdown(parts[0])
        if LIVE and not draft and "[check:" in th["body"]:
            print("Warning: %s is on the website with words still marked [check: ...]" % th["slug"])
        intro = self.check_marks(intro, draft)
        sights = [s for s in self.site.sights if s.get("parent") and not (LIVE and is_draft(s))]
        stops, seen = [], set()
        for i in range(1, len(parts) - 1, 2):
            name = parts[i].strip()
            h, _ = markdown(parts[i + 1])
            h = self.check_marks(h, draft)
            img = re.search(r'<img src="([^"]+)" alt="([^"]*)"', h)
            h = re.sub(r'<div class="gallery[^"]*">.*?</div>', "", h, flags=re.S)
            facts = [(k.strip(), v.strip()) for k, v in re.findall(r"<p><strong>([^<]+?):</strong>\s*(.*?)</p>", h, flags=re.S)]
            h = re.sub(r"<p><strong>[^<]+?:</strong>.*?</p>", "", h, flags=re.S).strip()
            near_txt = next((re.sub(r"<[^>]+>", "", v) for k, v in facts if k.lower() == "near"), "")
            pin = next((v for k, v in facts if k.lower() == "map"), "")
            facts = [(k, v) for k, v in facts if k.lower() not in ("near", "map")]
            page = (next((s for s in sights if any(self.same_name(n, name) for n in self.names_of(s))), None) or
                    next((p for p in self.site.places if self.same_name(p["name"], name) or self.same_name(p["short"], name)), None))
            near = next((p for p in self.site.places if near_txt and (self.same_name(p["name"], near_txt) or self.same_name(p["short"], near_txt))), None)
            ll = [float(x) for x in re.sub(r"<[^>]+>", "", pin).split(",") if x.strip()]
            ll = ll if len(ll) == 2 else (page or {}).get("ll") or (near or {}).get("ll")
            sid = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "stop"
            while sid in seen:
                sid += "-2"
            seen.add(sid)
            stops.append({"name": name, "id": sid, "img": img.group(1) if img else "", "alt": img.group(2) if img else name,
                          "html": h, "facts": facts, "near": near, "near_txt": near_txt, "page": page, "ll": ll})
        th["_intro"], th["_stops"] = intro, stops
        return intro, stops

    def themes_of(self, item):
        """The shown theme pages that visit a place or sight: one of their stops is it, is in it, or is near it."""
        out = []
        for th in self.shown_themes():
            for st in self.theme_stops(th)[1]:
                pg = st["page"]
                if pg is item or st["near"] is item or (pg is not None and pg.get("parent") is item):
                    out.append(th)
                    break
        return out

    def theme_line(self, item):
        """Under the weather box of a place's or a sight's page: the theme pages that visit it."""
        ths = self.themes_of(item)
        return ('<p class="dg-themes">%s<span>Part of %s</span></p>' % (ICON["compass"], " and ".join(
            '<a href="%s">%s</a>' % (th["url"], esc(th["name"])) for th in ths))) if ths else ""

    def credits_band(self, p):
        """Small credits for photos from Wikimedia Commons ("photo_credits", as on a tour) at the end of a page."""
        c = self.photo_credits(p)
        return '<section class="band credits-band"><div class="wrap">%s</div></section>' % c if c else ""

    def place_themes(self):
        """{{place-themes}} on /destinations/: a card for each theme page."""
        ths = self.shown_themes()
        return '<div class="dm-cards th-cards">%s</div>' % "".join(self.place_card(th) for th in ths) if ths else ""

    def build_themes(self):
        """One page per theme ("theme: yes" in a destinations file) at /destinations/<file name>/: places from all
        over the island on one theme. The file is written like the others (name, tagline, image, the opening
        text), then one "### Name" heading per place, see theme_stops. On the page: the name beside photos, the
        opening text beside the island with a numbered pin for each place, the places one after another (photo,
        words, short facts, a link to its own page), the tours that visit them, the other themes."""
        base = self.s.get("url", "")
        for th in self.site.themes:
            self.current = th
            draft = is_draft(th)
            intro, stops = self.theme_stops(th)
            name = esc(th["name"])
            rx = "|".join(self.name_rx(n) for st in stops for n in
                          ([st["name"]] + (self.names_of(st["page"]) if st["page"] is not None and st["page"].get("parent") else [])))
            # tours: the ones named in "tours" first, then the ones whose days visit most of the places
            want = [x.strip() for x in (th.get("tours") or []) if isinstance(x, str)] if isinstance(th.get("tours"), list) else \
                   [x.strip() for x in str(th.get("tours") or "").split(",") if x.strip()]
            by = {t["slug"]: t for t in self.site.tours}
            tours = [by[x] for x in want if x in by]
            if rx:
                hits = sorted(((len(set(m.lower() for m in re.findall(rx, t["title"] + "\n" + t["body"], flags=re.I))), t)
                               for t in self.site.tours if t not in tours), key=lambda x: (-x[0], x[1].get("order", 99)))
                tours += [t for n, t in hits if n][:6 - len(tours)]
            stack = [s for s in [th.get("image")] + [st["img"] for st in stops if st["img"] != th.get("image")] if s][:3]
            facts = '<span>%s%d %s</span>' % (ICON["pin"], len(stops), esc(th.get("count_word") or "places"))
            facts += "".join('<span>%s%s</span>' % (ICON[icon], esc(th[key])) for key, icon in (("time", "clock"), ("effort", "compass"))
                             if str(th.get(key, "")).strip())

            # 1. opening: the name beside its photos
            hero = (
                '<section class="dest-hero sight-hero theme-hero"><div class="wrap dh-grid"><div class="dh-text">'
                '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> <span>›</span> <a href="/destinations/">Destinations</a>'
                ' <span>›</span> <span>{name}</span></nav>{pill}'
                '<p class="ci-kicker">{kicker}</p><h1>{name}</h1><p class="dh-tag">{tag}</p><p class="dh-facts">{facts}</p>'
                '<p class="dh-btns"><a class="btn gold" href="/contact-us/#plan">Plan my trip{arrow}</a>'
                '<a class="ci-more" href="#stops">See the places</a></p></div>{photos}</div></section>'
            ).format(name=name, pill=DRAFT_PILL if draft else "", kicker=esc(th.get("kicker") or "Sri Lanka by theme"),
                     tag=esc(th.get("tagline", "")), facts=facts, arrow=ICON["arrow"],
                     photos=('<div class="dh-photos n%d" aria-hidden="true">%s</div>' % (len(stack), "".join(
                         '<span class="dh-ph"><img src="%s" alt=""%s></span>' % (esc(s), "" if i == 0 else ' loading="lazy"')
                         for i, s in enumerate(stack)))) if stack else "")

            # 2. the opening text beside the island: a numbered pin for each place, and the list of them
            # places close together (the waterfalls round Hatton, Seetha Eliya and Hakgala) share one pin, "2–4", so
            # no number hides under another on the small map
            groups = []   # [[x, y, [stop numbers]]]
            if self.site.map:
                for n, st in enumerate(stops):
                    if not st["ll"]:
                        continue
                    x, y = self.pin_xy(st["ll"])
                    near = next((g for g in groups if abs(g[0] - x) < 12 and abs(g[1] - y) < 5), None)
                    if near:
                        near[2].append(n)
                    else:
                        groups.append([x, y, [n]])
            pins = []
            for x, y, ns in groups:
                runs, run = [], [ns[0]]
                for n in ns[1:]:
                    if n == run[-1] + 1:
                        run.append(n)
                    else:
                        runs.append(run)
                        run = [n]
                runs.append(run)
                label = "·".join("%d–%d" % (r[0] + 1, r[-1] + 1) if len(r) > 2 else "·".join(str(i + 1) for i in r) for r in runs)
                pins.append('<a class="isle-pin th-pin%s" href="#%s" style="left:%.2f%%;top:%.2f%%" aria-label="%s"><b>%s</b></a>' % (
                    " many" if len(ns) > 1 else "", stops[ns[0]]["id"], x, y, esc(", ".join(stops[i]["name"] for i in ns)), label))
            isle = ('<figure class="isle th-isle"><img src="/img/sri-lanka.svg" alt="" width="%d" height="%d">%s</figure>'
                    % (self.site.map["width"], self.site.map["height"], "".join(pins))) if self.site.map else ""
            index = "".join('<li><a href="#{id}"><span class="th-n">{n}</span><span class="th-nm">{name}<small>{near}</small></span></a></li>'.format(
                id=st["id"], n=i + 1, name=esc(st["name"]), near=esc(st["near_txt"])) for i, st in enumerate(stops))
            body = ('<section class="band dest-intro"><div class="wrap di-grid"><div class="prose">{intro}</div>'
                    '<aside class="th-glance">{isle}<ol class="th-index">{index}</ol></aside></div></section>').format(
                intro=intro.strip(), isle=isle, index=index)

            # 3. the places, one after another
            rows = []
            for i, st in enumerate(stops):
                pg = st["page"]
                near = ('<a href="%s">%s</a>' % (st["near"]["url"], esc(st["near_txt"])) if st["near"] else esc(st["near_txt"]))
                go = ""
                if pg is not None:
                    go = '<a class="ci-more th-go" href="%s">%s%s</a>' % (
                        pg["url"], "Visitor guide" if pg.get("parent") else "All about %s" % esc(pg["name"]), ICON["arrow"])
                rows.append(
                    '<article class="th-stop{flip}" id="{id}">{photo}<div class="th-text">'
                    '<p class="th-k"><span class="th-num">{n:02d}</span>{near}</p><h3>{name}</h3>{html}{facts}{go}</div></article>'.format(
                        flip=" flip" if i % 2 else "", id=st["id"], n=i + 1, name=esc(st["name"]), html=st["html"], go=go,
                        near=('<span>Near %s</span>' % near) if st["near_txt"] else "",
                        photo=('<figure class="th-ph"><img src="%s" alt="%s" loading="lazy"></figure>' % (esc(st["img"]), esc(st["alt"]))
                               if st["img"] else '<div class="th-ph none" aria-hidden="true"></div>'),
                        facts=('<dl class="th-facts">%s</dl>' % "".join('<div><dt>%s</dt><dd>%s</dd></div>' % (esc(k), v) for k, v in st["facts"]))
                        if st["facts"] else ""))
            body += ('<section class="band th-stops" id="stops"><div class="wrap"><div class="dt-head"><p class="ci-kicker">{kick}</p>'
                     '<h2>{title}</h2></div>{rows}</div></section>').format(
                kick=esc(th.get("stops_kicker") or "The places"), title=esc(th.get("stops_title") or ("%d places to see" % len(stops))),
                rows="".join(rows))

            # 4. tours
            if tours:
                body += ('<section class="band mist dest-tours" id="tours"><div class="wrap"><div class="dt-head"><p class="ci-kicker">Tours</p>'
                         '<h2>{title}</h2><p class="dt-text">Every tour is private and can be changed: add the places you '
                         'want, leave out the rest.</p></div><div class="grid cards3 tiles">{cards}</div></div></section>'
                         ).format(title=esc(th.get("tours_title") or "Tours that visit them"), cards="".join(self.card_tour(t) for t in tours))
            body += ('<section class="band blue th-plan"><div class="wrap"><h2>{ask}</h2><p>{say}</p>'
                     '<p class="dt-btns"><a class="btn gold" href="/contact-us/#plan">Plan my trip{arrow}</a></p></div></section>').format(
                ask=esc(th.get("plan_title") or "Want these in your trip?"), arrow=ICON["arrow"],
                say=esc(th.get("plan_text") or "Tell us which ones you’d like to see, and we’ll plan the days and the drives around them."))

            # 5. the other themes
            others = [x for x in self.shown_themes() if x is not th]
            if others:
                body += ('<section class="band dest-more"><div class="wrap"><div class="ds-head"><div><p class="ci-kicker">More ideas</p>'
                         '<h2>Sri Lanka by theme</h2></div><a class="ci-more" href="/destinations/">All destinations</a></div>'
                         '<div class="dm-cards">{cards}</div></div></section>').format(cards="".join(self.place_card(x) for x in others[:4]))
            body += self.credits_band(th)

            first = re.search(r"<p>(.*?)</p>", intro, flags=re.S)
            desc = th.get("description") or (re.sub(r"<[^>]+>", "", first.group(1)) if first else th.get("tagline", ""))
            desc = desc if len(desc) <= 155 else desc[:155].rsplit(" ", 1)[0] + "…"
            # for Google: the list of places, and the way down to this page
            items = []
            for i, st in enumerate(stops):
                spot = {"@type": "TouristAttraction", "name": st["name"]}
                if st["page"] is not None:
                    spot["url"] = base + st["page"]["url"]
                if st["img"]:
                    spot["image"] = base + st["img"]
                if st["ll"]:
                    spot["geo"] = {"@type": "GeoCoordinates", "latitude": st["ll"][0], "longitude": st["ll"][1]}
                items.append({"@type": "ListItem", "position": i + 1, "item": spot})
            crumbs = {"@type": "BreadcrumbList", "itemListElement": [
                {"@type": "ListItem", "position": i + 1, "name": n, "item": base + u}
                for i, (n, u) in enumerate([("Destinations", "/destinations/"), (th["name"], th["url"])])]}
            self.page(th["url"], th.get("title") or th["name"], hero + body, desc, th.get("image"), "place", noindex=draft,
                      schema={"@context": "https://schema.org", "@graph": [
                          {"@type": "ItemList", "name": th["name"], "url": base + th["url"], "itemListElement": items}, crumbs]})

    def build_posts(self):
        for n, p in enumerate(self.site.posts):
            self.current = p
            body, _ = markdown(p["body"])
            words = len(re.sub(r"<[^>]+>", " ", body).split())
            meta = [("Published", self.nice_date(p["date"]))] + ([("Topic", esc(p["category"]))] if p.get("category") else []) + [
                ("Reading time", "%d min" % max(1, round(words / 220)))]
            others = [o for o in self.site.posts if o is not p][:3]
            html_ = (self.screen_hero(p["title"], None, p.get("hero_image") or p.get("image"), back=("/blog/", "Travel stories"), facts=meta,
                                      focus=p.get("focus"), down=("#page-start", "Read on"))
                     + '<section class="band"><div class="wrap narrow"><article class="prose">%s</article>'
                       '<p class="post-cta"><a class="btn gold" href="/contact-us/#plan">Plan your Sri Lanka trip</a> <a class="btn outline" href="/blog/">All articles</a></p></div></section>' % body
                     + '<section class="band mist"><div class="wrap"><h2>More articles</h2><div class="grid cards3">%s</div></div></section>'
                     % "".join(self.card_post(o) for o in others))
            self.page(p["url"], p["title"], html_, p.get("summary"), p.get("image"), "post")

    def build_redirects(self):
        n = 0
        rules = []  # the same moves for Cloudflare Pages' _redirects file (written below)
        for old, new in self.site.redirects:
            if not old.startswith("/") or old.rstrip("/") == "":
                continue
            path = os.path.join(OUT, *[p for p in old.split("/") if p], "index.html")
            if os.path.exists(path):
                continue  # a real page lives here
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                f.write('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Moved</title>'
                        '<meta name="robots" content="noindex"><link rel="canonical" href="{abs}">'
                        '<meta http-equiv="refresh" content="0; url={new}"><script>location.replace({js})</script>'
                        '</head><body><p>This page has moved: <a href="{new}">{new}</a></p></body></html>'.format(
                            abs=esc(self.s.get("url", "") + new), new=esc(new), js=json.dumps(new)))
            n += 1
            for src in {old, old.rstrip("/")}:  # with and without the last slash
                rules.append("%s %s 301" % (src, new))
        # Cloudflare Pages reads _redirects and answers these old addresses with a real "moved permanently" (301),
        # which search engines trust more than the little pages above. Those pages stay, for hosts without it.
        with open(os.path.join(OUT, "_redirects"), "w", encoding="utf-8") as f:
            f.write("# Old WordPress addresses and where they now go (content/redirects.txt). Made by build.py.\n")
            f.write("".join(r + "\n" for r in sorted(set(rules))))
        return n

    def build_extras(self):
        site_url = self.s.get("url", "")
        urls = sorted(set(self.pages_written))
        with open(os.path.join(OUT, "sitemap.xml"), "w", encoding="utf-8") as f:
            f.write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n')
            for u in urls:
                f.write("  <url><loc>%s%s</loc></url>\n" % (esc(site_url), esc(quote(u, safe="/"))))
            f.write("</urlset>\n")
        with open(os.path.join(OUT, "robots.txt"), "w", encoding="utf-8") as f:
            f.write("User-agent: *\nAllow: /\nDisallow: /admin/\nDisallow: /preview/\n\nSitemap: %s/sitemap.xml\n" % site_url)
        with open(os.path.join(OUT, "CNAME"), "w", encoding="utf-8") as f:
            f.write(re.sub(r"^https?://", "", site_url).strip("/") + "\n")
        open(os.path.join(OUT, ".nojekyll"), "w").close()
        return len(urls)


# =============================================================== faster photos
# Every photo in /img/ also gets a WebP copy in /imgv/ (a smaller file), and the big ones
# (1000px and wider) get copies in several widths, so a phone downloads a phone-sized photo.
# The pages keep the original .jpg/.png as the fallback, and content/ never changes: the
# copies are added to the finished pages at the end of the build. The copies are named after
# the photo's contents, so a changed photo gets new names and browsers may keep them for a year.
# Needs the Pillow package (pip install pillow); without it the site builds exactly as before.
# Made copies are kept in .cache/photos, so only new or changed photos take time.
PHOTO_CACHE = os.path.join(ROOT, ".cache", "photos")
PHOTO_WIDTHS = (480, 800, 1200, 1800)
PHOTO_BIG = 1000      # photos at least this wide get the extra widths
PHOTO_MAX = 2400      # never wider than this
PHOTO_QUALITY = 76


def make_photo_copies():
    """Make the WebP copies into _site/imgv/ and return {"/img/x.jpg": [(width, url), ...]},
    widest last. The original itself is the widest choice when its WebP copy wasn't smaller."""
    try:
        from PIL import Image, ImageOps
    except ImportError:
        print("Photos: Pillow isn't installed, so there are no WebP copies (pip install pillow)")
        return {}
    import io
    from concurrent.futures import ThreadPoolExecutor
    src_root = os.path.join(OUT, "img")
    paths = [os.path.join(folder, name) for folder, _, files in os.walk(src_root)
             for name in files if name.lower().endswith((".jpg", ".jpeg", ".png"))]
    os.makedirs(PHOTO_CACHE, exist_ok=True)
    made = [0]

    def copies_for(data, digest):
        """The widths and file names for one photo, from the cache or made now."""
        meta_path = os.path.join(PHOTO_CACHE, "%s-q%d.json" % (digest, PHOTO_QUALITY))
        if os.path.exists(meta_path):
            with open(meta_path, encoding="utf-8") as f:
                meta = json.load(f)
            if all(os.path.exists(os.path.join(PHOTO_CACHE, c[1])) for c in meta["copies"]):
                return meta
        im = Image.open(io.BytesIO(data))
        icc = im.info.get("icc_profile")
        im = ImageOps.exif_transpose(im)  # photos turned by their camera stay turned
        im = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P", "PA") else "RGB")
        w, h = im.size
        widths = [x for x in PHOTO_WIDTHS if x < w * 0.9] if w >= PHOTO_BIG else []
        widths.append(min(w, PHOTO_MAX))
        copies = []
        for x in widths:
            r = im if x == w else im.resize((x, max(1, round(h * x / w))), Image.LANCZOS)
            name = "%s-%d-q%d.webp" % (digest, x, PHOTO_QUALITY)
            buf = io.BytesIO()
            r.save(buf, "WEBP", quality=PHOTO_QUALITY, method=4, **({"icc_profile": icc} if icc else {}))
            with open(os.path.join(PHOTO_CACHE, name), "wb") as f:
                f.write(buf.getvalue())
            copies.append([x, name, buf.tell()])
        # a full-size copy that isn't clearly smaller than the original isn't worth sending
        if copies[-1][0] == w and copies[-1][2] > len(data) * 0.9:
            copies.pop()
        meta = {"w": w, "h": h, "copies": copies}
        with open(meta_path, "w", encoding="utf-8") as f:
            json.dump(meta, f)
        made[0] += 1
        return meta

    def one(path):
        with open(path, "rb") as f:
            data = f.read()
        if len(data) < 15000:  # tiny files: nothing to gain
            return None
        digest = hashlib.sha1(data).hexdigest()[:10]
        try:
            meta = copies_for(data, digest)
        except Exception as e:  # a photo Pillow can't read just keeps its original
            print("Photos: skipped %s (%s)" % (os.path.relpath(path, OUT), e))
            return None
        if not meta["copies"]:
            return None
        rel = os.path.relpath(path, src_root).replace(os.sep, "/")
        stem = rel.rsplit(".", 1)[0]
        out = []
        for x, name, _ in meta["copies"]:
            url = "/imgv/%s-%d.%s.webp" % (stem, x, digest)
            dst = os.path.join(OUT, *url.strip("/").split("/"))
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copyfile(os.path.join(PHOTO_CACHE, name), dst)
            out.append((x, url))
        if meta["copies"][-1][0] < min(meta["w"], PHOTO_MAX):
            out.append((meta["w"], "/img/" + rel))  # the original is the widest choice
        return "/img/" + rel, out

    with ThreadPoolExecutor(max(2, min(16, os.cpu_count() or 2))) as ex:
        photos = dict(r for r in ex.map(one, paths) if r)
    print("Photos: %d with WebP copies (%d made new)" % (len(photos), made[0]))
    return photos


def use_photo_copies(photos):
    """Point the finished pages at the WebP copies: srcset on <img> (data-srcset on photos that
    load later), the widths on <picture> sources, and a WebP image-set() on background photos."""
    if not photos:
        return 0
    img_tag = re.compile(r"<(?:img|source)\b[^>]*>")
    attr_src = re.compile(r'\s(src|data-src|srcset)="(/img/[^"?#]+)(?:\?[^"]*)?"')
    bg = re.compile(r"""background-image:\s*url\((['"]?)(/img/[^'")?#]+)\1\)""")
    srcset = lambda opts: ", ".join("%s %dw" % (u, x) for x, u in opts)

    def fix_tag(m):
        tag = m.group(0)
        if " srcset=" in tag and tag.startswith("<img") or " data-srcset=" in tag:
            return tag
        a = attr_src.search(tag)
        if not a or a.group(2) not in photos:
            return tag
        opts = photos[a.group(2)]
        name = a.group(1)
        if name == "srcset":  # a <picture> source: swap its one photo for the choice of widths
            return tag[:a.start()] + ' srcset="%s" sizes="100vw"' % srcset(opts) + tag[a.end():]
        add = ' %s="%s"' % ("srcset" if name == "src" else "data-srcset", srcset(opts))
        if " sizes=" not in tag:
            add += ' sizes="100vw"'
        return tag[:a.end()] + add + tag[a.end():]

    def fix_bg(m):
        opts = photos.get(m.group(2))
        if not opts:
            return m.group(0)
        webp = [o for o in opts if o[1].endswith(".webp")]
        if not webp:
            return m.group(0)
        pick = ([o for o in webp if o[0] <= 1800] or webp)[-1][1]
        return "%s;background-image:image-set(url('%s') type('image/webp'),url('%s') type('image/jpeg'))" % (
            m.group(0), pick, m.group(2))

    changed = 0
    for folder, _, files in os.walk(OUT):
        for name in files:
            if not name.endswith(".html"):
                continue
            path = os.path.join(folder, name)
            with open(path, encoding="utf-8") as f:
                text = f.read()
            new = bg.sub(fix_bg, img_tag.sub(fix_tag, text))
            if new != text:
                with open(path, "w", encoding="utf-8") as f:
                    f.write(new)
                changed += 1
    return changed


def apply_base_path(base):
    """Prefix every site-relative link with `base` (for example "/SunBird") so the site also
    works from a sub-folder such as username.github.io/SunBird/. GitHub fills this in
    automatically (see publish.yml). With the real domain it is empty and nothing changes."""
    base = "/" + base.strip("/") if base.strip("/") else ""
    if not base:
        return 0
    rules_html = [
        # data-src too: pictures that site.js loads later (the home train window) are named there
        re.compile(r'(\s(?:href|src|data-src|action|poster)=")/(?!/)'),
        re.compile(r'(http-equiv="refresh" content="\d+;\s*url=)/(?!/)'),
        re.compile(r'(location\.replace\(")/(?!/)'),
    ]
    # the home hero film: its files are named in a JSON list that site.js reads, each address between &quot; marks
    films = re.compile(r"(\sdata-files=')([^']*)(')")
    one_film = lambda v: re.sub(r"(&quot;)/(?!/)", lambda m: m.group(1) + base + "/", v)
    # srcset holds a list ("/a.webp 480w, /b.webp 800w"): every address in it needs the start
    srcsets = re.compile(r'(\s(?:srcset|data-srcset)=")([^"]*)(")')
    one_set = lambda v: re.sub(r"(^|,\s*)/(?!/)", lambda m: m.group(1) + base + "/", v)
    css_url = re.compile(r"""(url\(\s*['"]?)/(?!/)""")
    changed = 0
    for folder, _, files in os.walk(OUT):
        for name in files:
            if not name.endswith((".html", ".css")):
                continue
            path = os.path.join(folder, name)
            with open(path, encoding="utf-8") as f:
                text = f.read()
            new = css_url.sub(lambda m: m.group(1) + base + "/", text)
            if name.endswith(".html"):
                for rx in rules_html:
                    new = rx.sub(lambda m: m.group(1) + base + "/", new)
                new = srcsets.sub(lambda m: m.group(1) + one_set(m.group(2)) + m.group(3), new)
                new = films.sub(lambda m: m.group(1) + one_film(m.group(2)) + m.group(3), new)
            if new != text:
                with open(path, "w", encoding="utf-8") as f:
                    f.write(new)
                changed += 1
    return changed


def main():
    # empty the output folder (keeping the folder itself, so a preview server can stay open)
    os.makedirs(OUT, exist_ok=True)
    for name in os.listdir(OUT):
        p = os.path.join(OUT, name)
        if os.path.isdir(p):
            shutil.rmtree(p)
        else:
            os.remove(p)
    shutil.copytree(STATIC, OUT, dirs_exist_ok=True)
    site = Site()
    b = Builder(site)
    b.build_pages()
    b.build_tours()
    b.build_categories()
    b.build_places()
    b.build_sights()
    b.build_themes()
    b.build_posts()
    business_profile.build(b, sys.modules[__name__])   # /profile/, for travel agents
    n_red = b.build_redirects()
    n = b.build_extras()
    # the admin panel (/admin/) saves to this GitHub repository when it runs on the live site,
    # and reads letters from the inquiry box
    if os.path.isdir(os.path.join(OUT, "admin")):
        with open(os.path.join(OUT, "admin", "config.json"), "w", encoding="utf-8") as f:
            json.dump({"mode": "github", "repo": site.s.get("admin_repo", ""),
                       "branch": site.s.get("admin_branch", "main") or "main",
                       "inquiry_api": inquiry_api(site.s), "build": admin_build()}, f)
    # the admin panel's Planner counts the gaps in the tour line-up with the tour finder's own data
    os.makedirs(os.path.join(OUT, "data"), exist_ok=True)
    with open(os.path.join(OUT, "data", "planner.json"), "w", encoding="utf-8") as f:
        json.dump(b.planner_data(), f, ensure_ascii=False)
    print("Built %d pages, %d tours, %d posts, %d redirects -> %s" % (n, len(site.tours), len(site.posts), n_red, OUT))
    use_photo_copies(make_photo_copies())
    base = os.environ.get("SITE_BASE_PATH", "")
    if apply_base_path(base):
        print("Links adjusted to work from the sub-folder %s" % base)
    business_profile.make_pdf(b, sys.modules[__name__])


if __name__ == "__main__":
    main()
