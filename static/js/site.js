/* Sunbird Lanka Tours – menu, slider and enquiry forms */
(function () {
  "use strict";
  var d = document, body = d.body;

  // ---- the path (Back and ×). Every page is a point on the visitor's path, and so is every section they jump to
  // with a link (Day by day, Day 4, the reviews) and everything that opens over the page: the phone menu, the chat
  // on phones, the month question, a place's card on the map, the trip letter, the tour list after "Show my tours".
  // Back always goes one point back, to the very spot they were at; a × does the same as Back. Scrolling, filters
  // and the steps inside the letter are not points (Back would take 20 presses to leave a page).
  // A cover adds its point when it opens (open); Back closes it (its shut, which may refuse while a letter is being
  // sent); its own ×, Escape or a tap beside it closes it and steps back off its point (close). Going to another
  // page, or to a section, while a cover is open takes the cover's place in the path (location.replace), so Back
  // from there lands on the page as it was under the cover, not on the cover.
  var path = (function () {
    var cur = null;   // the open cover: { name, shut }
    window.addEventListener("popstate", function (e) {
      if (!cur || (e.state && e.state.sbCover === cur.name)) return;
      var c = cur;
      cur = null;
      if (c.shut() === false) {   // it can't close just now: its point goes back
        try { history.pushState({ sbCover: c.name }, ""); cur = c; } catch (err) { /* stays open anyway */ }
      }
    });
    // a link followed while a cover is open (the page change circle goes through go() instead)
    window.addEventListener("click", function (e) {
      if (!cur || e.defaultPrevented || e.button > 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var a = e.target.closest ? e.target.closest("a[href]") : null, url;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      try { url = new URL(a.getAttribute("href"), location.href); } catch (err) { return; }
      if (!/^https?:$/.test(url.protocol)) return;
      e.preventDefault();
      var c = cur;
      cur = null;
      c.shut(true);
      location.replace(url.href);
    });
    return {
      // a cover has opened (one opened over another takes the other's point)
      open: function (name, shut) {
        if (cur && cur.name === name) { cur.shut = shut; return; }
        if (cur) {
          var c = cur;
          cur = { name: name, shut: shut };
          c.shut(true);
          try { history.replaceState({ sbCover: name }, ""); } catch (err) { /* keeps the old one's point */ }
          return;
        }
        try { history.pushState({ sbCover: name }, ""); cur = { name: name, shut: shut }; } catch (err) { cur = null; }
      },
      // the cover was closed by its own ×, Escape or a tap beside it: step back off its point
      close: function (name) {
        if (!cur || cur.name !== name) return;
        cur = null;
        history.back();
      },
      // to another page: in place of the open cover's point, if there is one
      go: function (href) {
        if (cur) { var c = cur; cur = null; c.shut(true); window.location.replace(href); }
        else window.location.href = href;
      }
    };
  })();
  window.SBPath = path;   // for page scripts of their own (js/kurutu.js: the writing cover is a point on the path too)

  // ---- photos fade in as they arrive instead of popping in. Only photos still on their way when the page starts
  // get this: lazy ones and those waiting for a data-src (menu sheets, slides). A photo that is already there shows
  // at once, and the big first-screen photos are left alone (the page transition waits for those itself). A photo
  // with its own animation is left alone too. It shows once decoded, so the fade never stutters.
  (function () {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var skip = ".th-bg, .pt, .hero-home, .hl-logo, .ab-open-bg, .tl-frame";
    d.querySelectorAll('img[loading="lazy"], img[data-src]').forEach(function (img) {
      if ((img.complete && (img.naturalWidth || img.getAttribute("src"))) || img.closest(skip)) return;
      if (window.getComputedStyle(img).animationName !== "none") return;
      img.classList.add("img-wait");
      var shown = false;
      var show = function () {
        if (shown) return;
        shown = true;
        if (!img.classList.contains("img-wait")) return;   // already let through (a moment box an answer flew into): no fade
        img.classList.remove("img-wait");
        img.classList.add("img-in");
        setTimeout(function () { img.classList.remove("img-in"); }, 900);
      };
      var arrive = function () {
        img.removeEventListener("load", arrive);
        if (img.decode) img.decode().then(show, show); else show();
      };
      img.addEventListener("load", arrive);
      img.addEventListener("error", show);
    });
  })();

  // ---- the menu (build.py nav). Phones: the menu button opens the menu over the page, and the + beside a menu
  // word folds its lines open. Big screens: pointing at a menu word opens its sheet under the header. There is one
  // paper background for all the sheets; moving from word to word, the sheet's lines slide across from that side
  // and the background grows or shrinks to fit. The thin line under the menu words glides to the word you point
  // at and goes back to the section you are in. Pointing at a line in the sheet shows its photo. The photos only
  // load once the pointer comes into the header, so pages where nobody opens the menu don't download them.
  var toggle = d.querySelector(".nav-toggle"), nav = d.getElementById("nav"), siteHdr = d.querySelector(".site-header");
  var sheetClose = function () {}, sheetHush = function () {};
  if (toggle) {
    // (a point on the path while it is open: Back closes it, and the menu button closing it steps back off it)
    var navShut = function () {
      body.classList.remove("nav-open");
      toggle.setAttribute("aria-expanded", "false");
    };
    toggle.addEventListener("click", function () {
      var open = body.classList.toggle("nav-open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) path.open("nav", navShut); else path.close("nav");
    });
  }
  d.querySelectorAll(".sub-toggle").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var open = btn.parentNode.classList.toggle("open");
      btn.setAttribute("aria-expanded", open ? "true" : "false");
    });
  });
  if (nav) {
    nav.addEventListener("click", function (e) {
      var a = e.target.closest("a");
      if (a && !e.defaultPrevented) {
        // the line under the menu words stays on the word whose page is opening, instead of gliding back to the
        // section you are leaving while the page fades out (not for links opening in a new tab: you stay here)
        var away = a.target === "_blank" || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button > 0;
        // phones: the menu stays up while the blue circle grows over it (see "moving between pages"), so the page
        // behind never shows through; it only closes at once for links that stay on this page or leave the site
        if (away || calmMotion() || !pageLink(a)) {
          body.classList.remove("nav-open");
          if (toggle) toggle.setAttribute("aria-expanded", "false");
        }
        sheetClose(away ? null : a);
        // the next page opens on its own content, not on the sheet of the word the pointer is still resting on
        // (see "hush" below)
        try { sessionStorage.setItem("sbNavHush", String(Date.now())); } catch (err) { /* the sheet may open there */ }
        sheetHush();
      }
    });
  }
  // the language button shows the chosen language's code (GTranslate keeps the choice in its "googtrans" cookie).
  // A click opens our own list (build.py lang_menu); a language picked there is handed to GTranslate's hidden list,
  // which does the translating. Esc, a click elsewhere or a pick closes it; the arrow keys move along it.
  var langCode = d.querySelector(".lang-code");
  if (langCode) (function () {
    var lang = langCode.closest(".lang"), btn = lang.querySelector(".lang-btn"), menu = lang.querySelector(".lang-menu");
    var opts = menu ? [].slice.call(menu.querySelectorAll(".lang-o")) : [];
    var setLang = function (code) {
      code = code || "en";
      langCode.textContent = code.split("-")[0].toUpperCase();
      opts.forEach(function (o) { o.setAttribute("aria-current", o.getAttribute("data-l") === code ? "true" : "false"); });
    };
    var gt = /(?:^|;\s*)googtrans=\/[^/]*\/([^;]+)/.exec(d.cookie);
    setLang(gt && decodeURIComponent(gt[1]));
    lang.addEventListener("change", function (e) { setLang((e.target.value || "").split("|")[1]); });
    if (!btn || !opts.length) return;
    btn.hidden = false;
    lang.classList.add("own");
    var shut = function (back) {
      if (!lang.classList.contains("open")) return;
      lang.classList.remove("open");
      btn.setAttribute("aria-expanded", "false");
      if (back) btn.focus();
    };
    var langY = 0;
    btn.addEventListener("click", function () {
      var on = !lang.classList.contains("open");
      langY = window.scrollY;
      lang.classList.toggle("open", on);
      btn.setAttribute("aria-expanded", on ? "true" : "false");
      if (on) (menu.querySelector('.lang-o[aria-current="true"]') || opts[0]).focus({ preventScroll: true });
    });
    opts.forEach(function (o, k) {
      o.addEventListener("click", function () {
        var code = o.getAttribute("data-l"), sel = lang.querySelector(".gtranslate_wrapper select");
        shut(true);
        if (sel) {
          sel.value = "en|" + code;
          sel.dispatchEvent(new Event("change", { bubbles: true }));
        } else if (typeof window.doGTranslate === "function") {
          window.doGTranslate("en|" + code);
          setLang(code);
        }
      });
      o.addEventListener("keydown", function (e) {
        var to = e.key === "ArrowDown" ? k + 1 : e.key === "ArrowUp" ? k - 1 : e.key === "Home" ? 0 : e.key === "End" ? opts.length - 1 : null;
        if (to === null) return;
        e.preventDefault();
        opts[(to + opts.length) % opts.length].focus();
      });
    });
    d.addEventListener("keydown", function (e) { if (e.key === "Escape") shut(lang.contains(d.activeElement)); });
    d.addEventListener("click", function (e) { if (!lang.contains(e.target)) shut(false); });
    window.addEventListener("scroll", function () { if (Math.abs(window.scrollY - langY) > 24) shut(false); }, { passive: true });
  })();
  if (siteHdr && nav) (function () {
    var wide = window.matchMedia("(min-width: 1050px)"), canHover = window.matchMedia("(hover: hover)");
    var words = [].slice.call(nav.querySelectorAll(":scope > ul > li"));
    var here = nav.querySelector(":scope > ul > li.here");
    var bg = siteHdr.querySelector(".mega-bg"), ink = siteHdr.querySelector(".nav-ink"), scrim = d.querySelector(".mega-scrim");
    var cur = null, tIn = 0, tOut = 0, tRoll = 0, tPaper = 0, quiet = false, warmed = false, openY = 0;
    // "hush": after a click in the menu the pointer usually still rests on the word you clicked, on the new page
    // too. The page then shows its own content: no sheet opens until the pointer has left the menu words and
    // comes back to one. (The click leaves a time in sessionStorage "sbNavHush"; it counts for 20 s.)
    var hush = false;
    try {
      hush = Date.now() - (+sessionStorage.getItem("sbNavHush") || 0) < 20000;
      sessionStorage.removeItem("sbNavHush");
    } catch (err) { /* no hush */ }
    sheetHush = function () { hush = true; };
    // the pointer is off the menu words: measured, not taken from the element under it, because the arrival
    // screen of the page transition lies over everything at first
    d.addEventListener("mousemove", function (e) {
      if (!hush) return;
      var on = words.some(function (li) {
        var r = li.querySelector(".top").getBoundingClientRect();
        return e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom;
      });
      if (!on) hush = false;
    }, { passive: true });
    var load = function (imgs) {
      [].forEach.call(imgs, function (img) {
        if (!img.hasAttribute("data-src")) return;
        if (img.hasAttribute("data-srcset")) img.setAttribute("srcset", img.getAttribute("data-srcset"));
        img.src = img.getAttribute("data-src");
        img.removeAttribute("data-src");
        img.removeAttribute("data-srcset");
      });
    };
    // the line under a word: 100px wide in the CSS, stretched to the word's width. When it wasn't showing, it
    // grows out from the middle of the word instead of sliding in from wherever it was last.
    var inkTo = function (li) {
      if (!ink) return;
      if (!li || !wide.matches) { ink.classList.remove("on"); return; }
      var a = li.querySelector(".top"), cs = window.getComputedStyle(a), r = a.getBoundingClientRect(), h = siteHdr.getBoundingClientRect();
      var pl = parseFloat(cs.paddingLeft) || 0, w = r.width - pl - (parseFloat(cs.paddingRight) || 0), x = r.left - h.left + pl;
      if (!ink.classList.contains("on")) {
        ink.style.transition = "none";
        ink.style.transform = "translate3d(" + (x + w / 2).toFixed(1) + "px,0,0) scaleX(0)";
        void ink.offsetWidth;
        ink.style.transition = "";
      }
      ink.style.transform = "translate3d(" + x.toFixed(1) + "px,0,0) scaleX(" + (w / 100).toFixed(3) + ")";
      ink.classList.add("on");
    };
    // the sheet you leave keeps "was" while it goes: 0.45 s sliding aside to the next one, 0.75 s rolling up on a close
    var leave = function (li, ms) {
      li.classList.remove("on");
      li.classList.add("was");
      clearTimeout(li._was);
      li._was = setTimeout(function () { li.classList.remove("was"); }, ms || 450);
    };
    var show = function (li) {
      clearTimeout(tIn);
      clearTimeout(tOut);
      if (li === cur) return;
      var pg = li.querySelector(".mega-pg");
      if (!pg) { close(); inkTo(li); return; }
      clearTimeout(tRoll);
      clearTimeout(tPaper);
      siteHdr.classList.remove("closing");
      var prev = cur;
      siteHdr.style.setProperty("--mdx", prev ? (words.indexOf(li) > words.indexOf(prev) ? "36px" : "-36px") : "0px");
      siteHdr.style.setProperty("--mdy", prev ? "0px" : "-14px");
      if (prev) leave(prev);
      if (!li.classList.contains("was") && pg._pick) pg._pick(pg._home);   // a fresh sheet starts on this page's line, or its first
      li.classList.remove("was");
      void window.getComputedStyle(pg).transform;   // let it start from its side before it slides in
      load(pg.querySelectorAll(".mp-ph img"));
      if (!prev) openY = window.scrollY;
      cur = li;
      li.classList.add("on");
      siteHdr.classList.add("mx", "is-open");
      if (bg) bg.style.height = pg.offsetHeight + "px";
      if (scrim) scrim.classList.add("on");
      inkTo(li);
    };
    var close = function () {
      clearTimeout(tIn);
      aimAt = null;
      if (cur) {
        siteHdr.style.setProperty("--mdx", "0px");
        siteHdr.classList.add("closing");   // the roll-up (site.css)
        clearTimeout(tRoll);
        tRoll = setTimeout(function () { siteHdr.classList.remove("closing"); }, 750);
        leave(cur, 750);
        cur = null;
        // the header keeps the paper colour until the paper has mostly rolled up, then fades back to its own look
        clearTimeout(tPaper);
        tPaper = setTimeout(function () { siteHdr.classList.remove("is-open"); }, 380);
        if (bg) bg.style.height = "0px";
        if (scrim) scrim.classList.remove("on");
      }
      inkTo(here);
    };
    // closing after a click in the menu: the word the link sits under is where you are going, so it becomes "here"
    sheetClose = function (from) {
      var li = from ? words.filter(function (w) { return w.contains(from); })[0] : null;
      if (li && li !== here) {
        if (here) here.classList.remove("here");
        li.classList.add("here");
        here = li;
      }
      close();
    };
    // While a sheet is open, the way down to one of its lines often crosses another menu word (from "About us"
    // down to "MICE & events" passes over "Travel guide"). So where the pointer has been in the last moment is
    // kept: heading down, into the open sheet, a word it passes over only takes over if the pointer stops on it;
    // moving along the words (or back up to them) switches as quickly as before.
    var trail = [], aimAt = null, aimQuick = false;
    var heading = function () {
      if (trail.length < 2) return false;
      var a = trail[0], b = trail[trail.length - 1], dy = b[1] - a[1];
      return dy >= 3 && dy > Math.abs(b[0] - a[0]) * 0.1;
    };
    var aim = function () {
      if (!aimAt) return;
      var quick = !heading();
      if (quick && aimQuick) return;   // already about to switch
      aimQuick = quick;
      clearTimeout(tIn);
      var li = aimAt;
      tIn = setTimeout(function () { aimAt = null; show(li); }, quick ? 70 : 240);
    };
    siteHdr.addEventListener("mousemove", function (e) {
      var now = Date.now();
      trail.push([e.clientX, e.clientY, now]);
      while (trail.length > 2 && now - trail[0][2] > 120) trail.shift();
      aim();
    });
    // a short wait before switching, so that brushing past a word doesn't open it
    var enter = function (li) {
      clearTimeout(tIn);
      aimAt = null;
      if (cur && cur !== li) { aimAt = li; aimQuick = false; aim(); }
      else tIn = setTimeout(function () { show(li); }, cur ? 70 : 90);
    };
    // A sheet only opens for a pointer that is really moving. When a page appears under a pointer that is already
    // resting on a menu word (the first visit's logo screen lifting away, say), the browser reports it as
    // entering the word, and the sheet used to spring open by itself. Now that word waits, and opens once the
    // mouse is moved while still on it. (The browser's own nudges after the page changes keep the pointer where
    // it was, so they don't count as moving.)
    var lastMove = 0, resting = null, lx = null, ly = null;
    d.addEventListener("mousemove", function (e) {
      var real = e.movementX || e.movementY || (lx !== null && (e.clientX !== lx || e.clientY !== ly));
      lx = e.clientX;
      ly = e.clientY;
      if (!real) return;
      lastMove = Date.now();
      if (resting) {
        var li = resting;
        resting = null;
        if (wide.matches && canHover.matches && !hush) enter(li);
      }
    }, { passive: true });
    words.forEach(function (li) {
      var a = li.querySelector(".top");
      li.addEventListener("mouseenter", function () {
        if (!wide.matches || !canHover.matches || hush) return;
        if (Date.now() - lastMove > 250) { resting = li; return; }
        enter(li);
      });
      li.addEventListener("mouseleave", function () { clearTimeout(tIn); aimAt = null; hush = false; if (resting === li) resting = null; });
      a.addEventListener("focus", function () { if (wide.matches && !quiet) show(li); });
      // touch screens: the first tap opens the sheet, a second tap follows the link
      a.addEventListener("click", function (e) {
        if (wide.matches && !canHover.matches && li.querySelector(".mega-pg") && cur !== li) { e.preventDefault(); show(li); }
      });
    });
    nav.querySelectorAll(".mega-pg").forEach(function (pg) {
      var rows = [].slice.call(pg.querySelectorAll(".mp-row")), imgs = pg.querySelectorAll(".mp-ph > *");
      pg._home = Math.max(0, rows.findIndex(function (r) { return r.pathname === location.pathname && !r.hash; }));
      pg._pick = function (k) {
        rows.forEach(function (r, n) { r.classList.toggle("on", n === k); });
        [].forEach.call(imgs, function (im, n) { im.classList.toggle("on", n === k); });
      };
      rows.forEach(function (r, k) {
        r.addEventListener("mouseenter", function () { pg._pick(k); });
        r.addEventListener("focus", function () { pg._pick(k); });
      });
    });
    siteHdr.addEventListener("mouseenter", function () {
      clearTimeout(tOut);
      if (!warmed && wide.matches) { warmed = true; load(nav.querySelectorAll(".mp-ph img:first-child")); }
    });
    siteHdr.addEventListener("mouseleave", function () {
      clearTimeout(tIn);
      if (cur && wide.matches && canHover.matches) tOut = setTimeout(close, 200);
    });
    siteHdr.addEventListener("focusout", function (e) { if (cur && !siteHdr.contains(e.relatedTarget)) close(); });
    d.addEventListener("keydown", function (e) {
      if (e.key !== "Escape" || !cur) return;
      var a = cur.querySelector(".top");
      close();
      quiet = true; a.focus(); quiet = false;
    });
    d.addEventListener("click", function (e) { if (cur && !siteHdr.contains(e.target)) close(); });
    // scrolling puts the sheet away, back to the page: any turn of the mouse wheel or trackpad (even where the page
    // turns something itself, like the home page's tour wheel), or the page moving a little way by any other means
    // (keys, the scroll bar, a finger)
    window.addEventListener("wheel", function (e) { if (cur && (e.deltaY || e.deltaX)) close(); }, { passive: true });
    window.addEventListener("scroll", function () { if (cur && Math.abs(window.scrollY - openY) > 24) close(); }, { passive: true });
    var fit = function () {
      if (cur && bg) bg.style.height = cur.querySelector(".mega-pg").offsetHeight + "px";
      if (ink) { ink.classList.remove("on"); inkTo(cur || here); }
    };
    window.addEventListener("resize", fit);
    if (wide.addEventListener) wide.addEventListener("change", function () { close(); fit(); });
    // the line rests under this page's section once the fonts have given the words their real widths
    if (d.fonts && d.fonts.ready) d.fonts.ready.then(fit); else fit();
  })();

  // ---- the Tours sheet's question (build.py menu_ask): pointing at an answer tries it in the sentence ("We’re a
  // couple", "I’m on my own"); clicking it opens the tour finder with it filled in
  d.querySelectorAll(".mp-ask").forEach(function (box) {
    var me = box.querySelector(".mp-ask-me"), b = box.querySelector(".mp-ask-b");
    if (!me || !b) return;
    var asked = b.textContent;
    var put = function (a) {
      me.textContent = a && a.getAttribute("data-who") === "0" ? "I’m" : "We’re";
      b.textContent = a ? a.textContent : asked;
      b.classList.toggle("on", !!a);
    };
    box.querySelectorAll(".mp-ask-a").forEach(function (a) {
      a.addEventListener("mouseenter", function () { put(a); });
      a.addEventListener("focus", function () { put(a); });
      a.addEventListener("mouseleave", function () { put(null); });
      a.addEventListener("blur", function () { put(null); });
    });
  });

  // ---- home hero: a short looping film over the photo (build.py home_hero). The photo shows first and the
  // film fades in over it once it is really playing. It is not loaded at all for people who have turned motion
  // off, asked to save data or are on 2G/3G mobile data. Tall screens (phones) get the tall cut. The place name
  // in the corner follows the film. It only plays while you can see it: off screen, or covered by the next
  // card of the home page stack (hvState.covered, set by the stack below), it rests so scrolling stays smooth.
  //
  // The film comes in two parts so it can start quickly: part 1 (the first 10.6 s, about a quarter of the
  // film) downloads the moment the page opens and starts playing as soon as it has arrived; part 2 downloads
  // while part 1 plays. Each part is played from memory, so it never stops to wait for the network. There are
  // two video layers: one plays while the other waits, paused on its first frame, and takes over instantly
  // when the first one ends (part 1 -> part 2 -> part 1 ...). If part 2 has not arrived by the end of part 1,
  // part 1 dissolves back to its own start (like a cut between shots) and part 2 takes over on a later pass.
  var hv = d.querySelector(".hh-video"), hvState = { seen: true, covered: false }, hvSync = function () {};
  var hvNet = navigator.connection || {};
  // (only the browser's own 2G/3G verdict counts, not its speed guess: Chrome's "downlink" figure is often far
  // too low on a good connection, and a slow one is fine anyway, as part 2 just arrives later)
  var hvSlow = !!hvNet.saveData || /(^|-)(2g|3g)$/.test(hvNet.effectiveType || "");
  if (hv && !window.matchMedia("(prefers-reduced-motion: reduce)").matches && !hvSlow) (function () {
    var tall = window.matchMedia("(max-aspect-ratio: 4/5)").matches, rows = [];
    try { rows = JSON.parse(hv.getAttribute("data-files") || "[]"); } catch (err) { rows = []; }
    // [screen, width, height, fps, codec, kbps, part 1, part 2]; the last row for each screen is the plain one
    rows = rows.filter(function (r) { return r[0] === (tall ? "tall" : "wide"); });
    if (!rows.length) return;
    var media = hv.parentNode, vids = [hv, hv.cloneNode(false)];
    media.appendChild(vids[1]);
    // (filmPart / filmReady: which part a layer holds and whether its first frame is ready. Not "part":
    // every element already has a built-in .part)
    vids.forEach(function (v) { v.preload = "auto"; v.filmPart = -1; v.filmReady = false; });
    var row = null, urls = [], cur = 0, curPart = 0, started = false, dissolving = false, dur0 = 0, gen = 0;

    // Which version: the first row this device says it can decode smoothly AND power-efficiently (in hardware)
    var pick = function (done) {
      var mc = navigator.mediaCapabilities, i = 0;
      var next = function () {
        if (i >= rows.length - 1) { done(rows[rows.length - 1]); return; }
        var r = rows[i++], type = 'video/mp4; codecs="' + r[4] + '"';
        if (!hv.canPlayType(type)) { next(); return; }
        if (!mc || !mc.decodingInfo) { done(r); return; }
        mc.decodingInfo({ type: "file", video: { contentType: type, width: r[1], height: r[2], bitrate: r[5] * 1000, framerate: r[3] } })
          .then(function (res) { if (res.supported && res.smooth && res.powerEfficient) done(r); else next(); }, next);
      };
      next();
    };
    // download part k into memory; done(address) ("" when part 2 is missing or could not be fetched)
    var get = function (k, done) {
      var src = row[6 + k];
      if (!src) { done(""); return; }
      if (!window.fetch || !window.URL || !URL.createObjectURL) { done(src); return; }
      fetch(src).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.blob(); })
        .then(function (b) { done(URL.createObjectURL(b)); }, function () { done(k === 0 ? src : ""); });
    };
    // The opening screen (js/hello.js): starting a film layer (the video decoder starting up) holds up every
    // moving thing on screen for a moment, even the moves the graphics card does, and that showed as a stutter
    // in the logo. The film can't be seen under the screen anyway, so while the screen is up a layer waits
    // until it has gone and the hero's words have risen into place (0.6 s more); the film then fades in over
    // the photo as usual. The film still downloads meanwhile.
    var afterHello = function (fn) {
      if (!d.querySelector(".hl")) { fn(); return; }
      d.addEventListener("sbhello:gone", function () { setTimeout(fn, 600); }, { once: true });
    };
    var load = function (v, k) {
      v.filmPart = k; v.filmReady = false;
      afterHello(function () { if (v.filmPart === k && v.getAttribute("src") !== urls[k]) v.src = urls[k]; });
    };
    var play = function (v) { var pr = v.play(); if (pr && pr.catch) pr.catch(function () { /* refused: the photo stays */ }); };
    hvSync = function () {
      var v = vids[cur];
      if (!started || !v.getAttribute("src")) return;
      if (hvState.seen && !hvState.covered && !d.hidden) play(v); else if (!v.paused) v.pause();
    };
    // make sure the waiting layer holds what comes next: after part 1 that is part 2 if it has arrived,
    // otherwise part 1 again (for the dissolve); after part 2 it is part 1
    var prepare = function () {
      if (dissolving) return;
      var spare = vids[1 - cur], need = curPart === 0 && urls[1] ? 1 : 0;
      if (spare.filmPart !== need) load(spare, need);
    };
    // part 1 -> part 2 -> part 1: the waiting layer shows its first frame and plays as this one ends
    var handOver = function () {
      var old = vids[cur], spare = vids[1 - cur];
      spare.classList.add("show");
      old.classList.remove("show");
      cur = 1 - cur;
      curPart = spare.filmPart;
      hvSync();
      old.currentTime = 0;     // ready for the next time round (it already holds the part that comes next)
      prepare();
    };
    // part 2 is late: part 1 dissolves back into its own beginning
    var dissolve = function () {
      var old = vids[cur], spare = vids[1 - cur];
      if (spare.filmPart !== 0 || !spare.filmReady) return;
      dissolving = true;
      spare.currentTime = 0;
      spare.classList.add("dissolve", "show");
      cur = 1 - cur;
      curPart = 0;
      hvSync();
      setTimeout(function () {
        old.classList.remove("show");
        old.pause();
        spare.classList.remove("dissolve");
        dissolving = false;
        prepare();
      }, 850);
    };
    var begin = function (r) {
      var my = ++gen;
      row = r;
      get(0, function (u0) {
        if (my !== gen) return;
        urls[0] = u0;
        load(vids[0], 0);
        prepare();     // the waiting layer gets part 1 too, ready for the dissolve if part 2 is late
        // part 2 downloads straight after part 1, while part 1 plays
        get(1, function (u1) { if (my !== gen) return; urls[1] = u1; prepare(); });
      });
    };
    // a device that says it can play the 60 fps film but then does not keep up with it (it stalls, or drops
    // more than 1 frame in 12) is moved to the plain 30 fps version; so is one where a file fails
    var stepDown = function () {
      if (!row || row === rows[rows.length - 1]) return;
      vids.forEach(function (v) { v.pause(); v.classList.remove("show", "ease", "dissolve"); v.filmPart = -1; v.filmReady = false; v.removeAttribute("src"); v.load(); });
      media.classList.remove("hh-live");
      urls.forEach(function (u) { if (u && u.indexOf("blob:") === 0) URL.revokeObjectURL(u); });
      urls = []; cur = 0; curPart = 0; started = false; dissolving = false;
      begin(rows[rows.length - 1]);
    };
    var stalls = 0, seekAt = 0;
    vids.forEach(function (v) {
      v.addEventListener("loadeddata", function () {
        v.filmReady = true;
        if (v.filmPart === 0 && v.duration) dur0 = v.duration;
        if (!started && v === vids[cur]) { started = true; hvSync(); }
      });
      v.addEventListener("playing", function () {
        if (v !== vids[cur] || media.classList.contains("hh-live") || v.classList.contains("show")) return;
        // the very first start: fade in over the photo, then stop drawing the photo underneath
        v.classList.add("ease", "show");
        setTimeout(function () { v.classList.remove("ease"); if (v.classList.contains("show")) media.classList.add("hh-live"); }, 1400);
      });
      v.addEventListener("timeupdate", function () {
        if (v !== vids[cur] || dissolving || curPart !== 0 || !v.duration) return;
        if (v.duration - v.currentTime < 0.9 && vids[1 - cur].filmPart !== 1) dissolve();
      });
      v.addEventListener("ended", function () {
        if (v !== vids[cur] || dissolving) return;
        var spare = vids[1 - cur], next = curPart === 0 && urls[1] ? 1 : 0;
        if (spare.filmPart !== next) load(spare, next);
        if (spare.filmReady) { handOver(); return; }
        spare.addEventListener("loadeddata", function once() {
          spare.removeEventListener("loadeddata", once);
          if (v === vids[cur]) handOver();
        });
      });
      v.addEventListener("error", function () { if (v.getAttribute("src")) stepDown(); });
      v.addEventListener("seeking", function () { seekAt = Date.now(); });
      v.addEventListener("waiting", function () {
        if (v === vids[cur] && media.classList.contains("hh-live") && Date.now() - seekAt > 800 && ++stalls >= 3) stepDown();
      });
    });
    var watch = setInterval(function () {
      if (row === rows[rows.length - 1]) { clearInterval(watch); return; }
      var shown = 0, dropped = 0;
      vids.forEach(function (v) { var q = v.getVideoPlaybackQuality && v.getVideoPlaybackQuality(); if (q) { shown += q.totalVideoFrames; dropped += q.droppedVideoFrames; } });
      if (shown > 240 && dropped * 12 > shown) { clearInterval(watch); stepDown(); }
    }, 2000);

    pick(begin);
    // browsers pause muted films in background tabs: start again when the page is back in view
    d.addEventListener("visibilitychange", function () { hvSync(); });
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (es) { hvState.seen = es[0].isIntersecting; hvSync(); })
        .observe(hv.closest(".hero-home"));
    }
    // the place name in the corner: the film's own time is part 1's length plus the time into part 2
    var hvPlace = d.querySelector(".hh-place[data-places]");
    if (hvPlace) {
      var places = JSON.parse(hvPlace.getAttribute("data-places")), label = hvPlace.querySelector("span"), shownName = label.textContent;
      vids.forEach(function (v) {
        v.addEventListener("timeupdate", function () {
          if (v !== vids[cur]) return;
          var t = (curPart === 1 ? dur0 : 0) + v.currentTime, name = places[0][1];
          places.forEach(function (r) { if (t >= r[0]) name = r[1]; });
          if (name === shownName) return;
          shownName = name;
          label.classList.add("swap");
          setTimeout(function () { label.textContent = name; label.classList.remove("swap"); }, 350);
        });
      });
    }
  })();

  // ---- arriving from the home page's tour wheel: the page opens on the same full-screen picture the wheel
  // ended on (put up by the small script at the top of <body>, see build.py); fade it away to reveal this page
  // It only lifts once the pictures are ready: its own photo and the big photo at the top of this page, so it
  // never fades onto an empty dark top that a photo then pops into (at most 1.8 s, then it lifts anyway). The
  // page's own opening movements wait under it until then (html class "landed", site.css).
  var arrival = d.querySelector(".pt-in");
  if (arrival) {
    var revealed = false;
    var reveal = function () {
      if (revealed) return;
      revealed = true;
      d.documentElement.classList.add("landed");
      arrival.classList.add("done");
      setTimeout(function () { arrival.remove(); d.documentElement.classList.remove("arriving"); }, 1500);
    };
    var ready = function (img) {
      if (!img || !window.Promise) return null;
      return img.decode ? img.decode().catch(function () {}) : null;
    };
    if (window.Promise) {
      var waits = [arrival.querySelector("img"), d.querySelector(".th-bg img, .page-hero img")].map(ready).filter(Boolean);
      waits.push(new Promise(function (done) { setTimeout(done, 350); }));
      Promise.all(waits).then(function () { requestAnimationFrame(reveal); });
      setTimeout(reveal, 1800);
    } else setTimeout(reveal, 350);
  }

  // ---- tour pages: the itinerary, day by day (build.py day_by_day). Days fold open smoothly; the photos
  // move with parallax (see below).
  d.querySelectorAll(".dbd").forEach(function (dbd) {
    var days = [].slice.call(dbd.querySelectorAll(".day")), all = dbd.querySelector(".dbd-all");
    var still = function () { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; };
    var syncAll = function () {
      if (!all) return;
      var every = days.every(function (x) { return x.open && !x.classList.contains("closing"); });
      all.setAttribute("aria-pressed", every ? "true" : "false");
      all.querySelector(".dbd-all-t").textContent = every ? "Close every day" : "Open every day";
    };
    var setOpen = function (day, open) {
      var box = day.querySelector(".day-body");
      if (day.anim) { day.anim.cancel(); day.anim = null; }
      day.classList.remove("closing");
      if (open === day.open) { syncAll(); return; }
      if (still() || !box.animate) { day.open = open; syncAll(); return; }
      if (open) {
        day.open = true;
        day.anim = box.animate([{ height: "0px", opacity: 0 }, { height: box.offsetHeight + "px", opacity: 1 }],
                               { duration: 460, easing: "cubic-bezier(.2,.7,.2,1)" });
        day.anim.onfinish = function () { day.anim = null; };
      } else {
        day.classList.add("closing");
        day.anim = box.animate([{ height: box.offsetHeight + "px", opacity: 1 }, { height: "0px", opacity: 0 }],
                               { duration: 340, easing: "cubic-bezier(.4,0,.2,1)" });
        day.anim.onfinish = function () { day.open = false; day.classList.remove("closing"); day.anim = null; syncAll(); };
      }
      syncAll();
    };
    days.forEach(function (day) {
      day.querySelector("summary").addEventListener("click", function (e) {
        if (e.target.closest && e.target.closest("a[href]")) return;   // the place's name in the heading: its page
        e.preventDefault();
        setOpen(day, !day.open || day.classList.contains("closing"));
      });
      day.addEventListener("toggle", syncAll);   // e.g. opened by the browser's find-in-page
    });
    if (all) all.addEventListener("click", function () {
      var open = all.getAttribute("aria-pressed") !== "true";
      days.forEach(function (day) { setOpen(day, open); });
    });
    // "Colombo · Kandy · …" and links to #day-N open that day and bring it into view
    var goTo = function (id, smooth) {
      var day = id && d.getElementById(id);
      if (!day || days.indexOf(day) < 0) return false;
      setOpen(day, true);
      // arriving on #day-N (back from a place's page) lands on the day at once; "auto" would follow the page's
      // smooth scrolling and glide down from the very top
      day.scrollIntoView({ behavior: smooth && !still() ? "smooth" : "instant", block: "start" });
      return true;
    };
    dbd.addEventListener("click", function (e) {
      var a = e.target.closest('a[href^="#day-"]'), id = a && a.getAttribute("href").slice(1), day = id && d.getElementById(id);
      if (!day || days.indexOf(day) < 0) return;
      e.preventDefault();
      // a point on the path (Back goes back up to where the link was); the same day again adds none
      if (location.hash !== "#" + id) { try { history.pushState(null, "", "#" + id); } catch (err) { /* still opens it */ } }
      goTo(id, true);
    });
    if (/^#day-/.test(location.hash)) goTo(location.hash.slice(1), false);

    // ---- the photos, with parallax. On wide screens every day's first photo is a slide in the window beside
    // the days: as you scroll, the next day's photo slides up into the window while the picture inside it moves at
    // half speed, and the current one drifts gently as you read. Opening a day glides the window to its photo.
    // A day's own photos (inside the open day) drift slower than the page too.
    var side = dbd.querySelector(".dbd-side");
    var slides = side ? [].slice.call(side.querySelectorAll(".dbd-slide")) : [];
    var pics = [].slice.call(dbd.querySelectorAll(".day-pic"));
    var capN = side && side.querySelector(".dbd-cap-n"), capW = side && side.querySelector(".dbd-cap-w");
    var countN = side && side.querySelector(".dbd-count-n");
    var clamp = function (x, a, b) { return Math.max(a, Math.min(b, x)); };
    // pos: the slide showing (glides to whole days); flow: where the reader is, smoothed (drives the drift)
    var spans = [], pos = 0, flow = 0, held = null, heldAt = 0, settleUntil = 0, raf = 0, lastT = 0, shownCap = -1, capTimer = 0;
    // where the reader is: day i plus how far through it (0–1), measured at the upper middle of the screen
    var readerAt = function () {
      var line = window.innerHeight * 0.45;
      var tops = days.map(function (x) { return x.getBoundingClientRect().top; });
      var end = days[days.length - 1].getBoundingClientRect().bottom;
      spans = tops.map(function (t, i) { return (i + 1 < tops.length ? tops[i + 1] : end) - t; });
      for (var i = tops.length - 1; i >= 0; i--) {
        if (tops[i] <= line) return i + clamp((line - tops[i]) / Math.max(spans[i], 1), 0, 0.999);
      }
      return 0;
    };
    var load = function (j) {
      var img = slides[j] && slides[j].querySelector("img[data-src]");
      if (img) {
        // the smaller WebP widths (build.py) go in first, so the browser only fetches one photo
        if (img.getAttribute("data-srcset")) { img.srcset = img.getAttribute("data-srcset"); img.removeAttribute("data-srcset"); }
        img.src = img.getAttribute("data-src"); img.removeAttribute("data-src");
      }
    };
    var caption = function (c, first) {
      days.forEach(function (x, j) { x.classList.toggle("on", j === c); });
      var label = days[c].querySelector(".day-n").textContent, n = (label.match(/\d+/) || [c + 1])[0];
      countN.textContent = (n < 10 ? "0" : "") + n;
      var set = function () { capN.textContent = label; capW.textContent = days[c].dataset.where || ""; side.classList.remove("swapping"); };
      clearTimeout(capTimer);
      if (first || still()) return set();
      side.classList.add("swapping");
      capTimer = setTimeout(set, 200);
    };
    var paint = function () {
      var calm = still(), s = calm ? Math.round(pos) : pos;
      slides.forEach(function (el, j) {
        var dd = j - s;
        if (dd <= -1 || dd >= 1) {
          if (el.away !== (dd < 0)) { el.away = dd < 0; el.style.transform = "translate3d(0," + (dd < 0 ? -100 : 100) + "%,0)"; }
          return;
        }
        el.away = null;
        var u = clamp(flow - j, 0, 1);   // how far through its day you have read: the picture rises slowly
        el.style.transform = "translate3d(0," + (dd * 100).toFixed(3) + "%,0)";
        el.style.setProperty("--py", calm ? "0%" : (-dd * 36 + (0.5 - u) * 16).toFixed(3) + "%");
        el.style.setProperty("--dim", dd < 0 ? (-dd * 0.55).toFixed(3) : "0");
      });
      var c = Math.round(s);
      if (c !== shownCap) { caption(c, shownCap < 0); shownCap = c; }
      [c - 1, c + 1, c + 2].forEach(load);
    };
    var drift = function () {
      if (still()) return;
      var vh = window.innerHeight;
      pics.forEach(function (box) {
        var r = box.getBoundingClientRect();
        if (!r.height || r.bottom < 0 || r.top > vh) return;
        box.firstChild.style.setProperty("--py", (clamp((r.top + r.height / 2 - vh / 2) / vh, -0.8, 0.8) * 12).toFixed(2) + "%");
      });
    };
    var tick = function (t) {
      raf = 0;
      drift();
      var moving = false;
      if (slides.length && side.offsetWidth) {   // narrow screens: no window beside the days
        var dt = lastT ? Math.min(200, t - lastT) : 16.7;
        lastT = t;
        var at = readerAt(), target = Math.floor(at);
        if (held !== null && Math.abs(window.scrollY - heldAt) > 160) held = null;   // scrolled on: follow the page again
        if (held !== null) target = held;
        var k = function (f) { return still() ? 1 : 1 - Math.pow(1 - f, dt / 16.7); };   // the same glide at any frame rate
        pos += (target - pos) * k(0.1);
        flow += (at - flow) * k(0.16);
        if (Math.abs(target - pos) < 0.0005) pos = target;
        if (Math.abs(at - flow) < 0.0005) flow = at;
        paint();
        moving = pos !== target || flow !== at;
      }
      if (moving || performance.now() < settleUntil) raf = requestAnimationFrame(tick);
      else lastT = 0;
    };
    var wake = function () { if (!raf) raf = requestAnimationFrame(tick); };
    window.addEventListener("scroll", wake, { passive: true });
    window.addEventListener("resize", wake);
    days.forEach(function (day, i) {
      day.querySelector("summary").addEventListener("click", function () {
        if (day.open && !day.classList.contains("closing")) { held = i; heldAt = window.scrollY; }   // just opened
        settleUntil = performance.now() + 800;   // days fold open and shut: keep the photos in step meanwhile
        wake();
      });
    });
    if (all) all.addEventListener("click", function () { settleUntil = performance.now() + 800; wake(); });
    if (slides.length) { load(0); load(1); }
    wake();
  });

  // ---- destinations. On a place's page the "Top attractions" row slides sideways with the round arrows, and
  // the thin line under it shows which part of the row is in view; the three photos at the top drift a little
  // inside their frames as the page scrolls. On /destinations/ pointing at a place lights up its pin.
  var calmDest = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  d.querySelectorAll(".dest-sights").forEach(function (box) {
    var list = box.querySelector(".ds-list"), nav = box.querySelector(".ds-nav"), bar = box.querySelector(".ds-bar i");
    var prev = box.querySelector(".ds-prev"), next = box.querySelector(".ds-next");
    if (!list || !nav || !bar) return;
    var step = function () {
      var it = list.children;
      return it.length > 1 ? (it[1].offsetLeft - it[0].offsetLeft) * Math.max(1, Math.floor(list.clientWidth / (it[1].offsetLeft - it[0].offsetLeft) - 0.2)) : list.clientWidth;
    };
    var track = function () {
      var max = list.scrollWidth - list.clientWidth, fits = max < 4;
      nav.classList.toggle("fits", fits);
      bar.parentNode.style.visibility = fits ? "hidden" : "";
      prev.disabled = list.scrollLeft < 4;
      next.disabled = list.scrollLeft > max - 4;
      bar.style.width = (list.clientWidth / list.scrollWidth * 100).toFixed(2) + "%";
      bar.style.left = (list.scrollLeft / list.scrollWidth * 100).toFixed(2) + "%";
    };
    var go = function (dir) { list.scrollBy({ left: dir * step(), behavior: calmDest ? "auto" : "smooth" }); };
    prev.addEventListener("click", function () { go(-1); });
    next.addEventListener("click", function () { go(1); });
    list.addEventListener("scroll", track, { passive: true });
    window.addEventListener("resize", track);
    track();
  });
  var destPics = [].slice.call(d.querySelectorAll(".dh-ph img"));
  if (destPics.length && !calmDest) {
    var destHero = d.querySelector(".dest-hero"), destBusy = false, destSpeed = [5, 7, 6];
    var destDrift = function () {
      destBusy = false;
      var r = destHero.getBoundingClientRect(), p = Math.max(-1, Math.min(1, -r.top / Math.max(1, r.height)));
      destPics.forEach(function (im, i) { im.style.setProperty("--dy", (p * destSpeed[i % 3]).toFixed(2) + "%"); });
    };
    window.addEventListener("scroll", function () { if (!destBusy) { destBusy = true; requestAnimationFrame(destDrift); } }, { passive: true });
    destDrift();
  }
  d.querySelectorAll(".dest-index").forEach(function (box) {
    var pins = {};
    box.querySelectorAll(".isle-pin[data-slug]").forEach(function (p) { pins[p.getAttribute("data-slug")] = p; });
    box.querySelectorAll(".place-card[data-slug]").forEach(function (c) {
      var p = pins[c.getAttribute("data-slug")];
      if (!p) return;
      var on = function () { p.classList.add("on"); }, off = function () { p.classList.remove("on"); };
      c.addEventListener("mouseenter", on);
      c.addEventListener("mouseleave", off);
      c.addEventListener("focus", on);
      c.addEventListener("blur", off);
    });
  });

  // ---- /destinations/: the big island (build.py place_map). Pointing at the map lights up the nearest place
  // and the island turns yellow around it; a click or tap chooses it and shows its card beside the map (a sheet
  // from the bottom on phones). Clicking the place that's already chosen opens its page.
  d.querySelectorAll(".pmap").forEach(function (box) {
    var svg = box.querySelector("svg"), spot = box.querySelector(".pm-spot");
    if (!svg || !spot || !svg.getScreenCTM) return;
    var pins = [].slice.call(box.querySelectorAll(".pm-pin")), byPin = {}, cards = {}, names = {};
    pins.forEach(function (p) { byPin[p.getAttribute("data-slug")] = p; });
    box.querySelectorAll(".pm-place").forEach(function (c) { cards[c.getAttribute("data-slug")] = c; c.tabIndex = -1; });
    box.querySelectorAll(".pm-reg a").forEach(function (a) { names[a.getAttribute("data-slug")] = a; });
    var hot = null, chosen = null, calm = calmDest, phone = window.matchMedia("(max-width: 979px)");
    var slugOf = function (el) { return el.getAttribute("data-slug"); };

    // the yellow glow glides to the lit place and opens out, and closes when nothing is lit
    var now = { x: 0, y: 0, r: 0 }, aim = { x: 0, y: 0, r: 0 }, busy = false;
    var draw = function () {
      var k = calm ? 1 : .16;
      now.x += (aim.x - now.x) * k;
      now.y += (aim.y - now.y) * k;
      now.r += (aim.r - now.r) * (calm ? 1 : .12);
      spot.setAttribute("cx", now.x.toFixed(1));
      spot.setAttribute("cy", now.y.toFixed(1));
      spot.setAttribute("r", Math.max(0, now.r).toFixed(1));
      busy = Math.abs(aim.x - now.x) + Math.abs(aim.y - now.y) + Math.abs(aim.r - now.r) > .5;
      if (busy) requestAnimationFrame(draw);
    };
    var glow = function () {
      var pin = hot || chosen;
      if (pin) {
        var x = +pin.getAttribute("data-x"), y = +pin.getAttribute("data-y");
        if (now.r < 2) { now.x = x; now.y = y; }
        aim.x = x; aim.y = y; aim.r = 120;
      } else aim.r = 0;
      if (!busy) { busy = true; requestAnimationFrame(draw); }
    };
    var light = function (pin) {
      if (pin === hot) return;
      if (hot) { hot.classList.remove("hot"); if (names[slugOf(hot)]) names[slugOf(hot)].classList.remove("hot"); }
      hot = pin;
      if (hot) { hot.classList.add("hot"); if (names[slugOf(hot)]) names[slugOf(hot)].classList.add("hot"); }
      box.classList.toggle("has-hot", !!hot);
      glow();
    };
    // the place nearest the pointer (within a finger's or a pointer's reach); over a name, that name's place
    var nearest = function (e) {
      if (e.target.closest && e.target.closest("text")) return e.target.closest(".pm-pin");
      var m = svg.getScreenCTM();
      if (!m) return null;
      var p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()), best = null;
      var reach = (e.pointerType === "touch" || phone.matches ? 30 : 24) / m.a;
      pins.forEach(function (pin) {
        var dd = Math.hypot(p.x - pin.getAttribute("data-x"), p.y - pin.getAttribute("data-y"));
        if (dd < reach) { reach = dd; best = pin; }
      });
      return best;
    };

    var choose = function (slug, byKeys) {
      var pin = byPin[slug], card = cards[slug];
      if (!pin || !card) return;
      if (chosen) { chosen.classList.remove("chosen"); cards[slugOf(chosen)].classList.remove("on"); }
      // a place's card is a point on the path (another place chosen from it isn't a new one): Back closes it
      else path.open("place", function () { unchoose(); });
      chosen = pin;
      pin.classList.add("chosen");
      card.classList.remove("on");
      void card.offsetWidth;   // start the card's arrival again when it's the same place
      card.classList.add("on");
      card.scrollTop = 0;
      box.classList.add("chose");
      glow();
      if (byKeys) card.focus({ preventScroll: true });
      if (!phone.matches) {   // big screens: bring the card's top into view if the page is scrolled past it
        var top = card.getBoundingClientRect().top;
        if (top < 70) window.scrollBy({ top: top - 100, behavior: calm ? "auto" : "smooth" });
      } else requestAnimationFrame(function () {
        // keep the place in sight above the sheet
        var r = pin.querySelector(".pm-dot").getBoundingClientRect();
        var room = window.innerHeight - card.offsetHeight;
        if (r.top < 80 || r.bottom > room - 24) window.scrollBy({ top: r.top - Math.max(80, room * .45), behavior: calm ? "auto" : "smooth" });
      });
    };
    var unchoose = function () {
      if (!chosen) return;
      var pin = chosen;
      chosen.classList.remove("chosen");
      cards[slugOf(chosen)].classList.remove("on");
      chosen = null;
      box.classList.remove("chose");
      glow();
      return pin;
    };

    svg.addEventListener("pointermove", function (e) { if (e.pointerType === "mouse" || e.pointerType === "pen") light(nearest(e)); });
    svg.addEventListener("pointerleave", function () { light(null); });
    svg.addEventListener("click", function (e) {
      var keys = e.detail === 0, pin = keys ? e.target.closest(".pm-pin") : nearest(e);
      if (!pin) return;
      if (pin === chosen) {   // the chosen place again: open its page (on phones its sheet is already open)
        if (phone.matches) e.preventDefault();
        else if (!e.target.closest(".pm-pin")) path.go(pin.getAttribute("href"));
        return;
      }
      e.preventDefault();
      choose(slugOf(pin), keys);
    });
    pins.forEach(function (pin) {
      pin.addEventListener("focus", function () { if (pin.matches(":focus-visible")) light(pin); });   // the keyboard, not a tap
      pin.addEventListener("blur", function () { if (hot === pin) light(null); });
    });
    Object.keys(names).forEach(function (slug) {
      var a = names[slug];
      a.addEventListener("mouseenter", function () { light(byPin[slug]); });
      a.addEventListener("mouseleave", function () { light(null); });
      a.addEventListener("click", function (e) { e.preventDefault(); choose(slug, e.detail === 0); });
    });
    box.querySelectorAll(".pm-near button").forEach(function (b) {
      b.addEventListener("click", function (e) { choose(b.getAttribute("data-go"), e.detail === 0); });
      b.addEventListener("mouseenter", function () { light(byPin[b.getAttribute("data-go")]); });
      b.addEventListener("mouseleave", function () { light(null); });
    });
    box.querySelectorAll(".pm-back").forEach(function (b) {
      b.addEventListener("click", function () {
        var pin = unchoose();
        if (pin) path.close("place");
        if (pin && !phone.matches) pin.focus({ preventScroll: true });
      });
    });
    d.addEventListener("keydown", function (e) { if (e.key === "Escape" && chosen) { unchoose(); path.close("place"); } });
    // a phone's sheet closes once the map has scrolled away
    if ("IntersectionObserver" in window) new IntersectionObserver(function (list) {
      if (phone.matches && !list[0].isIntersecting) unchoose();
    }).observe(box.querySelector(".pm-map"));
  });

  // ---- header shadow
  var header = d.querySelector(".site-header");
  function onScroll() { if (header) header.classList.toggle("scrolled", window.scrollY > 10); }
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("pageshow", onScroll);   // also when the page reopens part-way down
  onScroll();

  // ---- the full-screen first screen (tour pages and every page that opens on a photo, build.py tour_hero and
  // screen_hero), in layers as you scroll: the photo drifts down at under half the page's speed and zooms in a
  // touch, the words in the middle float up a little slower than the page and fade, the facts along the bottom
  // fade sooner, and the photo dims. Only transforms and opacity change, so it stays smooth.
  var thBox = d.querySelector(".tour-hero"), thImg = thBox && thBox.querySelector(".th-bg img");
  if (thImg && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    var thIn = thBox.querySelector(".th-in"), thFoot = thBox.querySelector(".th-foot"), thDim = thBox.querySelector(".th-dim");
    var thBusy = false, thH = thBox.offsetHeight, thLast = -1;
    var thDrift = function () {
      thBusy = false;
      var y = Math.max(0, Math.min(window.scrollY, thH)), k = y / thH;
      if (y === thLast) return;
      thLast = y;
      thImg.style.setProperty("--py", (y * .42).toFixed(1) + "px");
      thImg.style.setProperty("--pz", (1 + k * .08).toFixed(4));
      if (thIn) {
        thIn.style.transform = y ? "translate3d(0," + (y * .24).toFixed(1) + "px,0)" : "";
        thIn.style.opacity = y ? Math.max(0, 1 - k * 1.6).toFixed(3) : "";
      }
      if (thFoot) thFoot.style.opacity = y ? Math.max(0, 1 - k * 2.4).toFixed(3) : "";
      if (thDim) thDim.style.opacity = (k * .6).toFixed(3);
    };
    var thAsk = function () { if (!thBusy) { thBusy = true; requestAnimationFrame(thDrift); } };
    window.addEventListener("scroll", thAsk, { passive: true });
    window.addEventListener("resize", function () { thH = thBox.offsetHeight; thLast = -1; thAsk(); });
    thDrift();
  }

  // ---- home slider
  var slider = d.querySelector(".slider");
  if (slider) {
    var slides = slider.querySelectorAll(".slide"), dots = slider.querySelectorAll(".dots button"), i = 0, timer;
    var still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var go = function (n) {
      slides[i].classList.remove("active"); if (dots[i]) dots[i].classList.remove("active");
      i = (n + slides.length) % slides.length;
      slides[i].classList.add("active"); if (dots[i]) dots[i].classList.add("active");
    };
    var start = function () {
      clearInterval(timer);
      if (!still && slides.length > 1) timer = setInterval(function () { go(i + 1); }, 6000);
    };
    dots.forEach(function (dot, n) { dot.addEventListener("click", function () { go(n); start(); }); });
    slider.addEventListener("mouseenter", function () { clearInterval(timer); });
    slider.addEventListener("mouseleave", start);
    start();
  }

  // ---- moving between pages: a pale circle grows out of the exact spot you clicked until it fills the screen,
  // carrying the name of what you clicked; the next page opens on that same colour and fades it away
  // (the small script at the top of every page puts the same screen up first: ARRIVE_SCRIPT in build.py)
  var calmMotion = function () { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; };
  var leaving = false;
  // kind "plain": the slower version for "Want it all?" (to the tour finder), with the sentence; kind "nav": every other page link.
  // blue: from the phone's white menu the circle is logo blue with white words, so it stands out against the paper
  var cover = function (href, x, y, word, lead, kind, blue) {
    leaving = true;
    try { sessionStorage.setItem("sbTrip", JSON.stringify({ kind: kind, blue: blue ? 1 : 0, word: word, lead: lead, t: Date.now() })); } catch (err) { /* opens without it */ }
    var o = d.createElement("div");
    o.className = "pt pt-out pt-" + kind + (blue ? " pt-blue" : "");
    o.setAttribute("aria-hidden", "true");
    // the circle: a soft-edged disc centred on the click, just big enough that its solid middle reaches the
    // farthest corner of the screen. It grows and fades in at once; both are things the browser animates
    // without redrawing, so it stays smooth even while the next page starts loading.
    var vw = window.innerWidth, vh = window.innerHeight;
    var far = Math.max(Math.hypot(x, y), Math.hypot(vw - x, y), Math.hypot(x, vh - y), Math.hypot(vw - x, vh - y));
    var rad = Math.ceil(far / 0.85), disc = d.createElement("i");
    disc.className = "pt-disc";
    disc.style.cssText = "width:" + rad * 2 + "px;height:" + rad * 2 + "px;left:" + Math.round(x - rad) + "px;top:" + Math.round(y - rad) + "px";
    o.appendChild(disc);
    var say = d.createElement("p"), small = d.createElement("small"), em = d.createElement("em");
    say.className = "pt-word";
    small.textContent = lead || "";
    em.textContent = word || "";
    say.appendChild(small);
    say.appendChild(em);
    o.appendChild(say);
    body.appendChild(o);
    void o.offsetWidth;   // start as a faint dot where you clicked, then grow
    o.classList.add("go");
    // move on once the circle has filled the screen and the words have settled (site.css .pt-disc, .pt-word)
    setTimeout(function () { path.go(href); }, kind === "nav" ? 800 : 1000);
  };
  // "Want it all?" (to the tour finder on /tours/): the circle carries the sentence "I want a trip full of everything you love."
  var openMix = function (e, link, leadText) {
    if (leaving || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button > 0 || calmMotion()) return;
    e.preventDefault();
    var b = link.getBoundingClientRect();
    cover(link.getAttribute("href"), b.left + b.width / 2, b.top + b.height / 2, "everything you love.", leadText, "plain");
  };
  // which links get the circle: pages of this site only - not other websites, WhatsApp, phone or e-mail links,
  // links opening in a new tab, downloads, or links to another spot on the same page
  var pageLink = function (a) {
    if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download") || a.hasAttribute("data-no-pt")) return null;
    var url;
    // (the attribute, not a.href: on a map pin, an SVG link, a.href is an object and became "[object SVGAnimatedString]")
    try { url = new URL(a.getAttribute("href"), location.href); } catch (err) { return null; }
    if (url.origin !== location.origin || !/^https?:$/.test(url.protocol)) return null;
    if (url.pathname === location.pathname && url.search === location.search) return null;
    if (/\.(pdf|jpe?g|png|webp|gif|zip|docx?|xlsx?)$/i.test(url.pathname)) return null;
    return url;
  };
  // every other page link (the wheel's photo and the mix circle above handle their own links first)
  d.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.button > 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || calmMotion()) return;
    var a = e.target.closest ? e.target.closest("a[href]") : null, url = pageLink(a);
    if (!url) return;
    e.preventDefault();
    if (leaving) return;
    var x = e.clientX, y = e.clientY;
    if (!x && !y) {   // opened with the keyboard: start from the middle of the link
      var b = a.getBoundingClientRect();
      x = b.left + b.width / 2;
      y = b.top + b.height / 2;
    }
    var say = nameOf(a);
    cover(url.href, x, y, say.word, say.lead, "nav", !!nav && nav.contains(a) && body.classList.contains("nav-open"));
  });
  // the words in the circle name where the link goes. A link can say it outright (data-pt, with an optional
  // small line above, data-pt-lead: "and 2 more" says "Tours that visit / Kandy"); a card or a menu row shows only
  // its title, not the number, tagline or length run into it ("01Our storyWho we are…"); otherwise the link's
  // own words, if they are short. Nothing rather than something odd.
  var NAME_IN = "h3, .ci-name, .tl-t, .mp-t, .pm-tt, .tile-all-t, :scope > span > strong";
  var nameOf = function (a) {
    var word = a.getAttribute("data-pt"), label;
    if (word == null) {
      try { label = a.querySelector(NAME_IN); } catch (err) { label = a.querySelector("h3, .ci-name, .tl-t, .mp-t"); }
      word = (label || a).textContent || "";
    }
    word = word.replace(/\s+/g, " ").trim();
    return { word: word.length > 40 ? "" : word, lead: word ? a.getAttribute("data-pt-lead") || "" : "" };
  };
  // start fetching a page as soon as the pointer rests on its link, so it is ready when the circle has grown
  var fetched = {};
  d.addEventListener("pointerover", function (e) {
    var url = pageLink(e.target.closest ? e.target.closest("a[href]") : null);
    if (!url || fetched[url.pathname]) return;
    fetched[url.pathname] = true;
    var l = d.createElement("link");
    l.rel = "prefetch";
    l.href = url.pathname;
    d.head.appendChild(l);
  }, { passive: true });
  // coming back with the browser's Back button: take the full-screen circle down again (and the phone menu,
  // which stayed up under the blue circle)
  window.addEventListener("pageshow", function (e) {
    if (!e.persisted) return;
    leaving = false;
    d.querySelectorAll(".pt-out").forEach(function (o) { o.remove(); });
    body.classList.remove("nav-open");
    if (toggle) toggle.setAttribute("aria-expanded", "false");
  });
  // the photo you clicked opens out from its place on the page (rect r) until it fills the screen, with the name
  // over it; the next page opens on that same picture and fades it away (ARRIVE_SCRIPT in build.py). Used by the
  // home page's wheel and by the lists of tour categories.
  var photoOut = function (href, r, src, word, lead) {
    leaving = true;
    var vw = window.innerWidth, vh = window.innerHeight;
    try {
      sessionStorage.setItem("sbTrip", JSON.stringify({ img: src, word: word, lead: lead || "", t: Date.now() }));
    } catch (err) { /* private mode: the next page simply opens without the picture */ }
    var o = d.createElement("div");
    o.className = "pt pt-out";
    o.setAttribute("aria-hidden", "true");
    o.style.setProperty("--from", "inset(" + Math.max(0, r.top) + "px " + Math.max(0, vw - r.right) + "px " +
      Math.max(0, vh - r.bottom) + "px " + Math.max(0, r.left) + "px)");
    var pic = new Image();
    pic.alt = "";
    pic.src = src;
    o.appendChild(pic);
    var shade = d.createElement("div");
    shade.className = "pt-shade";
    o.appendChild(shade);
    var say = d.createElement("p"), small = d.createElement("small"), em = d.createElement("em");
    say.className = "pt-word";
    small.textContent = lead || "";
    em.textContent = word || "";
    say.appendChild(small);
    say.appendChild(em);
    o.appendChild(say);
    body.appendChild(o);
    void o.offsetWidth;   // start from the photo's place on the page, then open out
    o.classList.add("go");
    setTimeout(function () { path.go(href); }, 820);
  };

  // ---- tour categories as an editorial index (build.py category_index: the top of /tours/ and "Other tour
  // categories" on each category page). Pointing at a row lights it up and changes the big photo beside the
  // list, with its line underneath; clicking one opens its photo out to fill the screen (photoOut). On phones
  // the rows are swipe cards with a progress line and "01 / 07" under them.
  d.querySelectorAll(".cat-index").forEach(function (ci) {
    var rows = [].slice.call(ci.querySelectorAll(".ci-row")), pics = [].slice.call(ci.querySelectorAll(".ci-frame img"));
    var frame = ci.querySelector(".ci-frame"), cap = ci.querySelector(".ci-cap"), cur = 0, capTimer = 0;
    var show = function (i) {
      if (i === cur || !rows[i]) return;
      rows[cur].classList.remove("on");
      if (pics[cur]) pics[cur].classList.remove("on");
      cur = i;
      rows[i].classList.add("on");
      if (pics[i]) pics[i].classList.add("on");
      if (!cap) return;
      clearTimeout(capTimer);
      cap.classList.add("swap");
      capTimer = setTimeout(function () { cap.textContent = rows[cur].getAttribute("data-line") || ""; cap.classList.remove("swap"); }, 250);
    };
    rows.forEach(function (row, i) {
      row.addEventListener("pointerenter", function (e) { if (e.pointerType !== "touch") show(i); });
      row.addEventListener("focus", function () { show(i); });
      row.addEventListener("click", function (e) {
        if (leaving || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button > 0 || calmMotion()) return;
        // the big photo beside the list on wide screens; on phones the row's own small one
        var wide = !!(frame && frame.offsetParent), img = wide ? pics[i] : row.querySelector(".ci-thumb");
        var src = img && (img.currentSrc || img.src);
        if (!src) return;   // the plain circle (every other page link) takes it instead
        e.preventDefault();
        show(i);
        var name = row.querySelector(".ci-name");
        photoOut(row.href, (wide ? frame : img).getBoundingClientRect(), src,
          name ? name.textContent.trim() : "", row.getAttribute("data-line"));
      });
    });
    var list = ci.querySelector(".ci-list"), bar = ci.querySelector(".ci-bar i"), count = ci.querySelector(".ci-count");
    if (list && bar && count && rows.length > 1) {
      var n = rows.length, busy = false, two = function (k) { return (k < 10 ? "0" : "") + k; };
      var track = function () {
        busy = false;
        var step = list.children[1].offsetLeft - list.children[0].offsetLeft || list.clientWidth;
        var k = list.scrollLeft >= list.scrollWidth - list.clientWidth - 2 ? n - 1 : Math.round(list.scrollLeft / step);
        k = Math.max(0, Math.min(n - 1, k));
        bar.style.width = ((k + 1) / n * 100).toFixed(2) + "%";
        count.textContent = two(k + 1) + " / " + two(n);
      };
      list.addEventListener("scroll", function () { if (!busy) { busy = true; requestAnimationFrame(track); } }, { passive: true });
    }
  });

  // ---- tour pages: the route map beside "The trip" (build.py tour_map) draws itself in once it's on screen:
  // the island fades up, the gold line runs from the start, and each place appears as the line reaches it
  if ("IntersectionObserver" in window && !calmMotion()) d.querySelectorAll(".tmap").forEach(function (map) {
    map.classList.add("pre");
    var seen = new IntersectionObserver(function (list) {
      if (list.some(function (e) { return e.isIntersecting; })) { map.classList.add("in"); seen.disconnect(); }
    }, { threshold: .3 });
    seen.observe(map);
  });
  // pointing at the map lights the island up in yellow around the pointer: a soft round mask over the yellow
  // copy of the island follows the pointer (gliding after it), opens out when it arrives and closes when it leaves
  d.querySelectorAll(".tmap").forEach(function (map) {
    var svg = map.querySelector("svg"), spot = map.querySelector(".tm-spot");
    if (!svg || !spot || !svg.getScreenCTM) return;
    var now = { x: 0, y: 0, r: 0 }, aim = { x: 0, y: 0, r: 0 }, busy = false, calm = calmMotion();
    var draw = function () {
      var k = calm ? 1 : .2;
      now.x += (aim.x - now.x) * k;
      now.y += (aim.y - now.y) * k;
      now.r += (aim.r - now.r) * (calm ? 1 : .12);
      spot.setAttribute("cx", now.x.toFixed(1));
      spot.setAttribute("cy", now.y.toFixed(1));
      spot.setAttribute("r", Math.max(0, now.r).toFixed(1));
      busy = Math.abs(aim.x - now.x) + Math.abs(aim.y - now.y) + Math.abs(aim.r - now.r) > .5;
      if (busy) requestAnimationFrame(draw);
    };
    var go = function () { if (!busy) { busy = true; requestAnimationFrame(draw); } };
    var follow = function (e) {
      var m = svg.getScreenCTM();
      if (!m) return;
      var p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
      if (now.r < 2) { now.x = p.x; now.y = p.y; }   // a new visit starts where the pointer is
      aim.x = p.x;
      aim.y = p.y;
      aim.r = 150;
      go();
    };
    svg.addEventListener("pointermove", follow);
    svg.addEventListener("pointerdown", follow);
    svg.addEventListener("pointerleave", function () { aim.r = 0; go(); });
  });

  // ---- "I want a trip full of ___" wheel (home page tour categories)
  d.querySelectorAll(".trip-wheel").forEach(function (sec) {
    var wheel = sec.querySelector(".tw-wheel");
    var words = [].slice.call(sec.querySelectorAll(".tw-word")), photos = [].slice.call(sec.querySelectorAll(".tw-photos img"));
    var line = sec.querySelector(".tw-line"), go = sec.querySelector(".tw-go"), goWord = go.querySelector("em");
    var lineText = line.querySelector("span") || line;
    // change a piece of text smoothly: fade the old words out, swap them, fade the new ones in
    // (if the wheel turns again mid-fade, the newest words win)
    // glide a button to its new width while its words change, instead of snapping (skipped where the
    // button is stretched to fill the row, as on phones)
    var fit = function (box, change) {
      if (!box || getComputedStyle(box).flexGrow !== "0") { change(); return; }
      var from = box.getBoundingClientRect().width;
      box.style.width = "";
      change();
      var to = box.getBoundingClientRect().width;
      box.style.width = from + "px";
      void box.offsetWidth;   // let the browser see the old width before moving to the new one
      box.style.width = to + "px";
    };
    var swap = function (el, text, box) {
      if (!el || (el.swapTo || el.textContent) === text) return;
      el.swapTo = text;
      clearTimeout(el.swapTimer);
      if (still || !el.textContent) { el.textContent = text; return; }
      el.classList.add("tw-swap");
      el.swapTimer = setTimeout(function () {
        fit(box, function () { el.textContent = el.swapTo; });
        el.classList.remove("tw-swap");
      }, 220);
    };
    var n = words.length, timer = null, touched = false, dragged = false, near = false;
    var still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var wide = window.matchMedia("(min-width: 980px)");   // big screens: the ring; smaller: the straight list
    // the site may live in a sub-folder (see build.py); photos waiting to load need the same start
    var css = d.querySelector('link[href*="css/site.css"]');
    var base = css ? css.getAttribute("href").split("/css/site.css")[0] : "";
    // where the wheel is: x counts words (0 = the first) and sits between two of them while the wheel moves.
    // The chosen word is the one nearest to x. "mode" is what is moving it: "drag" (a finger or the mouse
    // holds it), "wheel" (a mouse wheel or trackpad), "glide" (coming to rest on a word), or nothing.
    var x = 0, target = 0, mode = null, tau = 0.17, raf = 0, lastT = 0, shown = -1, commitTimer = null;
    var mod = function (k) { return ((k % n) + n) % n; };
    var cur = function () { return mod(Math.round(x)); };
    var rel = function (k) { var r = mod(k - cur()); return r > n / 2 ? r - n : r; };
    var load = function (k) {
      var img = photos[mod(k)], src = img && img.getAttribute("data-src");
      if (src && !img.getAttribute("src")) {
        if (img.getAttribute("data-srcset")) img.srcset = img.getAttribute("data-srcset");
        img.src = (src.charAt(0) === "/" ? base : "") + src;
      }
    };
    // how far a finger has to travel to move the wheel by one word: the gap between two words on screen, so
    // the words stay under the finger (on the ring: the height of one step round it; in the list: one line)
    var step = function () {
      if (wide.matches) {
        var cs = getComputedStyle(wheel);
        return parseFloat(cs.getPropertyValue("--R")) * Math.sin(parseFloat(cs.getPropertyValue("--spread")) * Math.PI / 180) || 120;
      }
      return parseFloat(getComputedStyle(words[0]).fontSize) || 52;
    };
    // the photo, the line under the wheel and the yellow button follow the chosen word
    var commit = function () {
      clearTimeout(commitTimer);
      var c = cur();
      photos.forEach(function (img, k) { img.classList.toggle("on", k === c); });
      load(c);
      if (near) { load(c + 1); load(c - 1); }   // get the next photos ready once the wheel is close to the screen
      swap(lineText, words[c].getAttribute("data-line"));
      go.setAttribute("href", words[c].getAttribute("href"));
      swap(goWord, words[c].textContent, go);
    };
    // the line under the wheel takes one row for some trips and two for others. Keep its height at the tallest
    // one, so the wheel, the side hint and the buttons don't jump up and down as the words change (the whole
    // block sits in the middle of the screen, so any change in its height moved all of it)
    var sizeLine = function () {
      if (lineText === line) return;
      var keep = lineText.textContent, tall = 0;
      line.style.minHeight = "";
      words.forEach(function (w) {
        lineText.textContent = w.getAttribute("data-line") || "";
        tall = Math.max(tall, line.offsetHeight);
      });
      lineText.textContent = keep;
      line.style.minHeight = tall ? tall + "px" : "";
    };
    sizeLine();
    if (d.fonts && d.fonts.ready) d.fonts.ready.then(sizeLine);
    var sizeTimer = null;
    window.addEventListener("resize", function () { clearTimeout(sizeTimer); sizeTimer = setTimeout(sizeLine, 150); });
    // place every word for the wheel's position x: --k is its place on the ring (or in the list on phones), in
    // between whole numbers while it moves; it shrinks and fades the further it is from the chosen spot
    var draw = function () {
      var big = wide.matches;
      words.forEach(function (w, k) {
        var r = mod(k - x);
        if (r > n / 2) r -= n;
        var a = Math.abs(r), s, o;
        if (big) {
          s = a < 1 ? 1 - 0.22 * a : Math.max(0.62, 0.78 - 0.16 * (a - 1));
          o = a < 1 ? 1 - 0.5 * a : a < 2 ? 0.5 - 0.3 * (a - 1) : Math.max(0, 0.2 - 0.2 * (a - 2));
        } else {
          s = a < 1 ? 1 - 0.54 * a : 0.46;
          o = a < 1 ? 1 - 0.45 * a : Math.max(0, 0.55 - 0.55 * (a - 1));
        }
        w.style.setProperty("--k", Math.max(-3, Math.min(3, r)).toFixed(4));
        w.style.setProperty("--s", s.toFixed(4));    // the ring
        w.style.setProperty("--ms", s.toFixed(4));   // the list
        w.style.opacity = o.toFixed(3);
        w.style.visibility = o > 0.01 ? "visible" : "hidden";
      });
      var c = cur();
      if (c !== shown) {
        shown = c;
        words.forEach(function (w, k) { w.classList.toggle("on", k === c); });
        // the photo and the words below follow once the wheel stays on a word for a moment, so a fast
        // spin doesn't flash every photo past
        clearTimeout(commitTimer);
        commitTimer = setTimeout(commit, 160);
      }
    };
    // the wheel moves like a real one: it follows the finger while held; let go, it carries on at the speed it
    // was thrown and slows down evenly (the same drag as a phone's own scrolling), coming to rest exactly on
    // the word nearest to where it would have stopped. Each frame closes part of the gap to where it is going.
    var frame = function (now) {
      raf = 0;
      // (the easing below is exact for any frame length, so a slow phone that drops frames still keeps time)
      var dt = Math.max(0, Math.min(0.25, (now - lastT) / 1000));
      lastT = now;
      if (mode === "glide" || mode === "wheel") {
        x = still ? target : target + (x - target) * Math.exp(-dt / (mode === "wheel" ? 0.09 : tau));
        if (Math.abs(x - target) < 0.0005) {
          x = target;
          if (mode === "glide") { mode = null; draw(); commit(); return; }
        }
      }
      draw();
      if (mode) raf = requestAnimationFrame(frame);
    };
    var run = function () { if (!raf) { lastT = performance.now(); raf = requestAnimationFrame(frame); } };
    var glideTo = function (t, time) { target = t; tau = time; mode = "glide"; run(); };
    // one or more words on (the arrows, the keys, a tap on a word, and the slow turning by itself); pressed
    // again while it is still moving, it goes on from where it was heading
    var turn = function (s) { glideTo((mode === "glide" || mode === "wheel" ? Math.round(target) : Math.round(x)) + s, 0.17); };
    // thrown at speed v (words a second): where it would stop is x + v × 0.35 s; it rests on the word nearest
    // to that, and the glide starts at the same speed it was thrown
    var fling = function (v) {
      v = Math.max(-30, Math.min(30, v));
      var t = Math.round(x + v * 0.35), time = 0.14;
      if (Math.abs(v) > 0.4 && (t - x) * v > 0) time = Math.max(0.14, Math.min(0.6, (t - x) / v));
      glideTo(t, time);
    };
    var stop = function () { touched = true; clearInterval(timer); };
    var play = function () {
      clearInterval(timer);
      if (!still && !touched) timer = setInterval(function () { turn(1); }, 3800);
    };
    // clicking through to a tour: the wheel's photo opens out to fill the screen with the chosen word, then
    // the tour page opens on that same picture and fades it away (see "arriving from the home page" above)
    var leave = function (e, href) {
      if (still || leaving || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button > 0) return;
      var img = photos[cur()], src = img && (img.currentSrc || img.src);
      if (!src || !href) return;
      e.preventDefault();
      var lead = sec.querySelector(".tw-lead");
      photoOut(href, sec.querySelector(".tw-photos").getBoundingClientRect(), src, words[cur()].textContent,
        lead ? lead.textContent : "");
    };
    // coming back with the browser's Back button: take the full-screen picture down again
    window.addEventListener("pageshow", function (e) {
      if (e.persisted) d.querySelectorAll(".pt-out").forEach(function (o) { o.remove(); });
    });
    go.addEventListener("click", function (e) { commit(); leave(e, go.getAttribute("href")); });
    // "Want it all?": opens the tour finder on /tours/ with the pale growing circle (openMix, above). The word
    // showing on the wheel goes along (?love=beaches), so the finder starts with it picked.
    var mixLink = sec.querySelector(".tw-mix");
    if (mixLink) mixLink.addEventListener("click", function (e) {
      commit();
      var lead = sec.querySelector(".tw-lead"), now = sec.querySelector(".tw-go em");
      var word = now ? (now.swapTo || now.textContent).trim() : "";
      if (word) {
        mixLink.setAttribute("href", mixLink.getAttribute("href").split(/[?#]/)[0] + "?love=" +
          encodeURIComponent(word.toLowerCase()) + "#find");
      }
      openMix(e, mixLink, lead ? lead.textContent : "");
    });
    words.forEach(function (w, k) {
      w.tabIndex = -1;
      w.addEventListener("click", function (e) {
        var r = rel(k);
        if (dragged || r !== 0) { e.preventDefault(); }
        if (!dragged && r !== 0) { stop(); turn(r); }
        else if (!dragged) { commit(); leave(e, w.getAttribute("href")); }   // the chosen word itself opens its tours
      });
    });
    sec.querySelector(".tw-prev").addEventListener("click", function () { stop(); turn(-1); });
    sec.querySelector(".tw-next").addEventListener("click", function () { stop(); turn(1); });
    wheel.addEventListener("keydown", function (e) {
      var k = e.key;
      if (k === "ArrowUp" || k === "ArrowLeft") { e.preventDefault(); stop(); turn(-1); }
      else if (k === "ArrowDown" || k === "ArrowRight") { e.preventDefault(); stop(); turn(1); }
      else if (k === "Enter") { go.click(); }
    });
    // the wheel only listens once its whole section is on screen ("ready"); until then scrolling or swiping
    // over it moves the page as normal. While ready, the smooth-scroll library is told to keep out of the
    // wheel's area, and touch screens stop treating a swipe there as a page scroll. On phones it also waits
    // until the page has stopped moving, so a swipe that is still scrolling the page down never gets caught.
    var turnBox = sec.querySelector(".tw-turn"), hdr = d.querySelector(".site-header"), ready = false, pageMoved = 0, restTimer = null;
    // the side hint says "Click to change"; while the mouse is over the part that scrolling turns (the wheel and
    // its arrows) and scrolling there really does turn it, it says "Scroll to rotate" instead. (Leaving waits a
    // moment, so crossing the small gap between the wheel and the arrows doesn't flicker it.)
    var overTimer = null;
    var hint = function () {
      sec.classList.toggle("tw-over", ready && (wheel.matches(":hover") || turnBox.matches(":hover")));
    };
    [wheel, turnBox].forEach(function (el) {
      el.addEventListener("mouseenter", function () { clearTimeout(overTimer); hint(); });
      el.addEventListener("mouseleave", function () { clearTimeout(overTimer); overTimer = setTimeout(hint, 160); });
    });
    var check = function () {
      var r = sec.getBoundingClientRect(), h = hdr ? hdr.getBoundingClientRect().bottom : 0, vh = window.innerHeight;
      var seen = Math.min(r.bottom, vh) - Math.max(r.top, Math.max(h, 0));
      var now = seen >= Math.min(r.height, vh - Math.max(h, 0)) * 0.95;   // (all but a sliver of it)
      if (sec.closest(".pin-stack") && !sec.classList.contains("pin-done")) now = false;   // still playing its scroll effect
      if (!wide.matches && Date.now() - pageMoved < 200) now = false;
      if (now === ready) return;
      ready = now;
      sec.classList.toggle("tw-ready", ready);
      hint();
      [wheel, turnBox].forEach(function (el) { if (ready) el.setAttribute("data-lenis-prevent", ""); else el.removeAttribute("data-lenis-prevent"); });
    };
    window.addEventListener("scroll", function () {
      if (!wide.matches) { pageMoved = Date.now(); clearTimeout(restTimer); restTimer = setTimeout(check, 220); }
      check();
    }, { passive: true });
    window.addEventListener("resize", function () { check(); draw(); });
    check();
    // a mouse wheel or trackpad over the wheel (or its arrows) turns it instead of the page.
    // - A mouse wheel: each notch is exactly one word. (Browsers report a notch as 100px on one screen, 125 or
    //   150 on a zoomed one, 4 on a Mac, so count the notches themselves: the old wheelDelta comes in 120s per
    //   notch, and Firefox may count 3 lines.)
    // - A trackpad: the words follow the fingers (100px = one word), so a fast flick spins through several.
    //   When the fingers stop it settles on a whole word, but only moves on once the words have gone at least
    //   a third of the way to the next one: a small slip of the fingers springs back to the same word instead
    //   of suddenly changing the trip and its photo.
    // (a pinch on a trackpad arrives as a wheel event with Ctrl held: that is zooming the page, so it is left alone)
    // (a Mac trackpad's wheelDelta is 3 × its pixels, so it can land on 120 by chance: that isn't a notch. And once
    // a scroll has shown itself to be a trackpad's, its later steps count as pixels too, so the words never jump.)
    var wheelTimer = null, wheelFrom = 0, wheelPx = 100, smooth = false;
    var notches = function (e) {
      if (e.deltaMode === 1) return Math.max(1, Math.round(Math.abs(e.deltaY) / 3));
      if (e.deltaMode === 2) return 1;
      var w = Math.abs(e.wheelDeltaY || 0);
      if (!w || w % 120 || e.wheelDeltaY === -3 * e.deltaY) return 0;
      return w / 120;
    };
    var onWheel = function (e) {
      check();
      if (!ready || e.ctrlKey) return;
      e.preventDefault();
      if (!e.deltaY) return;
      stop();
      if (mode !== "wheel") {
        wheelFrom = mode === "glide" ? target : Math.round(x);
        if (mode !== "glide") target = x;
        mode = "wheel";
        smooth = false;
        run();
      }
      var k = smooth ? 0 : notches(e), dir = e.deltaY > 0 ? 1 : -1;
      if (k) target = Math.round(target) + dir * k;
      else { smooth = true; target += e.deltaY / wheelPx; }
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(function () {
        if (mode !== "wheel") return;
        var dist = target - wheelFrom, words = Math.floor(Math.abs(dist) + 0.65);
        glideTo(wheelFrom + (dist < 0 ? -words : words), 0.16);
      }, 140);
    };
    [wheel, turnBox].forEach(function (el) { el.addEventListener("wheel", onWheel, { passive: false }); });
    // swipe or drag up and down to turn it (only once the section is fully on screen). The words follow the
    // finger; the speed of the last tenth of a second before letting go is how hard it was thrown.
    var held = null;
    wheel.addEventListener("dragstart", function (e) { e.preventDefault(); });
    wheel.addEventListener("pointerdown", function (e) {
      check();
      if (!ready || e.button > 0) return;
      // catching it while it spins stops it where it is, and that touch doesn't count as a tap on a word
      var spinning = mode === "glide" && Math.abs(target - x) > 0.3;
      held = { id: e.pointerId, y: e.clientY, from: x, px: step(), moved: spinning, track: [[performance.now(), x]] };
      dragged = spinning;
      stop();
      clearTimeout(wheelTimer);
      mode = "drag";
      run();
    });
    var letGo = function (e) {
      if (!held || e.pointerId !== held.id) return;
      var h = held, now = performance.now(), v = 0, a = h.track[0], b = h.track[h.track.length - 1];
      held = null;
      // a finger that stopped before letting go throws nothing
      if (h.moved && now - b[0] < 80 && b[0] - a[0] > 10) v = (b[1] - a[1]) / ((b[0] - a[0]) / 1000);
      fling(v);
      setTimeout(function () { dragged = false; }, 0);
    };
    window.addEventListener("pointermove", function (e) {
      if (!held || e.pointerId !== held.id) return;
      if (e.pointerType === "mouse" && !e.buttons) { letGo(e); return; }   // let go outside the window
      var dy = e.clientY - held.y;
      if (!held.moved && Math.abs(dy) < 6) return;   // not moved yet: still a tap
      held.moved = true;
      dragged = true;
      x = held.from - dy / held.px;
      var now = performance.now();
      held.track.push([now, x]);
      while (held.track.length > 2 && now - held.track[0][0] > 100) held.track.shift();
    });
    window.addEventListener("pointerup", letGo);
    window.addEventListener("pointercancel", letGo);
    // turns by itself while on screen, until someone touches it
    sec.addEventListener("mouseenter", function () { clearInterval(timer); });
    sec.addEventListener("mouseleave", play);
    sec.addEventListener("focusin", function () { clearInterval(timer); });
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (es) {
        es.forEach(function (en) {
          if (en.isIntersecting && !near) { near = true; load(cur() + 1); load(cur() - 1); }
          if (en.intersectionRatio >= 0.5) play(); else clearInterval(timer);
        });
      }, { threshold: [0, 0.5] }).observe(sec);
    } else { near = true; }
    sec.classList.add("tw-js");   // the script places the words from here on (no CSS transitions on them)
    draw();
    commit();
  });

  // ---- the when-slider: the year in 36 thirds of a month, a light blue handle, a label over it ("Late December")
  // and a small mark for each third, a taller one where each month starts. Dragging it gives a light step at each
  // third and a fuller one at each new month, only ever while it is being moved, and none of it asks permission:
  // - phones and tablets (a finger is the main pointer): a buzz, and no sound. Android buzzes through the browser's
  //   vibration. An iPhone can't be buzzed by a web page, but Safari (iOS 18 on) gives a light tap when an on/off
  //   switch is flipped, so the slider flips a hidden one. Where neither works (older iPhones, iPads): silent.
  // - computers (a mouse or trackpad, touch-screen laptops too): a soft click, made in the browser (no sound file).
  // Used on /tours/ (the sentence's "when?" and the planner's "When"), in the trip letter and on the tour category
  // pages. Its value is month * 3 + third; months: the twelve month names; onSet(v) when it is let go, onMove(v)
  // (if given) at each step while it moves.
  var snd = { ac: null, sw: null }, finger = window.matchMedia("(pointer: coarse)");
  var buzz = function (strong) {
    if (navigator.vibrate) {
      try { navigator.vibrate(strong ? 28 : 12); } catch (err) { /* none */ }
      return;
    }
    try {
      if (!snd.sw) {
        snd.sw = d.createElement("label");
        snd.sw.setAttribute("aria-hidden", "true");
        snd.sw.style.display = "none";
        snd.sw.innerHTML = '<input type="checkbox" switch tabindex="-1">';
        // its clicks stop here, so nothing else on the page takes them for a click of the visitor's
        snd.sw.addEventListener("click", function (e) { e.stopPropagation(); });
        body.appendChild(snd.sw);
      }
      snd.sw.click();
    } catch (err) { /* no tap */ }
  };
  var tick = function (strong) {
    if (finger.matches) {
      buzz(strong);
      return;
    }
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        snd.ac = snd.ac || new AC();
        var ac = snd.ac, t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
        o.type = "sine";
        o.frequency.setValueAtTime(strong ? 640 : 1180, t);
        g.gain.setValueAtTime(strong ? .07 : .035, t);
        g.gain.exponentialRampToValueAtTime(.0001, t + (strong ? .07 : .035));
        o.connect(g);
        g.connect(ac.destination);
        o.start(t);
        o.stop(t + .08);
      }
    } catch (err) { /* no sound */ }
  };
  // today, as a third of its month: where the handle waits before anything is picked
  var sliderNow = function () { var t = new Date(); return t.getMonth() * 3 + (t.getDate() <= 10 ? 0 : t.getDate() <= 20 ? 1 : 2); };
  var whenSlider = function (host, months, onSet, onMove) {
    var partName = function (v) { return ["Early", "Mid", "Late"][v % 3] + " " + months[Math.floor(v / 3)]; };
    var marks = "", names = "";
    for (var i = 0; i < 36; i++) marks += '<i class="sl-tk' + (i % 3 ? "" : " m") + '" style="left:' + ((i + .5) / 36 * 100).toFixed(3) + '%"></i>';
    months.forEach(function (m) { names += "<span>" + m.slice(0, 3) + "</span>"; });
    host.innerHTML = '<div class="sl-track"><div class="sl-rail"></div>' + marks + '<div class="sl-tip"></div><div class="sl-th"></div>' +
      '<input type="range" class="sl-in" min="0" max="35" step="1" aria-label="When you’re travelling"></div>' +
      '<div class="sl-ms" aria-hidden="true">' + names + "</div>";
    var input = host.querySelector(".sl-in"), th = host.querySelector(".sl-th"), tip = host.querySelector(".sl-tip");
    var track = host.querySelector(".sl-track"), last = null;
    var show = function (v, label) {
      var p = (v + .5) / 36;
      th.style.left = (p * 100).toFixed(3) + "%";
      tip.textContent = label || partName(v);
      // the label stays inside the slider at either end, but its pointer still sits right over the handle: near an
      // end it slides along the label towards that side, and the label's bottom corner there tightens, so the
      // pointer grows out of the corner like a speech bubble's
      var W = track.offsetWidth, w = tip.offsetWidth, x = p * W;
      if (W && w) {
        var c = Math.max(w / 2, Math.min(W - w / 2, x)), ax = Math.max(9, Math.min(w - 9, x - c + w / 2));
        var corner = function (d) { return Math.max(4, Math.min(14, d - 9)).toFixed(1) + "px"; };
        tip.style.left = c.toFixed(1) + "px";
        tip.style.setProperty("--ax", ax.toFixed(1) + "px");
        tip.style.borderBottomLeftRadius = corner(ax);
        tip.style.borderBottomRightRadius = corner(w - ax);
      } else {
        tip.style.left = (p * 100).toFixed(3) + "%";
        tip.style.removeProperty("--ax");
        tip.style.borderBottomLeftRadius = tip.style.borderBottomRightRadius = "";
      }
      input.setAttribute("aria-valuetext", partName(v));
    };
    input.addEventListener("input", function () {
      var v = +input.value;
      if (last !== null && v !== last) tick(Math.floor(v / 3) !== Math.floor(last / 3));
      last = v;
      host.classList.remove("none");
      show(v);
      if (onMove) onMove(v);
    });
    input.addEventListener("change", function () { onSet(+input.value); });
    var api = {
      tip: tip,
      // v: the value, or null for no answer yet (the handle waits at today, hollow, and asks to be moved)
      set: function (v) {
        var none = v === null || v === undefined;
        host.classList.toggle("none", none);
        if (none) v = sliderNow();
        input.value = v;
        last = v;
        show(v, none ? "Drag to your dates" : "");
      },
      wait: function (on) { host.classList.toggle("wait", on); },
      redraw: function () { show(+input.value, host.classList.contains("none") ? "Drag to your dates" : ""); }
    };
    return api;
  };

  // ---- a date card: on computers our own calendar in the site's style instead of the browser's grey one (phones
  // keep theirs: the iPhone and Android wheels suit a thumb). The trip letter's arrival date and the tour pages'
  // "When do you land?" use it. The date box stays a real date field (its value, a date typed in); the page opens
  // the card on a click, Enter, Space or Alt+Down. Picking a day sets the field and sends it a "change". The month
  // in the serif, today ringed, the picked day filled, past days faded, Clear and Today at the foot.
  // opts: host (where the card goes; else the page), months (the twelve names), label (said by screen readers),
  // tint(id) (true for a day to tint softly: the letter's third of a month, a tour page's stay) and start() (the
  // day it opens on while the field is empty; "" for today).
  var dateCard = function (opts) {
    var pad2 = function (n) { return ("0" + n).slice(-2); };
    var iso = function (t) { return t.getFullYear() + "-" + pad2(t.getMonth() + 1) + "-" + pad2(t.getDate()); };
    var today = new Date(), todayIso = iso(today), M = opts.months;
    var cal = null, calIn = null, calY = 0, calM = 0, calAt = "";
    var DAYN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    var WK1 = 1;   // the week starts on the visitor's own first day: Monday, or Sunday in the US and others
    try {
      var wkLoc = new Intl.Locale(navigator.language || "en-GB"), wkInfo = wkLoc.getWeekInfo ? wkLoc.getWeekInfo() : wkLoc.weekInfo;
      if (wkInfo && wkInfo.firstDay) WK1 = wkInfo.firstDay % 7;
    } catch (err) { /* Monday */ }
    var dayOf = function (id) { var p = id.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); };
    var calBuild = function () {
      var arrow = function (k, say, path) {
        return '<button type="button" class="lt-cal-n" data-m="' + k + '" aria-label="' + say + '"><svg viewBox="0 0 24 24" aria-hidden="true">' +
          '<path d="' + path + '"/></svg></button>';
      };
      var heads = "";
      for (var i = 0; i < 7; i++) { var n = DAYN[(WK1 + i) % 7]; heads += '<th scope="col" aria-label="' + n + '">' + n.charAt(0) + "</th>"; }
      cal = d.createElement("div");
      cal.className = "lt-cal" + (opts.host ? "" : " own");
      cal.setAttribute("role", "dialog");
      cal.setAttribute("aria-modal", "true");
      cal.setAttribute("aria-label", opts.label || "Choose a date");
      cal.innerHTML = '<div class="lt-cal-h">' + arrow(-1, "Previous month", "M14.5 6l-6 6 6 6") + '<p class="lt-cal-m" aria-live="polite"></p>' +
        arrow(1, "Next month", "M9.5 6l6 6-6 6") + "</div>" +
        '<table class="lt-cal-g"><thead><tr>' + heads + "</tr></thead><tbody></tbody></table>" +
        '<div class="lt-cal-f"><button type="button" class="lt-cal-x">Clear</button><button type="button" class="lt-cal-t">Today</button></div>';
      (opts.host || d.body).appendChild(cal);
      cal.addEventListener("mousedown", function (e) { if (!e.target.closest("button")) e.preventDefault(); });   // (focus stays put)
      cal.addEventListener("click", function (e) {
        var b = e.target.closest("button");
        if (!b || b.disabled) return;
        if (b.classList.contains("lt-cal-d")) calPick(b.getAttribute("data-d"));
        else if (b.classList.contains("lt-cal-x")) calPick("");
        else if (b.classList.contains("lt-cal-t")) calPick(todayIso);
        else {   // a month back or on: the same day of the month, or the nearest one there is (and never before today)
          var k = +b.getAttribute("data-m"), was = dayOf(calAt).getDate(), y = calY, m = calM + k;
          var to = new Date(y, m, Math.min(was, new Date(y, m + 1, 0).getDate()));
          calGo(iso(to) < todayIso ? todayIso : iso(to), false);
          if (b.disabled) cal.querySelector(".lt-cal-n[data-m='1']").focus();
        }
      });
      cal.addEventListener("keydown", function (e) {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); calShut(true); return; }   // (not the letter)
        if (e.key === "Tab") {   // round and round inside the card
          var f = [].slice.call(cal.querySelectorAll("button")).filter(function (x) { return !x.disabled && x.tabIndex >= 0; });
          var i = f.indexOf(d.activeElement);
          if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
          return;
        }
        var b = e.target.closest(".lt-cal-d");
        if (!b) return;
        var t = dayOf(b.getAttribute("data-d")), step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
        var col = (t.getDay() - WK1 + 7) % 7;
        if (step) t.setDate(t.getDate() + step);
        else if (e.key === "Home") t.setDate(t.getDate() - col);
        else if (e.key === "End") t.setDate(t.getDate() + 6 - col);
        else if (e.key === "PageUp" || e.key === "PageDown") {   // a month (with Shift a year) back or on
          var k = (e.key === "PageUp" ? -1 : 1) * (e.shiftKey ? 12 : 1), was = t.getDate();
          t = new Date(t.getFullYear(), t.getMonth() + k, 1);
          t.setDate(Math.min(was, new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate()));
        } else return;
        e.preventDefault();
        calGo(iso(t) < todayIso ? todayIso : iso(t), true);
      });
    };
    // the month on show, its days in six rows (so the card keeps one height), the day with the focus
    var calDraw = function () {
      var first = new Date(calY, calM, 1), n = new Date(calY, calM + 1, 0).getDate(), lead = (first.getDay() - WK1 + 7) % 7;
      var picked = calIn ? calIn.value : "", html = "";
      cal.querySelector(".lt-cal-m").textContent = M[calM] + " " + calY;
      cal.querySelector(".lt-cal-n[data-m='-1']").disabled = calY * 12 + calM <= today.getFullYear() * 12 + today.getMonth();
      for (var c = 0; c < 42; c++) {
        if (c % 7 === 0) html += (c ? "</tr>" : "") + "<tr>";
        var dd = c - lead + 1;
        if (dd < 1 || dd > n) { html += "<td></td>"; continue; }
        var id = iso(new Date(calY, calM, dd));
        html += '<td><button type="button" class="lt-cal-d' + (id === todayIso ? " now" : "") + (opts.tint && opts.tint(id) ? " in" : "") +
          '" data-d="' + id + '" tabindex="' + (id === calAt ? "0" : "-1") + '" aria-pressed="' + (id === picked) + '"' + (id < todayIso ? " disabled" : "") +
          ' aria-label="' + DAYN[new Date(calY, calM, dd).getDay()] + " " + dd + " " + M[calM] + " " + calY + (id === todayIso ? ", today" : "") + '">' + dd + "</button></td>";
      }
      cal.querySelector("tbody").innerHTML = html + "</tr>";
    };
    var calGo = function (id, focus) {   // the focus to a day, turning the month if it's in another
      var t = dayOf(id);
      calAt = id;
      calY = t.getFullYear();
      calM = t.getMonth();
      calDraw();
      var b = cal.querySelector(".lt-cal-d[data-d='" + id + "']");
      if (b && focus) b.focus({ preventScroll: true });
    };
    // under the date box, or above it when there is no room below; kept on the screen
    var calPlace = function () {
      var r = calIn.getBoundingClientRect(), w = cal.offsetWidth, h = cal.offsetHeight;
      var vw = d.documentElement.clientWidth, vh = window.innerHeight, below = vh - r.bottom - 20, above = r.top - 20;
      var up = below < h && above > below;
      cal.style.left = Math.max(16, Math.min(r.left, vw - w - 16)) + "px";
      cal.style.top = (up ? Math.max(12, r.top - 8 - h) : Math.max(12, Math.min(r.bottom + 8, vh - h - 12))) + "px";
      cal.classList.toggle("up", up);
    };
    var calOpen = function (input) {
      if (!cal) calBuild();
      calIn = input;
      // it opens on the date picked, else where start() says, else on today
      var at = input.value && input.value >= todayIso ? input.value : (opts.start && opts.start()) || "";
      calGo(at || todayIso, false);
      input.setAttribute("aria-haspopup", "dialog");
      input.setAttribute("aria-expanded", "true");
      cal.classList.add("on");
      calPlace();
      var b = cal.querySelector(".lt-cal-d[data-d='" + calAt + "']");
      if (b) b.focus({ preventScroll: true });
      d.addEventListener("pointerdown", calOut, true);
      window.addEventListener("scroll", calShut, true);
      window.addEventListener("resize", calShut);
    };
    // closed: by Esc or a pick (the focus back to the date box), a click outside it, a scroll or a resize
    var calShut = function (back) {
      if (!cal || !cal.classList.contains("on")) return;
      cal.classList.remove("on");
      d.removeEventListener("pointerdown", calOut, true);
      window.removeEventListener("scroll", calShut, true);
      window.removeEventListener("resize", calShut);
      if (!calIn) return;
      calIn.setAttribute("aria-expanded", "false");
      if (back === true && calIn.isConnected) calIn.focus({ preventScroll: true });
    };
    var calOut = function (e) {
      var box = calIn && (calIn.closest("label") || calIn);
      if (!cal.contains(e.target) && !(box && box.contains(e.target))) calShut(false);   // (the box itself: its click closes it)
    };
    var calPick = function (id) {
      if (calIn && calIn.isConnected) {
        calIn.value = id;
        calIn.dispatchEvent(new Event("change", { bubbles: true }));
      }
      calShut(true);
    };
    return {
      own: function () { return !finger.matches; },
      open: calOpen,
      shut: calShut,
      isOpenFor: function (input) { return !!cal && cal.classList.contains("on") && calIn === input; }
    };
  };

  // ---- weather: "When are you travelling?" on tour category pages, and the monsoon dial (best time to visit).
  // The facts come with the page (the #sb-weather JSON, written by build.py from best-time-to-visit.md and each
  // tour's best_months / mixed_months). The month a visitor picks is remembered for the rest of the visit
  // (-1 means "not sure yet"), so they are asked only once.
  var wx = null, wxEl = d.getElementById("sb-weather");
  try { wx = wxEl ? JSON.parse(wxEl.textContent) : null; } catch (err) { wx = null; }
  var getMonth = function () {
    try { var v = sessionStorage.getItem("sbMonth"); return v === null ? null : +v; } catch (err) { return null; }
  };
  var setMonth = function (m) { try { sessionStorage.setItem("sbMonth", String(m)); } catch (err) { /* not remembered */ } };
  // a month chosen on the dial is passed on to the year planner further down the same page
  var tellMonth = function (m) { try { d.dispatchEvent(new CustomEvent("sb-month", { detail: m })); } catch (err) { /* old browser */ } };
  var escHtml = function (s) {
    return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; });
  };
  // the regions sunny in month m, or with p (0 early, 1 mid, 2 late) in that part of it
  var sunniest = function (m, p) {
    return wx.regions.filter(function (r) { return (p >= 0 && r[3] ? r[3][m * 3 + p] : r[2][m]) === "G"; }).map(function (r) { return r[0]; });
  };

  // early, mid or late in the month kept above: kept with the tour finder's answers, so /tours/ and the trip letter
  // say "late May" too
  var getPart = function () {
    try { var t = JSON.parse(sessionStorage.getItem("sbTfS") || "null"); return t && t.part >= 0 && t.part <= 2 ? t.part : -1; } catch (err) { return -1; }
  };
  var setPart = function (p) {
    try {
      var t = JSON.parse(sessionStorage.getItem("sbTfS") || "null") || {};
      t.part = p;
      sessionStorage.setItem("sbTfS", JSON.stringify(t));
    } catch (err) { /* not kept */ }
  };
  var THIRD = ["Early", "Mid", "Late"];

  // "late May": month m, and with p (0-2) which part of it
  // ---- "your dates, your days": the day the traveller lands and how many days they stay, on the tour pages (above
  // the itinerary: build.py your_dates) and in the travel guide (after the monsoon dial: build.py guide_dates). The
  // dates are the trip letter's (sbLetter), so they follow the traveller round the site: set here they're written
  // into the letter, set in the letter they show here ("sb-dates" both ways). The weather is the usual weather from
  // the rain records, as on the monsoon dial: "usually", never a forecast.
  var ydHelp = function (M) {
    var WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    var pad2 = function (n) { return ("0" + n).slice(-2); };
    var iso = function (t) { return t.getFullYear() + "-" + pad2(t.getMonth() + 1) + "-" + pad2(t.getDate()); };
    var dayOf = function (id) { var p = id.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); };
    var plus = function (id, n) { var t = dayOf(id); t.setDate(t.getDate() + n); return iso(t); };
    var mon = function (t) { return M[t.getMonth()].slice(0, 3); };
    return {
      WD: WD, WX: { G: "Usually sunny", M: "Sun and showers", R: "Rainy season" }, M: M,
      iso: iso, todayIso: iso(new Date()), dayOf: dayOf, plus: plus, mon: mon,
      // "Tue 13 Jan" (with the year: "Tue 13 Jan 2027"); a stretch: "Wed 15 – Sun 19 Jan", "Fri 30 Jan – Tue 3 Feb"
      short: function (id, year) { var t = dayOf(id); return WD[t.getDay()] + " " + t.getDate() + " " + mon(t) + (year ? " " + t.getFullYear() : ""); },
      span: function (a, b) {
        if (a === b) return this.short(a);
        var x = dayOf(a), y = dayOf(b);
        return WD[x.getDay()] + " " + x.getDate() + (x.getMonth() === y.getMonth() ? "" : " " + mon(x)) + " – " + this.short(b);
      },
      // a day as a third of its month (0-35), as the rain records count them
      third: function (id) { var t = dayOf(id), dd = t.getDate(); return t.getMonth() * 3 + (dd <= 10 ? 0 : dd <= 20 ? 1 : 2); },
      // a stretch of days as one: mostly sunny G, mostly rainy R, else M (build.py route_code)
      together: function (cs) {
        cs = cs.filter(Boolean);
        if (!cs.length) return "";
        var sc = cs.reduce(function (t, c) { return t + (c === "G" ? 2 : c === "M" ? 1 : 0); }, 0) / cs.length;
        return sc >= 1.5 ? "G" : sc >= 0.9 ? "M" : "R";
      },
      lenOf: function (n) { return n <= 1 ? 0 : n <= 6 ? 1 : n <= 8 ? 2 : n <= 13 ? 3 : 4; }   // (the tour finder's lengths)
    };
  };
  // the stay as a row of days, a circle a day; at(k, id) gives each one's colour (G, M, R, own, x), link and title.
  // With wd, the weekday above; with months, the month under the first day and each 1st. Past about two weeks on a
  // phone there's no room for every number: the days become small beads (always, with beads).
  var ydRow = function (el, h, date, n, at, o) {
    o = o || {};
    var W = el.clientWidth || 320, cw = Math.min(o.max || 40, W / n), nums = !o.beads && cw >= 24, html = "", lastM = -99;
    el.style.setProperty("--cw", cw.toFixed(2) + "px");
    el.classList.toggle("tight", !nums);
    for (var k = 1; k <= n; k++) {
      var id = h.plus(date, k - 1), t = h.dayOf(id), x = at(k, id), tag = x.href ? "a" : "span";
      var showM = o.months && (k === 1 || t.getDate() === 1) && (k - 1) * cw - lastM >= 34;
      if (showM) lastM = (k - 1) * cw;
      html += "<" + tag + ' class="dbd-c ' + x.c + '"' + (x.href ? ' href="' + x.href + '" tabindex="-1"' : "") + ' title="' + escHtml(x.title) + '">' +
        (nums && o.wd ? "<i>" + h.WD[t.getDay()].charAt(0) + "</i>" : "") + "<b>" + (nums ? t.getDate() : "") + "</b>" +
        (showM ? '<em class="' + (k > 1 ? "on" : "") + '">' + h.mon(t) + "</em>" : "") + "</" + tag + ">";
    }
    el.innerHTML = html;
  };
  // the card both share (build.py date_controls): the day they land (on computers our calendar card, dateCard, the
  // stay tinted; on phones the phone's own wheels) and the days they stay (− 7 days +, starting at the tour's own
  // length, or 10 in the guide); "You land … and fly home …"; then view(st, h, dated) draws the rest.
  var ydCard = function (box, data, view) {
    var q$ = function (sel) { return box.querySelector(sel); };
    var input = q$(".dbd-dt input"), said = q$(".dbd-dt-v"), lenOut = q$(".dbd-len-n"), hint = q$(".dbd-when-hint");
    var stay = q$(".dbd-stay"), sayEl = q$(".dbd-stay-say"), sendBtn = q$(".dbd-send");
    if (!input || !said || !lenOut || !stay || !sayEl) return;
    var MAXD = 30, h = ydHelp(data.months), D0 = data.len >= 1 && data.len <= MAXD ? data.len : 10;
    var st = { date: "", days: D0, set: false };
    try {
      var o0 = (JSON.parse(sessionStorage.getItem("sbLetter") || "null") || {}).s || {};
      if (typeof o0.date === "string" && /^\d{4}-\d\d-\d\d$/.test(o0.date) && o0.date >= h.todayIso) st.date = o0.date;
      if (o0.days >= 1 && o0.days <= MAXD && o0.days === Math.round(o0.days)) { st.days = o0.days; st.set = true; }
    } catch (err) { /* nothing kept */ }
    var write = function () {
      try {
        var all = JSON.parse(sessionStorage.getItem("sbLetter") || "null") || {}, o = all.s || {};
        o.date = st.date;
        if (st.set) o.days = st.days;
        if (st.date) {   // the month and its third go with it, as when the date is picked in the letter
          var v = h.third(st.date);
          o.month = Math.floor(v / 3);
          o.part = v % 3;
          setMonth(o.month);
          setPart(o.part);
        }
        all.s = o;
        sessionStorage.setItem("sbLetter", JSON.stringify(all));
      } catch (err) { /* not kept */ }
      try { d.dispatchEvent(new CustomEvent("sb-dates", { detail: { date: st.date, days: st.set ? st.days : 0, from: "days" } })); } catch (err) { /* old browser */ }
    };
    var draw = function () {
      var dated = !!st.date;
      input.min = h.todayIso;
      if (input.value !== st.date) input.value = st.date;
      said.textContent = dated ? h.short(st.date, true) : "When do you land?";
      box.classList.toggle("dated", dated);
      lenOut.textContent = st.days + (st.days === 1 ? " day" : " days");
      box.querySelectorAll(".dbd-pm").forEach(function (b) { b.disabled = +b.getAttribute("data-k") < 0 ? st.days <= 1 : st.days >= MAXD; });
      if (hint) hint.hidden = dated;
      stay.hidden = !dated;
      if (dated) {
        var last = h.plus(st.date, st.days - 1);
        sayEl.innerHTML = "You land <b>" + h.short(st.date, true) + "</b>" + (st.days > 1 ? " and fly home <b>" +
          h.short(last, h.dayOf(last).getFullYear() !== h.dayOf(st.date).getFullYear()) + "</b>" : "");
      }
      view(st, h, dated);
    };
    var card = dateCard({ months: data.months, label: "Choose the day you land",
      tint: function (id) { return !!st.date && id >= st.date && id <= h.plus(st.date, st.days - 1); } });
    input.addEventListener("mousedown", function (e) { if (card.own()) e.preventDefault(); });
    input.addEventListener("click", function (e) {
      if (!card.own()) return;
      e.preventDefault();
      if (card.isOpenFor(input)) card.shut(true);
      else card.open(input);
    });
    input.addEventListener("keydown", function (e) {
      if (card.own() && (e.key === "Enter" || e.key === " " || e.key === "F4" || (e.altKey && e.key === "ArrowDown"))) {
        e.preventDefault();
        card.open(input);
      }
    });
    input.addEventListener("change", function () {
      var v = input.value;
      st.date = /^\d{4}-\d\d-\d\d$/.test(v) && v >= h.todayIso ? v : "";
      write();
      draw();
    });
    // the days: one more or fewer, with the days slider's light click (a fuller one at each whole week)
    box.addEventListener("click", function (e) {
      var b = e.target.closest(".dbd-pm");
      if (!b || b.disabled) return;
      st.days = Math.max(1, Math.min(MAXD, st.days + +b.getAttribute("data-k")));
      st.set = true;
      tick(st.days % 7 === 0);
      write();
      draw();
    });
    // "Send us these dates": a button opens the letter on this page (its dates are in it already); a link (the
    // guide) goes to the letter on Contact, which reads them from the draft
    if (sendBtn && sendBtn.tagName === "BUTTON") sendBtn.addEventListener("click", function () {
      write();
      var heard = false;
      try { heard = !d.dispatchEvent(new CustomEvent("sb-letter", { cancelable: true })); } catch (err) { /* old browser */ }
      if (!heard) location.hash = "#enquire";   // (no letter on the page: its form)
    });
    // dates written into the letter show here too
    d.addEventListener("sb-dates", function (e) {
      var x = e.detail;
      if (!x || x.from !== "letter") return;
      st.date = x.date && x.date >= h.todayIso ? x.date : "";
      if (x.days >= 1 && x.days <= MAXD) { st.days = x.days; st.set = true; }
      draw();
    });
    // a new width (a phone turned, a window resized): the rows of days again
    if (window.ResizeObserver) {
      var lastW = 0;
      new ResizeObserver(function () {
        var w = stay.clientWidth;
        if (w && w !== lastW && st.date) { var first = !lastW; lastW = w; if (!first) draw(); }
      }).observe(stay);
    } else window.addEventListener("resize", function () { if (st.date) draw(); });
    box.hidden = false;
    draw();
  };

  // tour pages: every day of the itinerary shows its date, the usual weather where they sleep that night in that
  // part of the month, and what's on (the moments' months in tours.md, the Poya days and holidays in
  // special-days.txt). Above the days: the stay as a row of days in the weather's colours. A stay longer than the
  // tour shows its own days, to plan by hand; a shorter one fades the days after they fly home and points to the
  // tours that fit. "Send us these dates" opens the letter ("sb-letter").
  (function () {
    var box = d.querySelector(".dbd .dbd-when"), dbd = box && box.closest(".dbd"), dataEl = box && box.querySelector(".dbd-data");
    if (!box || !dbd || !dataEl) return;
    var data;
    try { data = JSON.parse(dataEl.textContent); } catch (err) { return; }
    var rowEl = box.querySelector(".dbd-stay-row"), wxEl = box.querySelector(".dbd-stay-wt"), fitEl = box.querySelector(".dbd-stay-fit");
    var fitA = box.querySelector(".dbd-fit"), daysEl = dbd.querySelector(".dbd-days");
    if (!rowEl || !wxEl || !fitEl || !fitA || !daysEl) return;
    var LEN = data.len, ICONS = data.icons || {}, SPECIAL = data.special || [];
    // the itinerary's days, each with its row: its day numbers, weather (36 letters) and notes (build.py day_info)
    var rows = [].slice.call(daysEl.querySelectorAll(".day")).map(function (el, i) {
      var x = data.days[i] || [i + 1, i + 1, "", []];
      return { el: el, a: x[0], b: x[1], wx: x[2] || "", notes: x[3] || [] };
    });
    if (!rows.length) return;
    var rowAt = function (k) { for (var i = 0; i < rows.length; i++) if (rows[i].a <= k && k <= rows[i].b) return rows[i]; return null; };
    // a child of el with class cls, made when missing (after the element "after", else at the end)
    var part = function (el, cls, tag, after) {
      var x = el.querySelector("." + cls);
      if (!x) {
        x = d.createElement(tag || "span");
        x.className = cls;
        el.insertBefore(x, after ? after.nextSibling : null);
      }
      return x;
    };
    var drop = function (el, sel) { el.querySelectorAll(sel).forEach(function (x) { x.parentNode.removeChild(x); }); };

    ydCard(box, data, function (st, h, dated) {
      var N = st.days;
      // what's on during days a to b of the stay: the moments' lines for their months, then the special days
      var notesFor = function (r, a, b) {
        var out = [], seen = {};
        for (var k = a; k <= b; k++) {
          var id = h.plus(st.date, k - 1), m = h.dayOf(id).getMonth();
          r.notes.forEach(function (n) {
            if (n[2].charAt(m) === "x" && !seen[n[1]]) { seen[n[1]] = 1; out.push([n[0], escHtml(n[1])]); }
          });
          SPECIAL.forEach(function (sp) {
            if (sp[0] !== id) return;
            out.push(["D", "<b>" + (a !== b ? h.short(id) + " · " : "") + escHtml(sp[1]) + "</b>" + (sp[2] ? " · " + escHtml(sp[2]) : "")]);
          });
        }
        return out;
      };
      // the days of the itinerary, dated (or, with no date, as they were)
      rows.forEach(function (r) {
        var meta = r.el.querySelector(".day-meta"), n = meta && meta.querySelector(".day-n"), head = r.el.querySelector(".day-head");
        var title = head && head.querySelector(".day-title");
        if (!meta || !n || !head || !title) return;
        if (!dated) { drop(r.el, ".day-date, .day-wx, .day-ons"); r.el.classList.remove("past"); return; }
        var gone = r.a > N, last = Math.min(r.b, Math.max(N, r.a));
        part(meta, "day-date", "span", n).textContent = h.span(h.plus(st.date, r.a - 1), h.plus(st.date, (gone ? r.b : last) - 1));
        r.el.classList.toggle("past", gone);
        var chip = part(meta, "day-wx");
        if (gone) {
          chip.className = "day-wx gone";
          chip.textContent = "After you fly home";
        } else {
          var cs = [];
          for (var k = r.a; k <= last; k++) if (r.wx) cs.push(r.wx.charAt(h.third(h.plus(st.date, k - 1))));
          var c = h.together(cs);
          chip.className = "day-wx " + (c || "none");
          chip.innerHTML = c ? (ICONS[c] || "") + "<span>" + h.WX[c] + "</span>" : "";
        }
        var notes = gone ? [] : notesFor(r, r.a, last);
        if (!notes.length) { drop(r.el, ".day-ons"); return; }
        part(head, "day-ons", "span", title).innerHTML = notes.map(function (x) {
          return '<span class="day-on ' + x[0] + '"><i aria-hidden="true"></i><span>' + x[1] + "</span></span>";
        }).join("");
      });
      // the days past the tour's own: theirs, planned by hand
      var free = daysEl.querySelector(".day-free");
      if (dated && N > LEN) {
        if (!free) {
          free = d.createElement("div");
          free.className = "day-free";
          free.id = "day-free";
          free.innerHTML = '<span class="day-stop" aria-hidden="true"></span><div class="day-head"><span class="day-meta">' +
            '<span class="day-n"></span><span class="day-date"></span></span><p class="day-title"></p><p class="day-free-t"></p></div>';
          daysEl.appendChild(free);
        }
        var more = N - LEN;
        free.querySelector(".day-n").textContent = more === 1 ? "Day " + N : "Days " + (LEN + 1) + "–" + N;
        free.querySelector(".day-date").textContent = h.span(h.plus(st.date, LEN), h.plus(st.date, N - 1));
        free.querySelector(".day-title").textContent = more === 1 ? "Your own day" : "Your own days";
        free.querySelector(".day-free-t").textContent = "The tour ends on day " + LEN + ", but you needn’t fly home then. Stay on by " +
          "the sea, add a place you’d love, or simply rest. We’ll plan " + (more === 1 ? "it" : "them") + " with you, by hand.";
      } else if (free) free.parentNode.removeChild(free);
      dbd.classList.toggle("dated", dated);
      if (!dated) return;

      // the stay, a circle a day; a day takes you to it
      ydRow(rowEl, h, st.date, N, function (k, id) {
        var r = rowAt(k), c = r && r.wx ? r.wx.charAt(h.third(id)) : "";
        return { c: r ? c || "x" : "own", href: "#" + (r ? r.el.id : "day-free"),
          title: "Day " + k + " · " + h.short(id) + (r && c ? " · " + h.WX[c] : r ? "" : " · your own day") };
      }, { wd: true, months: true });
      // the weather over the tour's days in the stay
      var n = 0, c = { G: 0, M: 0, R: 0 };
      for (var k = 1; k <= Math.min(N, LEN); k++) {
        var r = rowAt(k), x = r && r.wx ? r.wx.charAt(h.third(h.plus(st.date, k - 1))) : "";
        if (x) { c[x]++; n++; }
      }
      var bits = [], counted = [];
      if (c.G) { bits.push("usually sunny"); counted.push(c.G); }
      if (c.M) { bits.push("with sun and showers"); counted.push(c.M); }
      if (c.R) { bits.push("in the rainy season"); counted.push(c.R); }
      wxEl.textContent = !n ? "" : c.G === n ? (n === 1 ? "Usually sunny." : N > LEN ? "All " + n + " days of the tour usually sunny." : "Every day usually sunny.") :
        bits.map(function (b, i) { return counted[i] + (i ? " " : counted[i] === 1 ? " day " : " days ") + b; }).join(", ") + ".";
      // a stay that isn't the tour's length
      var sp = fitEl.querySelector("span");
      fitEl.hidden = N === LEN;
      fitA.hidden = N >= LEN;
      if (N > LEN) sp.textContent = "This tour takes " + LEN + " days, so you have " + (N - LEN) + (N - LEN === 1 ? " day" : " days") +
        " of your own. We’ll plan " + (N - LEN === 1 ? "it" : "them") + " with you, by hand.";
      else if (N < LEN) {
        sp.textContent = "This tour takes " + LEN + " days, and you have " + N + ". We can shorten it for you, or see";
        var v = h.third(st.date);
        fitA.textContent = N === 1 ? "our day trips" : "our tours for " + N + " days";
        fitA.search = "?len=" + h.lenOf(N) + "&month=" + (Math.floor(v / 3) + 1) + "&part=" + (v % 3 + 1);
        fitA.hash = "planner";
      }
    });
  })();

  // the travel guide (after the monsoon dial): for their dates, the four weather regions day by day (the sunniest
  // first: "your sunny side"), what's on (the page's lines for those months, the special days in the stay) and our
  // tours that suit them: those that fit the stay, the sunniest along their route on those very days first, a
  // little less for each day of the stay they leave over; at most three. Each tour's page shows the same dates.
  (function () {
    var box = d.querySelector(".yd-guide .dbd-when"), dataEl = box && box.querySelector(".dbd-data");
    if (!box || !dataEl) return;
    var data;
    try { data = JSON.parse(dataEl.textContent); } catch (err) { return; }
    var regsEl = box.querySelector(".yd-regs"), onEl = box.querySelector(".yd-on"), listEl = box.querySelector(".yd-tours ol");
    var noneEl = box.querySelector(".yd-none"), allA = box.querySelector(".yd-all");
    if (!regsEl || !onEl || !listEl || !noneEl || !allA) return;
    // the site may live in a sub-folder (build.py apply_base_path): the tours' addresses get the same start
    var base = allA.getAttribute("href").replace(/\/tours\/.*$/, "");
    var REG = data.regions || [], TOURS = data.tours || [], SPECIAL = data.special || [], EVENTS = data.events || [];
    var score = function (c) { return c === "G" ? 1 : c === "M" ? 0.5 : 0; };
    var dayIn = function (days, k) { for (var i = 0; i < days.length; i++) if (days[i][0] <= k && k <= days[i][1]) return days[i]; return null; };

    ydCard(box, data, function (st, h, dated) {
      if (!dated) return;
      var N = st.days, last = h.plus(st.date, N - 1);
      // the regions, sunniest first
      var regs = REG.map(function (r) {
        var cs = [], g = 0, wet = 0, sc = 0;
        for (var k = 1; k <= N; k++) {
          var c = r[2].charAt(h.third(h.plus(st.date, k - 1)));
          cs.push(c);
          sc += score(c);
          if (c === "G") g++;
          if (c === "R") wet++;
        }
        return { name: r[0], places: r[1], cs: cs, g: g, wet: wet, sc: sc };
      }).sort(function (a, b) { return b.sc - a.sc; });
      var best = regs.length ? regs[0].sc : 0;
      var sayReg = function (r) {
        return r.g === N ? (N === 1 ? "Usually sunny" : "Every day usually sunny") : r.g ? r.g + " of " + N + " days usually sunny" :
          r.wet * 2 > N ? "The rainy season" : "Sun and showers";
      };
      regsEl.innerHTML = regs.map(function (r) {
        var top = r.g && r.sc === best && regs[regs.length - 1].sc < best; // no tag when every region ties
        return '<div class="yd-reg' + (top ? " best" : "") + '"><p class="yd-reg-n"><b>' + escHtml(r.name) + "</b><span>" + escHtml(r.places) +
          "</span>" + (top ? "<em>Your sunny side</em>" : "") + '</p><div class="dbd-stay-row"></div><p class="yd-reg-s">' + sayReg(r) + "</p></div>";
      }).join("");
      [].forEach.call(regsEl.querySelectorAll(".dbd-stay-row"), function (el, i) {
        var r = regs[i];
        ydRow(el, h, st.date, N, function (k, id) {
          return { c: r.cs[k - 1] || "x", title: r.name + " · " + h.short(id) + (r.cs[k - 1] ? " · " + h.WX[r.cs[k - 1]] : "") };
        }, { wd: i === 0, months: i === 0, max: 34 });
      });

      // what's on: the page's lines for the months of the stay, then the special days in it
      var items = [], ms = [];
      for (var k = 1; k <= N; k++) { var m = h.dayOf(h.plus(st.date, k - 1)).getMonth(); if (ms.indexOf(m) < 0) ms.push(m); }
      ms.forEach(function (m) { if (EVENTS[m]) items.push(["G", "<b>In " + h.M[m] + "</b> · " + escHtml(EVENTS[m])]); });
      SPECIAL.forEach(function (sp) {
        if (sp[0] >= st.date && sp[0] <= last) items.push(["D", "<b>" + h.short(sp[0]) + " · " + escHtml(sp[1]) + "</b>" + (sp[2] ? " · " + escHtml(sp[2]) : "")]);
      });
      onEl.innerHTML = items.length ? '<p class="yd-k">What’s on</p>' + items.map(function (x) {
        return '<span class="day-on ' + x[0] + '"><i aria-hidden="true"></i><span>' + x[1] + "</span></span>";
      }).join("") : "";

      // our tours for these dates
      var fit = TOURS.filter(function (t) { return t[2] <= N; }).map(function (t) {
        var cs = [], sc = 0, n = 0, g = 0;
        for (var k = 1; k <= t[2]; k++) {
          var day = dayIn(t[3], k), c = day && day[2] ? day[2].charAt(h.third(h.plus(st.date, k - 1))) : "";
          cs.push(c);
          if (c) { n++; sc += score(c); if (c === "G") g++; }
        }
        return { t: t, cs: cs, g: g, n: n, rank: (n ? sc / n : 0) - 0.03 * (N - t[2]) };
      }).sort(function (a, b) { return b.rank - a.rank || a.t[0].localeCompare(b.t[0]); }).slice(0, 3);
      listEl.innerHTML = fit.map(function (x) {
        var L = x.t[2], own = N - L;
        return '<li><a href="' + escHtml(base + x.t[1]) + '"><span class="yd-t">' + escHtml(x.t[0]) + '</span><span class="yd-m">' + L + " days" +
          (own ? " + " + own + (own === 1 ? " day" : " days") + " of your own" : "") + (x.n ? " · " + x.g + " of " + x.n + " usually sunny" : "") +
          '</span><span class="dbd-stay-row"></span><i class="yd-go" aria-hidden="true">' + "→" + "</i></a></li>";
      }).join("");
      [].forEach.call(listEl.querySelectorAll(".dbd-stay-row"), function (el, i) {
        var x = fit[i];
        ydRow(el, h, st.date, N, function (k, id) {
          var c = k <= x.t[2] ? x.cs[k - 1] || "x" : "own";
          return { c: c, title: h.short(id) + (c === "own" ? " · your own day" : c !== "x" ? " · " + h.WX[c] : "") };
        }, { beads: true, max: 16 });
      });
      listEl.hidden = !fit.length;
      noneEl.hidden = !!fit.length;
      var v = h.third(st.date);
      allA.search = "?len=" + h.lenOf(N) + "&month=" + (Math.floor(v / 3) + 1) + "&part=" + (v % 3 + 1);
      allA.hash = "planner";
    });
  })();

  var whenOf = function (m, p) { return (p >= 0 ? THIRD[p].toLowerCase() + " " : "") + wx.months[m]; };
  // how a tour card does in month m (or with p, that part of it): the weather along its route (build.py tour_wx)
  var cardWx = function (c, m, p) {
    var s = c.getAttribute(p >= 0 ? "data-wx" : "data-wxm");
    return s ? s.charAt(p >= 0 ? m * 3 + p : m) : "";
  };

  // category pages: the when-slider (build.py month_bar) sorts the tours (sunniest route first) and tags each card
  var bar = d.querySelector(".month-bar"), grid = bar && d.querySelector(bar.getAttribute("data-grid"));
  if (bar && grid && wx) {
    var cards = [].slice.call(grid.children), anyMonth = bar.querySelector(".mb-any");
    var note = bar.querySelector(".mb-note"), noteDefault = note.textContent, mbSl = null;
    var nTours = +bar.getAttribute("data-n") || 0, mbG = (bar.getAttribute("data-g") || "").split(",").map(Number);
    var mbG3 = (bar.getAttribute("data-g3") || "").split(",").map(Number);
    var RANK = { G: 0, M: 1, R: 2 }, TAG = { G: "Great in ", M: "Mixed in ", R: "Off-season in " };
    // how many of these tours are at their best in month m (with p, that part of it), in words
    var bestLine = function (m, p) {
      var g = (p >= 0 ? mbG3[m * 3 + p] : mbG[m]) || 0;
      if (!nTours) return "Tours that suit " + whenOf(m, p) + " come first.";
      if (!g) return "None of these tours is at its best then, so the ones with mixed weather come first.";
      if (g === nTours) return nTours === 1 ? "This tour is at its best then." : "All " + nTours + " of these tours are at their best then.";
      return g + " of these " + nTours + " tours " + (g === 1 ? "is at its best then, and it comes" : "are at their best then, and they come") + " first.";
    };
    // m: the month (-1 any), in the part of it kept (getPart: early, mid, late, or -1 for the month as a whole); the
    // slider follows (to its middle third unless a part was kept), unless it moved itself
    var apply = function (m, fromSlider) {
      var p = m >= 0 ? getPart() : -1;
      if (anyMonth) anyMonth.setAttribute("aria-pressed", m < 0 ? "true" : "false");
      if (mbSl && !fromSlider) mbSl.set(m >= 0 ? m * 3 + (p >= 0 ? p : 1) : null);
      var order = cards.slice(), rank = function (c) { return RANK[cardWx(c, m, p) || "M"]; };
      if (m >= 0) order.sort(function (a, b) { return rank(a) - rank(b) || cards.indexOf(a) - cards.indexOf(b); });
      order.forEach(function (c) {
        grid.appendChild(c);
        var s = m >= 0 ? cardWx(c, m, p) : "", tag = c.querySelector(".season-chip"), img = c.querySelector(".card-img");
        if (!s || !img) {
          if (tag) tag.remove();
          c.classList.remove("is-off");
          return;
        }
        if (!tag) { tag = d.createElement("span"); img.appendChild(tag); }
        tag.className = "season-chip " + s;
        tag.textContent = TAG[s] + (p >= 0 ? THIRD[p].toLowerCase() + " " : "") + wx.months[m].slice(0, 3);
        c.classList.toggle("is-off", s === "R");
      });
      if (m < 0) { note.textContent = noteDefault; return; }
      var sun = sunniest(m, p), when = whenOf(m, p);
      note.textContent = (sun.length ? "Sunniest in " + when + ": " + sun.join(" and ") + "." : "In " + when + ", showers are likely almost everywhere.") +
        " " + bestLine(m, p);
    };
    var slHostBar = bar.querySelector(".mb-when .sl");
    if (slHostBar) {
      mbSl = whenSlider(slHostBar, wx.months, function (v) { setMonth(Math.floor(v / 3)); setPart(v % 3); apply(Math.floor(v / 3), true); });
      mbSl.set(null);
      window.addEventListener("resize", function () { mbSl.redraw(); });
    }
    if (anyMonth) anyMonth.addEventListener("click", function () { setMonth(-1); setPart(-1); apply(-1); });
    var known = getMonth();
    if (known !== null) apply(known);

    // the full-screen question, on the category's own photo: only for visitors who have just clicked here from
    // another page of this site (the home wheel, the tours page...) and haven't answered yet - never for someone
    // arriving straight from a search engine. When they come from the wheel, its photo fades straight into this.
    var ask = d.querySelector(".month-ask"), fromSite = false;
    try {
      var ref = d.referrer ? new URL(d.referrer) : null;
      fromSite = !!ref && ref.origin === location.origin && ref.pathname !== location.pathname;
    } catch (err) { fromSite = false; }
    if (ask) {
      var onKey = function (e) {
        if (e.key === "Escape") { setMonth(-1); closeAsk(); return; }
        if (e.key !== "Tab") return;   // keep the keyboard inside the question while it is open
        var f = [].slice.call(ask.querySelectorAll("input, button:not([hidden])")), i = f.indexOf(d.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
      };
      // (a point on the path while it is open: Back skips it like "Skip"; its own buttons step back off it)
      var closeAsk = function (byBack) {
        ask.classList.remove("show");
        d.documentElement.classList.remove("ma-open");
        d.removeEventListener("keydown", onKey);
        setTimeout(function () { ask.hidden = true; }, 600);
        if (!byBack) path.close("month");
      };
      // the month is the when-slider, in white over the photo. While it moves, the line under it says how many of
      // these tours are at their best then and where on the island is sunniest; once it has a month, "Show my
      // tours" sorts the tours for it and the question lifts away.
      var say = ask.querySelector(".ma-say"), goBtn = ask.querySelector(".ma-go"), nAsk = +ask.getAttribute("data-n") || 0;
      var gAsk = (ask.getAttribute("data-g3") || "").split(",").map(Number), askV = null;
      var sayFor = function (v) {
        var m = Math.floor(v / 3), g = gAsk[v] || 0, sun = sunniest(m, v % 3), dot = "<i>·</i>";
        var best = !nAsk ? "" : g === nAsk ? (nAsk === 1 ? "This tour is at its best" : "All " + nAsk + " tours at their best")
          : g ? g + " of " + nAsk + " tours at their best" : "None of these tours at its best";
        return "<b>" + escHtml(THIRD[v % 3] + " " + wx.months[m]) + "</b>" + (best ? dot + best : "") +
          (sun.length ? dot + "Sunniest: " + sun.map(escHtml).join(", ") : dot + "Showers almost everywhere");
      };
      var askMove = function (v) {
        askV = v;
        if (say) say.innerHTML = sayFor(v);
        if (goBtn) goBtn.hidden = false;
      };
      var askHost = ask.querySelector(".ma-when .sl"), askSl = null;
      if (askHost) {
        askSl = whenSlider(askHost, wx.months, askMove, askMove);
        askSl.set(null);
        window.addEventListener("resize", function () { if (!ask.hidden) askSl.redraw(); });
      }
      if (goBtn) goBtn.addEventListener("click", function () {
        if (askV === null) return;
        var m = Math.floor(askV / 3);
        setMonth(m);
        setPart(askV % 3);
        apply(m);
        closeAsk();
      });
      ask.querySelector(".ma-skip").addEventListener("click", function () { setMonth(-1); setPart(-1); closeAsk(); });
      if (known === null && fromSite) {
        ask.hidden = false;
        ask.setAttribute("tabindex", "-1");
        d.documentElement.classList.add("ma-open");
        path.open("month", function () { setMonth(-1); setPart(-1); closeAsk(true); });
        void ask.offsetWidth;
        ask.classList.add("show");
        ask.focus({ preventScroll: true });
        d.addEventListener("keydown", onKey);
        if (askSl) requestAnimationFrame(function () { askSl.redraw(); });   // (now that it has its width)
      }
    }
  }

  // the monsoon map: Sri Lanka's districts inside a ring of the twelve months, each month's slice cut in three
  // (early, mid, late). Choosing a part of a month sends the small sun round the ring to it, colours every district
  // sunny / mixed / rainy then (from its own rain records), lets rain fall over the rainy ones only, and updates the
  // panel beside it. It opens on the part of a month the visitor picked (if any), otherwise on today.
  // Choosing: a month's name (the part stays), the Early · Mid · Late switch under the month's name, dragging the
  // sun round the ring (with a mouse, anywhere on the ring), tapping the ring, the arrow keys, and on the home page
  // the scroll wheel (see below).
  var dial = d.querySelector("[data-dial]");
  if (dial && wx) {
    var dBtns = [].slice.call(dial.querySelectorAll(".dial-m")), sunEl = dial.querySelector(".dial-sun");
    var dName = dial.querySelector(".dial-name"), dSum = dial.querySelector(".dial-sum"), detail = dial.querySelector(".dial-detail");
    var dists = [].slice.call(dial.querySelectorAll(".dm-d")), rainClip = dial.querySelector("#dm-rain-clip");
    var ring = dial.querySelector(".dial"), tip = dial.querySelector(".dial-tip"), ringEl = dial.querySelector(".dial-ring");
    var partBox = dial.querySelector(".dial-part"), partBtns = partBox ? [].slice.call(partBox.querySelectorAll("button")) : [];
    var sunDot = sunEl ? sunEl.querySelector("i") : null;
    if (partBox) partBox.hidden = false;
    // the raindrops move inside the map's drawing, so the page itself redraws them every frame, wherever the
    // visitor is on the page: they rest while the map is off screen (.dial-rest, site.css)
    if ("IntersectionObserver" in window) {
      dial.classList.add("dial-rest");
      new IntersectionObserver(function (es) { dial.classList.toggle("dial-rest", !es[0].isIntersecting); }).observe(dial);
    }
    var moreA = detail.querySelector(".dial-more"), arrow = moreA && moreA.querySelector("svg") ? moreA.querySelector("svg").outerHTML : "";
    var guideBase = moreA ? moreA.getAttribute("href").split("#")[0] : "";
    if (moreA && moreA.getAttribute("href").charAt(0) === "#" && location.pathname !== wx.guide) guideBase = wx.guide || "";   // (a month's own page)
    // "Read the January guide": that month's own page when it has one (build.py month_page), else the year guide's
    var guideHref = function (m) {
      var pg = wx.pages && wx.pages[m];
      if (pg) return pg === location.pathname ? "#rain" : pg;
      return guideBase + "#" + wx.months[m].toLowerCase();
    };
    var LBL = { G: "Sunny", M: "Mixed", R: "Rainy" }, LONG = { G: "Sunny", M: "Mixed weather", R: "Rainy" };
    // where the sun is: the month, its part (0 early, 1 mid, 2 late), both as one number (pos: month * 3 + part, 0
    // early January ... 35 late December), and how far the sun has turned (mid January is straight up)
    var now = 0, part = 1, pos = 1, angle = 0;
    // a district's weather in month m, part p: its own rain records (data-c3: 36 letters, early January first)
    var statusOf = function (el, m, p) {
      var c3 = el.getAttribute("data-c3"), c = el.getAttribute("data-c");
      return c3 ? c3.charAt(m * 3 + p) : c ? c.charAt(m) : "M";
    };
    var turnTo = function (v) {
      v = (v % 36 + 36) % 36;
      angle += ((v - pos) % 36 + 54) % 36 * 10 - 180;   // the sun takes the short way round, 10 degrees a part
      pos = v;
      var m = Math.floor(v / 3), p = v % 3;
      now = m;
      part = p;
      if (sunEl) sunEl.style.transform = "rotate(" + angle + "deg)";
      dBtns.forEach(function (b, i) { b.classList.toggle("on", i === m); b.setAttribute("aria-pressed", i === m ? "true" : "false"); });
      partBtns.forEach(function (b, k) { b.setAttribute("aria-pressed", k === p ? "true" : "false"); });
      var rainy = [];
      dists.forEach(function (el) {
        var s = statusOf(el, m, p);
        el.setAttribute("class", "dm-d " + s);
        if (s === "R") rainy.push('<use href="#' + el.id + '"/>');
      });
      if (rainClip) rainClip.innerHTML = rainy.join("");
      var sun = sunniest(m, p), month = wx.months[m];
      dName.textContent = month;
      dSum.textContent = sun.length ? "Sunniest: " + sun.join(", ") : "Showers almost everywhere";
      // the regions go by this part of the month; what's on and the tours at their best by the whole month
      var st = function (r) { return r[3] ? r[3].charAt(v) : r[2].charAt(m); };
      var tours = wx.tours.filter(function (t) { return t[2][m] === "G"; }).slice(0, 6);
      detail.innerHTML =
        '<ul class="dial-regions">' + wx.regions.map(function (r) {
          return '<li><span class="dr-name">' + escHtml(r[0]) + "<small>" + escHtml(r[1]) + '</small></span><span class="dr-st ' +
            st(r) + '">' + LBL[st(r)] + "</span></li>";
        }).join("") + "</ul>" +
        '<p class="dial-k">What’s on</p><p class="dial-on">' + escHtml(wx.events[m]) + "</p>" +
        '<p class="dial-k">Tours at their best</p><p class="dial-tours">' + (tours.length ? tours.map(function (t) {
          return '<a href="' + escHtml(t[1]) + '">' + escHtml(t[0]) + "</a>";
        }).join(" · ") : "Ask us: we will plan around the weather.") + "</p>" +
        '<a class="dial-more" href="' + guideHref(m) + '">' + (guideHref(m) === "#rain" ? month + ", place by place" : "Read the " + month + " guide") + arrow + "</a>";
      if (tip) tip.hidden = true;
    };
    // point at (or tap) a district: its name, province and weather in this part of the month
    if (tip && ring) {
      var showTip = function (p, e) {
        var s = statusOf(p, now, part), box = ring.getBoundingClientRect();
        tip.innerHTML = "<strong>" + escHtml(p.getAttribute("data-name")) + "</strong> · " + escHtml(p.getAttribute("data-prov")) +
          ' Province<br><span class="' + s + '">' + LONG[s] + " in " + escHtml(whenOf(now, part)) + "</span>";
        tip.style.left = (e.clientX - box.left) + "px";
        tip.style.top = (e.clientY - box.top) + "px";
        tip.hidden = false;
      };
      dists.forEach(function (p) {
        p.addEventListener("pointermove", function (e) { showTip(p, e); });
        p.addEventListener("click", function (e) { showTip(p, e); });
        p.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse") tip.hidden = true; });
      });
    }
    // go to part v of the year (month * 3 + part) and remember it for the rest of the visit, so /tours/, the
    // category pages and the year planner below follow
    var choose = function (v) {
      turnTo(v);
      setMonth(now);
      setPart(part);
      tellMonth(now);
    };
    dBtns.forEach(function (b, i) {
      b.addEventListener("click", function () { choose(i * 3 + part); });   // (the part of the month stays)
      b.addEventListener("keydown", function (e) {   // arrow keys go round the ring, a part of a month at a time
        var step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        choose(pos + step);
        dBtns[now].focus();
      });
    });
    partBtns.forEach(function (b, k) { b.addEventListener("click", function () { choose(now * 3 + k); }); });
    // the part of the year at a pointer: by its angle round the middle of the ring (mid January straight up, 10
    // degrees a part). near: -1 unless the pointer is on the ring (within 26px of it).
    var partAt = function (e, near) {
      var r = ring.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      if (near && Math.abs(Math.hypot(dx, dy) - (ringEl ? ringEl.offsetWidth / 2 : r.width / 2 - 56)) > 26) return -1;
      return (Math.round(Math.atan2(dx, -dy) * 18 / Math.PI + 1) % 36 + 36) % 36;
    };
    // dragging the sun round the ring (and with a mouse, from anywhere on the ring): it steps a part of a month at a
    // time, with the when-slider's click (a buzz on phones), a fuller one at each new month
    var dragId = null, dragged = false;
    ring.addEventListener("pointerdown", function (e) {
      if (e.button !== 0 || dragId !== null) return;
      if (e.target !== sunDot && (e.pointerType === "touch" || e.target.closest(".dial-m, .dm-d") || partAt(e, true) < 0)) return;
      e.preventDefault();
      dragId = e.pointerId;
      dragged = false;
      ring.classList.add("dial-drag");
      try { ring.setPointerCapture(e.pointerId); } catch (err) { /* follows the pointer while it is over the ring */ }
      var v = partAt(e, false);
      if (v !== pos) { turnTo(v); dragged = true; }
    });
    ring.addEventListener("pointermove", function (e) {
      if (e.pointerId !== dragId) return;
      var v = partAt(e, false), was = now;
      if (v === pos) return;
      turnTo(v);
      tick(now !== was);
      dragged = true;
    });
    var dragEnd = function (e) {
      if (e.pointerId !== dragId) return;
      dragId = null;
      ring.classList.remove("dial-drag");
      choose(pos);
      // the click a mouse sends at the end of a drag comes straight after this and is passed over; a finger's drag
      // sends none, so the next tap must still count
      setTimeout(function () { dragged = false; }, 0);
    };
    ring.addEventListener("pointerup", dragEnd);
    ring.addEventListener("pointercancel", dragEnd);
    // a tap on the ring (on phones, where only the sun itself drags, so the page still scrolls over the map)
    ring.addEventListener("click", function (e) {
      if (dragged) { dragged = false; return; }
      if (e.target.closest(".dial-m, .dm-d")) return;
      var v = partAt(e, true);
      if (v >= 0) choose(v);
    });
    // home page: scrolling with a mouse wheel or trackpad over the map (the ring of months) turns the year, a
    // part of a month per notch; everywhere else the page scrolls as normal. It only listens once the whole ring
    // is on screen, so scrolling down the page past it never gets caught half-way, and there is a short pause
    // between steps so a trackpad flick doesn't race round the whole year. (Phones tap and drag instead.)
    var hitBox = dial.closest(".island-dial") ? ring : null;
    if (hitBox) {
      var dHdr = d.querySelector(".site-header"), dReady = false, wSum = 0, wLast = 0, wStep = 0;
      var dCheck = function () {
        var r = hitBox.getBoundingClientRect(), top = dHdr ? Math.max(0, dHdr.getBoundingClientRect().bottom) : 0;
        var on = r.top >= top - 8 && r.bottom <= window.innerHeight + 8;
        if (on === dReady) return;
        dReady = on;
        // while listening, the smooth-scroll library is told to keep out of the ring
        if (on) hitBox.setAttribute("data-lenis-prevent", ""); else hitBox.removeAttribute("data-lenis-prevent");
      };
      window.addEventListener("scroll", dCheck, { passive: true });
      window.addEventListener("resize", dCheck);
      dCheck();
      hitBox.addEventListener("wheel", function (e) {
        dCheck();
        if (!dReady || e.ctrlKey) return;
        e.preventDefault();
        var dy = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX, t = Date.now();
        dy *= e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
        if (t - wLast > 300) wSum = 0;
        wLast = t;
        wSum += dy;
        if (Math.abs(wSum) >= 50 && t - wStep > 140) {
          turnTo(pos + (wSum > 0 ? 1 : -1));
          wSum = 0;
          wStep = t;
        }
      }, { passive: false });
    }
    // on a month's own page (data-start) the dial opens on that month; elsewhere on the visitor's month, or today
    var fixedStart = dial.getAttribute("data-start"), picked = getMonth(), pickedPart = getPart();
    turnTo(fixedStart !== null ? +fixedStart * 3 + 1 :
      picked !== null && picked >= 0 ? picked * 3 + (pickedPart >= 0 ? pickedPart : 1) : sliderNow());
  }
  // a month page's "Plan my January trip": the month goes into the trip letter (it reads the visit's month)
  d.querySelectorAll("a[data-month]").forEach(function (a) {
    a.addEventListener("click", function () { var m = +a.getAttribute("data-month"); if (m >= 0 && m < 12) { setMonth(m); setPart(-1); } });
  });

  // ---- home: the train window onto the line to Ella (build.py ella_ride). Its pictures load once the section is
  // close (they are the ride's own, so they are not small), and the view drifts past only while it is on screen.
  d.querySelectorAll(".ella-ride").forEach(function (sec) {
    var loaded = false;
    var load = function () {
      if (loaded) return;
      loaded = true;
      sec.querySelectorAll("img[data-src]").forEach(function (im) { im.src = im.getAttribute("data-src"); im.removeAttribute("data-src"); });
    };
    if (!("IntersectionObserver" in window)) { load(); sec.classList.add("er-on"); return; }
    var soon = new IntersectionObserver(function (es) {
      if (es.some(function (en) { return en.isIntersecting; })) { load(); soon.disconnect(); }
    }, { rootMargin: "900px 0px" });
    soon.observe(sec);
    new IntersectionObserver(function (es) {
      es.forEach(function (en) { sec.classList.toggle("er-on", en.isIntersecting); });
    }).observe(sec);
  });

  // ---- best time to visit: the year planner (build.py month_guide). Choosing a month (its name, any square in
  // its column, the arrows, or the dial above) slides the frame to that column, dims the other months a little
  // and shows that month's details. It opens on the month in the address (#march), else the month picked
  // earlier on the site, else this month.
  d.querySelectorAll("[data-yp]").forEach(function (yp) {
    var grid = yp.querySelector(".yp-grid"), frame = yp.querySelector(".yp-frame");
    var btns = [].slice.call(yp.querySelectorAll(".yp-m")), cells = [].slice.call(yp.querySelectorAll(".yp-c"));
    var arts = [].slice.call(yp.querySelectorAll(".yp-month")), cur = -1;
    if (!grid || !frame || btns.length !== 12 || arts.length !== 12) return;
    yp.classList.add("js");
    var placed = false;
    var place = function () {
      var b = btns[cur];
      if (!b) return;
      if (!placed) frame.style.transition = "none";   // the first time it appears in place, without sliding in
      frame.style.left = (b.offsetLeft - 5) + "px";
      frame.style.width = (b.offsetWidth + 10) + "px";
      frame.style.top = "-6px";
      frame.style.height = (grid.offsetHeight + 12) + "px";
      if (!placed) { void frame.offsetWidth; frame.style.transition = ""; placed = true; }
    };
    var show = function (m, remember) {
      m = (m + 12) % 12;
      if (remember) setMonth(m);
      if (m === cur) return;
      cur = m;
      grid.classList.add("picked");
      btns.forEach(function (b, i) { b.setAttribute("aria-pressed", i === m ? "true" : "false"); });
      cells.forEach(function (c) { c.classList.toggle("on", +c.getAttribute("data-m") === m); });
      arts.forEach(function (a, i) { a.classList.toggle("on", i === m); a.setAttribute("aria-hidden", i === m ? "false" : "true"); });
      place();
    };
    grid.addEventListener("click", function (e) {
      var t = e.target.closest("[data-m]");
      if (t) show(+t.getAttribute("data-m"), true);
    });
    btns.forEach(function (b, i) {
      b.addEventListener("keydown", function (e) {
        var step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        show(i + step, true);
        btns[cur].focus();
      });
    });
    var prev = yp.querySelector(".ypm-prev"), next = yp.querySelector(".ypm-next");
    if (prev) prev.addEventListener("click", function () { show(cur - 1, true); });
    if (next) next.addEventListener("click", function () { show(cur + 1, true); });
    window.addEventListener("resize", place);
    d.addEventListener("sb-month", function (e) { show(e.detail, false); });
    var fromHash = function () {
      var h = location.hash.slice(1).toLowerCase();
      for (var i = 0; i < 12; i++) if (arts[i].id === h) return i;
      return -1;
    };
    window.addEventListener("hashchange", function () { var i = fromHash(); if (i >= 0) show(i, true); });
    var first = fromHash(), had = getMonth();
    show(first >= 0 ? first : had !== null && had >= 0 ? had : new Date().getMonth(), false);
  });

  // ---- /tours/: everything in one place (build.py tour_finder), in two parts.
  // The sentence: the first time on the page in a visit, "We're ___, travelling in ___, and we'd love ___. We've got
  // ___." fills the screen by itself over blurred trip photos (the little script in the page adds "tf-intro tf-dark"
  // to <html> before anything is drawn) and is filled in one quick question at a time, or by tapping any blank.
  // What they'd love are moments (the Ella train, a leopard, whales...); asked before the length, so the length
  // question can say how long our tours with those moments take.
  // The planner: "Show my tours" fades the screen to white and each answer lets go of the sentence and flies down
  // into its own field (who's coming, the month, how long, the moments), which takes it as it lands. From there
  // the fields re-sort the tours at once, in a fixed order of rules: how many of their moments, then the weather
  // along the route in their month, then who's coming, then the length. Nothing is
  // greyed out; each card says how it fits. Multi-day tours and day trips have a tab each. A slim band under the
  // fields says what the month is like, and what each moment picked is like then.
  // Answers are kept for the rest of the visit, until the page is reloaded (that starts again, sentence and all);
  // a month picked elsewhere on the site is filled in already. A shared link ("Share this list":
  // ?who=…&month=…&len=…&love=…#planner) brings its own answers: on a first visit the sentence opens filled in,
  // ready for "Show my tours". The old "Day tours" link (#wildlife) goes straight to the planner, on day trips.
  d.querySelectorAll("[data-tf]").forEach(function (tf) {
    var data;
    try { data = JSON.parse(tf.querySelector(".tf-data").textContent); } catch (err) { return; }
    var html = d.documentElement;
    var me = tf.querySelector(".tf-me"), we = tf.querySelector(".tf-we"), got = tf.querySelector(".tf-got");
    // the blanks by their question (who, when, how long, what), whatever their order in the sentence
    var blanks = [].slice.call(tf.querySelectorAll(".tf-b")).sort(function (a, b) { return a.getAttribute("data-q") - b.getAttribute("data-q"); });
    var hintEl = tf.querySelector(".tf-hint"), lenHint = tf.querySelector(".tp-hint"), moList = tf.querySelector(".tp-mo");
    var wordsBox = tf.querySelector(".tp-words");
    var chipsBox = tf.querySelector(".tf-chips"), qEl = tf.querySelector(".tf-q"), stepEl = tf.querySelector(".tf-step");
    var skip = tf.querySelector(".tf-skip"), reset = tf.querySelector(".tf-reset"), showBtn = tf.querySelector(".tf-show");
    var tp = tf.querySelector(".tp"), list = tf.querySelector(".tl-list"), count = tf.querySelector(".tf-count");
    var gos = [].slice.call(tf.querySelectorAll(".tf-go")), rows = [].slice.call(tf.querySelectorAll(".tl-row"));
    var own = tf.querySelector(".tl-own"), ownYou = own && own.querySelector(".tl-own-you"), ownSay = own && own.querySelector(".tl-own-say");
    if (!ownYou || !ownSay) own = null;
    var selWho = tf.querySelector("#tp-who"), selLen = tf.querySelector("#tp-len");
    var wBtns = [].slice.call(tf.querySelectorAll(".tp-w"));
    var planImg = function (w) {
      for (var k = 0; k < wBtns.length; k++) if (wBtns[k].getAttribute("data-w") === w) return wBtns[k].querySelector("img");
      return null;
    };
    // the planner's box photos start loading now, though the planner is still hidden (they would otherwise wait
    // until it shows, and an answer flying into its box would find it grey)
    var warm = function () {
      wBtns.forEach(function (b) { var im = b.querySelector("img"); if (im && im.loading === "lazy") im.loading = "eager"; });
    };
    var slHost = tf.querySelector(".tp-when [data-sl]"), anyBtn = tf.querySelector(".tp-any");
    var tabs = [].slice.call(tf.querySelectorAll(".tp-tab")), clearBtn = tf.querySelector(".tp-clear"), shareBtn = tf.querySelector(".tp-share");
    var wxM = tf.querySelector(".tp-wx-m"), wxS = tf.querySelector(".tp-wx-s"), wxOn = tf.querySelector(".tp-wx-on");
    if (!me || !we || blanks.length !== 4 || !chipsBox || !tp || !list || !count || !gos.length || !selWho || !selLen ||
        !slHost || !anyBtn || tabs.length !== 2 || rows.length !== data.tours.length) {
      html.classList.remove("tf-intro", "tf-dark");
      return;
    }
    window.sbTfReady = true;
    // the site may live in a sub-folder (build.py apply_base_path): links and photos made here get the same start
    var planHref = gos[0].getAttribute("href"), base = planHref.replace(/\/contact-us\/#plan$/, "");
    var rowOf = {};
    rows.forEach(function (r) { rowOf[r.getAttribute("data-i")] = r; });
    var WHO = data.who;
    var LEN = [[data.len[0], 1, 1], [data.len[1], 2, 6], [data.len[2], 7, 8], [data.len[3], 9, 13], [data.len[4], 14, 99]];
    // the weather regions (name, places, 12 months, 36 thirds) and the places with rain records the tours' stops go
    // by (name, 12, 36)
    var REG = data.regions || [], DIST = data.wxp || [];
    // the moments (build.py moments): their words in the sentence, their buttons, the category word each stands
    // in for (old links and the home page's tour wheel say "beaches"), and what each is like month by month
    var MO = data.mo || {};
    var moSay = function (k) { return MO[k] ? MO[k][0] : k; };
    var chipOf = function (k) { return MO[k] ? MO[k][1] : k; };
    var fromWord = function (w) {
      if (data.words.indexOf(w) >= 0) return w;
      for (var k = 0; k < data.words.length; k++) if (MO[data.words[k]] && MO[data.words[k]][2] === w) return data.words[k];
      return null;
    };
    var Q = ["Who’s coming?", "When are you travelling?", "How long have you got?", "What would you love? Pick as many as you like"];
    var PH = ["who?", "when?", "how long?", "what?"];
    // the questions in the order of the sentence: who, when, the moments, then how long
    var ORDER = [0, 1, 3, 2];
    var nextQ = function (q) { return ORDER[Math.min(ORDER.indexOf(q) + 1, ORDER.length - 1)]; };
    // part: which third of the month (0 early, 1 mid, 2 late; -1 not said, as when the month comes from another page)
    var s = { who: -1, month: -1, part: -1, len: -1, love: [] }, step = 0, tab = 0, drawn = false, inFlight = null;
    // answers from earlier in this visit (a reload wipes them first: the little script in the page, build.py)
    try {
      var kept = JSON.parse(sessionStorage.getItem("sbTfS") || "null");
      if (kept) {
        if (kept.who >= 0 && kept.who < WHO.length) s.who = kept.who;
        if (kept.len >= 0 && kept.len < LEN.length) s.len = kept.len;
        if (kept.love && kept.love.filter) s.love = kept.love.filter(function (w) { return data.words.indexOf(w) >= 0; });
        if (kept.part >= 0 && kept.part <= 2) s.part = kept.part;
      }
    } catch (err) { /* start empty */ }
    var had = getMonth();
    if (had !== null && had >= 0 && had < 12) s.month = had; else s.part = -1;
    // from a link: a shared planner (?who=1&month=8&len=2&love=beaches,safaris#planner), or the home page's "Want it
    // all?" (/tours/?love=beaches#find: that word is picked, and the question shown is "What would you love?")
    var qs = window.URLSearchParams ? new URLSearchParams(location.search) : null;
    // a shared planner brings its own answers instead of any from earlier in this visit
    if (qs && location.hash === "#planner" && ["who", "month", "len", "love"].some(function (k) { return qs.get(k) !== null; })) {
      s = { who: -1, month: -1, part: -1, len: -1, love: [] };
    }
    var given = qs ? qs.get("love") : null;
    if (given) given.split(",").forEach(function (w) {
      w = fromWord(w.trim().toLowerCase());
      if (w && s.love.indexOf(w) < 0) s.love.push(w);
    });
    if (qs) {
      var num = function (k, lo, hi) { var v = qs.get(k); return v !== null && /^\d+$/.test(v) && +v >= lo && +v <= hi ? +v : null; };
      var qw = num("who", 0, WHO.length - 1), qm = num("month", 1, 12), ql = num("len", 0, LEN.length - 1), qp = num("part", 1, 3);
      if (qw !== null) s.who = qw;
      if (qm !== null) { s.month = qm - 1; s.part = qp !== null ? qp - 1 : -1; setMonth(qm - 1); }
      if (ql !== null) s.len = ql;
    }
    step = s.who < 0 ? 0 : s.month < 0 ? 1 : !s.love.length ? 3 : 2;
    if (location.hash === "#find" && given) step = 3;
    tab = s.len === 0 ? 1 : 0;
    var andList = function (a) { return a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]; };
    var cap1 = function (w) { return w.charAt(0).toUpperCase() + w.slice(1); };
    var anything = function () { return s.who >= 0 || s.month >= 0 || s.len >= 0 || s.love.length > 0; };
    // when: the year in 36 thirds (early, mid and late of each month); the slider's value is month * 3 + third
    var PARTS = ["early", "mid", "late"];
    var partName = function (v) { return cap1(PARTS[v % 3]) + " " + data.months[Math.floor(v / 3)]; };
    var whenText = function () { return s.month < 0 ? "" : (s.part >= 0 ? PARTS[s.part] + " " : "") + data.months[s.month]; };
    var value = function (q) {
      return q === 0 ? (s.who >= 0 ? WHO[s.who] : "") : q === 1 ? whenText()
        : q === 2 ? (s.len >= 0 ? LEN[s.len][0] : "") : andList(s.love.map(moSay));
    };
    // the sentence sent with an enquiry always names every moment
    var sentence = function () {
      var solo = s.who === 0, v = [0, 1, 2, 3].map(value);
      return (solo ? "I’m " : "We’re ") + (v[0] ? v[0] + (v[1] ? ", travelling in " + v[1] : "") : "travelling" + (v[1] ? " in " + v[1] : "")) +
        (v[3] ? ", and " + (solo ? "I’d" : "we’d") + " love " + v[3] : "") + "." + (v[2] ? " " + (solo ? "I’ve" : "We’ve") + " got " + v[2] + "." : "");
    };
    // in the big sentence each moment is its own piece (it flies to its chip on "Show my tours"); a long list is
    // cut short ("the Ella train, a leopard and 3 more"), and all of them is "a bit of everything"
    var lovesHtml = function () {
      var n = s.love.length, wd = function (w, t) { return '<span class="tf-wd" data-w="' + escHtml(w) + '">' + escHtml(t || moSay(w)) + "</span>"; };
      if (!n) return "";
      if (n > 3 && n === data.words.length) return wd("*", "a bit of everything");
      // up to three in full; past that the first two and "and 3 more", so the sentence doesn't fill with pills
      var shown = s.love.slice(0, n > 3 ? 2 : 3).map(function (w) { return wd(w); });
      if (n > 3) return shown.join(", ") + " and " + wd("+", (n - 2) + " more");
      return shown.length < 2 ? shown[0] : shown.slice(0, -1).join(", ") + " and " + shown[shown.length - 1];
    };
    var options = function (q) {
      return q === 0 ? WHO : q === 1 ? data.months.map(function (m) { return m.slice(0, 3); })
        : q === 2 ? LEN.map(function (l) { return l[0]; }) : data.words.map(chipOf);
    };
    // how long the tours with the moments picked take: the answer to "how many days is enough?", shown on the
    // length question and under the planner's "How long". fit: the lengths (LEN) those tours fall in.
    var NUMW = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
    var daysFor = function () {
      var n = s.love.length;
      if (!n) return null;
      var have = data.tours.map(function (t) {
        return [t[3], s.love.filter(function (k) { return (t[11] || []).indexOf(k) >= 0; }).length];
      });
      var span = function (ds) {
        var lo = Math.min.apply(null, ds), hi = Math.max.apply(null, ds);
        return lo === hi ? lo + " days" : lo + " to " + hi + " days";
      };
      var fits = function (ds, day) {
        return LEN.map(function (l, k) { return k === 0 ? day : ds.some(function (d) { return d >= l[1] && d <= l[2]; }); });
      };
      var them = n === 1 ? moSay(s.love[0]) : n === 2 ? "both" : "all " + (NUMW[n] || n);
      var all = have.filter(function (h) { return h[1] === n; });
      var multi = all.filter(function (h) { return h[0] > 1; }).map(function (h) { return h[0]; });
      var day = all.some(function (h) { return h[0] === 1; });
      if (multi.length) return { say: "Our tours with " + them + " take " + span(multi) + (day ? ", or there’s a day trip" : ""),
        short: "Tours with " + (n === 1 ? "it" : them) + ": " + span(multi).replace(" to ", "–"), fit: fits(multi, day) };
      if (day) return { say: "There’s a day trip for " + (n === 1 ? "it" : "them"), short: "There’s a day trip for " + (n === 1 ? "it" : "them"),
        fit: fits([], true) };
      var best = Math.max.apply(null, have.filter(function (h) { return h[0] > 1; }).map(function (h) { return h[1]; }).concat([0]));
      if (best > 0) {
        var near = have.filter(function (h) { return h[0] > 1 && h[1] === best; }).map(function (h) { return h[0]; });
        return { say: "None of our tours has " + (n === 2 ? "both" : "all " + (NUMW[n] || n)) + " yet. The closest (" + best + " of " + n + ") take " + span(near) +
          ", and we’ll make yours", short: "No tour has " + (n === 2 ? "both" : "all " + (NUMW[n] || n)) + " yet. The closest take " +
          span(near).replace(" to ", "–"), fit: fits(near, false) };
      }
      return { say: "None of our tours has " + (n === 1 ? "it" : "these") + " yet. We’ll plan it for you",
        short: "Not in one of our tours yet. We’ll plan it", fit: fits([], false) };
    };
    var chosen = function (q, i) { return q === 3 ? s.love.indexOf(data.words[i]) >= 0 : [s.who, s.month, s.len][q] === i; };
    var intro = function () { return html.classList.contains("tf-intro"); };

    // ---- the photos behind the full-screen sentence: the trip-word photos, one after another, slowly drifting;
    // pointing at a trip word (or picking one) brings up its photo, and after that only the picked ones take turns
    var bg = tf.querySelector(".tf-bg"), bgImgs = {}, bgOn = null, bgK = 0, bgTimer = 0;
    var bgShow = function (w) {
      var p = data.photos && data.photos[w];
      if (!bg || !p || !p[0]) return;
      var im = bgImgs[w];
      if (!im) {
        im = new Image();
        im.alt = "";
        im.decoding = "async";
        if (p[1]) im.style.objectPosition = p[1];
        im.src = base + p[0];
        bg.appendChild(im);
        bgImgs[w] = im;
      }
      if (bgOn === im) return;
      bgOn = im;
      var on = function () {   // once it has loaded (and is still the one wanted), it alone shows
        if (bgOn !== im) return;
        for (var k in bgImgs) bgImgs[k].classList.toggle("on", bgImgs[k] === im);
      };
      if (im.complete && im.naturalWidth) on(); else im.onload = on;
    };
    var cycle = function () {
      clearTimeout(bgTimer);
      if (!intro() || calmDest) return;
      bgTimer = setTimeout(function () {
        var pool = s.love.length ? s.love : data.words;
        bgK = (bgK + 1) % pool.length;
        bgShow(pool[bgK]);
        cycle();
      }, 5200);
    };

    // the when-slider (whenSlider, shared with the trip letter)
    var nowV = sliderNow;
    var makeSlider = function (host, onSet) { return whenSlider(host, data.months, onSet); };
    var slV = function () { return s.month < 0 ? null : s.month * 3 + (s.part >= 0 ? s.part : 1); };
    var whenSet = function (v) {
      s.month = Math.floor(v / 3);
      s.part = v % 3;
      setMonth(s.month);
    };
    // the planner's slider
    var planSl = makeSlider(slHost, function (v) { whenSet(v); draw(-1); });
    anyBtn.addEventListener("click", function () { s.month = -1; s.part = -1; setMonth(-1); draw(-1); });
    var slT = 0;
    window.addEventListener("resize", function () {
      clearTimeout(slT);
      slT = setTimeout(function () { planSl.redraw(); if (introSl) introSl.redraw(); }, 120);
    });
    var introSl = null;   // the sentence's slider, made when its question is asked

    // ---- the sentence and its question. An answer that changes fades in; among the moments only the one just
    // picked does (the others stay put), and taking one away just closes the gap.
    var shownLove = s.love.slice();
    var drawSentence = function (changed) {
      var solo = s.who === 0;
      me.textContent = solo ? "I’m" : "We’re";
      we.textContent = solo ? "I’d" : "we’d";
      if (got) got.textContent = solo ? "I’ve" : "We’ve";
      blanks.forEach(function (b, q) {
        var v = value(q);
        if (q === 3 && v) b.innerHTML = lovesHtml(); else b.textContent = v || PH[q];
        b.classList.toggle("empty", !v);
        b.classList.toggle("on", q === step);
        if (q !== changed) return;
        if (q === 3) {
          var added = s.love.filter(function (k) { return shownLove.indexOf(k) < 0; })[0];
          var piece = added && (b.querySelector('.tf-wd[data-w="' + added.replace(/"/g, "") + '"]') ||
            b.querySelector('.tf-wd[data-w="+"], .tf-wd[data-w="*"]'));
          if (piece) piece.classList.add("new");
        } else { b.classList.remove("new"); void b.offsetWidth; b.classList.add("new"); }
      });
      shownLove = s.love.slice();
    };
    // the answers to the question being asked. A new question brings its answers in; picking one only changes that
    // answer (the rest stay still, with no second entrance)
    var askedAt = -1;
    var drawAsk = function () {
      qEl.textContent = Q[step];
      stepEl.textContent = (ORDER.indexOf(step) + 1) + " of 4";
      // asking how long, with moments picked: how long our tours with them take, and the lengths they fall in
      var dd = step === 2 ? daysFor() : null;
      if (hintEl) { hintEl.textContent = dd ? dd.say : ""; hintEl.hidden = !dd; }
      if (step === 1 && askedAt === 1 && introSl) {
        introSl.set(slV());
      } else if (step === 1) {
        // when: the slider instead of twelve months
        askedAt = 1;
        chipsBox.className = "tf-chips at-1";
        chipsBox.innerHTML = '<div class="sl" data-sl></div>';
        introSl = makeSlider(chipsBox.querySelector(".sl"), function (v) { whenSet(v); draw(1); });
        introSl.set(slV());
        void chipsBox.offsetWidth;
        chipsBox.classList.add("in");
      } else if (step === askedAt && chipsBox.children.length) {
        [].forEach.call(chipsBox.children, function (c, i) {
          c.setAttribute("aria-pressed", chosen(step, i) ? "true" : "false");
          c.classList.toggle("fit", !!(dd && dd.fit[i]));
        });
      } else {
        askedAt = step;
        introSl = null;
        chipsBox.className = "tf-chips at-" + step;
        if (step === 3) warm();
        chipsBox.innerHTML = options(step).map(function (o, i) {
          var p = step === 3 && data.photos ? data.photos[data.words[i]] : null;
          // the moments: photo boxes, as in the planner (its .tp-w look; no data-w, so the planner's own boxes stay
          // the ones the answers fly to). Each shows the planner box's own photo file, so it is fetched once and is
          // already there when the answer flies into the planner.
          var pi = step === 3 ? planImg(data.words[i]) : null;
          var pic = pi ? '<img src="' + escHtml(pi.getAttribute("src")) + '"' + (pi.getAttribute("srcset") ? ' srcset="' + escHtml(pi.getAttribute("srcset")) +
            '" sizes="' + escHtml(pi.getAttribute("sizes") || "132px") + '"' : "") : p && p[0] ? '<img src="' + escHtml(base + p[0]) + '"' : "";
          if (step === 3) return '<button type="button" class="tp-w tf-box" data-i="' + i + '" aria-pressed="' + chosen(step, i) +
            '" style="animation-delay:' + (i * 0.025).toFixed(3) + 's"><span class="tp-av">' + (pic ? pic + ' alt=""' +
            (p && p[1] ? ' style="object-position:' + escHtml(p[1]) + '"' : "") + ">" : "") + '</span><span class="tp-wl">' + escHtml(o) + "</span></button>";
          return '<button type="button" class="tf-c' + (dd && dd.fit[i] ? " fit" : "") + '" data-i="' + i +
            '" aria-pressed="' + chosen(step, i) + '" style="animation-delay:' + (i * 0.03).toFixed(2) + 's">' +
            '<span class="tf-cl">' + escHtml(o) + "</span></button>";
        }).join("");
        void chipsBox.offsetWidth;
        chipsBox.classList.add("in");
      }
      // the moments may be many, so they move on with "Next"; how long is the last question
      skip.hidden = step === ORDER[ORDER.length - 1];
      skip.textContent = (step === 3 && s.love.length) || (step === 1 && s.month >= 0) ? "Next" : "Skip this one";
      reset.hidden = !anything();
      if (showBtn) showBtn.firstChild.textContent = anything() ? "Show my tours" : "Show all " + data.tours.length + " tours";
    };

    // ---- the weather (build.py, from 20 years of rain records): twelve letters a month or 36 a third of a month
    // (early, mid, late), G sunny, M mixed, R rainy
    var ICONS = data.icons || {};   // the cards' weather icons (sun, sun and cloud, rain)
    // the letter of a region or district row in month m, or with p (0-2) in that part of it
    var wxAt = function (row, m, p) { return p >= 0 && row[3] ? row[3].charAt(m * 3 + p) : row[2].charAt(m); };
    // how a tour does in month m (and part p): from its stops' own rain (or, without a route, its best months).
    // build.py route_code works it out the same way.
    var tourWx = function (t, m, p) {
      if (m < 0) return null;
      var ds = (t[10] || []).filter(function (r) { return r !== null && DIST[r]; });
      var codes = ds.length ? ds.map(function (r) { return p >= 0 ? DIST[r][2].charAt(m * 3 + p) : DIST[r][1].charAt(m); })
        : [(t[6] || "MMMMMMMMMMMM").charAt(m)];
      var sun = codes.filter(function (c) { return c === "G"; }).length;
      var sc = codes.reduce(function (a, c) { return a + (c === "G" ? 2 : c === "M" ? 1 : 0); }, 0) / codes.length;
      return { sc: sc, sun: sun, n: codes.length, code: sc >= 1.5 ? "G" : sc >= 0.9 ? "M" : "R" };
    };
    var wxText = function (x) {
      var mon = whenText();
      if (x.n === 1) return x.code === "G" ? "At its best in " + mon : x.code === "M" ? "Mixed weather in " + mon : "Rainy season in " + mon;
      if (x.sun === x.n) return "Sunny all the way in " + mon;
      if (x.sun) return x.sun + " of " + x.n + " stops sunny in " + mon + (x.code === "R" ? ". We can change the route" : "");
      return (x.code === "R" ? "Mostly rainy in " : "Mixed weather in ") + mon + (x.code === "R" ? ". We can change the route" : "");
    };
    // the band under the fields: the month in words
    var paintWx = function () {
      var m = s.month;
      if (!wxM) return;
      if (m < 0) {
        wxM.textContent = "Pick your month";
        wxS.textContent = "Two monsoons, one island: one side of Sri Lanka is always sunny.";
        wxOn.hidden = true;
        return;
      }
      var sun = REG.filter(function (r) { return wxAt(r, m, s.part) === "G"; }).map(function (r) { return r[0]; });
      wxM.textContent = cap1(whenText());
      wxS.textContent = sun.length ? "Sunniest: " + andList(sun) : "Showers almost everywhere, with sunny spells";
      wxOn.textContent = (data.events || [])[m] || "";
      wxOn.hidden = !wxOn.textContent;
    };
    // under the month: each moment picked, and what it's like that month ("Whales: off Trincomalee now, not
    // Mirissa"). A moment none of our tours has says so, whatever the month.
    var drawMo = function () {
      if (!moList) return;
      var m = s.month, items = [];
      s.love.forEach(function (k) {
        var held = data.tours.some(function (t) { return (t[11] || []).indexOf(k) >= 0; });
        var line = m >= 0 && MO[k] ? MO[k][3][m] : ["", ""];
        var kind = held ? line[0] : "P", text = held ? line[1] : "Not in our tours yet. We’ll plan it for you";
        if (text) items.push('<li class="' + kind + '"><b>' + escHtml(chipOf(k)) + "</b> " + escHtml(text) + "</li>");
      });
      moList.innerHTML = items.join("");
      moList.hidden = !items.length;
      if (wxOn && m >= 0) wxOn.hidden = !wxOn.textContent || items.length > 0;   // their own lines say what's on
    };

    // ---- the tours, best first: how many of their trip words, the weather along the route in their month, who's
    // coming, the length (the nearest first), and the usual order to break a tie
    var rank = function () {
      var lr = s.len >= 0 ? LEN[s.len] : null;
      return data.tours.map(function (t, i) {
        var days = t[3], words = t[5], why = [], wb = 0;
        var hits = s.love.filter(function (w) { return (t[11] || []).indexOf(w) >= 0; });
        var ld = !lr || days === 1 ? 0 : days < lr[1] ? lr[1] - days : days > lr[2] ? days - lr[2] : 0;
        hits.forEach(function (w) { why.push(chipOf(w)); });
        if (lr && days > 1 && !ld) why.push("Right length");
        if (s.who === 1 && words.indexOf("romance") >= 0) { wb = 1; why.push("Made for two"); }
        if (s.who === 2 && words.indexOf("family fun") >= 0) { wb = 1; why.push("Good with children"); }
        if (s.who === 3 && words.indexOf("adventure") >= 0) { wb = 1; why.push("Great with friends"); }
        if (s.who === 4 && words.indexOf("adventure") < 0 && days > 1 && days <= 12) { wb = 1; why.push("An easy pace for parents"); }
        var x = tourWx(t, s.month, s.part);
        // the weather counts in three steps (sunny, mixed, rainy), so a hair's difference doesn't decide
        return { i: i, why: why, wx: x, key: [hits.length, x ? { G: 2, M: 1, R: 0 }[x.code] : 0, wb, -ld, -i] };
      }).sort(function (a, b) {
        for (var k = 0; k < a.key.length; k++) if (a.key[k] !== b.key[k]) return b.key[k] - a.key[k];
        return 0;
      });
    };
    // the handmade card: their trip written back ("On your own · About a week · Mid March · Tea country, beach days
    // and Ayurveda"), and when no tour of ours has every moment picked, it says so
    var drawOwn = function () {
      var bits = [], n = s.love.length;
      if (s.who >= 0) bits.push(cap1(WHO[s.who].replace(/\bmy\b/, "your").replace(/\bour\b/, "your")));
      if (s.len >= 0) bits.push(cap1(LEN[s.len][0]));
      if (s.month >= 0) bits.push(cap1(whenText()));
      if (n) bits.push(cap1(n > 3 ? s.love.slice(0, 2).map(moSay).join(", ") + " and " + (n - 2) + " more" : andList(s.love.map(moSay))));
      ownYou.innerHTML = bits.map(function (b) { return "<span>" + escHtml(b) + "</span>"; }).join("");
      var held = !n || data.tours.some(function (t) {
        return t[3] > 1 && s.love.every(function (k) { return (t[11] || []).indexOf(k) >= 0; });
      });
      ownSay.textContent = held ? "These tours come close. The best one for you is the one we make for you."
        : "None of our tours has " + (n === 1 ? moSay(s.love[0]) : n === 2 ? "both" : "all " + (NUMW[n] || n)) + " yet. We’ll hand-make one that does.";
    };
    var drawList = function () {
      var any = anything(), res = rank();
      var mine = res.filter(function (x) { return (data.tours[x.i][3] === 1) === (tab === 1); });
      var glide = drawn && !calmDest && !intro() && !inFlight;
      var movers = own ? rows.concat([own]) : rows;
      var before = glide ? movers.map(function (r) { return r.hidden ? null : r.getBoundingClientRect().top; }) : null;
      res.forEach(function (x) { list.appendChild(rowOf[x.i]); });
      rows.forEach(function (r) { r.hidden = (r.getAttribute("data-day") === "1") !== (tab === 1); });
      // the handmade card goes after the first three tours (after them all when there are fewer), on multi-day tours,
      // once anything is answered; when it comes back it rises in
      if (own) {
        var ownOn = any && tab === 0;
        list.insertBefore(own, mine[3] ? rowOf[mine[3].i] : null);
        if (ownOn) drawOwn();
        if (ownOn && own.hidden && drawn && !intro()) { own.classList.remove("tl-own-new"); void own.offsetWidth; own.classList.add("tl-own-new"); }
        own.hidden = !ownOn;
      }
      mine.forEach(function (x, k) {
        var r = rowOf[x.i], wxEl = r.querySelector(".tl-wx"), whyEl = r.querySelector(".tl-why"), best = any && k === 0;
        r.classList.toggle("best", best);
        wxEl.hidden = !x.wx;
        if (x.wx) { wxEl.className = "tl-wx " + x.wx.code; wxEl.innerHTML = ICONS[x.wx.code] + "<span>" + escHtml(wxText(x.wx)) + "</span>"; }
        whyEl.hidden = !(best || x.why.length);
        whyEl.innerHTML = (best ? '<span class="tl-best">Best match</span>' : "") +
          x.why.map(function (w) { return '<span class="ok">' + escHtml(w) + "</span>"; }).join("");
        [].forEach.call(r.querySelectorAll(".tl-ms i"), function (c, m) { c.classList.toggle("x", m === s.month); });
      });
      count.textContent = mine.length + (tab ? " day trips" : " tours") + (any ? ", best match first" : "");
      tabs.forEach(function (b, k) { b.setAttribute("aria-selected", k === tab ? "true" : "false"); });
      if (clearBtn) clearBtn.hidden = !any;
      if (glide) {   // each card glides from where it was to its new place
        movers.forEach(function (r, j) {
          if (r.hidden || before[j] === null) return;
          var dy = before[j] - r.getBoundingClientRect().top;
          if (Math.abs(dy) < 1) return;
          r.style.transition = "none";
          r.style.transform = "translateY(" + dy.toFixed(1) + "px)";
        });
        void list.offsetHeight;
        movers.forEach(function (r) {
          if (!r.style.transform) return;
          r.style.transition = "transform .7s cubic-bezier(.2, .7, .2, 1)";
          r.style.transform = "";
        });
      }
      var top = any && mine.length ? data.tours[mine[0].i][0] : "";
      gos.forEach(function (g) {
        g.setAttribute("href", any ? planHref.split("#")[0] + "?trip=" + encodeURIComponent(sentence()) +
          (top ? "&tour=" + encodeURIComponent(top) : "") + "#plan" : planHref);
      });
      drawn = true;
    };
    // the planner's fields show the answers; those still flying down from the sentence wait (skip)
    var drawFields = function (skip) {
      skip = skip || {};
      if (!skip.who) selWho.value = String(s.who);
      if (!skip.len) selLen.value = String(s.len);
      if (!skip.month) planSl.set(slV());
      anyBtn.setAttribute("aria-pressed", s.month < 0 ? "true" : "false");
      wBtns.forEach(function (b) {
        var w = b.getAttribute("data-w");
        if (!(skip.words && skip.words.indexOf(w) >= 0)) b.setAttribute("aria-pressed", s.love.indexOf(w) >= 0 ? "true" : "false");
      });
      var dd = daysFor();
      if (lenHint) { lenHint.textContent = dd ? dd.say : ""; lenHint.hidden = !dd; }   // (under the moments: room for the whole line)
    };
    // the moments picked come first in their row (where the answers land, and in view at the start of the row): on
    // arrival, on "Show my tours" and on "Clear", never on a click, so a box doesn't jump from under the pointer
    var front = function () {
      if (!wordsBox) return;
      var picked = s.love.map(function (k) { return wordsBox.querySelector('.tp-w[data-w="' + k.replace(/"/g, "") + '"]'); }).filter(Boolean);
      wBtns.slice().sort(function (a, b) {
        var pa = picked.indexOf(a), pb = picked.indexOf(b);
        return (pa < 0 ? 999 + wBtns.indexOf(a) : pa) - (pb < 0 ? 999 + wBtns.indexOf(b) : pb);
      }).forEach(function (b) { wordsBox.appendChild(b); });
      wordsBox.scrollLeft = 0;
    };
    var keep = function () {
      try { sessionStorage.setItem("sbTfS", JSON.stringify({ who: s.who, len: s.len, love: s.love, part: s.part })); } catch (err) { /* not kept */ }
    };
    // On the full-screen sentence, an answer that adds or takes away a line (a moment picked or dropped), or a new
    // question with more or fewer answers, moves everything under it, and since the screen keeps its words in the
    // middle, everything above it a little too. Each part glides from where it was to its new place instead of
    // jumping there in one frame: measured before and after the change, then eased back from the difference.
    // (not the first drawing as the page opens: the page's own entrance brings the parts in then)
    var glideParts = [].slice.call(tf.querySelectorAll(".tf-top > *")), glideOn = false;
    var glide = function (change) {
      if (!glideOn || !intro() || calmDest || !Element.prototype.animate) {
        change();
        if (!glideOn) window.requestAnimationFrame(function () { glideOn = true; });
        return;
      }
      var was = glideParts.map(function (p) { return p.getBoundingClientRect().top; });   // (part-way through a glide, where it shows now)
      change();
      glideParts.forEach(function (p, k) {
        if (p._glide) { p._glide.cancel(); p._glide = null; }
        var dy = was[k] - p.getBoundingClientRect().top;
        if (Math.abs(dy) < 1) return;
        p._glide = p.animate([{ transform: "translateY(" + dy.toFixed(1) + "px)" }, { transform: "translateY(0)" }],
          { duration: 460, easing: "cubic-bezier(.2, .7, .2, 1)" });
      });
    };
    var draw = function (changed) {
      glide(function () {
        drawSentence(changed);
        drawAsk();
        if (!inFlight) drawFields();
        paintWx();
        drawMo();
        drawList();
      });
      keep();
    };

    // ---- the sentence's answers
    chipsBox.addEventListener("click", function (e) {
      var c = e.target.closest(".tf-c, .tf-box");
      if (!c) return;
      var i = +c.getAttribute("data-i"), q = step;
      if (q === 3) {
        var w = data.words[i];
        s.love = s.love.indexOf(w) >= 0 ? s.love.filter(function (x) { return x !== w; }) : s.love.concat([w]);
        if (s.love.indexOf(w) >= 0) { bgShow(w); cycle(); }
      } else {
        s[["who", "month", "len"][q]] = i;
        if (q === 2) tab = i === 0 ? 1 : 0;
        step = nextQ(q);
      }
      draw(q);
    });
    // pointing at a moment brings up its photo behind the sentence
    chipsBox.addEventListener("mouseover", function (e) {
      var c = e.target.closest(".tf-box");
      if (!c || !intro()) return;
      bgShow(data.words[+c.getAttribute("data-i")]);
      cycle();
    });
    blanks.forEach(function (b, q) {
      b.addEventListener("click", function () { step = q; draw(-1); });
      b.addEventListener("keydown", function (e) {   // the blanks are spans acting as buttons: Enter and Space work
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); step = q; draw(-1); }
      });
    });
    skip.addEventListener("click", function () { step = nextQ(step); draw(-1); });
    reset.addEventListener("click", function () { s = { who: -1, month: -1, part: -1, len: -1, love: [] }; setMonth(-1); step = 0; tab = 0; draw(-1); });

    // ---- the planner's fields
    // an open drop-down list closes once the page scrolls a little (it would otherwise ride along over the page).
    // These styled lists have no "close" of their own and ignore blur(); taking the drop-down out of the page and
    // straight back closes its list and keeps its answer and its listeners.
    var isOpen = function (el) { try { return el.matches(":open"); } catch (err) { return false; } };
    var openY = null;
    [selWho, selLen].forEach(function (el) {
      ["pointerdown", "keydown"].forEach(function (ev) { el.addEventListener(ev, function () { openY = window.scrollY; }); });
    });
    window.addEventListener("scroll", function () {
      var open = [selWho, selLen].filter(isOpen);
      if (!open.length) { openY = null; return; }
      if (openY === null) openY = window.scrollY;
      if (Math.abs(window.scrollY - openY) < 6) return;
      open.forEach(function (el) { var p = el.parentNode, n = el.nextSibling; p.removeChild(el); p.insertBefore(el, n); });
      openY = null;
    }, { passive: true });
    selWho.addEventListener("change", function () { s.who = +selWho.value; draw(-1); });
    selLen.addEventListener("change", function () {
      s.len = +selLen.value;
      if (s.len === 0) tab = 1; else if (s.len > 0) tab = 0;
      draw(-1);
    });
    wBtns.forEach(function (b) {
      b.addEventListener("click", function () {
        var w = b.getAttribute("data-w");
        s.love = s.love.indexOf(w) >= 0 ? s.love.filter(function (x) { return x !== w; }) : s.love.concat([w]);
        draw(-1);
      });
    });
    tabs.forEach(function (b, k) { b.addEventListener("click", function () { if (tab !== k) { tab = k; drawList(); } }); });
    if (clearBtn) clearBtn.addEventListener("click", function () {
      s = { who: -1, month: -1, part: -1, len: -1, love: [] };
      setMonth(-1);
      step = 0;
      draw(-1);
      front();
    });
    // "Share this list": a link that opens the planner just like this (phones get their own share sheet)
    if (shareBtn) {
      var shareSay = shareBtn.textContent, shareT = 0;
      var link = function () {
        var q = [];
        if (s.who >= 0) q.push("who=" + s.who);
        if (s.month >= 0) q.push("month=" + (s.month + 1) + (s.part >= 0 ? "&part=" + (s.part + 1) : ""));
        if (s.len >= 0) q.push("len=" + s.len);
        if (s.love.length) q.push("love=" + s.love.map(encodeURIComponent).join(","));
        return location.origin + location.pathname + (q.length ? "?" + q.join("&") : "") + "#planner";
      };
      var said = function (t) {
        shareBtn.textContent = t;
        clearTimeout(shareT);
        shareT = setTimeout(function () { shareBtn.textContent = shareSay; }, 2400);
      };
      shareBtn.addEventListener("click", function () {
        var url = link();
        if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
          navigator.share({ title: d.title, text: sentence(), url: url }).catch(function () { /* closed */ });
        } else if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(function () { said("Link copied"); }, function () { said("Couldn’t copy the link"); });
        } else {
          history.replaceState(null, "", url);
          said("The link is in the address bar");
        }
      });
    }
    rows.forEach(function (r) {
      var i = +r.getAttribute("data-i"), a = r.querySelector(".tl-link");
      // clicking a tour: the pale circle of every other page link takes it (with the tour's name, and its length
      // above, data-pt-lead). The tour page's own big photo starts loading at once, so it is ready when it opens.
      if (a) a.addEventListener("click", function (e) {
        if (leaving || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button > 0) return;
        var t = data.tours[i];
        if (t[8]) { var pre = new Image(); pre.src = base + t[8]; }
      });
    });

    // ---- "Show my tours": lift, then place. Lift: the sentence's other words and its question fade away, and its
    // answers stay where they are, as pills lifted a little off the page. Place: the planner is already there
    // underneath (its fields empty where an answer is on its way); the dark and the photos dissolve, and the pills
    // go one after another, in the order the planner fills (who's coming, how long, the month, the moments), each
    // on its own gentle curve to its own field. On the way
    // each pill reshapes into its field (size, corners, colour) and its words give way to the field's own ("January"
    // to "Jan"), so it arrives looking exactly like the field, which then simply takes over.
    var flights = function () {
      var out = [], add = function (src, text, key, target, hidden) {
        if (src && target) out.push({ src: src, text: text, key: key, target: target, hidden: !!hidden });
      };
      // in the order the fields fill the planner: who's coming, how long, the month, then the moments
      if (s.who >= 0) add(blanks[0], WHO[s.who], "who", selWho.closest(".tp-sel"));
      if (s.len >= 0) add(blanks[2], LEN[s.len][0], "len", selLen.closest(".tp-sel"));
      if (s.month >= 0) add(blanks[1], whenText(), "month", planSl.tip);   // into the slider's label over its handle
      var more = blanks[3].querySelector('.tf-wd[data-w="+"], .tf-wd[data-w="*"]');
      s.love.forEach(function (w) {
        var src = blanks[3].querySelector('.tf-wd[data-w="' + w.replace(/"/g, "") + '"]');
        add(src || more, moSay(w), "w:" + w, tf.querySelector('.tp-w[data-w="' + w.replace(/"/g, "") + '"]'), !src);
      });
      return out;
    };
    // the copies, exactly over the pills (a pill that wraps onto two lines straightens out into one), which hide
    var lift = function (list) {
      var ghosts = list.map(function (f) {
        var r = f.src.getClientRects()[0] || f.src.getBoundingClientRect(), cs = getComputedStyle(f.src);
        var g = d.createElement("div"), w = d.createElement("span");
        g.className = "tf-ghost";
        w.className = "tf-gw";
        w.textContent = f.text;
        w.style.cssText = "left:" + cs.paddingLeft + ";transform:translateY(-50%);font-family:" + cs.fontFamily + ";font-size:" + cs.fontSize +
          ";font-style:" + (f.hidden ? "normal" : cs.fontStyle) + ";color:" + cs.color;
        g.appendChild(w);
        g.style.cssText = "left:" + r.left.toFixed(1) + "px;top:" + r.top.toFixed(1) + "px;height:" + r.height.toFixed(1) + "px;width:" +
          r.width.toFixed(1) + "px;border-radius:" + cs.borderTopLeftRadius + ";background-color:" + cs.backgroundColor + ";box-shadow:" + cs.boxShadow;
        body.appendChild(g);
        var full = w.offsetWidth + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
        if (full > r.width + 1) g.style.width = full.toFixed(1) + "px";
        if (f.hidden) g.style.opacity = "0";   // the moments behind "and 3 more" appear as they go
        return g;
      });
      list.forEach(function (f) { f.src.classList.add("gone"); });
      return ghosts;
    };
    // the intro's look on a layer of its own, exactly where it was: its photos and the sentence with its question,
    // moved there (not copied), and put back once the layer has gone
    var topBox = tf.querySelector(".tf-top");
    var hang = function () {
      var c = d.createElement("div"), hold = d.createElement("div"), r = topBox.getBoundingClientRect();
      // the photos are part-way through their slow drift: they keep exactly the look they have now (moving an
      // element would otherwise snap its drift to the end)
      if (bg) [].forEach.call(bg.querySelectorAll("img"), function (im) {
        var cs = getComputedStyle(im);
        im.style.transition = "none";
        im.style.transform = cs.transform;
        im.style.opacity = cs.opacity;
      });
      c.className = "tf-curtain tf-intro tf-dark";
      c.setAttribute("aria-hidden", "true");
      hold.className = "tf-hold";
      hold.style.cssText = "left:" + r.left.toFixed(1) + "px;top:" + r.top.toFixed(1) + "px;width:" + r.width.toFixed(1) + "px";
      if (bg) c.appendChild(bg);
      hold.appendChild(topBox);
      c.appendChild(hold);
      body.appendChild(c);
      return c;
    };
    var unhang = function (c) {
      tf.insertBefore(topBox, tp);
      if (bg) {
        tf.insertBefore(bg, topBox);
        [].forEach.call(bg.querySelectorAll("img"), function (im) { im.style.transition = im.style.transform = im.style.opacity = ""; });
      }
      c.remove();
    };
    // the field taking its answer, the moment its pill lands on it
    var land = function (f) {
      var field = f.target;
      if (f.key === "who") selWho.value = String(s.who);
      else if (f.key === "len") selLen.value = String(s.len);
      else if (f.key === "month") { planSl.wait(false); field = slHost.querySelector(".sl-th"); }
      else field.setAttribute("aria-pressed", "true");
      field.classList.remove("tp-wait", "tp-got");
      void field.offsetWidth;
      field.classList.add("tp-got");
    };
    // each pill, after the lift, on its own curve to its field: one after another (flights() sets the order). A
    // moment becomes its photo box: the box's photo shows through early, as the pill opens out into the square.
    var fly = function (list, ghosts) {
      var left = ghosts.length, rise = 260, gap = Math.max(55, Math.min(110, 450 / ghosts.length));
      var row = wordsBox ? wordsBox.getBoundingClientRect() : null;
      ghosts.forEach(function (g, k) {
        var f = list[k], t = f.target, gr = g.getBoundingClientRect(), sel = t.matches(".tp-sel"), tile = t.matches(".tp-w");
        var b = t.getBoundingClientRect(), tr = { left: b.left, top: b.top, width: b.width, height: b.height };
        // a box further along the row than the screen shows: the pill slips into the row at its edge and fades there
        var tucked = tile && row && tr.left > row.right - 24;
        if (tucked) tr.left = row.right - tr.width * .55;
        var dur = tile ? 920 : 800;
        // the field as it will look once it has the answer: a copy of it, laid inside the pill, that fades in as it lands
        var c = t.cloneNode(true);
        c.removeAttribute("id");
        [].forEach.call(c.querySelectorAll("[id]"), function (x) { x.removeAttribute("id"); });
        c.classList.remove("tp-got", "tp-wait");
        c.classList.add("tf-gf");
        // a photo box's photo shows straight away, in the copy and in the box it lands on (never held back by the
        // photos' fade-in, which would leave a grey square and then fade the photo in again after landing)
        [].forEach.call(c.querySelectorAll("img"), function (im) { im.classList.remove("img-wait", "img-in"); im.loading = "eager"; });
        [].forEach.call(t.querySelectorAll("img"), function (im) { im.classList.remove("img-wait"); im.loading = "eager"; });
        c.setAttribute("aria-hidden", "true");
        if (sel) c.querySelector("select").value = String(f.key === "who" ? s.who : s.len);
        else c.setAttribute("aria-pressed", "true");
        // centred in the pill, so the pill opening out reveals it from the middle
        c.style.cssText += ";width:" + tr.width.toFixed(1) + "px;height:" + tr.height.toFixed(1) + "px;left:50%;top:50%;transform:translate(-50%, -50%)";
        g.appendChild(c);
        var face = getComputedStyle(sel ? c.querySelector("select") : c), w = g.firstChild;
        var k2 = (parseFloat(face.fontSize) || 15) / (parseFloat(w.style.fontSize) || 40);
        var delay = rise + k * gap, ease = "cubic-bezier(.45, 0, .2, 1)";
        // the curve: through a point a little above the straight line between the two
        var dist = Math.hypot(tr.left - gr.left, tr.top - gr.top), arc = Math.min(70, dist * .2);
        var px = function (v) { return v.toFixed(1) + "px"; };
        var box = [
          { left: px(gr.left), top: px(gr.top), width: px(gr.width), height: px(gr.height), borderRadius: g.style.borderRadius,
            backgroundColor: g.style.backgroundColor, opacity: f.hidden ? 0 : 1 },   // (its shadow carries on from the lift)
          { offset: .3, opacity: 1 },
          { offset: .5, left: px((gr.left + tr.left) / 2), top: px((gr.top + tr.top) / 2 - arc),
            width: px((gr.width + tr.width) / 2), height: px((gr.height + tr.height) / 2) },
          { left: px(tr.left), top: px(tr.top), width: px(tr.width), height: px(tr.height), borderRadius: face.borderTopLeftRadius,
            backgroundColor: face.backgroundColor, boxShadow: "0 0 0 rgba(0, 0, 0, 0)", opacity: tucked ? 0 : 1 }
        ];
        if (tucked) box.splice(3, 0, { offset: .72, opacity: 1 });
        // lift: a pill rises off the page as the words round it fade (a little bigger, a deeper shadow), then sets off
        g.animate([{ transform: "scale(1)" }, { transform: "scale(1.05)", offset: delay / (delay + dur) }, { transform: "scale(1)" }],
          { duration: delay + dur, easing: "ease-out", fill: "forwards" });
        g.animate([{ boxShadow: g.style.boxShadow }, { boxShadow: "0 16px 34px rgba(0, 0, 0, .24)" }], { duration: rise, fill: "forwards" });
        // its words shrink towards the field's size and give way, half way, to the field's own (for a photo box,
        // sooner and more gently: the photo shows through as the pill opens out)
        var out = tile ? [.18, .42] : [.28, .55], inn = tile ? [.26, .74] : [.5, .88];
        w.animate([{ transform: "translateY(-50%) scale(1)", opacity: 1 }, { opacity: 1, offset: out[0] }, { opacity: 0, offset: out[1] },
          { transform: "translateY(-50%) scale(" + k2.toFixed(3) + ")", opacity: 0 }], { duration: dur, delay: delay, easing: ease, fill: "both" });
        c.animate([{ opacity: 0 }, { opacity: 0, offset: inn[0] }, { opacity: 1, offset: inn[1] }, { opacity: 1 }],
          { duration: dur, delay: delay, easing: ease, fill: "both" });
        g.animate(box, { duration: dur, delay: delay, easing: ease, fill: "both" }).onfinish = function () {
          land(f);
          g.remove();
          if (--left === 0) { inFlight = null; [].forEach.call(topBox.querySelectorAll(".gone"), function (x) { x.classList.remove("gone"); }); }
        };
      });
    };
    var reveal = function () {
      if (!intro()) return;
      try { sessionStorage.setItem("sbTf", "1"); } catch (err) { /* asks again next time */ }
      // from here the page scrolls normally, and Back from a tour returns to the same spot in the list
      if ("scrollRestoration" in history) history.scrollRestoration = "auto";
      clearTimeout(bgTimer);
      warm();
      front();
      var still = calmDest || !Element.prototype.animate;
      var fl = still ? [] : flights(), ghosts = fl.length ? lift(fl) : [];
      inFlight = fl.length ? {
        who: fl.some(function (f) { return f.key === "who"; }), len: fl.some(function (f) { return f.key === "len"; }),
        month: fl.some(function (f) { return f.key === "month"; }),
        words: fl.filter(function (f) { return f.key.indexOf("w:") === 0; }).map(function (f) { return f.key.slice(2); })
      } : null;
      var curtain = still ? null : hang();
      // underneath, the page is the planner from this moment. The page's full-screen photo stays hidden (the
      // planner takes the top), so the header changes to its look on white, not the see-through one over a photo.
      html.classList.add("tf-fading");
      html.classList.remove("tf-intro", "tf-dark");
      html.classList.add("tf-after");
      body.classList.remove("over-photo");
      if (wordsBox) wordsBox.scrollLeft = 0;   // the moments' row at its start (before the pills aim at their boxes)
      window.scrollTo({ top: 0, behavior: "instant" });
      // the fields start empty where an answer is on its way to them (a drop-down shows nothing, not "Anyone")
      selWho.value = inFlight && inFlight.who ? "-1" : String(s.who);
      selLen.value = inFlight && inFlight.len ? "-1" : String(s.len);
      selWho.closest(".tp-sel").classList.toggle("tp-wait", !!(inFlight && inFlight.who));
      selLen.closest(".tp-sel").classList.toggle("tp-wait", !!(inFlight && inFlight.len));
      // the slider waits at the month the pill is bringing (the label already says it, hidden until the pill lands)
      planSl.set(slV());
      planSl.wait(!!(inFlight && inFlight.month));
      anyBtn.setAttribute("aria-pressed", s.month < 0 ? "true" : "false");
      wBtns.forEach(function (b) {
        var w = b.getAttribute("data-w");
        b.setAttribute("aria-pressed", s.love.indexOf(w) >= 0 && !(inFlight && inFlight.words.indexOf(w) >= 0) ? "true" : "false");
      });
      if (!still) tp.classList.add("tp-in");   // (the list is already in order: it was sorted after every answer)
      if (ghosts.length) fly(fl, ghosts);
      if (curtain) {
        // lift: the sentence's other words and its question fade quickly, leaving the answers' pills; then the dark
        // and the photos dissolve, uncovering the planner, while the pills set off
        curtain.lastChild.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: "ease-out", fill: "forwards" });
        curtain.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 700, delay: 200, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" })
          .onfinish = function () { unhang(curtain); };
      }
      setTimeout(function () { html.classList.remove("tf-fading"); }, 1000);
    };
    // "Show my tours" is a point on the path: Back brings the sentence back, with its answers, and Forward the
    // list again. The sentence's own point is marked, so only coming back to it brings it back (a Back from the
    // menu or a place's card shown over the list leaves the list as it is).
    var unreveal = function () {
      if (intro()) return;
      html.classList.remove("tf-after", "tf-fading");
      html.classList.add("tf-intro", "tf-dark");
      body.classList.add("over-photo");
      tp.classList.remove("tp-in");
      if ("scrollRestoration" in history) history.scrollRestoration = "manual";
      window.scrollTo({ top: 0, behavior: "instant" });
      draw(-1);
      front();
      bgShow(s.love[0] || data.words[0]);
      cycle();
    };
    if (intro()) { try { history.replaceState({ sbTf: "sentence" }, ""); } catch (err) { /* Back leaves the page */ } }
    if (showBtn) showBtn.addEventListener("click", function () {
      if (!intro()) return;
      reveal();
      try { history.pushState({ sbTf: "list" }, ""); } catch (err) { /* Back leaves the page */ }
    });
    window.addEventListener("popstate", function (e) {
      var st = e.state && e.state.sbTf;
      if (st === "sentence") unreveal();
      else if (st === "list" && intro()) reveal();
    });

    // the old "Day tours" link: straight to the day trips
    var dayTrips = function () {
      if (location.hash !== "#wildlife") return false;
      tab = 1;
      return true;
    };
    var jump = dayTrips();
    draw(-1);
    front();
    if (intro()) {
      window.scrollTo({ top: 0, behavior: "instant" });
      bgShow(s.love[0] || data.words[0]);
      cycle();
    }
    // arriving on #wildlife, #planner or #find (from "Want it all?" or the retired mix page): open right there (a
    // jump, not the smooth scroll, as with any link to a spot on a page). The full-screen sentence is already at
    // the top, so it needs no jump.
    if (!intro() && (jump || location.hash === "#planner")) tp.scrollIntoView({ block: "start", behavior: "instant" });
    window.addEventListener("hashchange", function () {
      if (!dayTrips()) return;
      drawList();
      if (intro()) reveal();
      tp.scrollIntoView();
    });
  });

  // ---- contact form: a sentence from the tour finder (?trip=…&tour=…), or ?mix=… from old links to the retired mix page, is
  // written into the message, and the tour picked in the list, so nobody has to type it again
  (function () {
    var form = d.querySelector(".plan-form");
    if (!form || !location.search || !window.URLSearchParams) return;
    var q = new URLSearchParams(location.search), msg = form.querySelector("textarea[name=message]"), sel = form.querySelector("select[name=tour]");
    var trip = q.get("trip"), mix = q.get("mix"), tour = q.get("tour");
    if (msg && !msg.value) {
      if (trip) msg.value = trip + "\n\n";
      else if (mix) msg.value = "I want a trip full of " + mix.split(",").join(", ") + ".\n\n";
    }
    if (sel && tour) [].forEach.call(sel.options, function (o) { if (o.text === tour) sel.value = o.value; });
  })();

  // ---- About us (layout "about"; build.py about_open, about_since, about_chapters): the page as a journey in chapters.
  // Photos move at different depths as you scroll (parallax), things rise in as they come into view, the numbers
  // count up. (Guests' words, one at a time, are further down: the home page has them too.)
  if (body.classList.contains("layout-about")) (function () {
    var calm = calmMotion(), vh = window.innerHeight, busy = false;

    // parallax: [element, depth, how far it may move as a share of its frame (0 = no limit)]. Each moves by its
    // distance from the middle of the screen times its depth, measured on its still frame (never on itself).
    var par = [];
    var add = function (sel, depth, limit) { d.querySelectorAll(sel).forEach(function (el) { par.push([el, depth, limit]); }); };
    add(".layout-about .who .gallery figure:nth-child(1)", .06, 0);
    add(".layout-about .who .gallery figure:nth-child(2)", .18, 0);
    add(".layout-about .who .gallery figure:nth-child(3)", .32, 0);
    add(".layout-about :is(.window, .end) .gallery.n1 img", .3, .115);
    add(".ab-year", .3, 0);
    add(".layout-about .letter .gallery img", .1, .065);
    add(".layout-about .footprints .gallery.n1 img", .22, .11);
    add(".layout-about .footprints .gallery.n3 figure:nth-child(1)", .04, 0);
    add(".layout-about .footprints .gallery.n3 figure:nth-child(2)", .13, 0);
    add(".layout-about .footprints .gallery.n3 figure:nth-child(3)", .08, 0);
    var openImg = d.querySelector(".ab-open-bg img"), openBox = d.querySelector(".ab-open");
    // the full-width photo windows (and the finale): the photo settles from a slight zoom as it passes through the
    // screen, and the words rise a little faster than the page
    var windows = [].slice.call(d.querySelectorAll(".layout-about .window, .layout-about .end"));
    var drift = function () {
      if (openImg && openBox) openImg.style.setProperty("--py", (Math.min(window.scrollY, openBox.offsetHeight) * .32).toFixed(1) + "px");
      windows.forEach(function (w) {
        var r = w.getBoundingClientRect();
        if (r.bottom < 0 || r.top > vh) return;
        var k = Math.max(0, Math.min(1, (vh - r.top) / (vh + r.height)));
        w.style.setProperty("--ps", (1.16 - .16 * k).toFixed(4));
        w.style.setProperty("--ty", ((.5 - k) * 90).toFixed(1) + "px");
      });
      par.forEach(function (p) {
        var el = p[0], ref = el.closest(".gallery") || el.closest(".chapter") || el.parentNode, r = ref.getBoundingClientRect();
        if (r.bottom < -300 || r.top > vh + 300) return;
        // on small screens everything moves about a third as far, so photos never drift over the words
        var v = -((r.top + r.height / 2) - vh / 2) * p[1] * (window.innerWidth < 980 ? .35 : 1);
        if (p[2]) { var lim = el.parentNode.offsetHeight * p[2]; v = Math.max(-lim, Math.min(lim, v)); }
        el.style.setProperty("--py", v.toFixed(1) + "px");
      });
    };

    // rise in as they come into view
    if (!calm && "IntersectionObserver" in window) {
      var seen = new IntersectionObserver(function (list) {
        list.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); seen.unobserve(e.target); } });
      }, { rootMargin: "0px 0px -8% 0px", threshold: .12 });
      d.querySelectorAll(".layout-about .chapter .wrap > :not(ul):not(.ab-since), .layout-about .chapter .wrap > ul > li, .layout-about .ab-stats li")
        .forEach(function (el) {
          var k = [].indexOf.call(el.parentNode.children, el);
          if (el.tagName === "LI") el.style.transitionDelay = ((k % 6) * .07).toFixed(2) + "s";
          el.classList.add("rv");
          seen.observe(el);
        });
    }

    // the numbers count up the first time they come into view
    var stats = [].slice.call(d.querySelectorAll(".ab-stats strong[data-to]"));
    var fmt = function (el, n) {
      var s = String(n), pad = +el.getAttribute("data-pad") || 0;
      while (s.length < pad) s = "0" + s;
      return (el.getAttribute("data-pre") || "") + s + (el.getAttribute("data-suf") || "");
    };
    if (stats.length && !calm && "IntersectionObserver" in window) {
      stats.forEach(function (el) { el.textContent = fmt(el, 0); });
      var counted = new IntersectionObserver(function (list) {
        if (!list.some(function (e) { return e.isIntersecting; })) return;
        counted.disconnect();
        var t0 = 0;
        var tick = function (t) {
          if (!t0) t0 = t;
          var k = Math.min(1, (t - t0) / 1700), ease = 1 - Math.pow(1 - k, 3);
          stats.forEach(function (el) { el.textContent = fmt(el, Math.round(+el.getAttribute("data-to") * ease)); });
          if (k < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }, { threshold: .4 });
      counted.observe(stats[0].closest(".ab-stats"));
    }

    var frame = function () { busy = false; vh = window.innerHeight; if (!calm) drift(); };
    window.addEventListener("scroll", function () { if (!busy) { busy = true; requestAnimationFrame(frame); } }, { passive: true });
    window.addEventListener("resize", frame);
    window.addEventListener("load", frame);
    frame();
  })();

  // ---- "Places our guests love" on the home page (build.py place_show): the main places one at a time, full
  // screen, as a 3D scene seen through a camera (site.css .place-show). The names along the bottom, the arrows, a
  // swipe or the arrow keys change place: the camera flies forward through the scene (back for "previous"). While
  // the section is on screen it moves on by itself: the line over the current name fills (CSS), and when it is
  // full the next place comes. It waits while you point at the prints, use the bar or the keyboard.
  // The camera: it turns a little towards the pointer, drifts slowly on its own when nothing moves it, follows a
  // finger dragging sideways on phones, and comes closer as the section scrolls up the screen. It only runs while
  // the section is on screen, and never for people who asked for less motion. The other places' photos load once
  // the section is near.
  d.querySelectorAll("[data-sx]").forEach(function (sec) {
    var slides = [].slice.call(sec.querySelectorAll(".sx-slide")), tabs = [].slice.call(sec.querySelectorAll(".sx-tab"));
    var bgs = [].slice.call(sec.querySelectorAll(".sx-bgs img")), count = sec.querySelector(".sx-count b");
    var cam = sec.querySelector(".sx-cam"), stage = sec.querySelector(".sx-stage");
    var n = slides.length, i = 0, calm = calmMotion(), setT = 0, seen = false, near = false, over = false, inside = false;
    var offT = [];
    if (!n || !cam) return;
    var pad2 = function (k) { return (k < 10 ? "0" : "") + k; };
    var loadAll = function () {
      sec.querySelectorAll("img[data-src]").forEach(function (img) {
        if (img.hasAttribute("data-srcset")) { img.srcset = img.getAttribute("data-srcset"); img.removeAttribute("data-srcset"); }
        img.src = img.getAttribute("data-src");
        img.removeAttribute("data-src");
      });
    };
    var land = function () { clearTimeout(setT); setT = setTimeout(function () { slides[i].classList.add("set"); }, calm ? 0 : 1700); };
    // dir: 1 = fly forward (the next place), -1 = back
    var show = function (k, dir) {
      k = (k + n) % n;
      if (k === i && slides[i].classList.contains("on")) return;
      sec.classList.toggle("sx-back", dir < 0);
      sec.classList.remove("sx-focus");
      // the new place has to be waiting at the right end of the flight before it sets off
      void slides[k].offsetWidth;
      var old = slides[i];
      if (old !== slides[k] && old.classList.contains("on")) {
        old.classList.remove("on", "set");
        old.classList.add("off");
        clearTimeout(offT[i]);
        offT[i] = setTimeout(function () { old.classList.remove("off"); }, 1150);
        old.setAttribute("aria-hidden", "true");
        old.setAttribute("tabindex", "-1");
      }
      i = k;
      clearTimeout(offT[i]);
      slides[i].classList.remove("off");
      slides[i].classList.add("on");
      slides[i].removeAttribute("aria-hidden");
      slides[i].removeAttribute("tabindex");
      tabs.forEach(function (t, j) { t.classList.toggle("on", j === i); if (j === i) t.setAttribute("aria-current", "true"); else t.removeAttribute("aria-current"); });
      bgs.forEach(function (b, j) { b.classList.toggle("on", j === i); });
      if (count) count.textContent = pad2(i + 1);
      land();
    };
    var run = function () { sec.classList.toggle("sx-run", seen && !over && !inside && !d.hidden); };
    tabs.forEach(function (t, j) {
      t.addEventListener("click", function () { show(j, j < i ? -1 : 1); });
      // the line over the current name has filled up: on to the next place
      t.addEventListener("animationend", function () { if (j === i && sec.classList.contains("sx-run")) show(i + 1, 1); });
    });
    sec.querySelector(".sx-prev").addEventListener("click", function () { show(i - 1, -1); });
    sec.querySelector(".sx-next").addEventListener("click", function () { show(i + 1, 1); });
    sec.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight") { show(i + 1, 1); e.preventDefault(); }
      else if (e.key === "ArrowLeft") { show(i - 1, -1); e.preventDefault(); }
    });
    // pointing at the prints pulls focus to them (and holds the place still); so does the bar or the keyboard
    slides.forEach(function (s) {
      s.addEventListener("mouseenter", function () { over = true; run(); if (s.classList.contains("on")) sec.classList.add("sx-focus"); });
      s.addEventListener("mouseleave", function () { over = false; run(); sec.classList.remove("sx-focus"); });
    });
    var bar = sec.querySelector(".sx-bar");
    bar.addEventListener("mouseenter", function () { over = true; run(); });
    bar.addEventListener("mouseleave", function () { over = false; run(); });
    sec.addEventListener("focusin", function () { inside = true; run(); });
    sec.addEventListener("focusout", function (e) { if (!sec.contains(e.relatedTarget)) { inside = false; run(); } });
    d.addEventListener("visibilitychange", run);

    // the camera
    var cur = { x: 0, y: 0 }, aim = { x: 0, y: 0 }, led = false, raf = 0, t0 = 0;
    var frame = function (t) {
      raf = 0;
      if (!near) return;
      if (!t0) t0 = t;
      if (!led) {   // nothing is moving it: a slow drift, never quite repeating
        var s = (t - t0) / 1000;
        aim.x = Math.sin(s * .23) * .32 + Math.sin(s * .071) * .14;
        aim.y = Math.cos(s * .17) * .2;
      }
      cur.x += (aim.x - cur.x) * .055;
      cur.y += (aim.y - cur.y) * .055;
      var r = sec.getBoundingClientRect(), vh = window.innerHeight;
      // 0 while the section's top is at the bottom of the screen, .5 when it fills the screen, 1 when it has gone
      var p = Math.max(0, Math.min(1, (vh - r.top) / (vh + r.height)));
      var dolly = (p - .5) * 340, tilt = (p - .5) * -7;
      cam.style.transform = "translate3d(" + (cur.x * -16).toFixed(2) + "px," + (cur.y * -10).toFixed(2) + "px," + dolly.toFixed(1) + "px) " +
        "rotateX(" + (cur.y * -4.5 + tilt).toFixed(3) + "deg) rotateY(" + (cur.x * 7).toFixed(3) + "deg)";
      sec.style.setProperty("--px", cur.x.toFixed(4));
      sec.style.setProperty("--py", cur.y.toFixed(4));
      raf = requestAnimationFrame(frame);
    };
    var wake = function () { if (!raf && near && !calm) raf = requestAnimationFrame(frame); };
    sec.addEventListener("pointermove", function (e) {
      if (e.pointerType !== "mouse") return;
      var r = sec.getBoundingClientRect();
      aim.x = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - .5) * 2));
      aim.y = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height - .5) * 2));
      led = true;
    });
    sec.addEventListener("pointerleave", function () { led = false; });

    // swipe sideways (phones): the camera follows the finger, and far enough is the next or previous place;
    // the tap that ends a swipe doesn't open the place
    var sx = 0, sy = 0, swiped = false;
    stage.addEventListener("touchstart", function (e) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; swiped = false; }, { passive: true });
    stage.addEventListener("touchmove", function (e) {
      var dx = e.touches[0].clientX - sx, dy = e.touches[0].clientY - sy;
      if (Math.abs(dx) > Math.abs(dy)) { led = true; aim.x = Math.max(-1, Math.min(1, -dx / 140)); aim.y = 0; }
    }, { passive: true });
    stage.addEventListener("touchend", function (e) {
      var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
      led = false;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) { swiped = true; show(i + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1); }
    }, { passive: true });
    stage.addEventListener("click", function (e) { if (swiped) { e.preventDefault(); swiped = false; } }, true);

    if (!calm) sec.classList.add("sx-auto");
    if ("IntersectionObserver" in window) {
      // the first place flies in when the section first comes into view
      if (!calm) slides[0].classList.remove("on");
      new IntersectionObserver(function (es, io) {
        if (es[0].isIntersecting) { loadAll(); io.disconnect(); }
      }, { rootMargin: "100% 0px" }).observe(sec);
      new IntersectionObserver(function (es) { near = es[0].isIntersecting; wake(); }).observe(sec);
      new IntersectionObserver(function (es) {
        seen = es[0].isIntersecting;
        if (seen && !slides[i].classList.contains("on")) show(i, 1);
        run();
      }, { threshold: .45 }).observe(sec);
    } else {
      loadAll();
      land();
    }
  });

  // ---- guests' words ("::: band guests" around {{testimonials}}, on the home and About pages; build.py
  // testimonials): one review at a time, large. Under it every guest's face in a row, newest trip first:
  // pointing at a face (or tapping it) brings that guest's words into the middle, and the arrows or the
  // keyboard's arrow keys step along. "Families / Couples / Friends" keep only those guests. It opens on a
  // random guest and moves on by itself every 8 s to another random one (each guest once before any comes
  // round again) while on screen and nobody is pointing at it; the row glides to the new face. Once someone
  // picks a face, an arrow or a filter it stays where they put it. Nothing moves by itself for people who
  // asked for less motion. Only the arrows and the moving-on scroll the row (pointing never does: the faces
  // would slide under the mouse).
  d.querySelectorAll(".guests .quotes").forEach(function (box) {
    var gw = box.closest(".gw"), nav = gw && gw.querySelector(".gw-nav"), row = nav && nav.querySelector(".gw-faces");
    var qs = [].slice.call(box.querySelectorAll(".quote")), n = qs.length, i = 0, peek = 0, anim = 0, bag = [];
    var seen = true, held = false, over = false, calm = calmMotion();
    if (n < 2 || !row) return;
    box.classList.add("ab-q");
    gw.classList.add("gw-js");
    var faces = [].slice.call(row.querySelectorAll(".gw-f")), marks = [].slice.call(row.querySelectorAll(".gw-yr"));
    var pills = [].slice.call(gw.querySelectorAll(".gw-who button"));
    var faceOf = function (k) { return faces.filter(function (f) { return +f.getAttribute("data-i") === k; })[0]; };
    var list = qs.map(function (q, k) { return k; });   // the guests the filter lets through, in row order
    // the row's own glide: eased in and out, longer for longer trips (0.45 to 1.5 s), so a jump across the
    // years reads as the faces sweeping past rather than a snap. A finger on the row stops it at once.
    var glide = function (x) {
      cancelAnimationFrame(anim);
      var from = row.scrollLeft, to = Math.max(0, Math.min(row.scrollWidth - row.clientWidth, x)), dist = to - from, t0 = 0;
      if (calm || Math.abs(dist) < 1) { row.scrollLeft = to; return; }
      var dur = Math.min(1500, 450 + Math.abs(dist) * 0.3);
      var ease = function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
      var frame = function (now) {
        if (!t0) t0 = now;
        var t = Math.min(1, (now - t0) / dur);
        row.scrollLeft = from + dist * ease(t);
        if (t < 1) anim = requestAnimationFrame(frame);
      };
      anim = requestAnimationFrame(frame);
    };
    var centre = function (f, smooth) {
      if (!f || row.scrollWidth <= row.clientWidth + 2) return;
      var x = f.offsetLeft + f.offsetWidth / 2 - row.clientWidth / 2;
      if (smooth) glide(x); else { cancelAnimationFrame(anim); row.scrollLeft = x; }
    };
    // on a tour page, the guests whose trip was close to this tour (build.py tour_guests, "tours" column)
    var near = faces.filter(function (f) { return f.hasAttribute("data-near"); }).map(function (f) { return +f.getAttribute("data-i"); });
    var mix = function (a) {
      for (var x = a.length - 1; x > 0; x--) { var y = Math.floor(Math.random() * (x + 1)), c = a[x]; a[x] = a[y]; a[y] = c; }
      return a;
    };
    // the next random guest: a shuffled round of everyone the filter lets through, then a new round. In the
    // first round on a tour page the guests close to this tour come first (the bag is taken from the end).
    var firstRound = true;
    var pick = function () {
      if (!bag.length) {
        bag = mix(list.filter(function (k) { return k !== i; }));
        if (firstRound && near.length) bag = bag.filter(function (k) { return near.indexOf(k) < 0; }).concat(bag.filter(function (k) { return near.indexOf(k) >= 0; }));
        firstRound = false;
      }
      return bag.length ? bag.pop() : i;
    };
    var show = function (k, scroll) {
      i = k;
      qs.forEach(function (q, j) { q.classList.toggle("on", j === i); q.setAttribute("aria-hidden", j === i ? "false" : "true"); });
      faces.forEach(function (f) {
        var on = +f.getAttribute("data-i") === i;
        f.classList.toggle("on", on);
        f.tabIndex = on ? 0 : -1;
        if (on) f.setAttribute("aria-current", "true"); else f.removeAttribute("aria-current");
      });
      if (scroll) centre(faceOf(i), true);
    };
    var step = function (by) {
      var p = list.indexOf(i), m = list.length;
      show(list[p < 0 ? 0 : ((p + by) % m + m) % m], true);
    };
    // the moving-on runs off the small line under the guest (.gw-clock), which fills in 8 s: when it is full the
    // next guest comes. Pointing at the quote or the row, or the section being off screen, pauses the line (and
    // so the clock). Once someone picks a face, an arrow or a filter, or swipes, the line fades away.
    var clock = gw.querySelector(".gw-clock"), fill = clock && clock.firstElementChild;
    var pause = function () { if (clock) clock.classList.toggle("paused", over || !seen); };
    var auto = function () {   // the line starts again from empty
      if (!fill || calm || held) return;
      clock.classList.remove("go");
      void fill.offsetWidth;
      clock.classList.add("go");
      pause();
    };
    if (fill) fill.addEventListener("animationend", function () { if (!held) { show(pick(), true); auto(); } });
    var hold = function () { held = true; gw.classList.add("gw-held"); if (clock) clock.classList.remove("go"); };
    // phones: the row is wider than the screen and has no arrows, so a line under it says "Swipe to see all
    // 58 guests" and the row peeks once (a little way along and back) when it first comes fully into view.
    // Both stop as soon as the guest swipes the row, which also stops the moving-on.
    var hint = gw.querySelector(".gw-swipe"), hintN = hint && hint.querySelector("b"), swiped = false;
    var fits = function () { return row.scrollWidth <= row.clientWidth + 2; };
    var sayHint = function () {
      row.classList.toggle("can-drag", !fits());
      if (!hint) return;
      if (hintN) hintN.textContent = list.length;
      hint.hidden = fits();
    };
    var touched = function () { if (swiped) return; swiped = true; gw.classList.add("gw-swiped"); hold(); };
    row.addEventListener("touchstart", function () { cancelAnimationFrame(anim); touched(); }, { passive: true });
    row.addEventListener("wheel", function (e) { if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { cancelAnimationFrame(anim); touched(); } }, { passive: true });
    // computers: the row can be dragged with the mouse like a finger swipes it: press, pull sideways, let go, and it
    // coasts to a stop. A press that hardly moves (under 6px) is still a click on a face. The click that ends a real
    // drag picks nothing, and resting on a face shows nobody while the row is moving under the mouse.
    var drag = null, dragged = false, movedAt = -1e9;   // (when a drag or its coast last moved the row)
    row.addEventListener("pointerdown", function (e) {
      if (e.pointerType !== "mouse" || e.button !== 0 || fits()) return;
      cancelAnimationFrame(anim);
      drag = { x: e.clientX, left: row.scrollLeft, id: e.pointerId, pts: [[e.timeStamp, e.clientX]] };
      dragged = false;
    });
    row.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var dx = e.clientX - drag.x;
      if (!dragged) {
        if (Math.abs(dx) < 6) return;
        dragged = true;
        clearTimeout(peek);
        try { row.setPointerCapture(drag.id); } catch (err) { /* follows the mouse while it is over the row */ }
        gw.classList.add("gw-dragging");
        touched();
      }
      row.scrollLeft = drag.left - dx;
      movedAt = e.timeStamp;
      drag.pts.push([e.timeStamp, e.clientX]);
      if (drag.pts.length > 8) drag.pts.shift();
    });
    var letGo = function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var pts = drag.pts, last = pts[pts.length - 1];
      drag = null;
      gw.classList.remove("gw-dragging");
      if (!dragged) return;
      // the speed of the last tenth of a second of the drag (none if the mouse had stopped), then a soft coast
      var recent = pts.filter(function (p) { return last[0] - p[0] <= 100; }), first = recent[0];
      var v = last[0] > first[0] && e.timeStamp - last[0] < 80 ? -(last[1] - first[1]) / (last[0] - first[0]) : 0;   // px a ms
      if (calm || Math.abs(v) < 0.05) return;
      v = Math.max(-4, Math.min(4, v));
      var t0 = 0;
      var coast = function (now) {
        if (t0) { var dt = Math.min(40, now - t0); row.scrollLeft += v * dt; v *= Math.pow(0.94, dt / 16); movedAt = now; }
        t0 = now;
        if (Math.abs(v) > 0.02) anim = requestAnimationFrame(coast);
      };
      anim = requestAnimationFrame(coast);
    };
    row.addEventListener("pointerup", letGo);
    row.addEventListener("pointercancel", letGo);
    row.addEventListener("click", function (e) { if (dragged) { e.stopPropagation(); e.preventDefault(); dragged = false; } }, true);
    row.addEventListener("dragstart", function (e) { e.preventDefault(); });   // (no ghost picture of a face)
    if (!calm && "IntersectionObserver" in window && window.matchMedia("(max-width: 760px)").matches) {
      var nudge = new IntersectionObserver(function (es) {
        if (!es[0].isIntersecting) return;
        nudge.disconnect();
        setTimeout(function () {
          if (swiped || fits()) return;
          var x = row.scrollLeft, there = x + 76 <= row.scrollWidth - row.clientWidth ? 76 : -76;
          glide(x + there);
          setTimeout(function () { if (!swiped) glide(x); }, 750);
        }, 600);
      }, { threshold: 0.95 });
      nudge.observe(row);
    }
    // a new width (a phone turned sideways) puts the chosen face back in the middle, unless the guest has been
    // swiping (a phone's address bar coming and going also fires resize, but without changing the row's width)
    var rowW = row.clientWidth;
    window.addEventListener("resize", function () {
      sayHint();
      if (row.clientWidth !== rowW) { rowW = row.clientWidth; if (!swiped) centre(faceOf(i), false); }
    });
    nav.querySelector(".ab-qprev").addEventListener("click", function () { hold(); step(-1); });
    nav.querySelector(".ab-qnext").addEventListener("click", function () { hold(); step(1); });
    faces.forEach(function (f) {
      var k = +f.getAttribute("data-i");
      f.addEventListener("click", function () { hold(); show(k, false); });
      // a mouse resting on a face for a moment shows that guest (passing over the row doesn't flick through them);
      // that is the visitor choosing too, so the moving-on stops like it does for a click
      f.addEventListener("mouseenter", function () {
        clearTimeout(peek);
        if (window.matchMedia("(hover: hover)").matches) peek = setTimeout(function () { if (k !== i && !drag && performance.now() - movedAt > 150) { hold(); show(k, false); } }, 160);
      });
      f.addEventListener("mouseleave", function () { clearTimeout(peek); });
    });
    row.addEventListener("keydown", function (e) {
      var by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!by) return;
      e.preventDefault();
      hold();
      step(by);
      var f = faceOf(i);
      if (f) f.focus({ preventScroll: true });
    });
    // "Everyone / Families / ...": keep only those guests. On a tour page one may start pressed (build.py), and
    // the heading above says who the shown guests are ("Families who travelled with us").
    var title = gw.parentNode.querySelector(".gw-title");
    var only = function (b) {
      var who = b.getAttribute("data-who");
      pills.forEach(function (p) { p.setAttribute("aria-pressed", p === b ? "true" : "false"); });
      if (title && b.getAttribute("data-title")) title.textContent = b.getAttribute("data-title");
      list = [];
      faces.forEach(function (f) {
        var ok = !who || (who === "near" ? f.hasAttribute("data-near") : f.getAttribute("data-who") === who);
        f.hidden = !ok;
        if (ok) list.push(+f.getAttribute("data-i"));
      });
      // a year mark stays only if a face of that year is still showing
      marks.forEach(function (m) {
        var el = m.nextElementSibling, any = false;
        while (el && !el.classList.contains("gw-yr")) { if (!el.hidden) any = true; el = el.nextElementSibling; }
        m.hidden = !any;
      });
      bag = [];
    };
    pills.forEach(function (b) {
      b.addEventListener("click", function () {
        hold();
        only(b);
        if (list.indexOf(i) < 0) { cancelAnimationFrame(anim); row.scrollLeft = 0; show(list[0], false); } else centre(faceOf(i), false);
        sayHint();
      });
    });
    var pressed = pills.filter(function (p) { return p.getAttribute("aria-pressed") === "true"; })[0];
    if (pressed && pressed !== pills[0]) only(pressed);
    [box, nav].forEach(function (el) {
      el.addEventListener("mouseenter", function () { over = true; pause(); });
      el.addEventListener("mouseleave", function () { over = false; pause(); });
    });
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (es) { seen = es[0].isIntersecting; pause(); }).observe(box);
    }
    // a different guest first on each visit (on a tour page, one whose trip was close to this tour if any are shown)
    var first = near.filter(function (k) { return list.indexOf(k) >= 0; });
    if (!first.length) first = list;
    show(first[Math.floor(Math.random() * first.length)], false);
    centre(faceOf(i), false);
    sayHint();
    auto();
  });

  // ---- home page motion: smooth scrolling, "pin and play" sections and fade-up reveals.
  // On big screens the hero, "Who we are" and the tour wheel are stacked like cards: each one holds still
  // while your scrolling plays its effect, then the next one slides up over it. Phones (where these
  // sections are taller than the screen) just get gentle fade-up reveals. Nothing moves for people who
  // have asked their device for reduced motion.
  if (body.classList.contains("layout-home") && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    var clamp = function (v) { return v < 0 ? 0 : v > 1 ? 1 : v; };
    var hero = d.querySelector(".hero-home"), intro = d.querySelector(".band.intro"), tw = d.querySelector(".trip-wheel");
    var stacked = !!(hero && intro && tw) && window.matchMedia("(min-width: 980px)").matches;

    // reveal: things fade up into place the first time they scroll into view (the stacked sections run
    // their own effects instead)
    if ("IntersectionObserver" in window) {
      var rv = [];
      var skip = function (el) { return stacked && el.closest(".band.intro, .trip-wheel"); };
      d.querySelectorAll(".band .wrap > .kicker, .band .wrap > h2, .band .wrap > p, .intro-text > *, .ia-photo, .tg-intro > *, .tw-inner > *, .partners")
        .forEach(function (el) { if (!skip(el)) rv.push(el); });
      // (the reviews shown one at a time rise in as one block: their hidden ones must stay hidden)
      d.querySelectorAll(".gw-who, .quotes.ab-q, .gw-clock, .ab-qnav, .gw-swipe, .gw-rate").forEach(function (el) { rv.push(el); });
      d.querySelectorAll(".band .grid, .stats .wrap, .quotes:not(.ab-q)").forEach(function (g) {
        if (skip(g)) return;
        [].forEach.call(g.children, function (el, n) { el.style.setProperty("--rv-delay", Math.min(n, 5) * 0.08 + "s"); rv.push(el); });
      });
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (en) {
          if (!en.isIntersecting) return;
          var el = en.target;
          io.unobserve(el);
          el.classList.add("in");
          // once it has arrived, hand the element back to its normal styles (hover effects and so on)
          setTimeout(function () { el.classList.remove("rv", "in"); el.style.removeProperty("--rv-delay"); }, 1700);
        });
      }, { rootMargin: "0px 0px -8% 0px", threshold: 0.12 });
      rv.forEach(function (el) { el.classList.add("rv"); io.observe(el); });
    }

    // smooth scrolling: computers with a mouse
    var lenis = (window.Lenis && window.matchMedia("(hover: hover) and (pointer: fine)").matches) ? new window.Lenis({ lerp: 0.09 }) : null;
    if (lenis) {
      d.addEventListener("click", function (e) {
        var a = e.target.closest && e.target.closest('a[href^="#"]'), to = a && a.getAttribute("href").length > 1 && d.querySelector(a.getAttribute("href"));
        if (!to) return;
        e.preventDefault();
        // (a point on the path, as a plain link to a spot on the page would be: Back returns here)
        if (location.hash !== a.getAttribute("href")) { try { history.pushState(null, "", a.getAttribute("href")); } catch (err) { /* still goes */ } }
        var hdr = d.querySelector(".site-header");
        lenis.scrollTo(to, { offset: -(hdr ? hdr.offsetHeight : 0), duration: 1.4 });
      });
    }

    if (stacked) {
      // put the three sections in one stack, each followed by an empty stretch of page: while that stretch
      // scrolls past, its section stays pinned and plays its effect (the stretch lengths are in site.css)
      var stack = d.createElement("div");
      stack.className = "pin-stack";
      hero.parentNode.insertBefore(stack, hero);
      var spaces = [];
      [hero, intro, tw].forEach(function (sec, k) {
        var sp = d.createElement("div");
        sp.className = "pin-space pin-space-" + k;
        sp.setAttribute("aria-hidden", "true");
        stack.appendChild(sec);
        stack.appendChild(sp);
        spaces.push(sp);
      });
      d.documentElement.classList.add("pinned");

      var heroInner = hero.querySelector(".hh-inner"), heroPic = hero.querySelector(".hh-media") || hero.querySelector("picture");
      // "Who we are": wrap each word of the big statement so it can light up as you scroll
      var introWords = [], introBtn = intro.querySelector(".intro-text > p:last-child");
      var statement = intro.querySelector(".intro-text > p:not(.kicker):not(:last-child)");
      if (statement) {
        var wrapWords = function (node) {
          [].slice.call(node.childNodes).forEach(function (n) {
            if (n.nodeType === 3) {
              var frag = d.createDocumentFragment();
              n.textContent.split(/(\s+)/).forEach(function (part) {
                if (!part) return;
                if (/^\s+$/.test(part)) { frag.appendChild(d.createTextNode(part)); return; }
                var w = d.createElement("span");
                w.className = "w";
                w.textContent = part;
                frag.appendChild(w);
                introWords.push(w);
              });
              n.parentNode.replaceChild(frag, n);
            } else if (n.nodeType === 1) { wrapWords(n); }
          });
        };
        wrapWords(statement);
      }
      var iaPhoto = intro.querySelector(".ia-photo img"), iaBadge = intro.querySelector(".ia-badge");
      // the label and the two lines of the motto, which rise into place in turn; then the three promises
      var mottoSteps = [intro.querySelector(".intro-text > .kicker")].concat([].slice.call(intro.querySelectorAll(".ia-words > span"))).filter(Boolean);
      var promises = intro.querySelector(".intro-text > ol");
      var twPhotos = tw.querySelector(".tw-photos"), twRot = tw.querySelector(".tw-rot"), twRing = tw.querySelector(".tw-ring");
      var twLate = [tw.querySelector(".tw-turn"), tw.querySelector(".tw-line"), tw.querySelector(".tw-btns")].filter(Boolean);

      var vh = window.innerHeight, lastY = -1;
      var mix = function (a, b, t) { return a + (b - a) * t; };
      // a dark layer that fades in to dim a section as the next one slides over it (much lighter for the
      // browser than a brightness filter, which would redraw the hero's film on every frame)
      var dimLayer = function (sec) { var el = d.createElement("div"); el.className = "sb-dim"; el.setAttribute("aria-hidden", "true"); sec.appendChild(el); return el; };
      var heroDim = dimLayer(hero), introDim = dimLayer(intro);
      var render = function () {
        // p[k]: how far through section k's own effect we are (0 to 1);
        // c[k]: how far the next section has slid up over it (0 to 1)
        var p = spaces.map(function (sp) { var r = sp.getBoundingClientRect(); return clamp((vh - r.top) / r.height); });
        var c = [intro, tw, null].map(function (next) {
          if (!next) return 0;
          var r = next.getBoundingClientRect(), top = parseFloat(getComputedStyle(next).top) || 0;
          return clamp((vh - r.top) / (vh - top));
        });

        // 1. hero: the words lift away and the photo slowly zooms; it stays full size the whole time and
        // only dims a little as "Who we are" slides up over it
        var t = clamp(p[0] / 0.5);
        heroInner.style.transform = "translate3d(0," + (-110 * t).toFixed(1) + "px,0)";
        heroInner.style.opacity = (1 - t).toFixed(3);
        heroPic.style.transform = "scale(" + mix(1, 1.14, p[0]).toFixed(4) + ")";
        heroDim.style.opacity = (0.4 * c[0]).toFixed(3);
        // the film rests once "Who we are" covers the hero completely
        var covered = c[0] > 0.99;
        if (covered !== hvState.covered) { hvState.covered = covered; hvSync(); }

        // 2. "Who we are": while it slides up over the hero, its photo settles (it moves slower than its
        // frame and zooms out a little) and the motto rises in line by line; scrolling on, the statement
        // lights up word by word, then the promises and the button appear and the seal turns in
        if (iaPhoto) {
          iaPhoto.style.transform = "translate3d(0," + ((1 - c[0]) * -7 + p[1] * 5).toFixed(2) + "%,0) scale(" +
            (1.12 - 0.08 * c[0] - 0.04 * p[1]).toFixed(4) + ")";
        }
        mottoSteps.forEach(function (el, i) {
          var m = clamp((c[0] - 0.35 - i * 0.12) / 0.4);
          el.style.opacity = m.toFixed(3);
          el.style.transform = "translate3d(0," + (48 * (1 - m)).toFixed(1) + "px,0)";
        });
        var lit = clamp((p[1] - 0.02) / 0.5) * introWords.length;
        introWords.forEach(function (w, i) { w.style.opacity = (0.16 + 0.84 * clamp(lit - i)).toFixed(3); });
        [promises, introBtn].forEach(function (el, i) {
          if (!el) return;
          var b = clamp((p[1] - 0.48 - i * 0.1) / 0.18);
          el.style.opacity = b.toFixed(3);
          el.style.transform = "translate3d(0," + (20 * (1 - b)).toFixed(1) + "px,0)";
        });
        if (iaBadge) {
          var e = clamp((p[1] - 0.3) / 0.25);
          iaBadge.style.opacity = e.toFixed(3);
          iaBadge.style.transform = "rotate(" + mix(-70, -8, e).toFixed(1) + "deg) scale(" + mix(0.6, 1, e).toFixed(3) + ")";
        }
        introDim.style.opacity = (0.3 * c[1]).toFixed(3);

        // 3. tour wheel: the photo opens from a framed window to full size, the ring of words swings in,
        // then the rest fades in and the wheel is ready to turn
        var g = 1 - clamp(p[2] / 0.45);
        twPhotos.style.clipPath = "inset(" + (g * 14).toFixed(2) + "% " + (g * 9).toFixed(2) + "% round " + (g * 32).toFixed(1) + "px)";
        twPhotos.style.transform = "translate3d(0," + mix(-6, 6, p[2]).toFixed(2) + "%,0) scale(1.14)";
        var w = clamp((p[2] - 0.08) / 0.4);
        twRot.style.opacity = w.toFixed(3);
        twRot.style.transform = "rotate(" + (-28 * (1 - w)).toFixed(2) + "deg)";
        if (twRing) twRing.style.opacity = w.toFixed(3);
        var l = clamp((p[2] - 0.38) / 0.22);
        twLate.forEach(function (el) { el.style.opacity = l.toFixed(3); });
        var done = p[2] >= 0.6;
        if (tw.classList.contains("pin-done") !== done) {
          tw.classList.toggle("pin-done", done);
          window.dispatchEvent(new Event("scroll"));   // let the wheel re-check whether it may turn
        }
      };
      var frame = function (time) {
        if (lenis) lenis.raf(time);
        if (window.scrollY !== lastY) { lastY = window.scrollY; render(); }
        window.requestAnimationFrame(frame);
      };
      window.addEventListener("resize", function () { vh = window.innerHeight; lastY = -1; });
      window.requestAnimationFrame(frame);
    } else if (lenis) {
      var tick = function (time) { lenis.raf(time); window.requestAnimationFrame(tick); };
      window.requestAnimationFrame(tick);
    }
  }

  // ---- enquiry forms and the trip letter go two ways at once: into the inquiry box that the admin
  // panel reads (cfg.api, the Cloudflare Worker in worker/, from inquiry_api in settings.txt) and by email through
  // Web3Forms (cfg.key). Either one arriving is enough.
  var cfg = window.SB || {};
  var contactHtml = function () {
    return 'Please email us at <a href="mailto:' + cfg.email + '">' + cfg.email + '</a> or <a href="https://wa.me/' +
      cfg.whatsapp + '" target="_blank" rel="noopener">message us on WhatsApp</a>.';
  };
  var hasMailKey = function () { return !!cfg.key && cfg.key.indexOf("PASTE") !== 0; };
  var canSend = function () { return hasMailKey() || !!cfg.api; };
  // a copy of the site on this computer (or on the Wi-Fi, for a phone test) is a sandbox: letters and forms play out
  // in full, but nothing is ever sent, so test letters never reach the inquiry box, the team's phones or the Gmail
  var sandbox = location.protocol === "file:" ||
    /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\]|0\.0\.0\.0|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2})$/
      .test(location.hostname);
  // (the debug page, sketches/letter-send, sets SBSandbox.failNext to watch a failed send come back)
  if (sandbox) window.SBSandbox = { failNext: false };
  var pretendSend = function () {
    var fail = window.SBSandbox.failNext;
    window.SBSandbox.failNext = false;
    return new Promise(function (ok, no) {
      setTimeout(function () { if (fail) no(new Error("sandbox: failed on purpose")); else ok(true); }, 1400);
    });
  };
  // ---- what Google is told when a visit leads to a message (the Google tag, build.py page): which kind it was,
  // never what was written or who wrote it. "generate_lead": a letter, a form or a new chat that got through
  // (method letter / form / chat, and the tour when there is one); "contact_click": a tap on our WhatsApp, phone or
  // email (method whatsapp / phone / email, and where on the page it was). In Google Analytics both are marked as
  // key events, and Google Ads takes them from there as its conversions. A sandbox copy only says it in the console.
  // A lead is also Google Ads' own "Submit lead form" conversion (settings google_ads_lead, the send_to Ads gave us),
  // so Ads counts it straight away instead of waiting for Analytics.
  var track = function (name, params) {
    var ads = name === "generate_lead" && cfg.adsLead ? { send_to: cfg.adsLead, value: 1.0, currency: "USD" } : null;
    if (sandbox) {
      if (window.console) console.info("Sandbox: Google would be told", name, JSON.stringify(params), ads ? "+ Ads conversion " + ads.send_to : "");
      return;
    }
    if (!window.gtag) return;
    window.gtag("event", name, params);
    if (ads) window.gtag("event", "conversion", ads);
  };
  var lead = function (data) {
    var p = { method: String(data.form || "form").toLowerCase() };
    if (data.tour) p.tour_name = String(data.tour).slice(0, 100);
    return p;
  };
  d.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[href]");
    if (!a) return;
    var h = a.getAttribute("href");
    var how = /^https:\/\/(wa\.me|api\.whatsapp\.com)\//.test(h) ? "whatsapp" : /^tel:/i.test(h) ? "phone" : /^mailto:/i.test(h) ? "email" : "";
    if (!how) return;
    track("contact_click", { method: how, link_place: a.closest(".site-header") ? "header" : a.closest(".site-footer") ? "footer"
      : a.closest(".cb") ? "chat" : a.closest(".lt") ? "letter" : "page" });
  });
  var postJson = function (url, data) {
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify(data)
    }).then(function (r) { return r.json(); }).then(function (r) {
      if (!r || !r.success) throw new Error("failed");
      return true;
    });
  };
  var sendInquiry = function (data) {
    // only once it got through. A travel agent's form (/travel-agents/) is its own event, never a Google Ads lead:
    // the Ads campaign looks for travellers
    var told = function (r) {
      if (data.form === "Agent form") track("agent_request", {}); else track("generate_lead", lead(data));
      return r;
    };
    if (sandbox) { if (window.console) console.info("Sandbox: not sent", data); return pretendSend().then(told); }
    var ways = [];
    if (cfg.api) ways.push(postJson(cfg.api, data));
    if (hasMailKey()) {
      var mail = {};
      Object.keys(data).forEach(function (k) { mail[k] = data[k]; });
      mail.access_key = cfg.key;
      ways.push(postJson("https://api.web3forms.com/submit", mail));
    }
    if (!ways.length) return Promise.reject(new Error("off"));
    return new Promise(function (ok, no) {
      var left = ways.length;
      ways.forEach(function (p) { p.then(function () { ok(true); }, function () { if (--left === 0) no(new Error("failed")); }); });
    }).then(told);
  };
  // ---- the airmail send-off, shared by the trip letter ({{letter}}, below) and the travel agents' letter
  // ({{agent-letter}}): o.root is the letter's .lt, o.paper its paper, o.env its envelope (drawn in the page, build.py
  // letter_envelope), o.aside what steps aside while it plays (the trip letter's step panel, sliding off; the agents'
  // button row, fading with o.fade).
  // o.from() gives [name, country] for the envelope and o.stamp() [photo, its focus] for the stamp (or null: the one
  // in the page stays). o.start(), o.failed(), o.landed() (it went, before the envelope turns over) and o.done() tell
  // the letter how it goes. seal(ok) plays it while ok (the sending) is under way; clean() puts it all away.
  var sendOffs = 0;
  var sendOff = function (o) {
    var root = o.root, paper = o.paper, env = o.env, aside = o.aside;
    var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    var MON = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");
    // ---- the send-off. It plays on a layer over the whole letter (scene), while the step panel steps aside, so the
    // envelope is the one thing to look at: the letter (a copy of the paper cut in thirds) comes to the middle and
    // folds, writing and all; it drops as the airmail envelope comes up, the envelope catches it with a little bounce
    // and the flap snaps shut. Once the letter has really gone, the envelope turns over to its address side, is stamped and
    // postmarked, and flies off along a curve, leaving a dotted airmail trail. If it doesn't go through, it all runs
    // back: the flap opens, the letter comes out, unfolds and goes back to its place.
    var scene = d.createElement("div");
    scene.className = "lt-scene";
    scene.setAttribute("aria-hidden", "true");
    var mid = "lt-trail-m" + (++sendOffs);
    scene.innerHTML = '<svg class="lt-trail"><defs><mask id="' + mid + '" maskUnits="userSpaceOnUse" x="-50%" y="-50%" width="200%" height="200%">' +
      '<path class="lt-trail-r" pathLength="1"/></mask></defs><path class="lt-trail-p" mask="url(#' + mid + ')"/></svg>';
    scene.appendChild(env);
    root.appendChild(scene);
    var envQ = function (sel) { return env.querySelector(sel); };
    var card = envQ(".lt-env-card"), sideA = envQ(".lt-env-a"), envIn = envQ(".lt-env-in"), flap = envQ(".lt-env-flap");
    var flapIn = envQ(".lt-flap-in"), flapOut = envQ(".lt-flap-out"), pocket = envQ(".lt-env-pocket"), shade = envQ(".lt-env-shade");
    // (airLabel, not "label": that name is the Next/Back buttons' function above)
    var stampW = envQ(".lt-stamp-w"), airLabel = envQ(".lt-env-label"), mark = envQ(".lt-mark");
    var trail = scene.querySelector(".lt-trail-p"), trailR = scene.querySelector(".lt-trail-r");
    var anims = [];
    // one movement: kept (filled) at its end until the clean-up; back = played backwards; lead = the next one may
    // start that long before this one ends. It also settles if the tab is hidden and the animation never runs.
    var play = function (el, frames, ms, o) {
      o = o || {};
      var a = el.animate(frames, { duration: ms, delay: o.delay || 0, easing: o.ease || "cubic-bezier(.45, 0, .2, 1)", fill: "both",
        direction: o.back ? "reverse" : "normal" });
      anims.push(a);
      var end = (o.delay || 0) + ms;
      return Promise.race([o.lead ? wait(end - o.lead) : a.finished, wait(end + 600)]).catch(function () { /* cancelled */ });
    };
    var sendClean = function () {
      anims.forEach(function (a) { try { a.cancel(); } catch (err) { /* gone */ } });
      anims = [];
      var pk = envQ(".lt-pk");
      if (pk) pk.remove();
      root.classList.remove("sealing");
      paper.style.visibility = env.style.cssText = pocket.style.zIndex = "";
      trail.removeAttribute("d");
      trailR.removeAttribute("d");
    };
    // the letter as panels where the paper stands, cut at its creases: each a copy of the paper showing its own part,
    // the ones that fold over with a plain back. In two (n = 2): the bottom half folds up over the top one. In three:
    // the bottom third folds up, then the top third down over it. [s0, s1]: the part that stays, the folded letter.
    var packet = function (w, h, n) {
      var cuts = n === 3 ? [["top", 0, Math.round(h / 3)], ["mid", Math.round(h / 3), Math.round(h * 2 / 3)], ["bot", Math.round(h * 2 / 3), h]]
        : [["mid", 0, Math.round(h / 2)], ["bot", Math.round(h / 2), h]];
      var pk = d.createElement("div");
      pk.className = "lt-pk";
      pk.style.width = w + "px";
      pk.style.height = h + "px";
      pk.innerHTML = '<div class="lt-pk-3">' + cuts.map(function (p) {
        return '<div class="lt-pk-' + p[0] + '" style="top:' + p[1] + "px;height:" + (p[2] - p[1]) + 'px"><div class="lt-pk-front"><i class="lt-pk-sh"></i></div>' +
          (p[0] === "mid" ? "" : '<div class="lt-pk-back"><i class="lt-pk-sh"></i></div>') + "</div>";
      }).join("") + "</div>";
      [].forEach.call(pk.querySelectorAll(".lt-pk-front"), function (f, i) {
        var c = paper.cloneNode(true);
        c.removeAttribute("aria-label");
        // the boxes typed into (the agents' letter) become plain words in the copy, as written (a copy of a box keeps
        // neither what was typed nor what was picked); the hidden robot box goes
        var was = paper.querySelectorAll("input, select, textarea");
        [].forEach.call(c.querySelectorAll("input, select, textarea"), function (x, j) {
          var o = was[j];
          if (!o || o.type === "checkbox" || o.type === "hidden") { x.remove(); return; }
          var t = o.tagName === "SELECT" ? (o.value ? o.options[o.selectedIndex].text : "") : o.value;
          var w = d.createElement("span");
          w.className = o.className + (t ? "" : " empty");
          if (o.tagName === "TEXTAREA") w.style.cssText = o.style.cssText;   // (the others: as wide as their words)
          w.textContent = t || o.placeholder || (o.tagName === "SELECT" ? o.options[0].text : "");
          x.parentNode.replaceChild(w, x);
        });
        [].forEach.call(c.querySelectorAll("[id]"), function (x) { x.removeAttribute("id"); });
        [].forEach.call(c.querySelectorAll(".up, .on, .new"), function (x) { x.classList.remove("up", "on", "new"); });
        c.style.cssText = "position:absolute;left:0;top:" + -cuts[i][1] + "px;width:" + w + "px;height:" + h + "px;margin:0;box-shadow:none;visibility:visible";
        f.insertBefore(c, f.firstChild);
      });
      var mid = cuts.filter(function (p) { return p[0] === "mid"; })[0];
      return { el: pk, top: pk.querySelector(".lt-pk-top"), bot: pk.querySelector(".lt-pk-bot"), s0: mid[1], s1: mid[2] };
    };
    var seal = function (ok) {
      o.start();
      var failed = function () { o.failed(); }, finish = function () { o.done(); };
      if (calmMotion() || !Element.prototype.animate) { ok.then(finish, failed); return; }
      var vw = d.documentElement.clientWidth, vh = window.innerHeight, phone = window.matchMedia("(max-width: 979px)").matches;
      // the letter, where it stands now. It is folded in two or in three, whichever gives an envelope's shape (about
      // 1.7 : 1): in two for the wide letter on a computer, in three for the tall one on a phone. From the middle of
      // the screen on it keeps one size (k1): folded at that size, never shrinking, and the envelope is made to fit
      // the folded letter, a little bigger than it, as a real one would be.
      var pr = paper.getBoundingClientRect(), w = pr.width, h = pr.height;
      var n = Math.abs(Math.log(w / (h / 2) / 1.7)) < Math.abs(Math.log(w / (h / 3) / 1.7)) ? 2 : 3;
      var P = packet(w, h, n), pk = P.el, part = P.s1 - P.s0;
      var k1 = Math.min(1, vw * (phone ? .8 : .86) / w, vh * (phone ? .66 : .8) / h, vh * .28 / part);
      var fw = w * k1, fh = part * k1, Ew = Math.round(fw / .9), Eh = Math.round(fh / .88);
      // where things stand: the envelope's place (ex, ey: its middle a little below the middle of the screen), the folded
      // letter right over its opening, so it only has to slip down into it, and the whole letter where it folds
      // (cyF: kept on the screen, below the top bar)
      var ey = Math.round(vh * .57 - Eh / 2), fTop = ey - 2 - fh;
      var cyF = fTop - P.s0 * k1 + h * k1 / 2;
      if (cyF - h * k1 / 2 < 60) { cyF = 60 + h * k1 / 2; fTop = cyF - h * k1 / 2 + P.s0 * k1; ey = Math.round(fTop + fh + 2); }
      var ex = Math.round((vw - Ew) / 2);
      env.style.cssText = "left:" + ex + "px;top:" + ey + "px;width:" + Ew + "px;height:" + Eh + "px;--ew:" + Math.round(Math.min(Ew, Eh * 1.8)) + "px";
      var pic = o.stamp(), from = o.from(), now = new Date();
      var img = env.querySelector(".lt-stamp img");
      if (pic && pic[0]) { img.src = pic[0]; if (pic[1]) img.style.objectPosition = pic[1]; }
      env.querySelector(".lt-from-n").textContent = from[0];
      env.querySelector(".lt-from-c").textContent = from[1];
      env.querySelector(".lt-mark-d").textContent = now.getDate() + " " + MON[now.getMonth()];
      env.querySelector(".lt-mark-y").textContent = now.getFullYear();
      pk.style.left = (pr.left - ex) + "px";
      pk.style.top = (pr.top - ey) + "px";
      sideA.insertBefore(pk, pocket);
      var tf = function (x, y, k) { return "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px) scale(" + k.toFixed(4) + ")"; };
      // the letter's moves (in the envelope's frame, which is where it lives)
      var cX = (vw - fw) / 2 - pr.left;
      var yF = cyF - h * k1 / 2 - pr.top;                    // in the middle, where it folds (and, folded, over the opening)
      var yIn = ey + Eh * .95 - P.s1 * k1 - pr.top;          // in the pocket
      var centre = [{ transform: tf(0, 0, 1) }, { transform: tf(cX, yF, k1) }];
      // (what steps aside: the trip letter's panel slides off; o.fade, the agents' button row, just fades)
      var away = o.fade ? [{ opacity: 1 }, { opacity: 0 }] : phone ? [{ transform: "translateY(0)" }, { transform: "translateY(105%)" }]
        : [{ transform: "translateX(0)", opacity: 1 }, { transform: "translateX(56px)", opacity: 0 }];
      // every move eases in and out gently, and the next one starts a moment before the last has quite settled, so
      // it flows rather than stopping and starting
      var SOFT = "cubic-bezier(.42, .05, .26, 1)";
      // a part of the letter turning on its crease (the bottom one up, the top one down over it), darker as it
      // stands upright (its shadow follows on its own: .lt-pk's drop shadow takes the shape of what is shown)
      var fold = function (p, up, back) {
        var o = { back: back, ease: SOFT, lead: back ? 0 : 110 }, ms = 620;
        return Promise.all([
          play(p, [{ transform: "translateZ(0px) rotateX(0deg)" }, { transform: "translateZ(" + (up ? .6 : 1.2) + "px) rotateX(" + (up ? 180 : -180) + "deg)" }], ms, o),
          play(p.querySelector(".lt-pk-front .lt-pk-sh"), [{ opacity: 0 }, { opacity: .18, offset: .5 }, { opacity: .3 }], ms, o),
          play(p.querySelector(".lt-pk-back .lt-pk-sh"), [{ opacity: .3 }, { opacity: .12, offset: .5 }, { opacity: 0 }], ms, o)
        ]);
      };
      // moves worked out frame by frame (t from 0 to 1, played evenly between the frames): where two parts must keep in
      // step, or the move has a shape one easing curve can't give (a drop, a bounce, a snap)
      var frames = function (n, f) { var out = []; for (var i = 0; i <= n; i++) { var k = f(i / n); k.offset = i / n; out.push(k); } return out; };
      var easeOut = function (t) { t = Math.min(1, Math.max(0, t)); return 1 - Math.pow(1 - t, 3); };
      // the envelope moved down dy and scaled; squash keeps its bottom edge where it is, as if it stood on something
      var envT = function (dy, sx, sy) { return "translate(0px," + dy.toFixed(2) + "px) scale(" + sx.toFixed(4) + "," + sy.toFixed(4) + ")"; };
      var squash = function (dy, sx, sy) { return envT(dy + (1 - sy) * Eh / 2, sx, sy); };
      // they meet: the folded letter lifts a little, then drops, faster and faster, while the envelope comes up from
      // the bottom of the screen, already open (its yellow lining showing). The envelope is in place just before the
      // letter drops into its pocket. The letter lives in the envelope's frame, so its moves there are worked out
      // against the envelope's, frame by frame.
      var rise = vh - ey + Eh * .62 + 24, MEET = 1150, LIFT = Math.min(16, Eh * .07), drop = yIn - yF, met = [];
      var envAt = function (t) { return rise * (1 - easeOut(t / .72)); };
      var letterAt = function (t) {
        if (t < .18) { var a = t / .18; return -LIFT * a * (2 - a); }
        var u = (t - .18) / .82;
        return -LIFT + (drop + LIFT) * Math.pow(u, 1.6);
      };
      var meet = function (back) {
        var o = { back: back, ease: "linear" }, i0 = anims.length;
        var done2 = Promise.all([
          play(env, frames(30, function (t) { return { transform: "translateY(" + envAt(t).toFixed(1) + "px)" }; }), MEET, o),
          play(pk, frames(30, function (t) { return { transform: tf(cX, yF + letterAt(t) - envAt(t), k1) }; }), MEET, o)
        ].concat([envIn, pocket, flap, shade].map(function (el) { return play(el, [{ opacity: 1 }, { opacity: 1 }], MEET, o); }),
          play(flap, [{ transform: "perspective(900px) rotateX(180deg)" }, { transform: "perspective(900px) rotateX(180deg)" }], MEET, o),
          play(flapOut, [{ opacity: 0 }, { opacity: 0 }], MEET, o), play(flapIn, [{ opacity: 1 }, { opacity: 1 }], MEET, o)));
        var made = anims.slice(i0);
        if (!back) { met = made; return done2; }
        // gone back down: the envelope's frame back in place (its parts hidden again), and the letter with it, so
        // it unfolds and goes home from where it stands
        return done2.then(function () { made.concat(met).forEach(function (x) { x.cancel(); }); });
      };
      // the catch: as the letter lands, the envelope gives a little under it, bounces up past its place and settles
      // (the letter, inside it, with it), its shadow spreading as it goes down
      var catchIt = function () {
        var D = Eh * .045, ms = 560;
        var k = [[0, 1, 1, 0, "cubic-bezier(.25, .8, .4, 1)"], [D, 1.016, .962, .26, "ease-in-out"], [-D * .32, .994, 1.01, .58, "ease-in-out"],
          [D * .08, 1.002, .997, .82, "ease-in-out"], [0, 1, 1, 1]];
        return Promise.all([
          play(env, k.map(function (s) { var f = { transform: squash(s[0], s[1], s[2]), offset: s[3] }; if (s[4]) f.easing = s[4]; return f; }), ms, { ease: "linear", lead: 150 }),
          play(shade, [{ transform: "scale(1)" }, { transform: "scale(1.08, 1.12)", offset: .26 }, { transform: "scale(.97)", offset: .58 }, { transform: "scale(1)" }],
            ms, { ease: "ease-in-out", lead: 150 })
        ]);
      };
      // the flap snaps shut: slowly at first, faster as it falls, and it bounces once off the letter. It is behind
      // the letter while it stands open and over it once past upright, its yellow lining turning to its blue outside
      // then; the envelope gives a little as it lands.
      var SNAP = 640, HIT = .8;
      var flapAt = function (t) { if (t < HIT) { var a = t / HIT; return 180 * (1 - a * a); } return 11 * Math.sin(Math.PI * (t - HIT) / (1 - HIT)); };
      var close = function (back) {
        var o = { back: back, ease: "linear" };
        var all = [
          play(flap, frames(26, function (t) { var a = flapAt(t); return { transform: "perspective(900px) rotateX(" + a.toFixed(1) + "deg)", zIndex: a > 90 ? 5 : 12 }; }), SNAP, o),
          play(flapIn, frames(26, function (t) { return { opacity: flapAt(t) > 90 ? 1 : 0 }; }), SNAP, o),
          play(flapOut, frames(26, function (t) { return { opacity: flapAt(t) > 90 ? 0 : 1 }; }), SNAP, o)
        ];
        if (!back) all.push(play(env, [{ transform: squash(0, 1, 1) }, { transform: squash(Eh * .014, 1.005, .986), offset: .35 }, { transform: squash(0, 1, 1) }],
          280, { delay: SNAP * HIT - 20, ease: "ease-out" }));
        return Promise.all(all);
      };
      root.classList.add("sealing");
      paper.style.visibility = "hidden";
      if (aside) play(aside, away, 480, { ease: SOFT });
      var stopped = false;
      play(pk, centre, 760, { ease: SOFT, lead: 120 })
        .then(function () { return fold(P.bot, true); })
        .then(function () { return P.top ? fold(P.top, false) : null; })
        .then(function () { pocket.style.zIndex = "11"; return meet(); })
        .then(function () { return catchIt(); })
        .then(function () { return close(); })
        .then(function () { return ok; })
        .then(function () {
          o.landed();
          return turnOver().then(stampIt).then(flyOff).then(function () {
            finish();
            play(trail, [{ opacity: .6 }, { opacity: 0 }], 900, { ease: "ease-out" }).then(sendClean);
          });
        }, function () {
          if (stopped) return;
          stopped = true;
          // it didn't go: everything runs back (the flap opens, the letter comes out, the envelope goes back down,
          // the letter unfolds into its place), and the step panel returns with the message
          return wait(250).then(function () { return close(true); })
            .then(function () { return meet(true); })
            .then(function () { pocket.style.zIndex = ""; return P.top ? fold(P.top, false, true) : null; })
            .then(function () { return fold(P.bot, true, true); })
            .then(function () { return Promise.all([play(pk, centre, 760, { back: true, ease: SOFT }), (aside ? play(aside, away, 480, { back: true, delay: 300, ease: SOFT }) : null)]); })
            .then(function () { sendClean(); failed(); });
        });
      // the envelope turns over to its address side, lifting as it turns; it swings a little past and back, and
      // gives a little as it lands
      var turnOver = function () {
        var ms = 900;
        return Promise.all([
          play(card, [{ transform: "perspective(1400px) rotateY(0deg)", easing: "cubic-bezier(.45, 0, .3, 1)" },
            { transform: "perspective(1400px) rotateY(189deg)", offset: .8, easing: "ease-in-out" }, { transform: "perspective(1400px) rotateY(180deg)" }], ms, { ease: "linear" }),
          play(env, [{ transform: envT(0, 1, 1), easing: "ease-out" }, { transform: envT(-18, 1.05, 1.05), offset: .45, easing: "ease-in" },
            { transform: squash(2, 1.008, .985), offset: .84, easing: "ease-out" }, { transform: squash(0, 1, 1) }], ms, { ease: "linear" }),
          play(shade, [{ opacity: 1, transform: "scale(1)" }, { opacity: .55, transform: "scale(.86)", offset: .45 }, { opacity: 1, transform: "scale(1.04)", offset: .84 },
            { opacity: 1, transform: "scale(1)" }], ms, { ease: "ease-in-out" })
        ]);
      };
      // the stamp is laid on, the airmail label pressed on, and the postmark comes down over the stamp's edge with a
      // thump that presses the envelope down
      var stampIt = function () {
        return Promise.all([
          play(stampW, [{ opacity: 0, transform: "translate(-6%, -24%) scale(1.5) rotate(-10deg)" }, { opacity: 1, transform: "translate(0%, 0%) scale(.97) rotate(3.5deg)", offset: .75 },
            { opacity: 1, transform: "translate(0%, 0%) scale(1) rotate(3deg)" }], 560, { delay: 80, ease: SOFT }),
          play(airLabel, [{ opacity: 0, transform: "scale(1.18) rotate(-3deg)" }, { opacity: 1, transform: "scale(.98) rotate(-1.5deg)", offset: .75 },
            { opacity: 1, transform: "scale(1) rotate(-1.5deg)" }], 460, { delay: 420, ease: SOFT }),
          // (the postmark sits in the stamp's wrapper, turned 3° with it: -10° here is -7° on the envelope)
          play(mark, [{ opacity: 0, transform: "scale(1.35) rotate(-17deg)" }, { opacity: .95, transform: "scale(.96) rotate(-10deg)", offset: .6 },
            { opacity: .85, transform: "scale(1) rotate(-10deg)" }], 520, { delay: 760, ease: SOFT }),
          play(card, [{ transform: "perspective(1400px) rotateY(180deg) scale(1)" }, { transform: "perspective(1400px) rotateY(180deg) scale(.978)", offset: .4 },
            { transform: "perspective(1400px) rotateY(180deg) scale(1)" }], 380, { delay: 1030, ease: SOFT })
        ]).then(function () { return wait(260); });
      };
      // off it goes: it crouches, springs up stretched, and flies along a curve to the top corner, smaller and faster,
      // fluttering a little, drawing its trail
      var flyOff = function () {
        var S = { x: ex + Ew / 2, y: ey + Eh / 2 }, E = { x: vw + Ew * .7, y: -Eh * 1.3 };
        var C1 = { x: S.x + vw * .12, y: S.y - vh * .04 }, C2 = { x: S.x + vw * .3, y: Math.min(S.y, vh * .5) - vh * .6 };
        var bz = function (t, a, b, c, e) { var u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * e; };
        var path = "M" + S.x.toFixed(1) + " " + S.y.toFixed(1) + "C" + [C1, C2, E].map(function (p) { return p.x.toFixed(1) + " " + p.y.toFixed(1); }).join(" ");
        trail.setAttribute("d", path);
        trailR.setAttribute("d", path);
        var L = .2, ms = 1700;   // (the crouch takes the first fifth)
        var go = [{ transform: "translate(0px,0px) rotate(0deg) scale(1,1)", opacity: 1, offset: 0, easing: "cubic-bezier(.3, 0, .5, 1)" },
          { transform: "translate(0px," + (.05 * Eh + 6).toFixed(1) + "px) rotate(-1.5deg) scale(1.04,.9)", opacity: 1, offset: .13, easing: "cubic-bezier(.4, 0, .9, .6)" }];
        var draw = [{ strokeDashoffset: 1, offset: 0 }, { strokeDashoffset: 1, offset: L }];
        for (var i = 0, N = 22; i <= N; i++) {
          var t = i / N, o = L + (1 - L) * Math.sqrt(t);   // (slow at first, faster as it goes)
          var k = 1.02 - .7 * t, st = Math.exp(-t * 9);     // (stretched as it springs up, easing back to its shape)
          go.push({ transform: "translate(" + (bz(t, S.x, C1.x, C2.x, E.x) - S.x).toFixed(1) + "px," + (bz(t, S.y, C1.y, C2.y, E.y) - S.y).toFixed(1) +
            "px) rotate(" + (1 - 22 * t + 6 * Math.sin(3 * Math.PI * t) * (1 - t)).toFixed(2) + "deg) scale(" + (k * (1 - .05 * st)).toFixed(4) + "," +
            (k * (1 + .07 * st)).toFixed(4) + ")", opacity: t > .82 ? (1 - t) / .18 : 1, offset: o });
          if (i) draw.push({ strokeDashoffset: 1 - t, offset: o });
        }
        return Promise.all([
          play(env, go, ms, { ease: "linear" }),
          play(trailR, draw, ms, { ease: "linear" }),
          play(shade, [{ opacity: 1, transform: "scale(1)" }, { opacity: 1, transform: "scale(1.1, 1)", offset: .13 }, { opacity: 0, transform: "scale(.6)", offset: .32 },
            { opacity: 0, transform: "scale(.6)" }], ms, { ease: "linear" })
        ]);
      };
    };
    return { seal: seal, clean: sendClean };
  };
  d.querySelectorAll("form.plan-form").forEach(function (form) {
    var status = form.querySelector(".form-status"), button = form.querySelector("[type=submit]");
    var say = function (cls, htmlText) { status.className = "form-status " + cls; status.innerHTML = htmlText; };
    form.addEventListener("input", function (e) { e.target.classList.remove("invalid"); });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var firstBad = null;
      form.querySelectorAll("[required]").forEach(function (el) {
        var v = el.value.trim();
        var ok = v !== "" && (el.type !== "email" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v));
        el.classList.toggle("invalid", !ok);
        if (!ok && !firstBad) firstBad = el;
      });
      if (firstBad) { say("err", "Please fill in the highlighted fields."); firstBad.focus(); return; }
      if (form.elements.botcheck && form.elements.botcheck.checked) { say("ok", "Thank you! Your message has been sent."); return; }
      if (!canSend()) { say("err", "Sorry, this form isn’t connected yet. " + contactHtml()); return; }

      var data = {};
      new FormData(form).forEach(function (v, k) { if (k !== "botcheck" && v !== "") data[k] = v; });
      // fields the inquiry box doesn't keep on their own (the agent form's agency, website…) go at the top of the
      // message, one "Label: answer" line each (build.py agent_form, data-line)
      var org = data.agency, lines = [];
      form.querySelectorAll("[data-line]").forEach(function (el) {
        if (data[el.name] == null) return;
        lines.push(el.getAttribute("data-line") + ": " + String(data[el.name]).trim());
        delete data[el.name];
      });
      if (lines.length) data.message = lines.join("\n") + (data.message ? "\n\n" + data.message : "");
      data.subject = (form.getAttribute("data-subject") || "Website enquiry") + (org ? ": " + org : "") + (data.name ? " – " + data.name : "");
      data.from_name = "Sunbird website";
      data.page = location.href;
      data.form = form.getAttribute("data-form") || "Form";
      button.disabled = true;
      say("", "Sending…");
      sendInquiry(data).then(function () {
        say("ok", (form.getAttribute("data-thanks") || "Thank you! We’ve received your request and will reply within 24 hours.") +
          (sandbox ? " (Sandbox: this copy of the site is on your computer, so nothing was really sent.)" : ""));
        form.reset();
      }).catch(function () {
        say("err", "Sorry, something went wrong. " + contactHtml());
      }).then(function () { button.disabled = false; });
    });
  });

  // ---- the trip letter ({{letter}} on /contact-us/, build.py letter): the request written as a letter. On the page
  // it shows as it stands, with "Start my letter"; it is written full screen, so the letter, the step being answered
  // and at the end "Seal and send" are all on one screen. Every blue word is a blank, filled one after another in the
  // order of the letter: who's coming, country (picked from a list), when, the exact days and nights (a slider), what
  // they'd love, email and number, a P.S. and a name. Tapping a blue word goes straight to it. Answers from earlier
  // in the visit (the tour finder, the month question) and a draft of this letter are written in already. "Plan my
  // trip" links (/contact-us/#plan from another page of the site) open it full screen at once.
  (function () {
    var lt = d.querySelector(".lt:not(.al)"), box = lt && lt.closest(".lt-box"), dataEl = lt && lt.querySelector(".lt-data");
    if (!lt || !box || !dataEl) return;
    var data;
    try { data = JSON.parse(dataEl.textContent); } catch (err) { return; }
    var q$ = function (sel) { return lt.querySelector(sel); };
    var plain = box.querySelector(".lt-plain"), tip = q$(".lt-tip"), bar = q$(".lt-top"), closeBtn = q$(".lt-close");
    var dots = [].slice.call(lt.querySelectorAll(".lt-dots li"));
    var mainEl = q$(".lt-main"), stage = q$(".lt-stage"), paper = q$(".lt-paper"), env = q$(".lt-env");
    var foot = q$(".lt-foot"), startBtn = q$(".lt-start"), sheet = q$(".lt-sheet"), ask = q$(".lt-ask"), ready = q$(".lt-ready");
    var pane = q$(".lt-pane"), errEl = q$(".lt-err"), qEl = q$(".lt-ask .lt-q"), stepEl = q$(".lt-step");
    var nextBtn = q$(".lt-next"), prevBtn = q$(".lt-prev");
    var sendBtn = q$(".lt-send"), wa = q$(".lt-wa"), status = q$(".lt-status");
    var done = q$(".lt-done"), tourLine = q$(".lt-tour-line"), hp = q$("[name=botcheck]");
    var blanks = {};
    lt.querySelectorAll(".lt-b").forEach(function (b) { blanks[b.getAttribute("data-q")] = b; });
    if (!plain || !bar || !closeBtn || !mainEl || !paper || !env || !foot || !startBtn || !sheet || !ask || !ready || !pane ||
        !nextBtn || !prevBtn || !sendBtn || !done || dots.length !== 8 ||
        ["who", "country", "when", "len", "love", "tour", "email", "phone", "ps", "name"].some(function (q) { return !blanks[q]; })) return;
    // the site may live in a sub-folder (build.py apply_base_path): photos named in the data get the same start
    var base = (done.querySelector("a[href$='/tours/']") || { getAttribute: function () { return "/tours/"; } })
      .getAttribute("href").replace(/\/tours\/$/, "");
    var M = data.months, words = data.words;
    // what they'd love: the tour finder's moments (build.py moments), each with its words in the letter, its
    // button, and the category word it stands in for in old links
    var MO = data.mo || {};
    var moSay = function (k) { return MO[k] ? MO[k][0] : k; };
    var chipOf = function (k) { return MO[k] ? MO[k][1] : k; };
    var fromWord = function (w) {
      if (words.indexOf(w) >= 0) return w;
      for (var k = 0; k < words.length; k++) if (MO[words[k]] && MO[words[k]][2] === w) return words[k];
      return null;
    };
    var WHO = ["On my own", "A couple", "A family with kids", "A group of friends", "A family with our parents"];
    // the steps, in the order of the letter; the email and number blanks share one step
    var ORDER = ["who", "country", "when", "len", "love", "contact", "ps", "name"];
    var STEP = { email: "contact", phone: "contact" };
    var stepOf = function (b) { return STEP[b] || b; };
    var Q = { who: "Who’s coming?", country: "Where are you travelling from?", when: "When would you like to come?",
      len: "How many days can you stay?", love: "What would make it perfect? Pick as many as you like",
      contact: "Where can we write back to you?", ps: "Anything else you’d like us to know?", name: "Sign your letter",
      tour: "Which tour caught your eye?" };
    var PH = { who: "who’s coming?", country: "your country", when: "when?", len: "for how long?", love: "what would make it perfect?",
      tour: "which tour?", email: "your email", phone: "your number (optional)", ps: "anything else you’d like us to know", name: "your name" };
    var NUM = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
    var num = function (n) { return n <= 12 ? NUM[n] : String(n); };
    var cap1 = function (w) { return w.charAt(0).toUpperCase() + w.slice(1); };
    var andList = function (a) { return a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]; };
    var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    var pad2 = function (n) { return ("0" + n).slice(-2); };
    var iso = function (t) { return t.getFullYear() + "-" + pad2(t.getMonth() + 1) + "-" + pad2(t.getDate()); };
    var today = new Date(), todayIso = iso(today);
    var mobile = function () { return window.matchMedia("(max-width: 979px)").matches; };
    var how = function () { return calmMotion() ? "auto" : "smooth"; };
    var emailOk = function (v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); };
    var MAXD = 30;
    // where the days slider starts before it is answered: the tour's own length on a tour page, else 10
    var D0 = data.days >= 1 && data.days <= MAXD ? Math.round(data.days) : 10;

    // the answers. month: -1 not answered, 0-11, 12 "not sure yet"; days: 0 not answered, else 1-30 (nights are one
    // fewer); a and c: adults and children (asked for families and groups); any: "Surprise us"; psSeen: the P.S. step
    // was passed (it may stay empty)
    var fresh = function () {
      return { who: -1, a: 2, c: 0, country: "", month: -1, part: -1, date: "", days: 0, love: [], any: false, tour: "",
        email: "", phone: "", ps: "", name: "", psSeen: false };
    };
    var s = fresh();
    s.tour = data.tour || "";
    var counts = function () { s.a = s.who === 0 ? 1 : s.who === 3 || s.who === 4 ? 4 : 2; s.c = s.who === 2 ? 2 : 0; };
    // the tour finder's lengths (a single day, 4 to 6 days, about a week, 10 to 12 days, two weeks or more) as days, and back
    var LEN_DAYS = [1, 5, 7, 11, 14];
    var lenOf = function (n) { return n < 1 ? -1 : n === 1 ? 0 : n <= 6 ? 1 : n <= 8 ? 2 : n <= 13 ? 3 : 4; };
    var KEY = "sbLetter", hadFinder = false;
    try {
      var tf = JSON.parse(sessionStorage.getItem("sbTfS") || "null");
      if (tf) {
        hadFinder = tf.who >= 0 || tf.len >= 0 || !!(tf.love && tf.love.length);   // (a category page may keep only the part of the month)
        if (tf.who >= 0 && tf.who < WHO.length) { s.who = tf.who; counts(); }
        if (tf.len >= 0 && tf.len < LEN_DAYS.length) s.days = LEN_DAYS[tf.len];
        if (tf.love && tf.love.filter) s.love = tf.love.filter(function (w) { return words.indexOf(w) >= 0; });
        if (tf.part >= 0 && tf.part <= 2) s.part = tf.part;
      }
    } catch (err) { /* start empty */ }
    var m0 = getMonth();
    if (m0 !== null) s.month = m0 >= 0 && m0 < 12 ? m0 : m0 === -1 ? 12 : -1;
    if (!(s.month >= 0 && s.month < 12)) s.part = -1;   // (early, mid or late only goes with a month)
    var draft = null;
    try { draft = JSON.parse(sessionStorage.getItem(KEY) || "null"); } catch (err) { draft = null; }
    if (draft && draft.s) {
      var o = draft.s;
      var whole = function (v, lo, hi) { return typeof v === "number" && v >= lo && v <= hi && v === Math.round(v); };
      var str = function (v, n) { return typeof v === "string" ? v.slice(0, n) : null; };
      if (whole(o.who, -1, WHO.length - 1)) s.who = o.who;
      if (whole(o.a, 1, 40)) s.a = o.a;
      if (whole(o.c, 0, 20)) s.c = o.c;
      if (whole(o.month, -1, 12)) s.month = o.month;
      s.part = whole(o.part, 0, 2) && s.month >= 0 && s.month < 12 ? o.part : -1;
      if (typeof o.date === "string" && /^\d{4}-\d\d-\d\d$/.test(o.date) && o.date >= todayIso) s.date = o.date;
      if (whole(o.days, 0, MAXD)) s.days = o.days;
      if (o.love && o.love.filter) s.love = o.love.filter(function (w) { return words.indexOf(w) >= 0; });
      s.any = o.any === true;
      s.psSeen = o.psSeen === true;
      // (on a tour page that page's tour stays: a draft started on another page mustn't swap it)
      if (!data.tour && typeof o.tour === "string" && (o.tour === "" || data.tours.indexOf(o.tour) >= 0)) s.tour = o.tour;
      [["country", 80], ["email", 120], ["phone", 40], ["ps", 2000], ["name", 80]].forEach(function (f) {
        var v = str(o[f[0]], f[1]);
        if (v !== null) s[f[0]] = v;
      });
    }
    // from links: the tour finder's best match (?tour=), its sentence (?trip=) when its answers aren't kept, and
    // the trip words of old links to the retired mix page (?mix=)
    if (window.URLSearchParams && location.search) {
      var qs = new URLSearchParams(location.search), qt = qs.get("tour"), mix = qs.get("mix"), trip = qs.get("trip");
      if (qt && !data.tour && data.tours.indexOf(qt) >= 0) s.tour = qt;
      if (mix) mix.split(",").forEach(function (w) {
        w = fromWord(w.trim().toLowerCase());
        if (w && s.love.indexOf(w) < 0) s.love.push(w);
      });
      if (trip && !hadFinder && !s.ps) s.ps = trip.slice(0, 400);
    }

    // ---- countries: every country's English name comes from the browser (Intl.DisplayNames); a few are offered
    // first (the visitor's own, going by their browser's language, then the countries most of our guests come from)
    var CODES = ("AD AE AF AG AI AL AM AO AR AS AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH " +
      "CI CK CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FO FR GA GB GD GE GH GI GL GM GN GQ GR GT " +
      "GU GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV " +
      "LY MA MC MD ME MG MH MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NZ OM PA PE PF PG PH PK PL PR PS " +
      "PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ " +
      "UA UG US UY UZ VA VC VE VG VI VN VU WS XK YE ZA ZM ZW").split(" ");
    var POPULAR = [["IN", "India"], ["GB", "United Kingdom"], ["DE", "Germany"], ["RU", "Russia"], ["FR", "France"],
      ["AU", "Australia"], ["NL", "Netherlands"], ["US", "United States"]];
    var allCountries = null;
    var countries = function () {
      if (allCountries) return allCountries;
      allCountries = [];
      try {
        var dn = new Intl.DisplayNames(["en"], { type: "region" });
        CODES.forEach(function (c) { var n = dn.of(c); if (n && n !== c) allCountries.push([c, n]); });
      } catch (err) { /* an old browser: the popular ones, or typed */ }
      if (!allCountries.length) allCountries = POPULAR.slice();
      allCountries.sort(function (x, y) { return x[1].localeCompare(y[1]); });
      return allCountries;
    };
    var nameOf = function (code) {
      var hit = countries().filter(function (c) { return c[0] === code; })[0] || POPULAR.filter(function (c) { return c[0] === code; })[0];
      return hit ? hit[1] : "";
    };
    var guess = (function () {
      var ls = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ""];
      for (var i = 0; i < ls.length; i++) { var m = /-([a-z]{2})$/i.exec(ls[i] || ""); if (m) return m[1].toUpperCase(); }
      return "";
    })();
    var countryOptions = function (query) {
      var q = query.trim().toLowerCase();
      if (!q) {
        var top = POPULAR.map(function (c) { return c[1]; }), g = guess && nameOf(guess);
        if (s.country && top.indexOf(s.country) < 0) top.unshift(s.country);
        if (g && top.indexOf(g) < 0) top.unshift(g);
        else if (g) top = [g].concat(top.filter(function (n) { return n !== g; }));
        return top.slice(0, 10).map(function (n) { return [n, n]; });
      }
      var all = countries(), starts = [], within = [];
      all.forEach(function (c) {
        var at = c[1].toLowerCase().indexOf(q);
        if (at === 0) starts.push(c[1]); else if (at > 0) within.push(c[1]);
      });
      var hits = starts.concat(within).slice(0, 10).map(function (n) { return [n, n]; });
      var typed = query.trim().replace(/\s+/g, " ").slice(0, 60);
      if (!hits.length) hits.push(["Use “" + typed + "”", typed]);   // not in the list: their own words
      return hits;
    };

    // ---- the words written into the blanks
    var solo = function () { return s.who === 0; };
    var year = function (m) { return today.getFullYear() + (m < today.getMonth() ? 1 : 0); };
    var fmtDate = function (v) { var p = v.split("-"); return +p[2] + " " + M[+p[1] - 1] + " " + p[0]; };
    var addDays = function (v, n) { var p = v.split("-"); return iso(new Date(+p[0], +p[1] - 1, +p[2] + n)); };
    var whoText = function () {
      if (s.who === 0) return "travelling on my own";
      if (s.who === 1) return "a couple";
      if (s.who === 2) return "a family of " + num(s.a + s.c) + (s.c ? " (" + num(s.a) + (s.a === 1 ? " adult, " : " adults, ") +
        num(s.c) + (s.c === 1 ? " child)" : " children)") : "");
      if (s.who === 3) return "a group of " + num(s.a) + " friends";
      if (s.who === 4) return "a family of " + num(s.a + s.c) + (s.c ? " (" + num(s.a) + " adults, " + num(s.c) +
        (s.c === 1 ? " child)" : " children)") : "") + ", with our parents";
      return "";
    };
    // the month, with which part of it when the slider said so: "late December 2026"
    var THIRDS = ["early", "mid", "late"];
    var monthText = function () { return (s.part >= 0 ? THIRDS[s.part] + " " : "") + M[s.month] + " " + year(s.month); };
    var whenText = function () {
      return s.date ? "arriving on " + fmtDate(s.date) : s.month === 12 ? "sometime soon" : s.month >= 0 ? "in " + monthText() : "";
    };
    var nightsText = function (n) { return n === 1 ? "a single day" : n + " days and " + (n - 1) + (n === 2 ? " night" : " nights"); };
    var lenText = function () { return s.days > 0 ? "for " + nightsText(s.days) : ""; };
    // with an arrival date, the days also give the dates: "12 – 21 March 2027"
    var dates = function (n) {
      if (!s.date || !n) return "";
      if (n === 1) return fmtDate(s.date);
      var a = s.date.split("-"), b = addDays(s.date, n - 1).split("-"), sameY = a[0] === b[0], sameM = sameY && a[1] === b[1];
      return +a[2] + (sameM ? "" : " " + M[+a[1] - 1] + (sameY ? "" : " " + a[0])) + " – " + +b[2] + " " + M[+b[1] - 1] + " " + b[0];
    };
    var loveText = function () {
      var w = s.love.length === words.length ? ["a bit of everything"] : s.love.map(moSay);
      if (s.any) w.push(w.length ? "whatever else you’d suggest" : "whatever you’d suggest");
      return andList(w);
    };
    var text = function (b) {
      return b === "who" ? whoText() : b === "when" ? whenText() : b === "len" ? lenText() : b === "love" ? loveText() : (s[b] || "").trim();
    };
    var answered = function (q) {
      return q === "who" ? s.who >= 0 : q === "country" ? !!s.country.trim() : q === "when" ? s.month >= 0 || !!s.date
        : q === "len" ? s.days > 0 : q === "love" ? s.love.length > 0 || s.any : q === "contact" ? emailOk(s.email.trim())
        : q === "ps" ? s.psSeen || !!s.ps.trim() : q === "name" ? !!s.name.trim() : true;
    };
    // the letter as plain words, for the email and for WhatsApp
    var compose = function (forWa) {
      var who = whoText(), from = s.country.trim(), when = whenText(), len = lenText();
      var p1 = (solo() ? "I’m" : "We’re") + (who ? " " + who : "") + (from ? " from " + from : "") + (who || from ? ", hoping" : " hoping") +
        " to visit Sri Lanka" + (when ? " " + when : "") + (len ? " " + len : "") + ".";
      if (s.love.length || s.any) p1 += " " + (solo() ? "I’d" : "We’d") + " love " + loveText() + ".";
      if (s.tour) p1 += " " + (solo() ? "I" : "We") + " like the look of your " + s.tour + ".";
      var mail = s.email.trim(), tel = s.phone.trim(), out = ["Dear Sunbird team,", p1];
      if (mail) out.push("You can write back to me at " + mail + (tel ? ", or WhatsApp me on " + tel : "") + ".");
      else if (tel && !forWa) out.push("You can WhatsApp me on " + tel + ".");
      if (s.ps.trim()) out.push("P.S. " + s.ps.trim());
      out.push("Warm wishes,\n" + s.name.trim());
      return out.join("\n\n").trim();
    };
    // the dates go to the tour page's itinerary too ("your dates, your days"), when they change
    var toldDate = s.date, toldDays = s.days;
    var tellDates = function () {
      if (s.date === toldDate && s.days === toldDays) return;
      toldDate = s.date;
      toldDays = s.days;
      try { d.dispatchEvent(new CustomEvent("sb-dates", { detail: { date: s.date, days: s.days, from: "letter" } })); } catch (err) { /* old browser */ }
    };
    var save = function () {
      tellDates();
      try {
        sessionStorage.setItem(KEY, JSON.stringify({ s: s }));
        // the tour finder on /tours/ shows the same answers
        sessionStorage.setItem("sbTfS", JSON.stringify({ who: s.who, len: lenOf(s.days), love: s.love, part: s.month >= 0 && s.month < 12 ? s.part : -1 }));
      } catch (err) { /* not kept */ }
    };

    // open: the step showing in full screen ("ready" at the end), null on the page
    var full = false, open = null, cur = null, editing = false, from = null, busy = false;
    var nextUp = function () {
      for (var i = 0; i < ORDER.length; i++) if (!answered(ORDER[i])) return ORDER[i];
      return null;
    };
    var draw = function (changed) {
      lt.querySelectorAll("[data-t=me]").forEach(function (el) { el.textContent = solo() ? "I’m" : "We’re"; });
      lt.querySelectorAll("[data-t=we]").forEach(function (el) { el.textContent = solo() ? "I’d" : "We’d"; });
      lt.querySelectorAll("[data-t=i]").forEach(function (el) { el.textContent = solo() ? "I" : "We"; });
      var up = nextUp(), glow = !full && up ? (up === "contact" ? "email" : up) : null;
      Object.keys(blanks).forEach(function (b) {
        var el = blanks[b], v = text(b);
        el.textContent = v || PH[b];
        el.classList.toggle("empty", !v);
        el.classList.toggle("on", full && stepOf(b) === open);
        el.classList.toggle("up", b === glow);   // on the page, the next blank to fill glows softly
        if (b === changed) { el.classList.remove("new"); void el.offsetWidth; el.classList.add("new"); }
      });
      tourLine.hidden = !s.tour;
      dots.forEach(function (dot, i) {
        dot.className = (answered(ORDER[i]) ? "done" : "") + (ORDER[i] === open ? " now" : "");
      });
      var any = ORDER.some(function (q) { return q !== "ps" && answered(q); });
      startBtn.firstChild.textContent = !up ? "Read it and send" : any ? "Carry on with my letter" : "Start my letter";
      if (wa && cfg.whatsapp) wa.href = "https://wa.me/" + cfg.whatsapp + "?text=" + encodeURIComponent(compose(true));
      save();
    };

    // ---- what each step shows
    var chip = function (label, i, on, photo, v) {
      var p = photo && photo[0];
      return '<button type="button" class="tf-c' + (p ? " has-av" : "") + '" data-i="' + i + '"' + (v !== undefined ? ' data-v="' + escHtml(v) + '"' : "") +
        ' aria-pressed="' + on + '">' + (p ? '<span class="tf-av"><img src="' + escHtml(base + p) + '" alt=""' +
          (photo[1] ? ' style="object-position:' + escHtml(photo[1]) + '"' : "") + "></span>" : "") +
        '<span class="tf-cl">' + escHtml(label) + "</span></button>";
    };
    var chips = function (q, list) {
      return '<div class="lt-chips at-' + q + '" role="group" aria-label="Answers">' + list.map(function (o, i) { return chip(o[0], i, o[1], o[2], o[3]); }).join("") + "</div>";
    };
    // what they'd love: square photo boxes, as in the tour finder (its .tp-w look: the name in white capitals over
    // the photo, a light blue frame and tick when picked), and "Surprise us" as a box of its own
    var loveBoxes = function () {
      var box = function (i, label, on, photo) {
        var p = photo && photo[0];
        return '<button type="button" class="tp-w lt-mo' + (p ? "" : " lt-any") + '" data-i="' + i + '" aria-pressed="' + on + '"><span class="tp-av">' +
          (p ? '<img src="' + escHtml(base + p) + '" alt=""' + (photo[1] ? ' style="object-position:' + escHtml(photo[1]) + '"' : "") + ">"
            : '<span class="lt-any-q" aria-hidden="true">?</span>') + '</span><span class="tp-wl">' + escHtml(label) +
          (p ? "" : '<span class="lt-any-s">We’ll pick the best of Sri Lanka for you</span>') + "</span></button>";
      };
      return '<div class="lt-chips at-love" role="group" aria-label="Answers">' +
        words.map(function (w, i) { return box(i, chipOf(w), s.love.indexOf(w) >= 0, data.photos && data.photos[w]); }).join("") +
        box(words.length, "Surprise us", s.any, null) + "</div>";
    };
    var stepper = function (k, label, v, fewer, more) {
      return '<div class="lt-count"><span class="lt-count-l">' + label + '</span><button type="button" class="lt-pm" data-k="' + k +
        '" data-d="-1" aria-label="' + fewer + '">−</button><output aria-live="polite">' + v + '</output><button type="button" class="lt-pm" data-k="' +
        k + '" data-d="1" aria-label="' + more + '">+</button></div>';
    };
    var field = function (name, label, type, attrs, v) {
      return '<label class="lt-field"><span>' + label + "</span>" + (type === "textarea"
        ? '<textarea name="' + name + '" rows="3" ' + attrs + ">" + escHtml(v) + "</textarea>"
        : '<input type="' + type + '" name="' + name + '" value="' + escHtml(v) + '" ' + attrs + ">") + "</label>";
    };
    var countryChips = function (query) {
      return countryOptions(query).map(function (o, i) { return chip(o[0], i, o[1] === s.country, null, o[1]); }).join("");
    };
    var daysView = function (n) {
      return '<span class="lt-days-n">' + n + '</span> ' + (n === 1 ? "day" : "days") +
        (n > 1 ? ' <span class="lt-days-x">·</span> <span class="lt-days-n">' + (n - 1) + "</span> " + (n === 2 ? "night" : "nights") : "");
    };
    var fill = function (q) {
      var k = ORDER.indexOf(q), html = "";
      if (calK) calK.shut(false);   // (the arrival date's calendar, below)
      qEl.textContent = Q[q];
      stepEl.textContent = k >= 0 ? (k + 1) + " of " + ORDER.length : "";
      if (q === "who") {
        html = chips(q, WHO.map(function (o, i) { return [o, s.who === i]; }));
        if (s.who === 2 || s.who === 4) html += '<div class="lt-extra">' + stepper("a", "Adults", s.a, "One adult fewer", "One more adult") +
          stepper("c", "Children", s.c, "One child fewer", "One more child") + "</div>";
        if (s.who === 3) html += '<div class="lt-extra">' + stepper("a", "How many of you?", s.a, "One fewer", "One more") + "</div>";
      } else if (q === "country") {
        html = '<label class="lt-find"><span class="sr">Search for your country</span><input type="search" autocomplete="off" ' +
          'enterkeyhint="search" placeholder="Search for your country"></label>' +
          '<div class="lt-chips at-country" role="group" aria-label="Countries">' + countryChips("") + "</div>";
      } else if (q === "when") {
        // the year as the tour finder's slider (early, mid or late in each month), "Not sure yet" beside it
        html = '<div class="lt-when"><div class="sl"></div><button type="button" class="tf-c lt-unsure" data-i="12" aria-pressed="' +
          (s.month === 12) + '">Not sure yet</button></div>' +
          '<div class="lt-extra"><label class="lt-dt"><span>Know your arrival date?</span><input type="date"' + (s.date ? "" : ' class="empty"') + ' min="' + todayIso +
          '" value="' + escHtml(s.date) + '"></label></div>';
      } else if (q === "len") {
        var n = s.days || D0;
        html = (s.date ? '<div class="lt-stay" aria-hidden="true"></div>' : "") +   // (the stay's days: drawStay, below)
          '<div class="lt-days"><button type="button" class="lt-pm" data-d="-1" aria-label="One day fewer">−</button>' +
          '<p class="lt-days-v" aria-live="polite">' + daysView(n) + '</p><button type="button" class="lt-pm" data-d="1" aria-label="One more day">+</button></div>' +
          '<p class="lt-days-s">' + escHtml(dates(n)) + "</p>" +
          '<input type="range" class="lt-range" min="1" max="' + MAXD + '" step="1" value="' + n + '" aria-label="Number of days" style="--p:' +
          ((n - 1) / (MAXD - 1) * 100).toFixed(1) + '%">' +
          '<p class="lt-range-k" aria-hidden="true"><span>1 day</span><span>' + MAXD + " days</span></p>";
      } else if (q === "love") {
        html = loveBoxes();
      } else if (q === "tour") {
        html = chips(q, data.tours.map(function (t) { return [t, s.tour === t]; }).concat([["Don’t mention a tour", false]]));
      } else if (q === "contact") {
        html = field("email", "Email", "email", 'autocomplete="email" inputmode="email" enterkeyhint="next" autocapitalize="off" spellcheck="false" placeholder="you@example.com"', s.email) +
          field("phone", 'WhatsApp or phone <em>(optional)</em>', "tel", 'autocomplete="tel" enterkeyhint="done" placeholder="With your country code"', s.phone);
      } else if (q === "ps") {
        html = field("ps", '<span class="sr">Anything else</span>', "textarea",
          'maxlength="2000" placeholder="A budget, a birthday, hotels you like, a place you’ve always wanted to see…"', s.ps);
      } else if (q === "name") {
        html = field("name", "Your name", "text", 'autocomplete="name" autocapitalize="words" enterkeyhint="done" maxlength="80" placeholder="First and last name"', s.name);
      }
      pane.className = "lt-pane at-" + q;
      pane.innerHTML = html;
      ltSl = q === "when" ? whenSlider(pane.querySelector(".lt-when .sl"), M, setWhen) : null;
      if (ltSl) {
        ltSl.set(whenV());
        requestAnimationFrame(function () { if (ltSl) ltSl.redraw(); });   // once the sheet has its width
      }
      if (q === "len") {
        drawStay(false);
        requestAnimationFrame(function () { if (open === "len") drawStay(false); });   // (the same)
      }
      err("");
      label();
    };
    // with an arrival date, the stay as a row of days above the count: a circle a day, the arrival and the last day
    // light blue on a pale band. Past about two weeks there is no room for every number: the days between turn to
    // small beads, and only the two ends (and the 1st of a month, where there's room) keep theirs. The weekdays
    // above (while there's room), the months below. Always one height, so the slider under it never moves.
    var WKL = "SMTWTFS";
    var drawStay = function (pop) {
      var el = pane.querySelector(".lt-stay");
      if (!el || !s.date) return;
      var n = s.days || D0, W = Math.max(120, (el.clientWidth || 340) - 28);   // (14px kept free at each side)
      var cw = Math.min(40, W / n), x0 = 14 + (W - cw * n) / 2, nums = cw >= 23, size = nums ? Math.min(30, Math.floor(cw) - 3) : 28;
      var x = function (i) { return x0 + (i + .5) * cw; };
      var px = function (v) { return v.toFixed(1) + "px"; };
      var html = n > 1 ? '<i class="lt-stay-band" style="left:' + px(x(0) - size / 2) + ";width:" + px(x(n - 1) - x(0) + size) +
        ";height:" + (nums ? size : 24) + 'px"></i>' : "";
      var p = s.date.split("-"), lastM = -99, lastMon = -1;
      for (var i = 0; i < n; i++) {
        var t = new Date(+p[0], +p[1] - 1, +p[2] + i), dd = t.getDate(), first = dd === 1 && i > 0, end = i === 0 || i === n - 1;
        var kind = end ? "e" : nums ? "d" : first && x(i) - x(0) >= 26 && x(n - 1) - x(i) >= 26 ? "k" : "b";
        html += '<span class="lt-stay-d ' + kind + (pop && i === n - 1 ? " new" : "") + '" style="left:' + px(x(i)) +
          (nums ? ";width:" + size + "px;height:" + size + "px" : "") + '">' + (kind === "b" ? "" : dd) + "</span>";
        if (nums) html += '<span class="lt-stay-w" style="left:' + px(x(i)) + '">' + WKL.charAt(t.getDay()) + "</span>";
        // the month at the arrival and at each 1st, where they don't crowd; the last day's too when its month is
        // still unnamed (a 1st right after the arrival has no room)
        if ((i === 0 || first || (i === n - 1 && t.getMonth() !== lastMon)) && x(i) - lastM >= 30) {
          html += '<span class="lt-stay-m' + (i ? " on" : "") + '" style="left:' + px(x(i)) + '">' + M[t.getMonth()].slice(0, 3) + "</span>";
          lastM = x(i);
          lastMon = t.getMonth();
        }
      }
      el.innerHTML = html;
    };
    // the month step's slider: where its handle sits (the month and its third, or the arrival date's; null for
    // none yet or "not sure"), and what moving it does (the date box empties: the slider is the answer now)
    var ltSl = null;
    var whenV = function () {
      if (s.date) { var p = s.date.split("-"), day = +p[2]; return (+p[1] - 1) * 3 + (day <= 10 ? 0 : day <= 20 ? 1 : 2); }
      return s.month >= 0 && s.month < 12 ? s.month * 3 + (s.part >= 0 ? s.part : 1) : null;
    };
    var setWhen = function (v) {
      s.month = Math.floor(v / 3);
      s.part = v % 3;
      s.date = "";
      setMonth(s.month);
      var dt = pane.querySelector(".lt-dt input"), un = pane.querySelector(".lt-unsure");
      if (dt) { dt.value = ""; dt.classList.add("empty"); }
      if (un) un.setAttribute("aria-pressed", "false");
      draw("when");
    };
    window.addEventListener("resize", function () { if (ltSl) ltSl.redraw(); if (open === "len") drawStay(false); });
    // the step's buttons: "Skip" while the P.S. is empty, "Done" on the last step; no "Back" on the first
    var label = function () {
      var k = ORDER.indexOf(open);
      nextBtn.textContent = open === "ps" && !s.ps.trim() ? "Skip" : k === ORDER.length - 1 || k < 0 || editing ? "Done" : "Next";
      prevBtn.hidden = k <= 0 || editing;
    };
    var err = function (t) { errEl.textContent = t; };
    // keep the word being answered in sight in the letter
    var reveal = function () {
      var el = blanks[cur];
      if (!full || !el) return;
      requestAnimationFrame(function () {
        var m = mainEl.getBoundingClientRect(), r = el.getBoundingClientRect();
        if (r.top < m.top + 12) mainEl.scrollBy({ top: r.top - m.top - 24, behavior: how() });
        else if (r.bottom > m.bottom - 12) mainEl.scrollBy({ top: r.bottom - m.bottom + 24, behavior: how() });
      });
    };
    // what gets the focus when a step opens: a box to type in (on phones only after a tap, so the keyboard comes up
    // when it is wanted), otherwise the chosen answer or the first one
    var focusIn = function (q, blank, tapped) {
      var el = null;
      if (q === "contact") el = pane.querySelector(blank === "phone" ? "[name=phone]" : "[name=email]");
      else if (q === "ps" || q === "name") el = pane.querySelector("[name=" + q + "]");
      else if (q === "len") el = pane.querySelector(".lt-range");
      else if (q === "country" && !mobile()) el = pane.querySelector(".lt-find input");
      var typing = el && (el.tagName === "TEXTAREA" || el.type !== "range");
      if (el && mobile() && (el.type === "range" || typing && !tapped)) el = null;
      if (!el) el = pane.querySelector('.tf-c[aria-pressed="true"], .lt-mo[aria-pressed="true"]') || pane.querySelector(".tf-c, .lt-mo") || nextBtn;
      el.focus({ preventScroll: true });
    };
    // moving from one step to another in the open letter, the same way every time (Next, Back, a tapped blue word,
    // the ready step): the step you leave fades out where it stands, and only then does the next one rise softly into
    // the same place, question and answers together, so two steps never overlap. On computers the question always
    // sits at one height; on phones the panel eases to the new step's height instead of jumping. (The answers have
    // no entrance of their own: one movement, one focus point.)
    var OUT = 140, IN = 320;
    var turn = function (prev, change) {
      var was = prev === "ready" ? ready : ask;
      if (!full || !prev || calmMotion() || !Element.prototype.animate || was.hidden) { change(); return; }
      var op = +getComputedStyle(was).opacity;   // (a step still coming in fades out from where it had got to)
      was.getAnimations().forEach(function (a) { a.cancel(); });
      sheet.querySelectorAll(".lt-ghost").forEach(function (g) { g.remove(); });
      var sr = sheet.getBoundingClientRect(), r = was.getBoundingClientRect(), h0 = sheet.offsetHeight, ghost = was.cloneNode(true);
      sheet.getAnimations().forEach(function (a) { a.cancel(); });
      ghost.removeAttribute("id");
      [].forEach.call(ghost.querySelectorAll("[id]"), function (x) { x.removeAttribute("id"); });
      ghost.classList.add("lt-ghost");
      ghost.setAttribute("aria-hidden", "true");
      ghost.setAttribute("inert", "");
      ghost.style.cssText = "position:absolute;z-index:1;margin:0;pointer-events:none;left:" + (r.left - sr.left).toFixed(1) + "px;top:" +
        (r.top - sr.top + sheet.scrollTop).toFixed(1) + "px;width:" + r.width.toFixed(1) + "px;height:" + r.height.toFixed(1) + "px";
      change();
      var now = open === "ready" ? ready : ask, h1 = sheet.offsetHeight;
      sheet.appendChild(ghost);
      ghost.animate([{ opacity: op }, { opacity: 0 }], { duration: OUT, easing: "ease-out", fill: "forwards" }).onfinish = function () { ghost.remove(); };
      setTimeout(function () { ghost.remove(); }, OUT + 400);   // (also if the tab was hidden and the fade never ran)
      now.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }],
        { duration: IN, delay: OUT, easing: "cubic-bezier(.2, .7, .2, 1)", fill: "backwards" });
      if (Math.abs(h1 - h0) > 1) {   // (phones: the panel at the bottom grows or shrinks to the new step, no scrollbar meanwhile)
        sheet.style.overflowY = "hidden";
        sheet.animate([{ height: h0 + "px" }, { height: h1 + "px" }], { duration: OUT + IN, easing: "cubic-bezier(.3, .7, .2, 1)" })
          .onfinish = function () { sheet.style.overflowY = ""; };
        setTimeout(function () { sheet.style.overflowY = ""; }, OUT + IN + 400);
      }
    };
    var show = function (q, tapped, blank) {
      turn(open, function () { showNow(q, tapped, blank); });
    };
    var showNow = function (q, tapped, blank) {
      open = q;
      cur = q === "ready" ? null : blank || (q === "contact" ? "email" : q);
      ask.hidden = q === "ready";
      ready.hidden = q !== "ready";
      if (q === "ready") {
        editing = false;
        say("", "");
        sendBtn.classList.remove("nudge");
        void sendBtn.offsetWidth;
        sendBtn.classList.add("nudge");
        if (tapped) sendBtn.focus({ preventScroll: true });
      } else {
        fill(q);
        focusIn(q, blank, tapped);
      }
      draw();
      sheet.scrollTop = 0;
      reveal();
    };
    // the next step in the order of the letter; after the last one, or after changing one answer of a finished
    // letter, the letter is ready to send
    var advance = function (tapped) {
      var k = ORDER.indexOf(open);
      show(!editing && k >= 0 && k < ORDER.length - 1 ? ORDER[k + 1] : "ready", tapped);
    };

    // ---- full screen. The letter is lifted out to the end of the page while open (so nothing around it can hold it
    // in), with a stand-in of the same height left in its place, and goes back on closing. The phone's Back button
    // closes it too.
    var holder = null, fromPage = false, vv = window.visualViewport;
    // the live chat bubble (Tawk) sits in the bottom corner, over the step's buttons, so it steps aside meanwhile
    var chatHidden = false;
    var chat = function (show2) {
      var t = window.Tawk_API;
      try {
        if (!show2 && t && t.hideWidget && !(t.isChatHidden && t.isChatHidden())) { t.hideWidget(); chatHidden = true; }
        else if (show2 && chatHidden && t && t.showWidget) { t.showWidget(); chatHidden = false; }
      } catch (err) { /* chat not ready */ }
    };
    // on phones the keyboard takes the bottom of the screen: the letter shrinks to the part still showing
    var fit = function () {
      if (!full) return;
      var h = vv && mobile() ? vv.height : window.innerHeight;
      if (vv && mobile()) { lt.style.height = Math.round(vv.height) + "px"; lt.style.top = Math.round(vv.offsetTop) + "px"; }
      else lt.style.height = lt.style.top = "";
      lt.style.setProperty("--h", Math.round(h) + "px");
      reveal();
    };
    if (vv) { vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit); }
    window.addEventListener("resize", fit);
    var openFull = function (q, tapped, blank) {
      if (!full) {
        full = true;
        holder = d.createElement("div");
        holder.style.height = lt.offsetHeight + "px";
        lt.parentNode.insertBefore(holder, lt);
        d.body.appendChild(lt);
        lt.classList.add("full");
        lt.setAttribute("role", "dialog");
        lt.setAttribute("aria-modal", "true");
        lt.setAttribute("aria-label", "Your letter to Sunbird Lanka Tours");
        d.documentElement.classList.add("lt-lock");
        chat(false);
        mainEl.scrollTop = 0;
        fit();
        // a point on the path: Back closes it (not while it is being sent). Except when "Plan my trip" on another
        // page brought them here to write: that page is then the point before, and Back or × goes straight to it.
        if (!fromPage) path.open("letter", function () { if (busy) return false; closeFull(true); });
      }
      show(q || nextUp() || "ready", tapped, blank);
    };
    var closeFull = function (byBack) {
      if (!full || busy) return;
      if (calK) calK.shut(false);
      full = false;
      open = cur = null;
      editing = false;
      lt.classList.remove("full");
      ["role", "aria-modal", "aria-label"].forEach(function (a) { lt.removeAttribute(a); });
      lt.style.height = lt.style.top = "";
      if (holder) { holder.parentNode.insertBefore(lt, holder); holder.parentNode.removeChild(holder); holder = null; }
      d.documentElement.classList.remove("lt-lock");
      chat(true);
      if (!byBack && !fromPage) path.close("letter");
      fromPage = false;
      draw();
      if (!foot.hidden) startBtn.focus({ preventScroll: true });
    };
    // × and Escape do what Back does: close it, or after "Plan my trip" go back to the page they were on (the letter
    // stays up meanwhile, so this page never flashes by; it closes here only if there turns out to be no page before)
    var leave = function () {
      if (!full || busy) return;
      if (!fromPage || history.length < 2) return closeFull();
      var gone = false;
      window.addEventListener("pagehide", function () { gone = true; }, { once: true });
      history.back();
      setTimeout(function () { if (!gone && full) { fromPage = false; closeFull(true); } }, 900);
    };
    // the chat may load after the letter has opened: it is kept out of the way then too
    try {
      var tawk = window.Tawk_API = window.Tawk_API || {}, tawkLoaded = tawk.onLoad;
      tawk.onLoad = function () { if (typeof tawkLoaded === "function") tawkLoaded(); if (full) chat(false); };
    } catch (err) { /* no chat */ }
    closeBtn.addEventListener("click", leave);
    startBtn.addEventListener("click", function () { openFull(null, true); });
    // on a tour page, the hero's "Enquire about this tour" opens the letter full screen at once, like "Plan my trip"
    // does (the page stays where it was; closing the letter goes back there)
    if (box.closest("#enquire")) {
      d.querySelectorAll('a[href="#enquire"]').forEach(function (a) {
        a.addEventListener("click", function (e) {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button > 0) return;
          e.preventDefault();
          if (!busy) openFull(null, true);
        });
      });
    }
    // the itinerary's "Send us these dates" (its dates are in the letter already, by "sb-dates" below)
    d.addEventListener("sb-letter", function (e) {
      e.preventDefault();   // (heard: the itinerary needn't jump to the form)
      if (!busy) openFull(null, true);
    });
    d.addEventListener("sb-dates", function (e) {
      var x = e.detail;
      if (!x || x.from === "letter") return;
      s.date = x.date && x.date >= todayIso ? x.date : "";
      if (x.days >= 1 && x.days <= MAXD) s.days = x.days;
      if (s.date) { var v3 = whenV(); s.month = Math.floor(v3 / 3); s.part = v3 % 3; }
      toldDate = s.date;
      toldDays = s.days;
      save();
      draw();
    });
    d.addEventListener("keydown", function (e) { if (e.key === "Escape" && full) leave(); });
    Object.keys(blanks).forEach(function (b) {
      blanks[b].addEventListener("click", function () {
        if (busy) return;
        var q = stepOf(b);
        if (!full) { editing = !nextUp() && q !== "tour"; return openFull(q, true, b); }
        if (q === "tour") from = open;
        else if (open === "ready") editing = true;   // one change to a finished letter, then back to sending
        show(q, true, b);
      });
      blanks[b].addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); blanks[b].click(); }
      });
    });

    // ---- answering
    var setDays = function (n) {
      n = Math.max(1, Math.min(MAXD, n));
      // each day a light step, a fuller one at each whole week (a buzz on phones, a soft click on computers: tick)
      if (n !== (s.days || D0)) tick(n % 7 === 0);
      s.days = n;
      var r = pane.querySelector(".lt-range");
      if (r) { r.value = n; r.style.setProperty("--p", ((n - 1) / (MAXD - 1) * 100).toFixed(1) + "%"); }
      var v = pane.querySelector(".lt-days-v"), sub = pane.querySelector(".lt-days-s");
      if (v) v.innerHTML = daysView(n);
      if (sub) sub.textContent = dates(n);
      drawStay(true);
      draw("len");
    };
    pane.addEventListener("click", function (e) {
      if (!open || open === "ready") return;
      var q = open, pm = e.target.closest(".lt-pm");
      if (pm) {
        var step = +pm.getAttribute("data-d"), k = pm.getAttribute("data-k");
        if (q === "len") return setDays((s.days || D0) + step);
        if (k === "a") s.a = Math.max(s.who === 3 || s.who === 4 ? 2 : 1, Math.min(40, s.a + step));
        else s.c = Math.max(0, Math.min(20, s.c + step));
        pm.parentNode.querySelector("output").textContent = k === "a" ? s.a : s.c;
        return draw("who");
      }
      var c = e.target.closest(".tf-c, .lt-mo");
      if (!c) return;
      var i = +c.getAttribute("data-i"), auto = true;
      if (q === "who") {
        if (s.who !== i) { s.who = i; counts(); }
        auto = i < 2;   // families and groups say how many first
      } else if (q === "country") s.country = c.getAttribute("data-v") || "";
      else if (q === "when") {   // ("Not sure yet"; the months are the slider's)
        s.month = i;
        s.part = -1;
        s.date = "";
        setMonth(i === 12 ? -1 : i);
      } else if (q === "love") {
        auto = false;
        if (i === words.length) s.any = !s.any;
        else s.love = s.love.indexOf(words[i]) >= 0 ? s.love.filter(function (w) { return w !== words[i]; }) : s.love.concat([words[i]]);
      } else if (q === "tour") s.tour = i < data.tours.length ? data.tours[i] : "";
      if (q === "country") pane.querySelectorAll(".tf-c").forEach(function (x) { x.setAttribute("aria-pressed", x === c ? "true" : "false"); });
      // the boxes change in place: drawn again, they would come in again and the list would jump back to its top
      else if (q === "love") pane.querySelectorAll(".lt-mo").forEach(function (x) {
        var k = +x.getAttribute("data-i");
        x.setAttribute("aria-pressed", (k === words.length ? s.any : s.love.indexOf(words[k]) >= 0) ? "true" : "false");
      });
      else {
        fill(q);
        var again = pane.querySelector('[data-i="' + i + '"]');
        if (again) again.focus({ preventScroll: true });
      }
      draw(q);
      if (q === "tour") { show(from || nextUp() || "ready"); return; }
      if (auto) setTimeout(function () { if (open === q) advance(false); }, 340);
    });
    pane.addEventListener("input", function (e) {
      var t = e.target;
      if (t.type === "range") return t.classList.contains("lt-range") ? setDays(+t.value) : undefined;   // (the month slider looks after itself)
      if (t.type === "search") {
        var list = pane.querySelector(".lt-chips");
        if (list) list.innerHTML = countryChips(t.value);
        return;
      }
      if (t.name && s.hasOwnProperty(t.name) && typeof s[t.name] === "string") {
        s[t.name] = t.value.slice(0, t.name === "ps" ? 2000 : 120);
        err("");
        label();
        draw(t.name);
      }
    });
    pane.addEventListener("change", function (e) {
      if (e.target.type !== "date") return;
      var v = e.target.value;
      s.date = /^\d{4}-\d\d-\d\d$/.test(v) && v >= todayIso ? v : "";
      e.target.classList.toggle("empty", !s.date);   // (its words muted until it holds a date)
      if (s.date) {   // the slider goes to the date's month and third
        var v3 = whenV();
        s.month = Math.floor(v3 / 3);
        s.part = v3 % 3;
        setMonth(s.month);
        if (ltSl) ltSl.set(v3);
        var un = pane.querySelector(".lt-unsure");
        if (un) un.setAttribute("aria-pressed", "false");
      }
      draw("when");
    });
    // the arrival date's calendar on computers: our own card (dateCard, shared with the tour pages' "When do you
    // land?"). The days of the third picked on the month slider (early 1-10, mid 11-20, late 21 to the end) are
    // tinted, so the two read as one, and with no date yet it opens on that third's first day still to come.
    var calThird = function () {   // the month (0-11) and third (0-2) on the slider, or null
      var v = whenV();
      return v === null ? null : { m: Math.floor(v / 3), p: v % 3 };
    };
    var calK = dateCard({ host: lt, months: M, label: "Choose your arrival date",
      tint: function (id) {
        var th = calThird(), p = id.split("-"), dd = +p[2];
        return !!th && +p[1] - 1 === th.m && (dd <= 10 ? 0 : dd <= 20 ? 1 : 2) === th.p;
      },
      start: function () {
        var th = calThird();
        if (!th) return "";
        var at = iso(new Date(today.getFullYear() + (th.m < today.getMonth() ? 1 : 0), th.m, th.p * 10 + 1));
        return at < todayIso ? todayIso : at;
      } });
    var calOwn = calK.own;
    pane.addEventListener("mousedown", function (e) { if (e.target.type === "date" && calOwn()) e.preventDefault(); });
    pane.addEventListener("click", function (e) {
      if (e.target.type !== "date" || !calOwn()) return;
      e.preventDefault();
      if (calK.isOpenFor(e.target)) calK.shut(true);
      else calK.open(e.target);
    });
    pane.addEventListener("keydown", function (e) {
      if (e.target.type !== "date" || !calOwn()) return;
      if (e.key === "Enter" || e.key === " " || e.key === "F4" || (e.altKey && e.key === "ArrowDown")) { e.preventDefault(); calK.open(e.target); }
    });
    pane.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" || e.target.tagName === "TEXTAREA" || e.target.tagName === "BUTTON") return;
      var t = e.target;
      if (t.type === "search") { e.preventDefault(); var first = pane.querySelector(".tf-c"); if (first) first.click(); return; }
      if (t.name === "email") { e.preventDefault(); pane.querySelector("[name=phone]").focus(); return; }
      if (t.tagName === "INPUT" && t.type !== "date") { e.preventDefault(); nextBtn.click(); }
    });
    nextBtn.addEventListener("click", function () {
      var q = open;
      if (!q || q === "ready") return;
      if (q === "len" && !s.days) setDays(+(pane.querySelector(".lt-range") || { value: D0 }).value);
      // a country typed in the search but not picked: the first match is taken
      var find = q === "country" && pane.querySelector(".lt-find input");
      if (find && find.value.trim()) {
        var c1 = pane.querySelector(".tf-c");
        if (c1) { s.country = c1.getAttribute("data-v") || ""; draw("country"); }
      }
      if (q === "contact" && !emailOk(s.email.trim())) {
        err(s.email.trim() ? "That email doesn’t look quite right." : "Add your email, so we can write back.");
        pane.querySelector("[name=email]").focus();
        return;
      }
      if (q === "name" && !s.name.trim()) {
        err("Sign with your name, so we know who to write to.");
        pane.querySelector("[name=name]").focus();
        return;
      }
      if (q === "ps") s.psSeen = true;
      if (q === "tour") return show(from || nextUp() || "ready", true);
      advance(true);
    });
    prevBtn.addEventListener("click", function () {
      var k = ORDER.indexOf(open);
      if (k > 0) show(ORDER[k - 1], true);
    });

    // ---- sending
    var say = function (cls, htmlText) { status.className = "lt-status " + cls; status.innerHTML = htmlText; };
    var demo = false;
    var finish = function () {
      busy = false;
      closeBtn.disabled = false;
      var first = s.name.trim().split(/\s+/)[0];
      try { sessionStorage.removeItem(KEY); } catch (err) { /* nothing kept */ }
      done.querySelector(".lt-done-t").textContent = (first ? "Thank you, " + first + ". " : "Thank you. ") + "Your letter is on its way.";
      done.querySelector(".lt-done-s").textContent = "We’ll write back to " + s.email.trim() + " within 24 hours.";
      // the "not really sent" note is made here, only when it applies: kept in the page itself, Google read it as
      // part of the contact page
      var demoNote = done.querySelector(".lt-demo");
      if (demo && !demoNote) {
        demoNote = document.createElement("p");
        demoNote.className = "lt-demo";
        done.insertBefore(demoNote, done.querySelector(".lt-done-btns"));
      }
      if (demoNote) {
        demoNote.hidden = !demo;
        demoNote.textContent = sandbox
          ? "Sandbox: this letter wasn’t really sent. Copies of the site on your computer never send letters, so test as often as you like."
          : "Preview only: this letter wasn’t really sent, because the Web3Forms key in settings.txt isn’t set yet.";
      }
      // their stamp, kept from the envelope (when it flew: not with reduced motion)
      var keep = done.querySelector(".lt-done-stamp"), stampImg = env.querySelector(".lt-stamp img");
      if (keep) {
        keep.hidden = calmMotion() || !stampImg.getAttribute("src");
        var keepImg = keep.querySelector("img");
        keepImg.src = stampImg.src;
        keepImg.style.objectPosition = stampImg.style.objectPosition;
      }
      mainEl.hidden = sheet.hidden = tip.hidden = foot.hidden = true;
      done.hidden = false;
      say("", "");
      open = null;
      dots.forEach(function (dot) { dot.className = "done"; });
      done.focus({ preventScroll: true });
    };
    // ---- the send-off (sendOff, above: the trip letter shares it with the travel agents' letter)
    var sender = sendOff({ root: lt, paper: paper, env: env, aside: sheet,
      from: function () { return [s.name.trim(), s.country.trim()]; },
      stamp: function () {
        var pic = data.photos && (data.photos[s.love[0]] || data.photos.history || data.photos[words[0]]);
        return pic && pic[0] ? [base + pic[0], pic[1]] : null;
      },
      start: function () { busy = true; closeBtn.disabled = true; },
      failed: function () {
        busy = false;
        closeBtn.disabled = false;
        sendBtn.disabled = false;
        say("err", "Sorry, your letter didn’t go through. " + contactHtml());
      },
      landed: function () { say("", ""); },
      done: function () { finish(); }
    });
    var seal = sender.seal, sendClean = sender.clean;
    sendBtn.addEventListener("click", function () {
      if (busy) return;
      // a letter can't go without an email and a name: the step that still needs one opens
      if (!emailOk(s.email.trim()) || !s.name.trim()) {
        var q = !emailOk(s.email.trim()) ? "contact" : "name";
        editing = true;
        show(q, true);
        err(q === "contact" ? (s.email.trim() ? "That email doesn’t look quite right." : "Add your email, so we can write back.")
          : "Sign with your name, so we know who to write to.");
        return;
      }
      say("", "");
      var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname), noKey = !canSend();
      if (noKey && !local && !(hp && hp.checked)) { say("err", "Sorry, sending letters isn’t switched on yet. " + contactHtml()); return; }
      demo = noKey || sandbox;
      var party = s.who === 0 ? [1, 0] : s.who === 1 ? [2, 0] : s.who >= 2 ? [s.a, s.c] : null;
      var payload = {
        from_name: "Sunbird website", page: location.href, form: "Letter",
        subject: (s.tour ? "Tour enquiry: " + s.tour : "Trip plan request") + " – " + s.name.trim(),
        name: s.name.trim(), email: s.email.trim(), phone: s.phone.trim(), country: s.country.trim(), travellers: whoText(),
        adults: party ? String(party[0]) : "", children: party ? String(party[1]) : "",
        arrival: s.date ? fmtDate(s.date) : s.month === 12 ? "Not sure yet" : s.month >= 0 ? cap1(monthText()) : "",
        days: s.days ? nightsText(s.days) : "", dates: dates(s.days),
        interests: loveText(), tour: s.tour, message: compose(false)
      };
      Object.keys(payload).forEach(function (k) { if (payload[k] === "") delete payload[k]; });
      // (on a sandbox copy sendInquiry only pretends: see sandbox above)
      var ok = noKey || (hp && hp.checked) ? wait(1400).then(function () { return true; }) : sendInquiry(payload);
      ok.catch(function () { /* handled in seal */ });
      sendBtn.disabled = true;
      say("", "Sealing your letter…");
      seal(ok);
    });
    done.querySelector(".lt-again").addEventListener("click", function () {
      // a new letter from the same person: their name and how to reach them stay
      var keep = { country: s.country, email: s.email, phone: s.phone, name: s.name };
      s = fresh();
      Object.keys(keep).forEach(function (k) { s[k] = keep[k]; });
      sendClean();
      mainEl.hidden = sheet.hidden = tip.hidden = foot.hidden = false;
      done.hidden = true;
      sendBtn.disabled = false;
      if (full) { mainEl.scrollTop = 0; show(nextUp() || "ready", true); }
      else draw();
    });

    // ---- the plain form, for anyone who prefers it: it takes over what the letter already says
    var backP = plain.querySelector(".lt-back"), form = plain.querySelector(".plan-form");
    q$(".lt-plain-on").addEventListener("click", function () {
      if (form) {
        var set = function (n, v) { if (form.elements[n] && v !== "" && v !== null && v !== undefined) form.elements[n].value = v; };
        ["name", "email", "phone", "country"].forEach(function (k) { set(k, s[k].trim()); });
        set("arrival_date", s.date);
        if (s.days) set("days", s.days);
        if (s.who >= 0) { set("adults", s.who === 0 ? 1 : s.who === 1 ? 2 : s.a); set("children", s.who === 2 || s.who === 4 ? s.c : 0); }
        var sel = form.elements.tour;
        if (sel && s.tour) [].forEach.call(sel.options, function (o) { if (o.text === s.tour) sel.value = o.value; });
        if (s.who >= 0 || s.month >= 0 || s.days || s.love.length || s.any || s.ps.trim()) set("message", compose(false));
      }
      lt.hidden = true;
      plain.hidden = false;
      var f = form && form.querySelector("input:not(.hp)");
      if (f) f.focus();
    });
    if (backP) backP.querySelector("button").addEventListener("click", function () {
      plain.hidden = true;
      lt.hidden = false;
      lt.scrollIntoView({ block: "start" });
    });

    lt.hidden = false;
    plain.hidden = true;
    if (backP) backP.hidden = false;
    q$(".lt-date").textContent = today.getDate() + " " + M[today.getMonth()] + " " + today.getFullYear();
    draw();
    // from a "Plan my trip" link on another page of the site, the letter opens full screen straight away
    var inSite = false;
    try { inSite = !!d.referrer && new URL(d.referrer).origin === location.origin; } catch (err) { inSite = false; }
    if (location.hash === "#plan" && inSite) { fromPage = true; openFull(null, false); }
  })();

  // ---- the travel agents' letter ({{agent-letter}} on /travel-agents/, build.py agent_letter): typed straight into
  // its blue words on the page (inputs and two short lists, each as wide as what's in it), kept as a draft for the
  // visit. "Seal and send" checks the four it can't go without (agency, country, email, name), then folds it into the
  // airmail envelope (sendOff) while it is sent like the plain agent form: form "Agent form" (the admin's "Travel
  // agents", never a Google Ads lead), with the agency, website, licence, travellers a year and trips at the top of
  // the message and the P.S. under them. "Prefer a plain form?" takes what is written over to the plain form.
  (function () {
    var lt = d.querySelector(".lt.al"), box = lt && lt.closest(".lt-box");
    if (!lt || !box) return;
    var q$ = function (sel) { return lt.querySelector(sel); };
    var paper = q$(".lt-paper"), env = q$(".lt-env"), foot = q$(".lt-foot"), tip = q$(".lt-tip"), mainEl = q$(".lt-main");
    var sendBtn = q$(".lt-send"), status = q$(".lt-status"), done = q$(".lt-done"), hp = q$("[name=botcheck]");
    var plain = box.querySelector(".lt-plain"), fields = [].slice.call(lt.querySelectorAll(".al-b"));
    if (!paper || !env || !foot || !mainEl || !sendBtn || !status || !done || !plain || !fields.length) return;
    var F = {};
    fields.forEach(function (el) { F[el.name] = el; });
    var val = function (n) { return F[n] ? F[n].value.trim() : ""; };
    var NEED = { agency: "your agency’s name", country: "your country", email: "your email", name: "your name" };
    var emailOk = function (v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); };
    var say = function (cls, htmlText) { status.className = "lt-status " + cls; status.innerHTML = htmlText; };
    var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    var andList = function (a) { return a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]; };
    var KEY = "sbAgentLetter";

    // each blank as wide as what is in it (or its grey words while empty), never wider than its line (site.css max-width);
    // the P.S. grows downwards instead
    var ruler = d.createElement("canvas").getContext("2d");
    var size = function (el) {
      el.classList.toggle("empty", !el.value);
      if (el.tagName === "TEXTAREA") { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; return; }
      var cs = getComputedStyle(el);
      ruler.font = (el.value ? cs.fontStyle : "italic") + " " + cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
      var t = el.tagName === "SELECT" ? el.options[el.selectedIndex].text : el.value || el.placeholder;
      var edge = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
      el.style.width = Math.ceil(ruler.measureText(t).width + edge + 3) + "px";
    };
    var sizeAll = function () { fields.forEach(size); };

    // the country blank suggests countries as you type (their English names, from the browser); any other is fine too
    var list = d.getElementById("al-countries");
    try {
      var dn = new Intl.DisplayNames(["en"], { type: "region" }), names = [];
      ("AE AR AT AU BD BE BG BH BR CA CH CL CN CY CZ DE DK EE EG ES FI FR GB GR HK HR HU ID IE IL IN IS IT JO JP KE KR " +
        "KW KZ LB LK LT LU LV MA MT MU MV MX MY NG NL NO NZ OM PH PK PL PT QA RO RS RU SA SE SG SI SK TH TR TW UA US UZ VN ZA")
        .split(" ").forEach(function (c) { var n = dn.of(c); if (n && n !== c) names.push(n); });
      names.sort().forEach(function (n) { var o = d.createElement("option"); o.value = n; list.appendChild(o); });
    } catch (err) { /* an old browser: typed */ }

    // a draft for the visit, so the letter is still written after a look at another page
    var keep = function () {
      var o = {};
      fields.forEach(function (el) { if (el.value) o[el.name] = el.value; });
      try { sessionStorage.setItem(KEY, JSON.stringify(o)); } catch (err) { /* not kept */ }
    };
    try {
      var o = JSON.parse(sessionStorage.getItem(KEY) || "null");
      if (o) fields.forEach(function (el) {
        var v = o[el.name];
        if (typeof v !== "string") return;
        if (el.tagName !== "SELECT") el.value = v.slice(0, 2000);
        else if ([].some.call(el.options, function (x) { return x.value === v; })) el.value = v;
      });
    } catch (err) { /* start empty */ }
    lt.addEventListener("input", function (e) {
      if (!e.target.classList.contains("al-b")) return;
      size(e.target);
      e.target.classList.remove("bad");
      keep();
    });
    lt.addEventListener("change", function (e) { if (e.target.tagName === "SELECT") { size(e.target); keep(); } });
    // Enter goes on to the next blank (in the P.S. it starts a new line)
    lt.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" || !e.target.classList.contains("al-b") || e.target.tagName === "TEXTAREA") return;
      e.preventDefault();
      var next = fields[fields.indexOf(e.target) + 1];
      (next || sendBtn).focus();
    });

    // ---- sending
    var busy = false, demo = false;
    var finish = function () {
      busy = false;
      var first = val("name").split(/\s+/)[0];
      try { sessionStorage.removeItem(KEY); } catch (err) { /* nothing kept */ }
      done.querySelector(".lt-done-t").textContent = (first ? "Thank you, " + first + ". " : "Thank you. ") + "Your letter is on its way.";
      done.querySelector(".lt-done-s").textContent = "We’ll write back to " + val("email") + " soon.";
      if (demo && !done.querySelector(".lt-demo")) {
        var note = d.createElement("p");
        note.className = "lt-demo";
        note.textContent = sandbox
          ? "Sandbox: this letter wasn’t really sent. Copies of the site on your computer never send letters, so test as often as you like."
          : "Preview only: this letter wasn’t really sent, because sending isn’t switched on yet.";
        done.insertBefore(note, done.querySelector(".lt-done-btns"));
      }
      // their stamp, kept from the envelope (when it flew: not with reduced motion)
      var stamp = done.querySelector(".lt-done-stamp"), stampImg = env.querySelector(".lt-stamp img");
      if (stamp) {
        stamp.hidden = calmMotion() || !stampImg.getAttribute("src");
        var img = stamp.querySelector("img");
        img.src = stampImg.src;
        img.style.objectPosition = stampImg.style.objectPosition;
      }
      mainEl.hidden = foot.hidden = true;
      if (tip) tip.hidden = true;
      done.hidden = false;
      say("", "");
      done.focus({ preventScroll: true });
      done.scrollIntoView({ block: "center", behavior: calmMotion() ? "auto" : "smooth" });
    };
    var sender = sendOff({ root: lt, paper: paper, env: env, aside: foot, fade: true,
      from: function () { return [val("name"), val("country")]; },
      stamp: function () { var src = lt.getAttribute("data-src"); return src ? [src, lt.getAttribute("data-focus")] : null; },
      start: function () { busy = true; },
      failed: function () {
        busy = false;
        sendBtn.disabled = false;
        say("err", "Sorry, your letter didn’t go through. " + contactHtml());
      },
      landed: function () { say("", ""); },
      done: finish
    });
    sendBtn.addEventListener("click", function () {
      if (busy) return;
      var missing = Object.keys(NEED).filter(function (n) { return !val(n) || (n === "email" && !emailOk(val(n))); });
      fields.forEach(function (el) { el.classList.toggle("bad", missing.indexOf(el.name) >= 0); });
      if (missing.length) {
        say("err", missing.length === 1 && missing[0] === "email" && val("email") ? "That email doesn’t look quite right."
          : "Please add " + andList(missing.map(function (n) { return NEED[n]; })) + ", so we know who to write back to.");
        F[missing[0]].focus();
        return;
      }
      say("", "");
      var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname), noKey = !canSend();
      if (noKey && !local && !(hp && hp.checked)) { say("err", "Sorry, sending letters isn’t switched on yet. " + contactHtml()); return; }
      demo = noKey || sandbox;
      // the inquiry box keeps only the fields it knows, so the agent's details head the message (as the plain form's do)
      var lines = [["Agency", val("agency")], ["Website", val("website")], ["Licence / membership", val("licence")],
        ["Travellers to Sri Lanka a year", val("volume")], ["Would like to work on", val("what")]]
        .filter(function (x) { return x[1]; }).map(function (x) { return x[0] + ": " + x[1]; });
      var payload = {
        from_name: "Sunbird website", page: location.href, form: "Agent form",
        subject: "Travel agent request: " + val("agency") + " – " + val("name"),
        name: val("name"), email: val("email"), phone: val("phone"), country: val("country"),
        message: lines.join("\n") + (val("ps") ? "\n\n" + val("ps") : "")
      };
      Object.keys(payload).forEach(function (k) { if (payload[k] === "") delete payload[k]; });
      // (on a sandbox copy sendInquiry only pretends: see sandbox above)
      var ok = noKey || (hp && hp.checked) ? wait(1400).then(function () { return true; }) : sendInquiry(payload);
      ok.catch(function () { /* handled in the send-off */ });
      sendBtn.disabled = true;
      if (d.activeElement && d.activeElement.blur) d.activeElement.blur();   // (a phone's keyboard goes down)
      say("", "Sealing your letter…");
      sender.seal(ok);
    });

    // ---- the plain form, for anyone who prefers it: it takes over what the letter already says
    var backP = plain.querySelector(".lt-back"), form = plain.querySelector(".plan-form");
    q$(".lt-plain-on").addEventListener("click", function () {
      if (form) {
        var set = function (n, v) { if (form.elements[n] && v) form.elements[n].value = v; };
        ["name", "agency", "email", "phone", "country", "website", "licence"].forEach(function (n) { set(n, val(n)); });
        // (the plain list has "Not sure yet" before the same choices)
        if (F.volume && F.volume.selectedIndex > 0 && form.elements.volume) form.elements.volume.selectedIndex = F.volume.selectedIndex + 1;
        set("message", [val("what") ? "We’d like to work with you on " + val("what") + "." : "", val("ps")].filter(Boolean).join("\n\n"));
      }
      lt.hidden = true;
      plain.hidden = false;
      var f = form && form.querySelector("input:not(.hp)");
      if (f) f.focus();
    });
    if (backP) backP.querySelector("button").addEventListener("click", function () {
      plain.hidden = true;
      lt.hidden = false;
      lt.scrollIntoView({ block: "start" });
      sizeAll();
    });

    lt.hidden = false;
    plain.hidden = true;
    if (backP) backP.hidden = false;
    var today = new Date();
    q$(".lt-date").textContent = today.getDate() + " " + today.toLocaleString("en-GB", { month: "long" }) + " " + today.getFullYear();
    sizeAll();
    // (again once the letter's own fonts are in, and when the screen changes size: the writing's size follows it)
    if (d.fonts && d.fonts.ready) d.fonts.ready.then(sizeAll);
    var resized = null;
    window.addEventListener("resize", function () { clearTimeout(resized); resized = setTimeout(sizeAll, 150); });
  })();

  // ---- from a tour to a place and back. On a tour page, a click on a link to a destination (a place's name in a
  // day's heading, "About <place>" under the day, any other) remembers the tour, its name and the day the link sits
  // in (sessionStorage "sbFromTour"). That place's page then puts "Back to <tour> · Day N" where its breadcrumbs
  // were, and the same as a small pill in the bottom corner once the top has scrolled away. The way back opens the
  // tour on that same day (#day-N opens it and brings it into view).
  (function () {
    var KEY = "sbFromTour";
    if (body.classList.contains("layout-tour")) {
      d.addEventListener("click", function (e) {
        var a = e.target.closest ? e.target.closest('a[href*="/destinations/"]') : null;
        if (!a || a.target === "_blank" || !a.pathname || a.pathname.replace(/\/+$/, "").split("/").pop() === "destinations") return;
        var day = a.closest("details.day"), h1 = d.querySelector("h1"), n = day && day.querySelector(".day-n");
        try {
          sessionStorage.setItem(KEY, JSON.stringify({ dest: a.pathname, url: location.pathname + (day ? "#" + day.id : ""),
            title: h1 ? h1.textContent.trim() : "", day: n ? n.textContent.trim() : "" }));
        } catch (err) { /* no way back offered */ }
      }, true);
      return;
    }
    var top = d.querySelector(".dest-hero .dh-text"), from = null;
    if (!top) return;
    try { from = JSON.parse(sessionStorage.getItem(KEY) || "null"); } catch (err) { from = null; }
    if (!from || from.dest !== location.pathname || !from.url || !from.title) return;
    var arrow = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
    var label = function (a, short) {
      a.href = from.url;
      a.innerHTML = arrow + "<i>Back to</i><b></b>" + (from.day ? "<span></span>" : "");
      a.querySelector("b").textContent = from.title;
      if (from.day) a.querySelector("span").textContent = "· " + from.day.charAt(0) + from.day.slice(1).toLowerCase();
      a.setAttribute("aria-label", "Back to the " + from.title + (from.day ? ", " + from.day.toLowerCase() : ""));
      // when the tour is the page just before this one, it is the browser's own Back: one point back on the path,
      // the tour exactly as they left it (the link is only the way when they came some other way)
      a.addEventListener("click", function (e) {
        if (e.button > 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || history.length < 2) return;
        var ref = null;
        try { ref = d.referrer ? new URL(d.referrer) : null; } catch (err) { ref = null; }
        if (!ref || ref.origin !== location.origin || ref.pathname !== from.url.split("#")[0]) return;
        e.preventDefault();
        history.back();
      });
    };
    var back = d.createElement("a");
    back.className = "dh-back";
    label(back, false);
    var crumbs = top.querySelector(".crumbs");
    if (crumbs) crumbs.hidden = true;
    top.insertBefore(back, top.firstChild);
    var pill = d.createElement("a");
    pill.className = "tour-back";
    label(pill, true);
    body.appendChild(pill);
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (list) {
        var e = list[0];
        pill.classList.toggle("on", !e.isIntersecting && e.boundingClientRect.top < 0);
      }).observe(back);
    }
  })();

  // ---- our own chat box (build.py chat_box; settings "chat_box: on"). The card opens and closes, the visitor's
  // messages and the starting questions show in the thread, and the thread and whether the card is open carry on
  // from page to page (sessionStorage "sbChat").
  // It's live when the card has data-api (the inquiry box, settings inquiry_api): each message goes to the inquiry
  // box (worker/src/chat.js), the team's phones ring, and their answers come back at once on a live line (a
  // WebSocket), or by asking every few seconds when one can't open. The chat's key is kept for 7 days in
  // localStorage "sbChatId", so an answer that comes later still shows on the next visit. A new chat first asks for a
  // name and an email or WhatsApp number (the cb-you form); if nobody is in, or nobody has answered after 3 minutes,
  // a note says the answer will reach them there.
  // window.SunbirdChat: reply("text", "Name"), typing(true / false), open(), close(); and onSend(text), called
  // with each message on a card without data-api. With neither, a note under the visitor's first message says the
  // chat isn't live yet and offers to send the same words on WhatsApp, so nothing typed is lost.
  (function () {
    var cb = d.querySelector(".cb");
    if (!cb) return;
    var card = cb.querySelector(".cb-card"), openBtn = cb.querySelector(".cb-open"), closeBtn = cb.querySelector(".cb-x"),
      log = cb.querySelector(".cb-log"), form = cb.querySelector(".cb-write"), box = cb.querySelector("textarea"),
      sendBtn = cb.querySelector(".cb-send"), chips = cb.querySelector(".cb-chips"), when = cb.querySelector(".cb-when");
    var phone = window.matchMedia("(max-width: 640px)"), still = window.matchMedia("(prefers-reduced-motion: reduce)");
    var opens = +cb.getAttribute("data-open") || 8, closes = +cb.getAttribute("data-close") || 17, wa = cb.getAttribute("data-wa");
    var api = window.SunbirdChat = window.SunbirdChat || {};
    var KEY = "sbChat", msgs = [], isOpen = false, wasOpen = false, hideT = 0, tick = 0, nudgeT = 0, note = null, typingEl = null;
    var base = (cb.getAttribute("data-api") || "").replace(/\/+$/, ""), live = !!(base && window.fetch);
    try { var st = JSON.parse(sessionStorage.getItem(KEY) || "null"); if (st) { msgs = st.msgs || []; wasOpen = !!st.open; } } catch (err) { /* fresh */ }
    // each message: {w: "me" | "them", t: text, n: name, at: "3:55 pm", ts: ms, id: the inquiry box's number,
    // p: 1 sending / 2 not sent}; its element rides along as m.el (left out when saved)
    var save = function () { try { sessionStorage.setItem(KEY, JSON.stringify({ open: isOpen, msgs: msgs.slice(-60) })); } catch (err) { /* private mode */ } };
    var tie = function (m, el) { Object.defineProperty(m, "el", { value: el, writable: true, configurable: true }); return el; };

    // the time in Sri Lanka (UTC+5:30 all year, no summer time) and whether the office is open
    var clock = function (h, m) { return ((h + 11) % 12 + 1) + (m == null ? "" : ":" + (m < 10 ? "0" : "") + m) + (h < 12 ? " am" : " pm"); };
    var status = function () {
      var t = new Date(Date.now() + 330 * 60000), h = t.getUTCHours(), m = t.getUTCMinutes(), inNow = h >= opens && h < closes;
      cb.classList.toggle("in", inNow);
      when.textContent = inNow ? "Our team is in · " + clock(h, m) + " in Sri Lanka"
        : "Back at " + clock(opens) + " · it's " + clock(h, m) + " in Sri Lanka";
    };
    var stamp = function (when) {
      try { return (when ? new Date(when) : new Date()).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).toLowerCase(); } catch (err) { return ""; }
    };

    // ---- the thread
    var down = function (now) {
      var go = function () { log.scrollTop = log.scrollHeight; };
      if (now) go(); else requestAnimationFrame(go);
    };
    var add = function (who, text, name, at, quiet) {
      var el = d.createElement("div"), p = d.createElement("p"), by = d.createElement("span");
      el.className = "cb-msg " + who + (quiet ? "" : " new");
      p.textContent = text;
      by.className = "cb-by";
      by.textContent = (who === "them" ? (name || "Sunbird team") + (at ? " · " : "") : "") + (at || "");
      el.appendChild(p);
      el.appendChild(by);
      log.insertBefore(el, typingEl && typingEl.parentNode === log ? typingEl : null);
      down();
      return el;
    };
    // the note for while the chat isn't connected, or a message couldn't get through (stuck; why: the inquiry box's
    // own words, as for too many chats): it always sits under the latest message, and its WhatsApp link carries
    // everything the visitor wrote
    var showNote = function (quiet, stuck, why) {
      if (!stuck && (live || typeof api.onSend === "function")) return;
      if (!note) {
        note = d.createElement("div");
        note.className = "cb-note";
      }
      var p = d.createElement("p");
      p.textContent = stuck ? (why || "We couldn't reach our team just now, so that hasn't got to us yet. Try again in a moment.") +
          (wa ? " Or send it on WhatsApp and we'll answer you there." : "")
        : "Thanks for writing. Our live chat isn't switched on yet, so this hasn't reached us." +
          (wa ? " Send it on WhatsApp and we'll answer you there." : "");
      note.innerHTML = wa ? "<a target=\"_blank\" rel=\"noopener\">" +
        (cb.querySelector(".cb-alt svg") || { outerHTML: "" }).outerHTML +   // the same WhatsApp logo as the line under the box
        "Send it on WhatsApp</a>" : "";
      note.insertBefore(p, note.firstChild);
      if (quiet) note.style.animation = "none"; else note.style.animation = "";
      var link = note.querySelector("a");
      if (link) link.href = "https://wa.me/" + wa + "?text=" + encodeURIComponent(msgs.filter(function (m) { return m.w === "me"; })
        .map(function (m) { return m.t; }).join("\n\n"));
      log.appendChild(note);
      down();
    };
    var typing = function (on) {
      if (on && !typingEl) {
        typingEl = d.createElement("div");
        typingEl.className = "cb-msg them cb-typing new";
        typingEl.innerHTML = '<p role="status" aria-label="Typing"><i></i><i></i><i></i></p>';
        log.appendChild(typingEl);
        down();
      } else if (!on && typingEl) {
        typingEl.parentNode.removeChild(typingEl);
        typingEl = null;
      }
    };
    var grow = function () {
      sendBtn.classList.toggle("idle", !box.value.trim());
      if (card.hidden) return;   // a shut card has no height to measure
      box.style.height = "auto";
      var h = box.scrollHeight;
      if (h) { box.style.height = Math.min(h, 134) + "px"; box.style.overflowY = h > 134 ? "auto" : "hidden"; }
    };
    var send = function (text) {
      text = (text || "").trim();
      if (!text) { box.focus(); return; }
      if (asking()) { askWho(true); return; }   // who they are comes first
      var m = { w: "me", t: text, at: stamp(), ts: Date.now() };
      if (live) m.p = 1;
      msgs.push(m);
      save();
      chips.classList.add("gone");
      tie(m, add("me", text, null, m.at));
      box.value = "";
      grow();
      if (live) { typed(false); post(m); }
      else if (typeof api.onSend === "function") { try { api.onSend(text); } catch (err) { /* the sender's own problem */ } }
      else setTimeout(function () { showNote(false); }, 450);
    };
    // a message from the team (from the inquiry box, or SunbirdChat.reply)
    var theirs = function (text, name, at, id, ts) {
      text = String(text == null ? "" : text).trim();
      if (!text) return;
      typing(false);
      if (note && note.parentNode) note.parentNode.removeChild(note);   // the team is answering: the chat is live
      var m = { w: "them", t: text, n: name || "", at: at || stamp(), ts: ts || Date.now() };
      if (id) m.id = id;
      msgs.push(m);
      save();
      tie(m, add("them", text, name, m.at));
      clearTimeout(askT);
      if (!isOpen) cb.classList.add("news");
    };

    // ---- live: the inquiry box (data-api). chat: {id, key, until, told?} in localStorage "sbChatId".
    var LS = "sbChatId", chat = null, last = 0, sock = null, tries = 0, pollT = 0, pingT = 0, reT = 0, typT = 0,
      sentTyping = 0, syncing = null, askT = 0;
    var ls = function (v) {
      try {
        if (v === undefined) return JSON.parse(localStorage.getItem(LS) || "null");
        if (v) localStorage.setItem(LS, JSON.stringify(v)); else localStorage.removeItem(LS);
      } catch (err) { /* private mode: the chat lasts as long as the page */ }
      return null;
    };
    if (live) { chat = ls(); if (!chat || !chat.id || !chat.key || !(chat.until > Date.now())) chat = null; }
    var keep = function () { if (chat) { chat.until = Date.now() + 7 * 864e5; ls(chat); } };
    var call = function (method, path, body) {
      var h = {};
      if (chat) h.Authorization = "Chat " + chat.id + "." + chat.key;
      if (body) h["Content-Type"] = "application/json";
      return fetch(base + path, { method: method, headers: h, body: body ? JSON.stringify(body) : undefined, credentials: "omit", cache: "no-store" })
        .then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (data) {
            if (!r.ok) { var e = new Error(data.error || "No answer"); e.status = r.status; e.need = data.need; throw e; }
            return data;
          });
        });
    };
    // talked in the last half hour, or looking at the card: worth keeping a line open
    var lively = function () {
      if (isOpen) return true;
      var t = 0;
      msgs.forEach(function (m) { if (m.ts > t) t = m.ts; });
      return Date.now() - t < 30 * 60000;
    };

    // sending: the bubble is faint until the inquiry box has it; if it can't get there, "Not sent · Try again"
    var post = function (m) {
      var el = m.el;
      m.p = 1;
      if (el) { el.classList.remove("failed"); el.classList.add("sending"); }
      var body = { text: m.t, page: location.pathname };
      if (!chat && who) { body.name = who.name; body.contact = who.contact; }   // a new chat says who it is
      call("POST", "/api/chat", body).then(function (r) {
        if (r.key) {   // the first message: a new chat (for Google, a lead: see "what Google is told")
          chat = { id: r.chat, key: r.key };
          track("generate_lead", { method: "chat" });
        }
        keep();
        sent(m, r.message.id);
        if (note && note.parentNode) note.parentNode.removeChild(note);
        connect();
        awaySoon();
      }, function (e) {
        failed(m, e.need ? null : e);
        if (e.need) {   // the inquiry box wants a name or contact it didn't get: ask again, then "Try again" sends it
          who = null;
          try { localStorage.removeItem(WHO); } catch (err) { /* private mode */ }
          askWho(true, e.message);
        }
      });
    };
    var sent = function (m, id) {
      m.id = id;
      delete m.p;
      save();
      if (m.el) m.el.classList.remove("sending", "failed");
      var by = m.el && m.el.querySelector(".cb-by");
      if (by) by.textContent = m.at;
    };
    var failed = function (m, e) {
      m.p = 2;
      save();
      var el = m.el;
      if (!el) return;
      el.classList.remove("sending");
      el.classList.add("failed");
      var by = el.querySelector(".cb-by"), again = d.createElement("button");
      again.type = "button";
      again.className = "cb-retry";
      again.textContent = "Not sent · Try again";
      again.addEventListener("click", function () { by.textContent = m.at; post(m); });
      by.textContent = "";
      by.appendChild(again);
      if (e) showNote(false, true, e.status === 429 ? e.message : "");
    };

    // news from the inquiry box: a message it has (from either side), never shown twice
    var take = function (x) {
      if (!x || !x.id) return;
      if (x.id > last) last = x.id;
      for (var i = 0; i < msgs.length; i++) if (msgs[i].id === x.id) return;
      if (x.who === "visitor") {
        // our own message, whose answer hasn't come back yet, or one written in another tab
        for (var j = 0; j < msgs.length; j++) if (msgs[j].w === "me" && msgs[j].p && msgs[j].t === x.text) { sent(msgs[j], x.id); return; }
        var m = { w: "me", t: x.text, at: stamp(x.at), ts: Date.parse(x.at) || Date.now(), id: x.id };
        msgs.push(m);
        save();
        chips.classList.add("gone");
        tie(m, add("me", m.t, null, m.at));
      } else if (x.who === "team") {
        theirs(x.text, x.name, stamp(x.at), x.id, Date.parse(x.at));
      }
    };
    var sync = function () {
      if (!chat) return Promise.resolve();
      if (!syncing) {
        syncing = call("GET", "/api/chat?after=" + last).then(function (r) {
          (r.messages || []).forEach(take);
          keep();
        }, function (e) { if (e.status === 404) forget(); }).then(function () { syncing = null; });
      }
      return syncing;
    };

    // the live line; when it can't open, ask for news every 4 s while the card is open (30 s while it's shut)
    var connect = function () {
      if (!chat || sock || d.hidden || !lively()) return;
      if (!window.WebSocket) { poll(); return; }
      var s;
      try { s = new WebSocket(base.replace(/^http/, "ws") + "/api/chat/live", ["sunbird", "chat." + chat.id + "." + chat.key]); }
      catch (err) { poll(); return; }
      sock = s;
      s.onopen = function () {
        tries = 0;
        clearTimeout(pollT);
        s.send("ping");
        clearInterval(pingT);
        pingT = setInterval(function () { if (s.readyState === 1) s.send("ping"); }, 30000);
        sync();   // anything said while there was no line
      };
      s.onmessage = function (e) {
        if (e.data === "pong") return;
        var x;
        try { x = JSON.parse(e.data); } catch (err) { return; }
        if (x.t === "message") take(x.message);
        else if (x.t === "typing") theyType(x.on);
        else if (x.t === "bye") { s.close(); if (x.why === "gone") forget(); }
      };
      s.onclose = function () {
        if (sock !== s) return;
        sock = null;
        clearInterval(pingT);
        theyType(false);
        if (!chat || d.hidden) return;
        tries++;
        poll();
        clearTimeout(reT);
        reT = setTimeout(connect, Math.min(60000, 2000 * Math.pow(2, tries)));
      };
    };
    var poll = function () {
      clearTimeout(pollT);
      if (!chat || d.hidden || (sock && sock.readyState === 1) || !lively()) return;
      pollT = setTimeout(function () { sync().then(poll); }, isOpen ? 4000 : 30000);
    };
    var hangUp = function () {
      var s = sock;
      sock = null;
      clearInterval(pingT);
      clearTimeout(pollT);
      clearTimeout(reT);
      if (s) try { s.close(); } catch (err) { /* closing */ }
    };
    // the team deleted the chat: the thread stays on screen, and the next message starts a new chat
    var forget = function () { chat = null; ls(null); hangUp(); };
    // the team's "typing" dots, which go by themselves if nothing more is heard
    var theyType = function (on) {
      clearTimeout(typT);
      typing(!!on);
      if (on) typT = setTimeout(function () { typing(false); }, 6000);
    };
    // ours, for the team (at most every 3 seconds)
    var typed = function (on) {
      if (!sock || sock.readyState !== 1) return;
      var now = Date.now();
      if (on && now - sentTyping < 3000) return;
      if (!on && !sentTyping) return;
      sentTyping = on ? now : 0;
      try { sock.send(JSON.stringify({ t: "typing", on: on })); } catch (err) { /* closing */ }
    };

    // ---- who they are, before a new chat (the cb-you form, build.py): a name and an email or WhatsApp number, so the
    // team can answer even after the visitor has left. The write box and the starting questions wait until it's
    // filled in (".ask-who", site.css). Kept for 7 days in localStorage "sbChatWho"; the first message carries it.
    var WHO = "sbChatWho", who = null, whoForm = cb.querySelector(".cb-you"), as = null;
    try { who = JSON.parse(localStorage.getItem(WHO) || "null"); if (!who || !who.name || !(who.until > Date.now())) who = null; } catch (err) { who = null; }
    var asking = function () { return live && !!whoForm && !chat && !who; };
    var askWho = function (on, why) {
      cb.classList.toggle("ask-who", on);
      if (whoForm) {
        var no = whoForm.querySelector(".cb-you-no");
        no.hidden = !why;
        no.textContent = why || "";
      }
      if (as) as.textContent = !on && who ? "Chatting as " + who.name + " · " + who.contact : "";
      grow();
    };
    if (whoForm) {
      var nameIn = whoForm.querySelector("#cb-name"), reachIn = whoForm.querySelector("#cb-reach");
      as = d.createElement("p");
      as.className = "cb-as";
      whoForm.parentNode.insertBefore(as, whoForm.nextSibling);
      var digits = function (v) { return v.replace(/\D/g, "").length; };
      whoForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var n = nameIn.value.replace(/\s+/g, " ").trim(), c = reachIn.value.trim();
        var wrong = !n ? [nameIn, "Type your name first."]
          : !c ? [reachIn, "Type your email address or WhatsApp number."]
          : c.indexOf("@") > -1 ? (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c) ? null : [reachIn, "That email address doesn't look right."])
          : digits(c) < 7 || digits(c) > 15 ? [reachIn, "Type a WhatsApp number with its country code, like +44 7700 900123."] : null;
        if (wrong) { askWho(true, wrong[1]); wrong[0].focus(); return; }
        who = { name: n.slice(0, 80), contact: c.slice(0, 120), until: Date.now() + 7 * 864e5 };
        try { localStorage.setItem(WHO, JSON.stringify(who)); } catch (err) { /* private mode: for this page only */ }
        askWho(false);
        box.focus({ preventScroll: true });
      });
      [nameIn, reachIn].forEach(function (i) { i.addEventListener("input", function () { whoForm.querySelector(".cb-you-no").hidden = true; }); });
      if (who) { nameIn.value = who.name; reachIn.value = who.contact; }
    }

    // ---- if nobody is in, or nobody has answered after 3 minutes: a word that the answer will reach them anyway
    var awaySoon = function () {
      clearTimeout(askT);
      if (!chat || chat.told) return;
      var t = new Date(Date.now() + 330 * 60000), h = t.getUTCHours();
      if (h < opens || h >= closes) { askT = setTimeout(function () { tellAway("out"); }, 1400); return; }
      // the first of the visitor's messages since the team last wrote
      var since = 0;
      for (var i = msgs.length - 1; i >= 0 && msgs[i].w === "me"; i--) if (msgs[i].id) since = msgs[i].ts;
      if (since) askT = setTimeout(function () { tellAway("slow"); }, Math.max(0, since + 180000 - Date.now()));
    };
    var tellAway = function (why) {
      if (!chat || chat.told) return;
      var t = new Date(Date.now() + 330 * 60000), at = who ? ", or at " + who.contact + "," : "";
      var n = d.createElement("div"), p = d.createElement("p");
      n.className = "cb-note";
      p.textContent = why === "out"
        ? "We're out of the office right now (it's " + clock(t.getUTCHours(), t.getUTCMinutes()) + " in Sri Lanka). We'll answer you here" + at + " as soon as we're back."
        : "Thanks for waiting. We'll answer you here" + at + " even if you need to go.";
      n.appendChild(p);
      log.insertBefore(n, typingEl && typingEl.parentNode === log ? typingEl : null);
      chat.told = why;
      keep();
      down();
    };

    // ---- opening and closing
    var show = function (on, quiet) {
      if (on === isOpen) return;
      isOpen = on;
      clearTimeout(hideT);
      openBtn.setAttribute("aria-expanded", on ? "true" : "false");
      openBtn.setAttribute("aria-label", on ? "Close the chat" : "Chat with us");
      if (on) {
        card.hidden = false;
        grow();
        status();
        // they've found the chat: no nudge after this
        try { sessionStorage.setItem("sbChatNudged", "1"); } catch (err) { /* private mode */ }
        clearTimeout(nudgeT);
        cb.classList.remove("nudge");
        clearInterval(tick);
        tick = setInterval(status, 30000);
        if (!quiet && !still.matches) card.getBoundingClientRect();   // start the opening from the closed look
        cb.classList.add("on");
        cb.classList.remove("news");
        d.documentElement.classList.toggle("cb-lock", phone.matches);
        fit();
        down(true);
        // on phones the keyboard would cover the sheet at once: it waits for a tap in the box
        if (!quiet && !phone.matches) setTimeout(function () { box.focus({ preventScroll: true }); }, 320);
        if (live && chat) { connect(); poll(); }
      } else {
        var inside = card.contains(d.activeElement);
        cb.classList.remove("on");
        d.documentElement.classList.remove("cb-lock");
        clearInterval(tick);
        hideT = setTimeout(function () { card.hidden = true; }, still.matches || quiet ? 0 : 520);
        if (inside) openBtn.focus({ preventScroll: true });
        if (live) { typed(false); poll(); }   // shut: news less often (the line, if open, stays for the red dot)
      }
      save();
    };
    // on phones, where it covers the page, the open chat is a point on the path: Back closes it, and closing it
    // with its own buttons steps back off it
    var openIt = function (quiet) {
      if (isOpen) return;
      show(true, quiet);
      if (phone.matches) path.open("chat", function () { show(false); });
    };
    var shutIt = function () {
      if (!isOpen) return;
      show(false);
      path.close("chat");
    };
    openBtn.addEventListener("click", function () { if (isOpen) shutIt(); else openIt(); });
    closeBtn.addEventListener("click", shutIt);
    cb.addEventListener("click", function (e) { if (e.target === cb) shutIt(); });   // the dimmed page on phones
    d.addEventListener("keydown", function (e) { if (e.key === "Escape" && isOpen) shutIt(); });
    form.addEventListener("submit", function (e) { e.preventDefault(); send(box.value); });
    box.addEventListener("input", grow);
    box.addEventListener("input", function () { if (live) typed(!!box.value.trim()); });
    // a tab in the background keeps no line open; back in front, it catches up
    d.addEventListener("visibilitychange", function () {
      if (!live || !chat) return;
      if (d.hidden) hangUp();
      else sync().then(function () { connect(); poll(); });
    });
    box.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(box.value); }
    });
    chips.addEventListener("click", function (e) {
      var c = e.target.closest(".cb-chip");
      if (c) send(c.textContent);
    });

    // on phones the keyboard takes the bottom of the screen: the sheet sits on top of it
    var vv = window.visualViewport;
    var fit = function () {
      if (!vv || !isOpen || !phone.matches) { cb.style.removeProperty("--cb-kb"); cb.style.removeProperty("--cb-vh"); return; }
      cb.style.setProperty("--cb-kb", Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) + "px");
      cb.style.setProperty("--cb-vh", Math.round(vv.height) + "px");
      down(true);
    };
    if (vv) { vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit); }
    var onPhone = function () { d.documentElement.classList.toggle("cb-lock", isOpen && phone.matches); fit(); };
    if (phone.addEventListener) phone.addEventListener("change", onPhone); else if (phone.addListener) phone.addListener(onPhone);

    // ---- the nudge, on phones and tablets only (big screens open the words when pointed at, in site.css). A minute
    // after the visitor first scrolls (counted across pages: sessionStorage "sbChatT0"), the sun opens out into
    // "Chat with us" with a soft two-note chime, waits a few seconds and folds back. Once per visit ("sbChatNudged"),
    // and never once the chat has been opened. Browsers only let a page make a sound after the visitor has tapped it
    // somewhere: the sound is woken on the first tap, and a visitor who has only scrolled gets the nudge in silence.
    var touch = window.matchMedia("(hover: none)"), audio = null;
    var ss = function (k, v) {
      try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (err) { /* private mode */ }
      return null;
    };
    var wake = function () {
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return unwake();
        if (!audio) audio = new AC();
        if (audio.state !== "running") { audio.resume(); return; }
        // iPhones keep the sound asleep until something has played inside a tap
        var s = audio.createBufferSource();
        s.buffer = audio.createBuffer(1, 1, 22050);
        s.connect(audio.destination);
        s.start(0);
        unwake();
      } catch (err) { audio = null; unwake(); }
    };
    var WAKE = ["touchend", "pointerup", "keydown"];
    var unwake = function () { WAKE.forEach(function (ev) { d.removeEventListener(ev, wake, true); }); };
    var chime = function () {
      if (!audio || audio.state !== "running") return;
      var t = audio.currentTime + .02;
      [[659.25, 0], [987.77, .17]].forEach(function (n) {   // E5 then B5, like a small bell
        [[1, .1], [2, .025]].forEach(function (h) {           // the note and a quiet octave over it
          var o = audio.createOscillator(), g = audio.createGain(), at = t + n[1];
          o.type = "sine";
          o.frequency.value = n[0] * h[0];
          g.gain.setValueAtTime(.0001, at);
          g.gain.exponentialRampToValueAtTime(h[1], at + .015);
          g.gain.exponentialRampToValueAtTime(.0001, at + (h[0] === 1 ? 1.1 : .5));
          o.connect(g);
          g.connect(audio.destination);
          o.start(at);
          o.stop(at + 1.2);
        });
      });
    };
    var nudge = function () {
      if (ss("sbChatNudged") || isOpen) return;
      // not while the tab is in the background, or while the letter or the menu covers the page: a little later
      if (d.hidden || window.getComputedStyle(cb).display === "none") { nudgeT = setTimeout(nudge, 5000); return; }
      ss("sbChatNudged", "1");
      cb.classList.add("nudge");
      chime();
      nudgeT = setTimeout(function () { cb.classList.remove("nudge"); }, 4500);
    };
    var plan = function () {
      var t0 = +ss("sbChatT0");
      if (!t0) return;
      clearTimeout(nudgeT);
      nudgeT = setTimeout(nudge, Math.max(2500, t0 + 60000 - Date.now()));   // on a new page, not before it has settled
    };
    if (touch.matches && !ss("sbChatNudged")) {
      if (ss("sbChatT0")) plan();
      else window.addEventListener("scroll", function first() {
        window.removeEventListener("scroll", first);
        ss("sbChatT0", String(Date.now()));
        plan();
      }, { passive: true });
      WAKE.forEach(function (ev) { d.addEventListener(ev, wake, true); });
    }

    // ---- for connecting it later
    api.open = function () { openIt(); };
    api.close = function () { shutIt(); };
    api.typing = typing;
    api.reply = function (text, name) { theirs(text, name); };

    // the thread so far, from the pages before
    msgs.forEach(function (m) {
      tie(m, add(m.w === "me" ? "me" : "them", m.t, m.n, m.at, true));
      if (m.p && m.el) m.el.classList.add("sending");   // it was on its way when the page changed
      if (m.id > last) last = m.id;
    });
    if (msgs.some(function (m) { return m.w === "me"; })) { chips.classList.add("gone"); showNote(true); }
    status();
    grow();
    if (wasOpen) openIt(true);
    // live: catch up with the inquiry box (answers that came while away), then a line while it's lively. A message
    // still on its way when the page changed either got there (it comes back in the news) or is marked not sent.
    var unsent = function () { msgs.forEach(function (m) { if (m.p) failed(m); }); };
    if (live) askWho(asking());   // a new visitor starts with the form
    if (live && chat) sync().then(function () { unsent(); connect(); poll(); awaySoon(); });
    else if (live) unsent();
  })();

  // ---- cookies: the visitor's choice about Google's cookies (window.SB.consent: build.py page, when the Google tag
  // is on). The page's head has already told Google the defaults (off in the EU, EEA, UK and Switzerland, on
  // elsewhere) and any choice made before (localStorage "sbConsent": {a: statistics, m: ads, t: when}). A visitor
  // with no choice yet (or one over a year old) gets a small box, in the bottom left corner (a sheet along the
  // bottom on phones): "Accept all", "Only needed", or "Choose" for the two switches. It comes up at the first
  // wheel, touch, click or key, never by itself while the page is still being drawn, so it can't slow the first
  // screen down. "Cookie settings" (footer, data-cookies) and links to #cookie-settings open it again, with the switches
  // out and a close button. Turning a kind off also clears the cookies Google had set for it.
  (function () {
    if (!window.SB || !SB.consent) return;
    var KEY = "sbConsent", YEAR = 365 * 864e5, d = document;
    var read = function () {
      try { var c = JSON.parse(localStorage.getItem(KEY) || "null"); return c && c.t > Date.now() - YEAR ? c : null; } catch (err) { return null; }
    };
    var clear = function (stats, ads) {
      var parts = location.hostname.split("."), doms = [""];
      for (var i = 0; i < parts.length - 1; i++) doms.push("." + parts.slice(i).join("."));
      d.cookie.split(";").forEach(function (c) {
        var n = c.split("=")[0].trim();
        if ((stats && /^_ga(_|$)/.test(n)) || (ads && /^_gcl_/.test(n))) {
          doms.forEach(function (dom) { d.cookie = n + "=; Max-Age=0; path=/" + (dom ? "; domain=" + dom : ""); });
        }
      });
    };
    var save = function (a, m) {
      try { localStorage.setItem(KEY, JSON.stringify({ a: a ? 1 : 0, m: m ? 1 : 0, t: Date.now() })); } catch (err) { /* private mode: asked again next page */ }
      var g = function (b) { return b ? "granted" : "denied"; };
      if (window.gtag) window.gtag("consent", "update", { analytics_storage: g(a), ad_storage: g(m), ad_user_data: g(m), ad_personalization: g(m) });
      if (!a || !m) clear(!a, !m);
    };

    var box = null, opener = null;
    var ICON_COOKIE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9 3.6 3.6 0 0 1-4.5-4.5A3.6 3.6 0 0 1 12 3Z"/>' +
      '<path d="M8.5 9h.01M15.5 15h.01M11.5 13h.01M10 17h.01M7 13.5h.01"/></svg>';
    var make = function () {
      box = d.createElement("section");
      box.setAttribute("role", "dialog");
      box.setAttribute("aria-labelledby", "cc-h");
      box.setAttribute("aria-describedby", "cc-t");
      box.innerHTML =
        '<div class="cc-head"><span class="cc-ic">' + ICON_COOKIE + '</span>' +
        '<div><p class="cc-k">Cookies</p><h2 class="cc-h" id="cc-h" tabindex="-1">A quick question</h2></div>' +
        '<button class="cc-x" type="button" aria-label="Close" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>' +
        '<p class="cc-t" id="cc-t">May we use Google’s cookies to count visits and to see which of our ads help travellers find us? ' +
        'The website works just the same without them. <a href="/cookie-policy/">Cookie policy</a></p>' +
        '<div class="cc-more" id="cc-more" hidden>' +
        '<div class="cc-row"><span class="cc-what"><b>Needed</b><small>Keep the website, your trip letter and our chat working.</small></span><span class="cc-always">Always on</span></div>' +
        '<label class="cc-row"><span class="cc-what"><b>Statistics</b><small>Google Analytics: how many people visit and what they read.</small></span>' +
        '<input type="checkbox" role="switch" name="a"></label>' +
        '<label class="cc-row"><span class="cc-what"><b>Ads</b><small>Google Ads: which of our ads bring travellers to us.</small></span>' +
        '<input type="checkbox" role="switch" name="m"></label></div>' +
        '<div class="cc-btns">' +
        '<button type="button" class="cc-b cc-yes">Accept all</button>' +
        '<button type="button" class="cc-b cc-no">Only needed</button>' +
        '<button type="button" class="cc-b cc-save" hidden>Save my choice</button>' +
        '<button type="button" class="cc-pick" aria-expanded="false" aria-controls="cc-more">Choose</button></div>';
      box.className = "cc";
      d.body.appendChild(box);
      var q = function (s) { return box.querySelector(s); };
      q(".cc-yes").addEventListener("click", function () { save(1, 1); close(); });
      q(".cc-no").addEventListener("click", function () { save(0, 0); close(); });
      q(".cc-save").addEventListener("click", function () { save(q("[name=a]").checked, q("[name=m]").checked); close(); });
      q(".cc-pick").addEventListener("click", function () { more(true); q("[name=a]").focus(); });
      q(".cc-x").addEventListener("click", close);
      box.addEventListener("keydown", function (e) { if (e.key === "Escape" && !q(".cc-x").hidden) close(); });
    };
    var more = function (on) {
      box.classList.toggle("cc-full", on);
      box.querySelector(".cc-more").hidden = !on;
      box.querySelector(".cc-save").hidden = !on;
      box.querySelector(".cc-no").hidden = on;
      box.querySelector(".cc-pick").hidden = on;
      box.querySelector(".cc-pick").setAttribute("aria-expanded", on ? "true" : "false");
    };
    var open = function (again) {
      if (!box) make();
      var c = read();
      box.querySelector("[name=a]").checked = !!(c && c.a);
      box.querySelector("[name=m]").checked = !!(c && c.m);
      box.querySelector(".cc-x").hidden = !again;
      more(!!again);
      box.hidden = false;
      requestAnimationFrame(function () { requestAnimationFrame(function () { box.classList.add("in"); }); });
      if (again) box.querySelector(".cc-h").focus({ preventScroll: true });
    };
    var close = function () {
      if (!box) return;
      box.classList.remove("in");
      setTimeout(function () { if (!box.classList.contains("in")) box.hidden = true; }, 400);
      if (opener && d.contains(opener)) opener.focus({ preventScroll: true });
      opener = null;
    };
    d.addEventListener("click", function (e) {
      var t = e.target.closest && e.target.closest("[data-cookies], a[href='#cookie-settings']");
      if (!t) return;
      e.preventDefault();
      opener = t;
      open(true);
    }, true);
    if (read()) return;
    // no choice yet: ask at the visitor's first wheel, touch, click or key (not "scroll": the home page's smooth
    // scrolling sends one by itself as it starts)
    var evs = ["wheel", "pointerdown", "keydown", "touchstart"], asked = false;
    var ask = function () {
      if (asked) return;
      asked = true;
      evs.forEach(function (ev) { removeEventListener(ev, ask, true); });
      setTimeout(function () { if (!read() && !(box && box.classList.contains("in"))) open(false); }, 700);
    };
    evs.forEach(function (ev) { addEventListener(ev, ask, { capture: true, passive: true }); });
  })();

  // ---- the policy pages (build.py legal_page): "On this page" marks the section being read (the last one whose
  // heading has gone up under the header), and on phones, where it is a folded list, a jump folds it shut again.
  (function () {
    var toc = document.querySelector(".legal-toc");
    if (!toc) return;
    var links = [].slice.call(toc.querySelectorAll("a[href^='#']"));
    var heads = links.map(function (a) { return document.getElementById(decodeURIComponent(a.getAttribute("href").slice(1))); });
    var narrow = matchMedia("(max-width: 999px)"), on = -1, ticking = false;
    links.forEach(function (a) { a.addEventListener("click", function () { if (narrow.matches) toc.open = false; }); });
    // wide screens always show the list (it has no fold there): open it if the page started narrow and grew
    var wide = function () { if (!narrow.matches) toc.open = true; };
    if (narrow.addEventListener) narrow.addEventListener("change", wide);
    wide();
    var mark = function () {
      ticking = false;
      var now = 0;
      heads.forEach(function (h, i) { if (h && h.getBoundingClientRect().top < 160) now = i; });
      if (now === on) return;
      on = now;
      links.forEach(function (a, i) {
        a.classList.toggle("on", i === on);
        if (i === on) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
      });
    };
    addEventListener("scroll", function () { if (!ticking) { ticking = true; requestAnimationFrame(mark); } }, { passive: true });
    mark();
  })();
})();
