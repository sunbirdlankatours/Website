"""The business profile for travel agents: sunbirdtours.lk/profile, and the same thing as a PDF.

Its words, photos and lists are in content/profile/business-profile.md (the admin panel's "Business profile").
The phone numbers, the Tripadvisor score, the guests' words, the tours, the map and the weather come from the rest
of the site, so they never go out of date here. Its looks are in static/css/profile.css: six A4 sheets, the same on
a computer screen and on paper; on a phone the sheets become one long page.

build.py calls build() while it makes the pages, and make_pdf() at the very end, when Chrome (or Edge) prints the
page to a PDF. Without either of them on the computer there is no PDF, and the page's button prints it instead.
The page is for the agents we send it to: it isn't in the menu, the sitemap or Google.
"""
import hashlib
import http.server
import io
import math
import os
import re
import shutil
import subprocess
import tempfile
import threading

URL = "/profile/"
PDF = "Sunbird-Lanka-Tours-Business-Profile.pdf"
FILE = os.path.join("profile", "business-profile.md")

_svg = lambda d: '<svg viewBox="0 0 24 24" aria-hidden="true">%s</svg>' % d
# the services' pictures, in the order of the services list
SERVICE_ICONS = [
    _svg('<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5Z"/>'),
    _svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.8a3.5 3.5 0 0 1 0 6.4M18.5 14.6a6.5 6.5 0 0 1 3 5.4"/>'),
    _svg('<rect x="4" y="4" width="16" height="13" rx="2.2"/><path d="M4 11h16M12 4v7M7 17v2.5M17 17v2.5M7.5 14h.01M16.5 14h.01"/>'),
    _svg('<rect x="3" y="7.5" width="18" height="12" rx="2"/><path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5M3 13h18M12 12v2"/>'),
    _svg('<path d="M3 19V6M3 15h18v4M21 15v-1.5a3 3 0 0 0-3-3h-7V15"/><circle cx="7" cy="11.2" r="1.9"/>'),
    _svg('<path d="M10.5 13.5 3.4 11l1.3-1.3 8 .3 4.6-4.6c.9-.9 2.6-1.2 3.2-.6s.3 2.3-.6 3.2L15.3 12.6l.3 8-1.3 1.3-2.5-7.1-3.5 3.4.2 2.2-1 1-1.6-3-3-1.6 1-1 2.2.2Z"/>'),
]
CHECK = _svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>')
DOWN = _svg('<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>')
STAR = ('<svg class="star" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.85 5.95 6.55.85-4.8 4.55 1.2 6.5L12 '
        '17.3l-5.8 3.15 1.2-6.5-4.8-4.55 6.55-.85z"/></svg>')
# who we're registered with and members of (static/img/logos)
BADGES = [("slta-1.png", "SLTDA", "Sri Lanka Tourism Development Authority"),
          ("slaito.png", "SLAITO", "Sri Lanka Association of Inbound Tour Operators"),
          ("asmet.png", "ASMET", "Association of Small and Medium Enterprises in Tourism"),
          ("slcb.png", "SLCB", "Sri Lanka Convention Bureau")]
# left off the map: their neighbours' names need the room
MAP_SKIP = {"Hatton", "Haputale", "Unawatuna", "Bundala", "Kitulgala", "Mihintale"}
# the map's names on a phone, where there's only room for these
PHONE_NAMES = {"Colombo", "Negombo", "Jaffna", "Anuradhapura", "Trincomalee", "Sigiriya", "Kandy", "Ella", "Yala",
               "Galle", "Mirissa", "Arugam Bay", "Nuwara Eliya", "Wilpattu", "Bentota"}

# the slide show's photos (page 5): which part of one to keep in view, on a computer and on a phone
FOCUS = {"/img/tours/wilpattu-national-park-day-tour-slider-02.jpg": ("0 50%", "47% 50%"),
         "/img/tours/whale-watching-day-tour-slider-01.jpg": ("50% 50%", "62% 50%"),
         "/img/about/about-elephant-road.jpg": ("50% 70%", "8% 50%")}
# its photos take turns while it's on the screen; a tap on a dot picks one and stops there
SHOW = """<script>
(function () {
  var show = document.querySelector(".show"), dots = document.querySelector(".dots");
  if (!show || !dots) return;
  var pics = [].slice.call(show.querySelectorAll("img")), picks = [].slice.call(dots.children), at = 0, near = false, held = false;
  function go(i) {
    var pic = pics[i], ready = pic.decode ? pic.decode() : Promise.resolve();
    ready.catch(function () {}).then(function () {
      at = i;
      pics.forEach(function (p, n) { p.classList.toggle("on", n === i); });
      picks.forEach(function (d, n) { if (n === i) d.setAttribute("aria-current", "true"); else d.removeAttribute("aria-current"); });
    });
  }
  dots.hidden = false;
  picks.forEach(function (d, n) { d.addEventListener("click", function () { held = true; go(n); }); });
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !window.IntersectionObserver) return;
  new IntersectionObserver(function (e) { near = e[e.length - 1].isIntersecting; }, { threshold: .3 }).observe(show);
  setInterval(function () { if (near && !held && !document.hidden) go((at + 1) % pics.length); }, 5000);
})();
</script>"""


def build(b, m):
    """Writes the page to _site/profile/. b: build.py's Builder; m: build.py itself (its helpers)."""
    path = os.path.join(m.CONTENT, FILE)
    if not os.path.exists(path):
        return
    p, _ = m.read_md(path)
    s, site, esc, ICON = b.s, b.site, m.esc, m.ICON
    base = s.get("url", "")

    def say(key):
        """A line of the profile's words; "" when it's empty. {tripadvisor_rating} and such come from settings.txt."""
        v = p.get(key)
        return tokens(str(v)) if isinstance(v, (str, int)) else ""

    def rows(key, n):
        """A list of "a | b" lines, each with n parts."""
        v = p.get(key)
        return [(m.split_row(tokens(x)) + [""] * n)[:n] for x in (v if isinstance(v, list) else [v] if v else [])]

    tokens = lambda t: re.sub(r"\{(\w+)\}", lambda k: s.get(k.group(1), k.group(0)), t)
    words = lambda key: esc(say(key))
    tel = lambda t: re.sub(r"[()]", "", t)
    only_digits = lambda t: re.sub(r"\D", "", t)
    wa = "https://wa.me/" + s.get("whatsapp", "")
    web = re.sub(r"^https?://", "", base)
    # a photo: how many pixels wide the PDF's copy of it should be (data-pw), and how wide it shows on the page
    photo = lambda src, pw, alt="", sizes="(max-width: 860px) 100vw, 794px": (
        '<img src="%s" alt="%s" data-pw="%d" sizes="%s">' % (esc(src), esc(alt), pw, sizes)) if src else ""
    head = lambda kick, title, text="": '<p class="k">%s</p><h2>%s</h2>%s' % (
        kick, title, '<p class="lead">%s</p>' % text if text else "")

    # ---- 1 the cover, like our tour plans': the letterhead, a big photo with the name on it, the numbers under it
    title = "<br>".join(esc(x) for x in m.split_row(say("cover_title")))
    cover = (
        '<header class="top"><img class="logo" src="/img/logo.svg" alt="{name}" width="205" height="77"><div class="reach">'
        '<a class="web" href="{base}/">{web}</a><span>{addr}{pin}</span>'
        '<span><a href="{wa}">WhatsApp {p1}</a> · <a href="tel:{p2l}">Office {p2}</a>{wai}</span>'
        '<a href="mailto:{mail}">{mail}{maili}</a></div></header><div class="rule"></div>'
        '<div class="cover">{photo}'
        '<div class="cv-in"><p class="k">Business profile</p><h1>{title}</h1><p>{text}</p></div></div>'
        '<ul class="nums">{nums}</ul>'
    ).format(name=esc(s.get("site_name")), base=esc(base), web=esc(web), addr=esc(s.get("address", "").replace(", Sri Lanka", "")),
             pin=ICON["pin"], wa=wa, p1=esc(tel(s.get("phone", ""))), p2=esc(tel(s.get("phone2", ""))), p2l=esc(s.get("phone2_link", "")),
             wai=ICON["whatsapp"], mail=esc(s.get("email")), maili=ICON["mail"], title=title, text=words("cover_text"),
             photo=photo(say("cover_photo"), 2200, "Sri Lanka"),
             nums="".join('<li><b>%s</b><span>%s</span></li>' % (esc(a), esc(c)) for a, c in rows("numbers", 2)))

    # ---- 2 who we are
    reps = [(r + [""] * 6)[:6] for r in site.representatives]
    lead = next((r for r in reps if r[0].lower().startswith("lead:")), None)
    abroad = [r for r in reps if not r[0].lower().startswith("lead:")]
    boss = lead[0][5:].strip() if lead else ""
    licence = "Registered with the Sri Lanka Tourism Development Authority (SLTDA) since 2010"
    if say("licence_no"):
        licence += ", licence no. " + say("licence_no")
    facts = [("Company", s.get("company")), ("What we are", "Inbound tour operator and destination management company (DMC)"),
             ("Licence", licence), ("Company registration", say("company_no")),
             ("Head of the company", "%s, %s" % (boss, lead[1]) if lead else ""), ("Our team", say("team")),
             ("Office", s.get("address")), ("Hours", "%s. Guests on tour can reach us day and night." % s.get("hours", "").replace("08.00 A.M", "8 am").replace("5.00 P.M", "5 pm").replace(" - ", " to ")),
             ("Our people abroad", " · ".join(r[2] for r in abroad)), ("Awards", say("awards")), ("We’ve worked with", say("worked_with"))]
    who = (
        '<div class="hd">{head}</div><div class="who"><div class="who-l"><dl class="facts">{facts}</dl>{photo}</div>{boss}</div>'
        '<div class="badges"><p class="k">Registered with and members of</p><ul>{badges}</ul></div>'
    ).format(head=head("Who we are", words("who_title"), words("who_text")),
             facts="".join("<div><dt>%s</dt><dd>%s</dd></div>" % (esc(k), esc(v)) for k, v in facts if v),
             boss=('<aside class="boss">%s<div class="boss-in"><p class="boss-n">%s</p><p class="boss-t">%s</p><p class="boss-note">%s</p>'
                   '<blockquote>%s</blockquote></div></aside>' % (
                       photo(lead[4], 700, boss, "(max-width: 860px) 100vw, 260px"), esc(boss), esc(lead[1]), words("rohana_note"),
                       words("rohana_quote"))) if lead else "",
             # (a photo fills the room under the facts; with nearly all of them filled in there's none left for it)
             photo='<div class="wide">%s</div>' % photo(say("who_photo"), 1500) if say("who_photo") and sum(1 for _, v in facts if v) < 10 else "",
             badges="".join('<li><img src="/img/logos/%s" alt=""><span><b>%s</b>%s</span></li>' % (f, a, esc(full)) for f, a, full in BADGES))

    # ---- 3 what we do
    do = (
        '<div class="banner">{photo}<div class="bn-in">{head}</div></div><div class="body">'
        '<ul class="services">{services}</ul>'
        '<div class="cars"><p class="k">On the road</p><ul>{cars}</ul></div>'
        '<p class="k">Some of the places they’ll stay</p><ul class="hotels">{hotels}</ul></div>'
    ).format(photo=photo(say("do_photo"), 1700), head=head("Our services", words("do_title")),
             services="".join('<li><i>%s</i><div><h3>%s</h3><p>%s</p></div></li>' % (
                 SERVICE_ICONS[i % len(SERVICE_ICONS)], esc(a), esc(c)) for i, (a, c) in enumerate(rows("services", 2))),
             cars="".join('<li><b>%s</b>%s</li>' % (esc(a), esc(c)) for a, c in rows("vehicles", 2)),
             hotels="".join('<li>%s<b>%s</b><span>%s</span></li>' % (photo(f, 512, "", "(max-width: 860px) 50vw, 170px"), esc(n), esc(at))
                            for f, n, at in rows("hotels", 3)))

    # ---- 4 where we go: the island, tours to start from, and when to come
    by = {t["slug"]: t for t in site.tours}
    want = p.get("tours") if isinstance(p.get("tours"), list) else [x.strip() for x in str(p.get("tours") or "").split(",") if x.strip()]
    trips = []
    for slug in want:
        t = by.get(slug)
        if not t:
            print("Note: the business profile names a tour that isn't on the site: %s" % slug)
            continue
        stops = b.route_stops(t)[0]
        stops = [x for x in stops if x not in ("Colombo", "Negombo")] or stops
        trips.append('<li><a href="%s"><span class="tr-d">%d<small>day%s</small></span><span><b>%s</b><em>%s</em></span></a></li>' % (
            esc(base + t["url"]), m.tour_days(t), "" if m.tour_days(t) == 1 else "s", esc(t["title"]),
            esc(", ".join(stops[:5]) + (" and more" if len(stops) > 5 else ""))))
    seasons = ""
    if site.weather:
        kind = {"G": "best", "M": "mixed", "R": "rainy"}
        seasons = (
            '<div class="when"><div class="wh-hd"><p class="k">When to come</p><p class="wh-key"><span class="G">Best</span>'
            '<span class="M">Mixed</span><span class="R">Rainy</span></p></div><table><thead><tr><th></th>{months}</tr></thead>{rows}</table>'
            '<p class="wh-note">There is always a sunny side. <a href="{url}">See it month by month</a></p></div>'
        ).format(url=esc(base + site.weather["url"]),
                 months="".join('<th scope="col" title="%s">%s</th>' % (x, x[0]) for x in m.MONTHS),
                 rows="".join('<tr><th scope="row">%s<small>%s</small></th>%s</tr>' % (
                     esc(r["name"]), esc(r["places"]),
                     "".join('<td class="%s" title="%s: %s" data-m="%s"><i></i></td>' % (c, m.MONTHS[i], kind[c], m.MONTHS[i][0]) for i, c in enumerate(r["code"])))
                     for r in site.weather["regions"]))
    where = (
        '<div class="hd">{head}</div><div class="where">{map}<div class="trips"><p class="k">Tours to start from</p><ul>{trips}</ul>'
        '<p class="all"><a href="{base}/tours/">All {n} tours at {web}/tours</a></p></div></div>{seasons}'
    ).format(head=head("Where we go", words("where_title"), words("where_text")), map=island(b, m), trips="".join(trips),
             base=esc(base), web=esc(web), n=len(site.tours), seasons=seasons)

    # ---- 5 why trust us: guests' words (from the site's reviews, never changed here) and how we travel
    said = {}
    for r in site.testimonials:
        r = (r + [""] * 8)[:8]
        said.setdefault(r[0].lower(), r)
    quotes = []
    for label, name in rows("quotes", 2):
        r = said.get(name.lower())
        if not r:
            print("Note: the business profile quotes a guest who isn't in testimonials.txt: %s" % name)
            continue
        quotes.append('<li><p class="k">%s</p><blockquote>%s</blockquote><p class="by"><b>%s</b>%s</p></li>' % (
            esc(label), esc(r[1]), esc(r[0]), esc("".join(" · " + x for x in (re.sub(r"\s*\(.*\)", "", r[3]), r[4]) if x))))
    pics = [x for x in (say("trust_photo"), say("trust_photo_2"), say("trust_photo_3")) if x]
    show = "".join(photo(x, 1700).replace("<img ", '<img%s style="--at:%s;--at-phone:%s" ' % (
        ' class="on"' if i == 0 else "", *FOCUS.get(x, ("50% 50%", "50% 50%"))), 1) for i, x in enumerate(pics))
    dots = '<div class="dots" hidden>%s</div>' % "".join(
        '<button type="button" aria-label="Photo %d of %d"%s></button>' % (i + 1, len(pics), ' aria-current="true"' if i == 0 else "")
        for i in range(len(pics))) if len(pics) > 1 else ""
    trust = (
        '<div class="banner"><div class="show">{show}</div><div class="bn-in">{head}<p class="stars" aria-hidden="true">{stars}</p></div>{dots}</div><div class="body">'
        '<ul class="quotes">{quotes}</ul>'
        '<p class="all"><a href="{ta}">Read all {n} reviews on Tripadvisor</a></p>'
        '<div class="care"><h3>{care_t}</h3><ul>{care}</ul></div></div>'
    ).format(show=show, dots=dots, head=head("Why trust us", words("trust_title")), stars=STAR * 5, quotes="".join(quotes),
             ta=esc(s.get("tripadvisor")), n=esc(s.get("tripadvisor_reviews")), care_t=words("care_title"),
             care="".join("<li><b>%s</b><p>%s</p></li>" % (esc(a), esc(c)) for a, c in rows("care", 2)))

    # ---- 6 how to work with us
    def person(r, big=False):
        name = r[0][5:].strip() if big else r[0]
        initials = "".join(w[0] for w in re.sub(r"^(mr|mrs|ms|miss|dr)\.?\s+", "", name, flags=re.I).split()[:2]).upper()
        return ('<li>{pic}<div><b>{name}</b><span>{what}</span><a href="https://wa.me/{d}">{wai}{phone}</a>{mail}</div></li>').format(
            pic=photo(r[4], 240, "", "72px") if r[4] else '<i class="face">%s</i>' % esc(initials), name=esc(name),
            what=esc(", ".join(x for x in (r[1], r[2]) if x)), d=only_digits(r[3]), wai=ICON["whatsapp"], phone=esc(r[3]),
            mail='<a href="mailto:%s">%s%s</a>' % (esc(r[5]), ICON["mail"], esc(r[5])) if "@" in r[5] else "")

    handle = lambda u: u.rstrip("/").rsplit("/", 1)[-1]
    work = (
        '<div class="hd">{head}</div><ol class="steps">{steps}</ol>'
        '<div class="ask-talk"><div class="ask"><h3>{ask_t}</h3><ul>{ask}</ul></div>'
        '<div class="talk"><h3>Talk to us</h3><ul>{people}</ul>'
        '<p class="office">{pin}<span>{addr}</span></p><p class="office">{maili}<a href="mailto:{mail}">{mail}</a></p></div></div>'
        '<a class="join" href="{base}/travel-agents/#join">{photo}<span><b>Ready to start?</b>Write to us at {web}/travel-agents</span>{arrow}</a>'
        '<div class="band"><a class="rate" href="{ta}"><i>{owl}</i><span><b>{score}</b>{stars}<small>{n} reviews on Tripadvisor</small></span></a>'
        '<a class="soc" href="{fb}">{fbi}{fbh}</a><a class="soc" href="{ig}">{igi}@{igh}</a></div>'
    ).format(photo=photo(say("work_photo"), 1500), head=head("Getting started", words("work_title")),
             steps="".join("<li><i>%d</i><b>%s</b><p>%s</p></li>" % (i + 1, esc(a), esc(c)) for i, (a, c) in enumerate(rows("steps", 2))),
             ask_t=words("ask_title"), ask="".join("<li>%s%s</li>" % (CHECK, esc(a[0])) for a in rows("ask", 1)),
             people=(person(lead, True) if lead else "") + "".join(person(r) for r in abroad),
             pin=ICON["pin"], addr=esc(s.get("address")), maili=ICON["mail"], mail=esc(s.get("email")), base=esc(base), web=esc(web),
             arrow=ICON["arrow"], ta=esc(s.get("tripadvisor")), owl=ICON["tripadvisor"], score=esc(s.get("tripadvisor_rating")),
             stars='<span class="stars">%s</span>' % (STAR * 5), n=esc(s.get("tripadvisor_reviews")), fb=esc(s.get("facebook")),
             fbi=ICON["facebook"], fbh=esc(handle(s.get("facebook", ""))), ig=esc(s.get("instagram")), igi=ICON["instagram"],
             igh=esc(handle(s.get("instagram", ""))))

    sheets = [("s-cover", cover), ("s-who", who), ("s-do", do), ("s-where", where), ("s-trust", trust), ("s-work", work)]
    foot = lambda i: '<footer class="foot"><span>%s · %s</span><span>%d / %d</span></footer>' % (
        esc(s.get("site_name")) + " &amp; Travels", esc(web), i + 1, len(sheets))
    pages = "".join('<section class="sheet %s">%s%s</section>' % (c, inner, foot(i)) for i, (c, inner) in enumerate(sheets))

    css = open(os.path.join(m.STATIC, "css", "profile.css"), encoding="utf-8").read()
    # the site's own fonts (site.css names the files), Latin letters only
    fonts = "\n".join(l.split("/* latin")[0] for l in m.read_lines(os.path.join(m.STATIC, "css", "site.css"))
                      if l.startswith("@font-face") and re.search(r"/\* latin(-ext)? \*/", l))
    doc = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Business profile – {name}</title>
<meta name="description" content="{desc}">
<meta name="robots" content="noindex">
<link rel="canonical" href="{base}{url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="{name}">
<meta property="og:title" content="Business profile – {name}">
<meta property="og:description" content="{desc}">
<meta property="og:url" content="{base}{url}">
<meta property="og:image" content="{base}{og}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.png" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<style>
{fonts}
{css}</style>
</head>
<body>
<div class="bar"><a href="{base}/" aria-label="{name}"><img src="/img/logo.svg" alt="" width="205" height="77"></a><span>Business profile</span><a class="save" href="{url}{pdf}" download>{down}Save as PDF</a></div>
<main class="sheets">
{pages}
</main>
{show}
</body>
</html>
"""
    og = link_picture(m, say("cover_photo"))
    doc = doc.replace("{css}", css).replace("{fonts}", fonts).replace("{pages}", pages).replace("{show}", SHOW)
    for k, v in (("name", esc(s.get("site_name"))), ("desc", words("cover_text")), ("base", esc(base)), ("url", URL), ("og", og), ("pdf", PDF), ("down", DOWN)):
        doc = doc.replace("{%s}" % k, v)
    b.write(URL, doc)
    b.profile_doc = doc


def island(b, m):
    """The engraved island (build.py write_lines_map) with a dot and a name at each of our destinations."""
    mp = b.site.map
    if not mp:
        return ""
    vx, vy, vw, vh = m.TMAP_VB
    places = [p for p in b.site.places if p["ll"] and p["short"] not in MAP_SKIP]
    pts = [list(b.map_xy(p["ll"])) for p in places]
    for _ in range(40):   # two that would sit on top of each other (Weligama, Mirissa) move apart a little
        for i in range(len(pts)):
            for j in range(i + 1, len(pts)):
                dx, dy = pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]
                far = math.hypot(dx, dy) or .01
                if far < 22:
                    k = (22 - far) / 2 / far
                    pts[i] = [pts[i][0] - dx * k, pts[i][1] - dy * k]
                    pts[j] = [pts[j][0] + dx * k, pts[j][1] + dy * k]
    dots = [(p["short"], x, y) for p, (x, y) in zip(places, pts)]
    few = [d for d in dots if d[0] in PHONE_NAMES]
    text = lambda some, spots, cls: '<g class="%s">%s</g>' % (cls, "".join(
        '<text x="%.1f" y="%.1f" text-anchor="%s">%s</text>' % (x, y, a, m.esc(name)) for (name, _, _), (x, y, a) in zip(some, spots)))
    return ('<figure class="isle"><svg viewBox="%g %g %g %g" role="img" aria-label="Map of Sri Lanka with the places we go">'
            '<image href="/img/sri-lanka-lines.svg" x="%g" y="%g" width="%g" height="%g"/>%s%s%s</svg></figure>') % (
        vx, vy, vw, vh, vx, vy, vw, vh,
        "".join('<circle cx="%.1f" cy="%.1f" r="6.5"/>' % (x, y) for _, x, y in dots),
        text(dots, b.name_spots(dots, 19, 0, .55, 11, room=40, keep=10, clear=True), "n-big"),
        text(few, b.name_spots(few, 31, 0, .55, 14, room=40, keep=12, clear=True), "n-small"))


def link_picture(m, src):
    """The picture WhatsApp and email show with the link: the cover photo, cut to their shape and made light."""
    try:
        from PIL import Image, ImageOps
        im = ImageOps.fit(Image.open(os.path.join(m.STATIC, *src.strip("/").split("/"))).convert("RGB"), (1200, 630), Image.LANCZOS, centering=(.5, .35))
        dst = os.path.join(m.OUT, "profile", "cover.jpg")
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        im.save(dst, "JPEG", quality=82)
        return URL + "cover.jpg"
    except Exception:   # no Pillow, or no photo: the photo as it is
        return src or "/img/logo.png"


# ------------------------------------------------------------------ the PDF
def find_chrome():
    """Chrome or Edge on this computer (GitHub's build machines have Chrome)."""
    tries = [os.environ.get("CHROME")] + [shutil.which(n) for n in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome")]
    for root in (os.environ.get("PROGRAMFILES"), os.environ.get("PROGRAMFILES(X86)"), os.environ.get("LOCALAPPDATA")):
        if root:
            tries += [os.path.join(root, "Google", "Chrome", "Application", "chrome.exe"),
                      os.path.join(root, "Microsoft", "Edge", "Application", "msedge.exe")]
    tries.append("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    return next((t for t in tries if t and os.path.exists(t)), None)


def light_photos(doc, folder, m):
    """The page for the PDF: its photos as JPEGs no bigger than they need to be (a PDF keeps a JPEG as it is, but
    blows a WebP up to many times its size), saved in `folder`. Returns the page."""
    try:
        from PIL import Image
    except ImportError:
        return doc

    def one(tag):
        src, pw = re.search(r'src="(/img/[^"]+)"', tag.group(0)), int(re.search(r'data-pw="(\d+)"', tag.group(0)).group(1))
        full = os.path.join(m.OUT, *src.group(1).strip("/").split("/")) if src else ""
        if not os.path.isfile(full):
            print("Business profile: there is no photo %s" % (src.group(1) if src else tag.group(0)))
            return tag.group(0)
        im = Image.open(full).convert("RGB")
        if im.width > pw:
            im = im.resize((pw, round(im.height * pw / im.width)), Image.LANCZOS)
        name = "%d-%s.jpg" % (pw, hashlib.sha1(src.group(1).encode()).hexdigest()[:8])
        im.save(os.path.join(folder, name), "JPEG", quality=82)
        return tag.group(0).replace(src.group(1), "/_pdf/" + name)

    return re.sub(r"<img\b[^>]*\bdata-pw=[^>]*>", one, doc)


def print_pdf(chrome, doc, folder, m):
    """Chrome prints the page to a PDF: its bytes."""
    with open(os.path.join(folder, "index.html"), "w", encoding="utf-8") as f:
        f.write(doc)

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=m.OUT, **kw)

        def log_message(self, *a):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Quiet)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        # (ignore_cleanup_errors: on Windows, Chrome may still be letting go of its own files)
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            out = os.path.join(tmp, "profile.pdf")
            subprocess.run([chrome, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
                            "--user-data-dir=" + os.path.join(tmp, "browser"), "--no-pdf-header-footer", "--virtual-time-budget=20000",
                            "--run-all-compositor-stages-before-draw", "--print-to-pdf=" + out]
                           + (["--no-sandbox"] if m.LIVE else [])   # (GitHub's machines don't allow Chrome's sandbox; the page is our own)
                           + ["http://127.0.0.1:%d/_pdf/" % server.server_address[1]],
                           check=True, capture_output=True, timeout=90)
            with open(out, "rb") as f:
                return f.read()
    finally:
        server.shutdown()
        server.server_close()


def make_pdf(b, m):
    """The last step of the build: the PDF beside the page. Kept in .cache, so it's only made again when the profile
    (its words, photos or looks) has changed. A build never fails over it."""
    doc = getattr(b, "profile_doc", None)
    if not doc:
        return
    dst = os.path.join(m.OUT, "profile", PDF)
    stamp = hashlib.sha1(doc.encode("utf-8"))
    for src in sorted(set(re.findall(r'(?:src|href)="(/img/[^"]+)"', doc))):
        full = os.path.join(m.OUT, *src.strip("/").split("/"))
        if os.path.isfile(full):
            with open(full, "rb") as f:
                stamp.update(f.read())
    kept = os.path.join(m.ROOT, ".cache", "profile", stamp.hexdigest()[:16] + ".pdf")
    if not os.path.exists(kept):
        folder = os.path.join(m.OUT, "_pdf")
        why, data = "Chrome isn't on this computer", b""
        chrome = find_chrome()
        if chrome:
            os.makedirs(folder, exist_ok=True)
            try:
                data = print_pdf(chrome, light_photos(doc, folder, m), folder, m)
                why = "" if data.startswith(b"%PDF") else "Chrome gave no PDF"
            except (OSError, subprocess.SubprocessError) as e:
                why = str(e)
            finally:
                shutil.rmtree(folder, ignore_errors=True)
        if why:
            print("Business profile: no PDF this time (%s); its button prints the page instead" % why)
            page = os.path.join(m.OUT, "profile", "index.html")
            with open(page, encoding="utf-8") as f:
                text = f.read()
            with open(page, "w", encoding="utf-8") as f:
                f.write(re.sub(r'(<a class="save" )href="[^"]*" download', r'\1href="#" onclick="print();return false"', text))
            return
        shutil.rmtree(os.path.dirname(kept), ignore_errors=True)   # the old ones
        os.makedirs(os.path.dirname(kept), exist_ok=True)
        with open(kept, "wb") as f:
            f.write(data)
        print("Business profile: PDF made, %.1f MB" % (len(data) / 1048576))
    shutil.copyfile(kept, dst)
