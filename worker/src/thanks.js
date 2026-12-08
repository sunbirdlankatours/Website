/* Thank-you cards: after a trip, the team makes the guests a card in the admin panel (Client trips → the trip →
   Thank-you card): photos of the guests, a few words, and the review codes. The admin panel draws the card itself
   (to download for WhatsApp or print); this file keeps it and shows the guests their own page.

   The guests' page has the same key as the trip's itinerary link: sunbirdtours.lk/thanks/k7m2x9pqrs. It is the
   card, alive: the photos as a slideshow on top, then "Thank you", their names, the team's note, buttons to review
   us on Tripadvisor and Google, and our links. WhatsApp's link preview shows the card picture.

   The photos are kept in Workers KV with the PDFs (the TRIPS binding: free, no card needed), never in the website's
   files, because those are public on GitHub. The card's words and the photo order are in the trip's row (trips.js).

   Team members who are signed in (Authorization: Bearer <pass>):
     PATCH  /api/trips/thanks            {id, thanks?, on?, sent?}   the card's words and photo order; the page on or
                                         off; "sent" marks the guests thanked (true) or not yet (false)  → {item}
     POST   /api/trips/photo?id=N        body: a JPEG photo (the admin panel makes it about 1800 px), header X-Trip:
                                         {w, h}                                                  → {item, photo}
     GET    /api/trips/photo?id=N&photo=P   one of the trip's photos (for the card maker)
     DELETE /api/trips/photo?id=N&photo=P   takes a photo out, for good                          → {item}
     POST   /api/trips/card?id=N         body: the card as a small JPEG, for link previews          → {item}
   Anyone with the link (sunbirdtours.lk/thanks/* is routed to this Worker, see wrangler.toml):
     GET    /thanks/<key>                the guests' page
     GET    /thanks/<key>/p/<photo>.jpg  a photo; /thanks/<key>/card-<n>.jpg the card picture
     POST   /thanks/<key>/tap?to=google  a review button was tapped (counted for the team) */

import { stop, json, iso, readJson } from "./common.js";
import {
  KEY_RX, ROBOT, siteUrl, thanksBase, store, roomFor, rowOf, out, parse, line, photoKey, cardKey, newSlug, tripMeta, esc, send,
  page, goneBody,
} from "./trips.js";
import { GUEST_CSS, ICONS, EMBLEM } from "./thanks-assets.js";

export const PATH = "/thanks";
const MAX_PHOTO = 4 * 1048576;   // one photo (the admin panel makes them about 0.3 MB)
const MAX_CARD = 1048576;        // the card picture for link previews (about 0.1 MB)
const MAX_PHOTOS = 20;           // photos one trip may hold
const SITE_PHOTO = /^\/img\/[\w\-./]+\.(jpe?g|png|webp)$/i; // one of the website's own photos
const TAPS = ["tripadvisor", "google"];
// the admin panel shows the team's view (?team) of a page in a phone-sized frame: the website, and on a computer
const TEAM_FRAMES = "'self' https://sunbirdtours.lk https://www.sunbirdtours.lk https://sunbirdtours.pages.dev http://localhost:* http://127.0.0.1:*";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const who = me => me.name || me.email;

// ------------------------------------------------------------------ small helpers
async function readJpeg(request, max, tooBig) {
  if (Number(request.headers.get("Content-Length") || 0) > max) stop(413, tooBig);
  const buf = await request.arrayBuffer();
  if (!buf.byteLength) stop(400, "No photo came with it. Please choose it again.");
  if (buf.byteLength > max) stop(413, tooBig);
  const b = new Uint8Array(buf, 0, Math.min(3, buf.byteLength));
  if (!(b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)) stop(400, "That isn’t a JPEG photo.");
  return buf;
}

// "12 – 24 March 2026", as on the card (card.js dateLine)
function dateLine(from, to) {
  const p = v => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ""); return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null; };
  const a = p(from), b = p(to);
  if (!a && !b) return "";
  if (!a || !b) { const x = a || b; return `${x.d} ${MONTHS[x.m]} ${x.y}`; }
  if (a.y === b.y && a.m === b.m) return a.d === b.d ? `${a.d} ${MONTHS[a.m]} ${a.y}` : `${a.d} – ${b.d} ${MONTHS[a.m]} ${a.y}`;
  if (a.y === b.y) return `${a.d} ${MONTHS[a.m]} – ${b.d} ${MONTHS[b.m]} ${a.y}`;
  return `${a.d} ${MONTHS[a.m]} ${a.y} – ${b.d} ${MONTHS[b.m]} ${b.y}`;
}

// the card as the admin panel sent it, kept to what the page and the card use
function cleanCard(b, photos) {
  const one = (v, n) => line(v, n);
  const day = v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : "");
  const link = v => { const s = line(v, 600); return /^https:\/\/[^\s<>"'`]+$/i.test(s) ? s : ""; };
  const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const ids = new Set(photos.map(p => p.id));
  const album = (Array.isArray(b.album) ? b.album : []).slice(0, MAX_PHOTOS).map(p => {
    if (!p || typeof p !== "object") return null;
    const a = { cx: num(p.cx, 0, 1, 0.5), cy: num(p.cy, 0, 1, 0.5), zoom: num(p.zoom, 1, 3, 1) };
    if (p.id && ids.has(String(p.id))) a.id = String(p.id);
    else if (typeof p.src === "string" && SITE_PHOTO.test(p.src) && !p.src.includes("..")) a.src = p.src;
    else return null;
    return a;
  }).filter(Boolean);
  const l = b.links && typeof b.links === "object" ? b.links : {};
  return {
    opening: one(b.opening, 60), subline: one(b.subline, 120), names: one(b.names, 120), tour: one(b.tour, 120),
    from: day(b.from), to: day(b.to),
    note: String(b.note == null ? "" : b.note).replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 1500),
    sign: one(b.sign, 120), social: !!b.social, handle: one(b.handle, 80),
    qrLine: one(b.qrLine, 140), rating: !!b.rating, qr: !!b.qr, qrLink: link(b.qrLink), gqr: !!b.gqr, gLink: link(b.gLink),
    links: { instagram: link(l.instagram), facebook: link(l.facebook), whatsapp: String(l.whatsapp || "").replace(/\D/g, "").slice(0, 20) },
    size: b.size === "print" ? "print" : "phone",
    album,
  };
}

// ------------------------------------------------------------------ the team's side
export async function save({ request, env, db }, me) {
  const b = await readJson(request);
  const row = await rowOf(db, Number(b.id));
  let thanks = row.thanks, on = row.thanks_on, sent = row.thanks_sent;
  if (b.thanks != null) {
    if (typeof b.thanks !== "object" || Array.isArray(b.thanks)) stop(400, "Could not read the card.");
    thanks = JSON.stringify(cleanCard(b.thanks, parse(row.photos, [])));
    if (!row.thanks && b.on == null) on = 1; // the first save puts their page up
  }
  if (b.on != null) {
    if (b.on && !thanks) stop(400, "Make the card first.");
    on = b.on ? 1 : 0;
  }
  if (b.sent != null) sent = b.sent ? (row.thanks_sent || iso()) : "";
  const r = await db.prepare(
    "UPDATE trips SET thanks = ?, thanks_on = ?, thanks_sent = ?, updated = ?, updated_by = ? WHERE id = ? RETURNING *"
  ).bind(thanks, on, sent, iso(), who(me), row.id).first();
  return json({ item: out(r, env) });
}

export async function addPhoto({ request, url, env, db }, me) {
  const files = store(env);
  let row = await rowOf(db, Number(url.searchParams.get("id")));
  const full = () => stop(400, "A trip holds " + MAX_PHOTOS + " photos at most. Take one out first.");
  if (parse(row.photos, []).length >= MAX_PHOTOS) full();
  const m = tripMeta(request);
  const buf = await readJpeg(request, MAX_PHOTO, "That photo is too big: the most is 4 MB.");
  await roomFor(db, buf.byteLength);
  const id = newSlug();
  const photo = { id, size: buf.byteLength, w: Math.max(0, Math.round(Number(m.w) || 0)), h: Math.max(0, Math.round(Number(m.h) || 0)) };
  await files.put(photoKey(row.slug, id), buf);
  try {
    // two uploads at the same moment: the second tries again with the list the first left
    for (let attempt = 0; attempt < 5; attempt++) {
      const list = parse(row.photos, []);
      if (list.length >= MAX_PHOTOS) full();
      list.push(photo);
      const r = await db.prepare(
        "UPDATE trips SET photos = ?, photo_bytes = photo_bytes + ?, put_away = '', updated = ?, updated_by = ? WHERE id = ? AND photos = ? RETURNING *"
      ).bind(JSON.stringify(list), photo.size, iso(), who(me), row.id, row.photos).first();
      if (r) return json({ item: out(r, env), photo });
      row = await rowOf(db, row.id);
    }
    stop(409, "Too many photos arrived at once. Please add this one again.");
  } catch (e) {
    await files.delete(photoKey(row.slug, id)).catch(() => {});
    throw e;
  }
}

export async function removePhoto({ url, env, db }, me) {
  let row = await rowOf(db, Number(url.searchParams.get("id")));
  const pid = String(url.searchParams.get("photo") || "");
  for (let attempt = 0; attempt < 5; attempt++) {
    const list = parse(row.photos, []);
    const p = list.find(x => x.id === pid);
    if (!p) return json({ item: out(row, env) }); // already gone
    const thanks = parse(row.thanks, null);
    if (thanks && Array.isArray(thanks.album)) thanks.album = thanks.album.filter(a => a.id !== pid);
    const r = await db.prepare(
      "UPDATE trips SET photos = ?, photo_bytes = MAX(0, photo_bytes - ?), thanks = ?, updated = ?, updated_by = ? WHERE id = ? AND photos = ? RETURNING *"
    ).bind(JSON.stringify(list.filter(x => x !== p)), p.size || 0, thanks ? JSON.stringify(thanks) : row.thanks, iso(), who(me), row.id, row.photos).first();
    if (r) {
      if (env.TRIPS) await env.TRIPS.delete(photoKey(row.slug, pid)).catch(e => console.error(e));
      return json({ item: out(r, env) });
    }
    row = await rowOf(db, row.id);
  }
  stop(409, "The photos changed at the same moment. Open the card again and try once more.");
}

// a photo for the card maker: through the sign-in, so the admin panel can draw it on its card and save that
export async function teamPhoto({ url, env, db }) {
  const files = store(env);
  const row = await rowOf(db, Number(url.searchParams.get("id")));
  const pid = String(url.searchParams.get("photo") || "");
  if (!parse(row.photos, []).some(p => p.id === pid)) stop(404, "That photo isn’t there any more.");
  const buf = await files.get(photoKey(row.slug, pid), { type: "arrayBuffer", cacheTtl: 86400 });
  if (!buf) stop(404, "That photo isn’t there any more.");
  return new Response(buf, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400" } });
}

// the card picture WhatsApp shows when the link is sent: a new name each time, so a preview is never out of date
export async function setCard({ request, url, env, db }) {
  const files = store(env);
  const row = await rowOf(db, Number(url.searchParams.get("id")));
  const buf = await readJpeg(request, MAX_CARD, "The card picture is too big.");
  await roomFor(db, buf.byteLength, row.card_size);
  const v = row.card_v + 1;
  await files.put(cardKey(row.slug, v), buf);
  const r = await db.prepare("UPDATE trips SET card_v = ?, card_size = ? WHERE id = ? AND card_v = ? RETURNING *")
    .bind(v, buf.byteLength, row.id, row.card_v).first();
  if (!r) {
    await files.delete(cardKey(row.slug, v)).catch(() => {});
    stop(409, "Someone else saved this card at the same moment. Open it again to see theirs.");
  }
  if (row.card_v) await files.delete(cardKey(row.slug, row.card_v)).catch(e => console.error(e));
  return json({ item: out(r, env) });
}

// ------------------------------------------------------------------ the guests' side
// Everything under /thanks/ comes here, straight from the door in index.js (no CORS: these are pages).
export async function visit(request, env, ctx, ready) {
  const url = new URL(request.url);
  const m = request.method;
  let nonce = "";
  try {
    nonce = newSlug() + newSlug();
    const parts = url.pathname.slice(PATH.length).split("/").filter(Boolean);
    const slug = (parts[0] || "").toLowerCase();
    const sub = parts.slice(1).join("/");
    if (!slug) return Response.redirect(siteUrl(env) + "/", 302);
    if (!KEY_RX.test(slug)) return gonePage(env, nonce, m, "notfound", 404);
    if (m === "POST" && sub === "tap") return await tap(request, env, ready, slug, url);
    if (m !== "GET" && m !== "HEAD") return gonePage(env, nonce, m, "notfound", 405);
    if (!env.DB) return gonePage(env, nonce, m, "error", 503);
    await ready(env.DB);
    const row = await env.DB.prepare("SELECT * FROM trips WHERE slug = ?").bind(slug).first();
    if (!row) return gonePage(env, nonce, m, "notfound", 404);
    if (sub) return await serveFile(request, env, row, sub);
    if (!row.thanks) return gonePage(env, nonce, m, "notyet", 404);
    if (!row.thanks_on) return gonePage(env, nonce, m, "off", 410);
    // the guests (not a link preview, not the team checking it) opened it
    if (m === "GET" && !url.searchParams.has("team") && !ROBOT.test(request.headers.get("User-Agent") || "")) {
      ctx.waitUntil(env.DB.prepare("UPDATE trips SET thanks_opens = thanks_opens + 1, thanks_last = ? WHERE id = ?")
        .bind(iso(), row.id).run().catch(e => console.error(e)));
    }
    return guestPage(env, row, nonce, m, url.searchParams.has("team"));
  } catch (e) {
    console.error(e);
    return gonePage(env, nonce || "x", m, "error", 500);
  }
}

function gonePage(env, nonce, method, why, status) {
  const words = {
    off: ["This page has been put away", "We take these pages down a while after the trip. Ask us on WhatsApp if you’d like your photos again."],
    notyet: ["Your thank-you is on its way", "We’re still choosing the photos from your trip. Please open the link again a little later."],
    notfound: ["We couldn’t find this page", "The link may be cut short or mistyped. Check that you copied all of it, or ask us on WhatsApp and we’ll send it again."],
    error: ["Something went wrong on our side", "Please try again in a minute. If it still doesn’t open, ask us on WhatsApp."],
  }[why];
  return page(env, nonce, method, goneBody(env, words[0], words[1], "Hello Sunbird, I have a link to a thank-you page that isn’t working. Could you help?"), status);
}

async function serveFile(request, env, row, sub) {
  const none = () => new Response("Not here.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": "noindex" } });
  if (!env.TRIPS || !row.thanks_on) return none();
  let key, etag, shared = false, mm = /^p\/([a-z0-9]{6,32})\.jpg$/.exec(sub);
  if (mm && parse(row.photos, []).some(p => p.id === mm[1])) {
    key = photoKey(row.slug, mm[1]); etag = `"${mm[1]}"`;
  } else if ((mm = /^card-(\d+)\.jpg$/.exec(sub)) && row.card_v > 0 && Number(mm[1]) === row.card_v) {
    key = cardKey(row.slug, row.card_v); etag = `"${row.slug}-c${row.card_v}"`; shared = true; // link previews fetch it
  } else return none();
  // each photo and each card version has a name of its own that never changes, so browsers may keep it
  const headers = new Headers({
    "Content-Type": "image/jpeg",
    "Cache-Control": (shared ? "public" : "private") + ", max-age=604800",
    ETag: etag,
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "X-Content-Type-Options": "nosniff",
  });
  const has = (request.headers.get("If-None-Match") || "").split(",").map(t => t.trim().replace(/^W\//, ""));
  if (has.includes(etag)) return new Response(null, { status: 304, headers });
  if (request.method === "HEAD") return new Response(null, { headers });
  const buf = await env.TRIPS.get(key, { type: "arrayBuffer", cacheTtl: 86400 });
  if (!buf) return none();
  return new Response(buf, { headers });
}

// a review button on their page was tapped: the team sees "Tapped Review on Google" on the trip
async function tap(request, env, ready, slug, url) {
  const done = new Response(null, { status: 204 });
  const to = url.searchParams.get("to");
  if (!TAPS.includes(to) || url.searchParams.has("team") || !env.DB || ROBOT.test(request.headers.get("User-Agent") || "")) return done;
  const origin = request.headers.get("Origin") || "";
  if (origin && origin !== url.origin && origin !== new URL(siteUrl(env)).origin) return done; // only from the page itself
  await ready(env.DB);
  const row = await env.DB.prepare("SELECT id, taps, thanks_on FROM trips WHERE slug = ?").bind(slug).first();
  if (!row || !row.thanks_on) return done;
  const taps = parse(row.taps, {});
  const was = taps[to] || {};
  const now = iso();
  taps[to] = { n: (Number(was.n) || 0) + 1, first: was.first || now, last: now };
  await env.DB.prepare("UPDATE trips SET taps = ? WHERE id = ?").bind(JSON.stringify(taps), row.id).run();
  return done;
}

const HEART = '<svg class="g-heart" viewBox="0 0 100 92" aria-hidden="true"><path d="M50 90C22 70 2 52 2 30C2 13 14 2 29 2C39 2 46 8 50 17C54 8 61 2 71 2C86 2 98 13 98 30C98 52 78 70 50 90Z"/></svg>';
// the review buttons' brand marks (Tripadvisor's owl, Google's G), each in a small white circle
const MARKS = {
  tripadvisor: '<span class="g-mark ta"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.006 4.295c-2.67 0-5.338.784-7.645 2.353H0l1.963 2.135a5.997 5.997 0 0 0 4.04 10.43 5.976 5.976 0 0 0 4.075-1.6L12 19.705l1.922-2.09a5.972 5.972 0 0 0 4.072 1.598 6 6 0 0 0 6-5.998 5.982 5.982 0 0 0-1.957-4.432L24 6.648h-4.35a13.573 13.573 0 0 0-7.644-2.353zM12 6.255c1.531 0 3.063.303 4.504.903C13.943 8.138 12 10.43 12 13.1c0-2.671-1.942-4.962-4.504-5.942A11.72 11.72 0 0 1 12 6.256zM6.002 9.157a4.059 4.059 0 1 1 0 8.118 4.059 4.059 0 0 1 0-8.118zm11.992.002a4.057 4.057 0 1 1 .003 8.115 4.057 4.057 0 0 1-.003-8.115zm-11.992 1.93a2.128 2.128 0 0 0 0 4.256 2.128 2.128 0 0 0 0-4.256zm11.992 0a2.128 2.128 0 0 0 0 4.256 2.128 2.128 0 0 0 0-4.256z"/></svg></span>',
  google: '<span class="g-mark"><svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"/><path fill="#FF3D00" d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"/><path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238A11.91 11.91 0 0 1 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"/><path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 0 1-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"/></svg></span>',
};
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.8 6.1 6.7.7-5 4.5 1.4 6.6L12 17.2l-5.9 3.3 1.4-6.6-5-4.5 6.7-.7z"/></svg>';

// The guests' page: the card, alive. It fits one phone screen: the words take what they need and the photos
// get the rest, as a slideshow (each photo about 5 seconds with a slow zoom, then a fade; swipe with a finger, the mouse
// or a trackpad, the dots or the arrow keys).
function guestPage(env, row, nonce, method, team) {
  const site = siteUrl(env);
  const c = parse(row.thanks, {});
  const t = k => String(c[k] == null ? "" : c[k]).trim();
  const base = PATH + "/" + row.slug;
  const photos = parse(row.photos, []);
  const ids = new Set(photos.map(p => p.id));
  const album = (Array.isArray(c.album) ? c.album : []).filter(p => (p.id && ids.has(p.id)) || (p.src && SITE_PHOTO.test(p.src)));
  photos.forEach(p => { if (!album.some(a => a.id === p.id)) album.push({ id: p.id }); }); // added but not placed yet
  const pct = v => ((v == null ? 0.5 : Math.min(1, Math.max(0, Number(v) || 0))) * 100).toFixed(1);
  const slides = album.map(p => ({ u: p.id ? base + "/p/" + p.id + ".jpg" : site + p.src, x: pct(p.cx), y: pct(p.cy) }));

  const names = t("names"), opening = t("opening") || "Thank you", subline = t("subline"), sign = t("sign");
  const note = t("note");
  const trip = [t("tour"), dateLine(c.from, c.to)].filter(Boolean);
  const buttons = [["qr", "qrLink", "Tripadvisor", "tripadvisor"], ["gqr", "gLink", "Google", "google"]]
    .filter(([on, link]) => c[on] && /^https:\/\//i.test(t(link)));
  const l = c.links || {};
  const social = !!c.social;
  const links = [
    ["instagram", l.instagram || "https://www.instagram.com/sunbirdtours.srilanka/", "Instagram"],
    ["facebook", l.facebook || "https://www.facebook.com/sunbirdlankatourslk/", "Facebook"],
    ["whatsapp", "https://wa.me/" + (l.whatsapp || String(env.WHATSAPP || "94766800130").replace(/\D/g, "")), "WhatsApp"],
  ];

  const title = opening + (names ? ", " + names : "");
  const desc = "A thank-you from Sunbird Lanka Tours" + (t("tour") ? " for your " + t("tour") : "") + ", with photos from your trip.";
  const link = thanksBase(env) + row.slug;
  const img = row.card_v ? link + "/card-" + row.card_v + ".jpg" : site + "/img/site/hero-sigiriya-view-wide.jpg";
  const tapUrl = base + "/tap";

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)} · Sunbird Lanka Tours</title>
<meta name="robots" content="noindex, nofollow">
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Sunbird Lanka Tours">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(link)}">
<meta property="og:image" content="${esc(img)}">
${row.card_v ? '<meta property="og:image:width" content="720">\n<meta property="og:image:height" content="900">' : '<meta property="og:image:width" content="2009">\n<meta property="og:image:height" content="1046">'}
<meta name="theme-color" content="#0c3460">
<link rel="icon" href="${site}/favicon.png" type="image/png">
<link rel="apple-touch-icon" href="${site}/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Manrope:wght@600;700;800&family=Instrument+Serif:ital@0;1&display=swap">
${slides[0] ? `<link rel="preload" as="image" href="${esc(slides[0].u)}">\n` : ""}<style nonce="${nonce}">${GUEST_CSS}</style>
</head>
<body data-tap="${esc(tapUrl)}">
<div class="g-card">
  <header class="g-photo" id="photo" aria-roledescription="slideshow" aria-label="Photos from your trip">
    <div class="g-slides">${slides.map((s, i) => `
      <div class="g-slide${i === 0 ? " on" : ""}" data-x="${s.x}" data-y="${s.y}" role="group" aria-roledescription="slide" aria-label="Photo ${i + 1} of ${slides.length}"><img src="${esc(s.u)}" alt="" draggable="false" decoding="async"${i > 2 ? ' loading="lazy"' : ""}></div>`).join("")}
    </div>
    <div class="g-shade"></div>
    ${trip.length ? `<p class="g-trip">${trip.map((s, i) => i === trip.length - 1 ? `<span class="g-keep">${esc(s)}</span>` : `<span>${esc(s)} ·</span> `).join("")}</p>` : ""}
    ${slides.length > 1 ? '<div class="g-dots" id="dots" role="tablist" aria-label="Choose a photo"></div>' : ""}
  </header>

  <main class="g-body">
    <h1 class="g-thanks"><span>${esc(opening)}</span>${HEART}</h1>
    ${subline || names ? `<p class="g-sub">${esc(subline)}${subline && names ? ", " : ""}${names ? `<span class="g-name">${esc(names)}</span>` : ""}</p>` : ""}
    ${note ? `<p class="g-note">${esc(note)}</p>` : ""}
    ${sign ? `<p class="g-sign">— ${esc(sign)}</p>` : ""}
    ${t("qrLine") || c.rating || buttons.length ? `<section class="g-review">
      ${t("qrLine") ? `<p class="g-ask">${esc(t("qrLine"))}</p>` : ""}
      ${c.rating ? `<div class="g-stars" aria-label="Five stars">${STAR.repeat(5)}</div>` : ""}
      ${buttons.length ? `<div class="g-btns${buttons.length === 1 ? " one" : ""}">${buttons.map(([, k, label, tapTo]) =>
        `<a class="g-btn ic" href="${esc(t(k))}" target="_blank" rel="noopener" data-tap-to="${tapTo}">${MARKS[tapTo]}<span class="tx"><small>Review us on</small><b>${label}</b></span></a>`).join("")}</div>` : ""}
    </section>` : ""}
    <section class="g-find${social ? "" : " plain"}">
      ${EMBLEM}
      <span class="g-rule"></span>
      <div class="g-find-text">
        ${social ? '<p class="g-find-h">Find us online</p>' : ""}
        <div class="g-find-row">
          ${social ? `<div class="g-icons">${links.map(([k, href, label]) =>
            `<a href="${esc(href)}" target="_blank" rel="noopener" title="${label}" aria-label="${label}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[k]}"/></svg></a>`).join("")}</div>` : ""}
          <a class="g-site" href="${site}/" target="_blank" rel="noopener">SUNBIRDTOURS.LK</a>
        </div>
      </div>
    </section>
  </main>
</div>
<script nonce="${nonce}">${GUEST_JS}</script>
</body>
</html>`;
  return send(method, html, 200, [
    `img-src ${site} 'self' data:`, `style-src 'nonce-${nonce}' https://fonts.googleapis.com`, "font-src https://fonts.gstatic.com",
    `script-src 'nonce-${nonce}'`, "connect-src 'self'",
  ], team ? TEAM_FRAMES : undefined);
}

// the slideshow and the review taps (the words are already in the page, so it reads fine without this)
const GUEST_JS = `(function () {
  'use strict';
  var SHOW = 5200, FADE = 1400;
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var photoEl = document.getElementById('photo'), dotsEl = document.getElementById('dots');
  var slides = [].slice.call(document.querySelectorAll('.g-slide')), dots = [], at = 0, timer = null;
  // the same part of each photo the team chose for the card
  slides.forEach(function (s) { s.querySelector('img').style.objectPosition = s.getAttribute('data-x') + '% ' + s.getAttribute('data-y') + '%'; });
  if (dotsEl) dots = slides.map(function (_, i) {
    var b = document.createElement('button');
    b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-label', 'Photo ' + (i + 1));
    b.onclick = function () { go(i); };
    dotsEl.appendChild(b);
    return b;
  });
  // a slow zoom with a little drift, a different way for each photo
  function drift(slide, n) {
    var img = slide.querySelector('img');
    if (still || !img.animate) return;
    if (slide.kb) slide.kb.cancel();
    var dx = [1.2, -1.2, .6, -.6][n % 4], dy = n % 2 ? .8 : -.8;
    slide.kb = img.animate([{ transform: 'scale(1.03) translate(0, 0)' }, { transform: 'scale(1.11) translate(' + dx + '%, ' + dy + '%)' }],
      { duration: SHOW + FADE + 600, easing: 'linear', fill: 'forwards' });
  }
  // change to photo n: a fade (the slideshow, the dots), or at once when a swipe has already brought it in (slid)
  function go(n, slid) {
    if (!slides.length || busy) return;
    var next = (n + slides.length) % slides.length;
    if (slid) { quiet(slides[at], false); quiet(slides[next], true); }
    else {
      if (slides[at] !== slides[next]) slides[at].classList.remove('on');
      drift(slides[next], next);
      slides[next].classList.add('on');
    }
    at = next;
    dots.forEach(function (d, i) { d.setAttribute('aria-selected', String(i === at)); });
    plan();
  }
  function plan() {
    clearTimeout(timer);
    if (slides.length > 1 && !document.hidden && !drag && !busy) timer = setTimeout(function () { go(at + 1); }, SHOW);
  }
  document.addEventListener('visibilitychange', plan);

  // ---- swiping: the photo follows the finger or the mouse, and the next one slides in beside it.
  // (Trackpads swipe sideways too, and the arrow keys slide.)
  var drag = null, busy = false;
  var width = function () { return photoEl.clientWidth || 1; };
  var other = function (side) { return slides[(at + side + slides.length) % slides.length]; };
  // a slide put back to its own style (shown or not), with no fade
  function quiet(s, on) {
    s.style.transition = 'none';
    if (on != null) s.classList.toggle('on', on);
    s.style.opacity = ''; s.style.transform = '';
    void s.offsetWidth;
    s.style.transition = '';
  }
  function place(s, x, moving) {
    s.style.transition = moving ? 'transform .42s cubic-bezier(.2, .75, .25, 1)' : 'none';
    s.style.opacity = '1';
    s.style.transform = 'translate3d(' + x + 'px, 0, 0)';
  }
  // the photo beside this one comes in from that side (1: from the right, the next photo; -1: the one before)
  function bring(side) {
    var cur = slides[at], nb = other(side);
    // any other photo goes at once (one still fading out after the slideshow's last change, or the other side's)
    slides.forEach(function (s) { if (s !== cur && s !== nb) quiet(s); });
    if (!nb.style.transform) { quiet(nb); drift(nb, slides.indexOf(nb)); }
    return nb;
  }
  // finish a swipe: on to the photo beside (turn) or back to this one
  function settle(side, turn) {
    var cur = slides[at], nb = other(side), w = width();
    busy = true;
    place(cur, turn ? -side * w : 0, true);
    place(nb, turn ? 0 : side * w, true);
    setTimeout(function () {
      busy = false;
      if (turn) go(at + side, true);
      else { quiet(nb); quiet(cur); plan(); }
    }, 440);
  }
  function slideTo(side) {
    if (slides.length < 2 || busy || drag) return;
    clearTimeout(timer);
    var nb = bring(side);
    place(slides[at], 0, false);
    place(nb, side * width(), false);
    void nb.offsetWidth;
    settle(side, true);
  }
  if (slides.length > 1) photoEl.classList.add('g-swipe');
  photoEl.addEventListener('dragstart', function (e) { e.preventDefault(); });
  photoEl.addEventListener('pointerdown', function (e) {
    if (slides.length < 2 || busy || drag || e.button > 0) return;
    if (e.target.closest && e.target.closest('.g-dots')) return; // a dot was pressed
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: Date.now(), dx: 0, side: 0, live: false };
    clearTimeout(timer);
  });
  photoEl.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.live) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag = null; plan(); return; } // scrolling the page
      if (Math.abs(dx) < 6) return;
      drag.live = true;
      clearTimeout(timer);
      try { photoEl.setPointerCapture(e.pointerId); } catch (err) { /* fine without */ }
      photoEl.classList.add('dragging');
    }
    e.preventDefault();
    var side = dx < 0 ? 1 : -1, w = width();
    if (side !== drag.side) { drag.side = side; bring(side); }
    drag.dx = dx;
    place(slides[at], dx, false);
    place(other(side), dx + side * w, false);
  });
  function letGo(e) {
    if (!drag || e.pointerId !== drag.id) return;
    var d = drag; drag = null;
    photoEl.classList.remove('dragging');
    if (!d.live) { plan(); return; }
    var quick = Date.now() - d.t < 320 && Math.abs(d.dx) > 30;
    settle(d.side, e.type === 'pointerup' && (Math.abs(d.dx) > width() * .2 || quick));
  }
  photoEl.addEventListener('pointerup', letGo);
  photoEl.addEventListener('pointercancel', letGo);
  // a trackpad's sideways swipe: one photo per swipe (the swipe keeps sending a while after the fingers lift)
  var wsum = 0, wquiet = 0, wlast = 0;
  photoEl.addEventListener('wheel', function (e) {
    if (slides.length < 2 || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    var now = Date.now();
    if (now < wquiet) { wquiet = Math.max(wquiet, now + 220); return; }
    if (now - wlast > 300) wsum = 0;
    wlast = now;
    wsum += e.deltaX;
    if (Math.abs(wsum) > 40) { slideTo(wsum > 0 ? 1 : -1); wsum = 0; wquiet = now + 600; }
  }, { passive: false });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight') slideTo(1);
    else if (e.key === 'ArrowLeft') slideTo(-1);
  });
  // a review button tapped: counted for the team (not when the team itself looks, ?team)
  var team = /[?&]team(=|&|$)/.test(location.search), tapUrl = document.body.getAttribute('data-tap');
  [].forEach.call(document.querySelectorAll('[data-tap-to]'), function (a) {
    a.addEventListener('click', function () {
      if (team || !navigator.sendBeacon) return;
      try { navigator.sendBeacon(tapUrl + '?to=' + a.getAttribute('data-tap-to')); } catch (e) { /* not counted */ }
    });
  });
  if (slides.length) {
    var first = slides[0].querySelector('img');
    (first.decode ? first.decode() : Promise.resolve()).catch(function () {}).then(function () { go(0); });
  }
  window.gState = function () { return { at: at, count: slides.length }; };   // for checking
})();`;
