/* card.js: draws the Sunbird thank-you card on a canvas, for the admin panel's card maker (Client trips → a trip →
   Thank-you card; the first version is the sketch in sketches/thank-you-card). A simple, tall card in the site's own style, made to be
   looked at on a phone: the guests' photo across the top (tour and dates in small white letters on it), then
   the logo's own light blue (#2baae2, flat), a big white italic Instrument Serif "Thank you" with a white heart,
   the line under it with their names standing out in bold dark blue, the team's note, the emblem beside
   "Find us online", and a review line with stars between the Tripadvisor and Google QR codes on white tags.
   The words are white (with a faint shadow, so they stay easy to read on the blue); dark blue picks out the names
   and the website (navy) and the icon circles (the logo's own dark blue).
   It is drawn on a 1080-wide grid: 1080 × 1350 px for WhatsApp, 1080 × 1512 for print (saved as 1500 × 2100 px,
   300 dpi, 5 × 7 in). The print card's extra height goes to the photo.
   SunbirdCard.draw(ctx, state, scale, { draft }) → { noteCut, photo: {x, y, w, h}, codes } */
(function (root) {
  'use strict';

  const C = {
    navy: '#0c3460', blue: '#1f74ba', sky: '#29abe2', text: '#264660', muted: '#56718a', star: '#f2b705',
    paper: '#2baae2', deep: '#2773b7',   // the light and dark blue of the logo itself
    serif: '"Instrument Serif", Georgia, serif', ui: 'Manrope, system-ui, sans-serif', body: 'Inter, system-ui, sans-serif',
  };
  const W = 1080, MX = 72;
  const SIZES = { phone: { h: 1350, out: 1080 }, print: { h: 1512, out: 1500 } };
  const BELOW = 920;          // everything under the photo; the photo gets the rest
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  const assets = { emblem: null, icons: {} };

  function loadImage(src) {
    return new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
  }

  async function load(emblemUrl) {
    await Promise.all([
      document.fonts.load('italic 400 140px "Instrument Serif"'), document.fonts.load('400 40px "Instrument Serif"'),
      document.fonts.load('700 20px Manrope'), document.fonts.load('600 22px Manrope'), document.fonts.load('800 18px Manrope'),
      document.fonts.load('400 30px Inter'), document.fonts.load('500 21px Inter'),
    ]).catch(() => {});
    // the emblem alone (no motto, no words), as on the team app and the desk app (static/img/emblem.svg)
    assets.emblem = await loadImage(emblemUrl || '/img/emblem.svg').catch(() => null);
    for (const k in (root.SB_ICONS || {})) assets.icons[k] = new Path2D(root.SB_ICONS[k]);
  }

  // ---------------------------------------------------------------- helpers
  function parseDate(v) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null; }
  function dateLine(from, to) {
    const a = parseDate(from), b = parseDate(to);
    if (!a && !b) return '';
    if (!a || !b) { const x = a || b; return `${x.d} ${MONTHS[x.m]} ${x.y}`; }
    if (a.y === b.y && a.m === b.m) return a.d === b.d ? `${a.d} ${MONTHS[a.m]} ${a.y}` : `${a.d} – ${b.d} ${MONTHS[a.m]} ${a.y}`;
    if (a.y === b.y) return `${a.d} ${MONTHS[a.m]} – ${b.d} ${MONTHS[b.m]} ${a.y}`;
    return `${a.d} ${MONTHS[a.m]} ${a.y} – ${b.d} ${MONTHS[b.m]} ${b.y}`;
  }

  const hasSpacing = typeof CanvasRenderingContext2D !== 'undefined' && 'letterSpacing' in CanvasRenderingContext2D.prototype;
  function spacedWidth(ctx, text, sp) {
    if (hasSpacing) { ctx.letterSpacing = sp + 'px'; const w = ctx.measureText(text).width - sp; ctx.letterSpacing = '0px'; return w; }
    return ctx.measureText(text).width + sp * Math.max(0, [...text].length - 1);
  }
  // text with letter spacing, placed by ctx.textAlign (left, center or right)
  function spacedText(ctx, text, x, y, sp) {
    const w = spacedWidth(ctx, text, sp), al = ctx.textAlign;
    let sx = al === 'center' ? x - w / 2 : al === 'right' ? x - w : x;
    ctx.textAlign = 'left';
    if (hasSpacing) { ctx.letterSpacing = sp + 'px'; ctx.fillText(text, sx, y); ctx.letterSpacing = '0px'; }
    else for (const ch of text) { ctx.fillText(ch, sx, y); sx += ctx.measureText(ch).width + sp; }
    ctx.textAlign = al;
  }
  // one line of label text, shrunk until it fits
  function fitSpaced(ctx, text, weight, size, min, ls, maxW) {
    let s = size;
    for (; s > min; s--) { ctx.font = `${weight} ${s}px ${C.ui}`; if (spacedWidth(ctx, text, s * ls) <= maxW) break; }
    ctx.font = `${weight} ${s}px ${C.ui}`;
    return s * ls;
  }

  // word wrap; keeps the writer's own line breaks (empty lines are left out: the card has little room)
  function wrap(ctx, text, maxW) {
    const lines = [];
    String(text || '').replace(/\r/g, '').split('\n').forEach(para => {
      const words = para.trim().split(/\s+/).filter(Boolean);
      if (!words.length) return;
      let line = '';
      for (const w of words) {
        const t = line ? line + ' ' + w : w;
        if (ctx.measureText(t).width <= maxW || !line) line = t;
        else { lines.push(line); line = w; }
      }
      lines.push(line);
    });
    return lines;
  }
  function cutLines(ctx, lines, max, maxW) {
    if (lines.length <= max) return lines;
    const out = lines.slice(0, max);
    let last = out[max - 1];
    while (last && ctx.measureText(last + '…').width > maxW) last = last.replace(/\s*\S+$/, '');
    out[max - 1] = last.replace(/[\s.,;:!?]+$/, '') + '…';
    return out;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function star(ctx, cx, cy, r) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * .45 : r;
      ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    ctx.closePath(); ctx.fill();
  }

  // a full, round heart, solid (size: its width), centred on (cx, cy) and tipped a little to the right
  function heart(ctx, cx, cy, size, color) {
    const k = size / 100;
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(.14); ctx.scale(k, k); ctx.translate(-50, -46);
    ctx.beginPath();
    ctx.moveTo(50, 90);
    ctx.bezierCurveTo(22, 70, 2, 52, 2, 30);
    ctx.bezierCurveTo(2, 13, 14, 2, 29, 2);
    ctx.bezierCurveTo(39, 2, 46, 8, 50, 17);
    ctx.bezierCurveTo(54, 8, 61, 2, 71, 2);
    ctx.bezierCurveTo(86, 2, 98, 13, 98, 30);
    ctx.bezierCurveTo(98, 52, 78, 70, 50, 90);
    ctx.closePath();
    ctx.fillStyle = color; ctx.fill();
    ctx.restore();
  }

  // a QR code: error correction M, or L when M would make a long link too busy
  function pickQR(link) {
    const q = root.makeQR(link, { ecl: 'M' });
    if (q.version < 7) return q;
    const l = root.makeQR(link, { ecl: 'L' });
    return l.version < q.version ? l : q;
  }

  // where the photo sits in its frame: it always covers the frame; zoom 1 = just covering it;
  // cx, cy = the point of the photo (0..1) in the middle of the frame, kept so no edge shows
  function photoBox(img, fw, fh, p) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const s = Math.max(fw / iw, fh / ih) * Math.max(1, p.zoom || 1);
    const w = iw * s, h = ih * s;
    const hx = fw / 2 / w, hy = fh / 2 / h;
    const cx = Math.min(1 - hx, Math.max(hx, p.cx == null ? .5 : p.cx));
    const cy = Math.min(1 - hy, Math.max(hy, p.cy == null ? .5 : p.cy));
    return { x: fw / 2 - cx * w, y: fh / 2 - cy * h, w, h, cx, cy };
  }

  // ---------------------------------------------------------------- the card
  function layout(size) {
    const H = (SIZES[size] || SIZES.phone).h;
    return { W, H, PH: H - BELOW };
  }

  // draft: true = the page's own preview (an empty link or no photo shows a dashed hint); the downloads leave it off
  function draw(ctx, st, scale, opts) {
    const draft = !!(opts && opts.draft);
    const { H, PH } = layout(st.size);
    const res = { noteCut: false, photo: { x: 0, y: 0, w: W, h: PH }, codes: {} };
    const t = k => String(st[k] || '').trim();
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    const soft = on => {
      ctx.shadowColor = on ? 'rgba(12,52,96,.28)' : 'transparent';
      ctx.shadowBlur = on ? 5 * scale : 0; ctx.shadowOffsetY = on ? 1.2 * scale : 0;
    };

    // under the photo: the logo's light blue, one flat colour
    let g;
    ctx.fillStyle = C.paper; ctx.fillRect(0, 0, W, H);

    // ---- the photo, edge to edge across the top
    const ph = st.photo || {};
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W, PH); ctx.clip();
    if (ph.img) {
      const b = photoBox(ph.img, W, PH, ph);
      ctx.drawImage(ph.img, b.x, b.y, b.w, b.h);
    } else {
      g = ctx.createLinearGradient(0, 0, 0, PH);
      g.addColorStop(0, '#5cc6f0'); g.addColorStop(1, '#1f74ba');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, PH);
      if (draft) {
        ctx.font = `600 30px ${C.body}`; ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.textAlign = 'center';
        ctx.fillText('Add a photo of the guests', W / 2, PH / 2 + 10);
        ctx.textAlign = 'left';
      }
    }
    // the trip, in small white letters on a soft shade at the photo's foot
    const trip = [t('tour'), dateLine(st.from, st.to)].filter(Boolean).join('  ·  ').toUpperCase();
    if (trip) {
      g = ctx.createLinearGradient(0, PH - 170, 0, PH);
      g.addColorStop(0, 'rgba(6,26,44,0)'); g.addColorStop(1, 'rgba(6,26,44,.55)');
      ctx.fillStyle = g; ctx.fillRect(0, PH - 170, W, 170);
      const sp = fitSpaced(ctx, trip, 700, 19, 13, .22, W - MX * 2);
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
      spacedText(ctx, trip, W / 2, PH - 32, sp);
      ctx.textAlign = 'left';
    }
    ctx.restore();

    // ---- "Thank you" with the heart, centred together
    const big = t('opening') || 'Thank you';
    let fs = 140;
    for (; fs > 80; fs -= 4) { ctx.font = `italic 400 ${fs}px ${C.serif}`; if (ctx.measureText(big).width + fs * .44 <= W - MX * 2) break; }
    const bw = ctx.measureText(big).width, hw = fs * .34;
    const bx = (W - bw - hw - fs * .1) / 2, bBase = PH + 144;
    ctx.fillStyle = '#fff'; ctx.fillText(big, bx, bBase);
    heart(ctx, bx + bw + fs * .1 + hw / 2, bBase - fs * .62, hw, '#fff'); // up high, after the last letter

    // the line under it: "FOR TRAVELLING WITH US," in white, then their names, bigger and bolder in dark blue so they stand out;
    // right-aligned to the words' end (centred when it is wider than them)
    const head = t('subline').toUpperCase(), who = t('names').toUpperCase();
    if (head || who) {
      const lead = head && who ? head + ',' : head;
      let s = 22, ns, sp, nsp, leadW, whoW;
      for (; ; s--) {
        ns = Math.round(s * 1.26); sp = s * .2; nsp = ns * .16;
        ctx.font = `600 ${s}px ${C.ui}`; leadW = lead ? spacedWidth(ctx, lead, sp) + (who ? s * .55 : 0) : 0;
        ctx.font = `800 ${ns}px ${C.ui}`; whoW = who ? spacedWidth(ctx, who, nsp) : 0;
        if (leadW + whoW <= W - MX * 2 || s <= 14) break;
      }
      const total = leadW + whoW, x0 = total <= bw ? bx + bw - total : (W - total) / 2, y = bBase + 64;
      if (lead) { ctx.font = `600 ${s}px ${C.ui}`; ctx.fillStyle = '#fff'; soft(true); spacedText(ctx, lead, x0, y, sp); soft(false); }
      if (who) { ctx.font = `800 ${ns}px ${C.ui}`; ctx.fillStyle = C.navy; spacedText(ctx, who, x0 + leadW, y, nsp); }
    }

    // ---- the note, centred, with the sign-off under it in italic serif
    // (it sits in the middle of its space, a little nearer the top, so a short note leaves no hole)
    const sign = t('sign');
    const nTop = bBase + 88, nBottom = nTop + 228, nW = W - 180;
    let ns = 30, nl, lh;
    const signH = sign ? 52 : 0;
    for (; ; ns--) {
      ctx.font = `500 ${ns}px ${C.body}`;
      lh = Math.round(ns * 1.45);
      nl = wrap(ctx, st.note, nW);
      if (nl.length * lh + signH <= nBottom - nTop || ns <= 26) break;
    }
    const maxLines = Math.max(1, Math.floor((nBottom - nTop - signH) / lh));
    if (nl.length > maxLines) { res.noteCut = true; nl = cutLines(ctx, nl, maxLines, nW); }
    const blockH = (nl.length ? (nl.length - 1) * lh + ns * .8 : 0) + signH;
    const y0 = nTop + Math.max(0, (nBottom - nTop - 8 - blockH) * .4);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; soft(true);
    nl.forEach((l, i) => ctx.fillText(l, W / 2, y0 + ns * .8 + i * lh));
    if (sign) {
      let ss = 38;
      for (; ss > 26; ss--) { ctx.font = `italic 400 ${ss}px ${C.serif}`; if (ctx.measureText('— ' + sign).width <= nW) break; }
      ctx.fillStyle = '#fff';
      ctx.fillText('— ' + sign, W / 2, nl.length ? y0 + ns * .8 + (nl.length - 1) * lh + signH + 2 : y0 + 40);
    }
    ctx.textAlign = 'left'; soft(false);

    // ---- the emblem on its own | Find us online, the brand icons, the handle, the website
    const social = st.social;
    const cy = nBottom + 68, R = 60;
    ctx.font = `italic 400 38px ${C.serif}`;
    const findW = ctx.measureText('Find us online').width;
    ctx.font = `500 21px ${C.body}`;
    const handle = t('handle'), handleW = handle ? ctx.measureText(handle).width : 0;
    ctx.font = `800 18px ${C.ui}`;
    const siteW = spacedWidth(ctx, 'SUNBIRDTOURS.LK', 18 * .14);
    const rightW = social ? Math.max(findW, handleW, siteW, 3 * 50) : siteW;
    const gap = social ? 44 : 36, blockW = R * 2 + gap * 2 + 2 + rightW, x0 = (W - blockW) / 2;
    const ccx = x0 + R;
    if (assets.emblem) {
      // a white ring round the emblem, so its round edge shows on the blue (as on their page)
      const rr = R * 1.025;
      ctx.save();
      ctx.shadowColor = 'rgba(12,52,96,.22)'; ctx.shadowBlur = 16 * scale; ctx.shadowOffsetY = 4 * scale;
      ctx.beginPath(); ctx.arc(ccx, cy, rr, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
      ctx.restore();
      const ew = (rr - R * .1) * 2 / .98;   // the emblem's own round edge fills about 98% of its box
      ctx.drawImage(assets.emblem, ccx - ew / 2, cy - ew / 2, ew, ew);
    }
    const dx = x0 + R * 2 + gap, dh = social ? 128 : 70;
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(dx, cy - dh / 2, 2.5, dh);
    const rx = dx + 2 + gap;
    if (social) {
      ctx.font = `italic 400 38px ${C.serif}`; ctx.fillStyle = '#fff';
      soft(true); ctx.fillText('Find us online', rx, cy - 32); soft(false);
      ['instagram', 'facebook', 'whatsapp'].forEach((k, i) => {
        const icx = rx + 21 + i * 50, icy = cy + 8;
        ctx.fillStyle = C.deep; ctx.beginPath(); ctx.arc(icx, icy, 21, 0, 7); ctx.fill();
        const p = assets.icons[k];
        if (p) { ctx.save(); ctx.translate(icx - 11.5, icy - 11.5); ctx.scale(23 / 24, 23 / 24); ctx.fillStyle = '#fff'; ctx.fill(p); ctx.restore(); }
      });
      if (handle) { ctx.font = `500 21px ${C.body}`; ctx.fillStyle = '#fff'; soft(true); ctx.fillText(handle, rx, cy + 58); soft(false); }
    }
    ctx.font = `800 18px ${C.ui}`; ctx.fillStyle = C.navy;
    spacedText(ctx, 'SUNBIRDTOURS.LK', rx, social ? cy + 86 : cy + 7, 18 * .14);

    // ---- the review line and stars, between the Tripadvisor and Google codes
    const codes = [];
    [['qr', 'qrLink', 'Tripadvisor'], ['gqr', 'gLink', 'Google']].forEach(([on, link, label]) => {
      const url = t(link);
      if (st[on] && (url || draft)) codes.push({ label, url, key: on });
    });
    // the two codes are made the same size grid, so neither side of the card looks heavier:
    // the shorter link gets the same grid and spends the spare room on stronger error correction
    codes.forEach(c => { if (c.url) try { c.q = pickQR(c.url); } catch (e) { c.err = e.message; } });
    const top = Math.max(0, ...codes.map(c => (c.q ? c.q.version : 0)));
    codes.forEach(c => {
      if (!c.q || c.q.version >= top) return;
      for (const ecl of ['H', 'Q', 'M', 'L']) {
        const q = root.makeQR(c.url, { ecl, minVersion: top });
        if (q.version === top) { c.q = q; break; }
      }
    });
    // each code sits on a small white tag with its name under it
    const TW = 172, TH = 208, pad = 12, by = H - 58 - TH, mid = by + TH / 2;
    const slots = codes.length === 2 ? [MX, W - MX - TW] : codes.length === 1 ? [W - MX - TW] : [];
    const lineX = codes.length === 1 ? (MX + (W - MX - TW - 28)) / 2 : W / 2;
    const lineW = codes.length ? W - MX * 2 - (TW + 28) * 2 : W - MX * 2;
    let rl = [];
    let ls = 40;
    const line = t('qrLine');
    if (line) {
      // in two lines when it is long ("Loved your trip?" / "Leave us a review!")
      for (; ls >= 30; ls -= 2) {
        ctx.font = `italic 400 ${ls}px ${C.serif}`;
        rl = ctx.measureText(line).width <= lineW ? [line] : wrap(ctx, line.replace(/([?!.])\s+/, '$1\n'), lineW);
        if (rl.length <= 2 && rl.every(l => ctx.measureText(l).width <= lineW)) break;
      }
      rl = cutLines(ctx, rl, 2, lineW);
    }
    const rlh = ls * 1.12, starH = st.rating ? 52 : 0;
    const groupH = (rl.length ? ls * .72 + (rl.length - 1) * rlh : 0) + starH;
    let ry = mid - groupH / 2 + ls * .72;
    if (rl.length) {
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; soft(true);
      rl.forEach((l, i) => ctx.fillText(l, lineX, ry + i * rlh));
      ctx.textAlign = 'left'; soft(false);
    }
    if (st.rating) {
      const sy = rl.length ? ry + (rl.length - 1) * rlh + 40 : mid;
      ctx.fillStyle = C.star;
      for (let k = 0; k < 5; k++) star(ctx, lineX + (k - 2) * 40, sy, 15);
    }
    codes.forEach((c, k) => {
      const bx = slots[k];
      if (!c.url) {
        ctx.save();
        ctx.setLineDash([7, 6]); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,.9)';
        roundRect(ctx, bx + 1, by + 1, TW - 2, TH - 2, 16); ctx.stroke();
        ctx.font = `600 17px ${C.body}`; ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
        ['Add your', c.label + ' link'].forEach((s, n) => ctx.fillText(s, bx + TW / 2, by + TH / 2 - 4 + n * 24));
        ctx.restore();
        res.codes[c.key] = { empty: true };
        return;
      }
      ctx.save();
      ctx.shadowColor = 'rgba(12,52,96,.13)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 4;
      ctx.fillStyle = '#fff'; roundRect(ctx, bx, by, TW, TH, 16); ctx.fill();
      ctx.restore();
      ctx.font = `700 15px ${C.ui}`; ctx.fillStyle = C.deep; ctx.textAlign = 'center';
      spacedText(ctx, c.label.toUpperCase(), bx + TW / 2, by + TW + 15, 15 * .18);
      ctx.textAlign = 'left';
      if (!c.q) { res.codes[c.key] = { error: c.err || 'no code' }; return; }
      const q = c.q, m = (TW - pad * 2) / q.size;
      // one path for all squares, so no hairline seams show between them
      ctx.beginPath();
      for (let qy = 0; qy < q.size; qy++) for (let qx = 0; qx < q.size; qx++) {
        if (q.dark(qx, qy)) ctx.rect(bx + pad + qx * m, by + pad + qy * m, m, m);
      }
      ctx.fillStyle = C.navy; ctx.fill();
      res.codes[c.key] = { version: q.version, size: q.size, x: bx + pad, y: by + pad, m, q };
    });

    ctx.restore();
    return res;
  }

  root.SunbirdCard = { load, draw, layout, photoBox, dateLine, pickQR, SIZES, W };
})(window);
