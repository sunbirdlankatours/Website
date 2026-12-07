/* Client trips: one record for each booked client, with everything the team sends them.

   - The guests and their trip: names, WhatsApp, email, country, tour, dates, travellers, the team's notes,
     and the inquiry it came from.
   - Their itinerary: the team uploads the PDF in the admin panel (Client trips) and gets a link like
     sunbirdtours.lk/itinerary/k7m2x9pqrs. The client opens it on their phone and sees the Sunbird logo for a
     moment, then the PDF itself, page after page (drawn by PDF.js, so Android shows it too), with only a small
     round "save" button. WhatsApp's link preview shows their name and the Sigiriya photo.
   - Their thank-you card after the trip, with the same key: sunbirdtours.lk/thanks/k7m2x9pqrs (thanks.js).

   The PDFs and photos are kept in Workers KV (the TRIPS binding in wrangler.toml: free, no card needed), never
   in the website's files, because those are public on GitHub. The trips themselves are in the D1 table "trips".
   Each version of a PDF gets a key of its own (itineraries/<key>/v2.pdf), and the old one is deleted: KV may
   keep an old copy of a CHANGED key for a minute around the world, but a new key shows everywhere at once.

   Team members who are signed in (Authorization: Bearer <pass>):
     GET    /api/trips              every trip, newest first
     POST   /api/trips              a new trip: either JSON {client, phone, email, country, tour, from, to,
                                    people, note, inquiry, title}, or the PDF as the body with those details in
                                    the X-Trip header (plus file: its name)                       → {item}
     POST   /api/trips/pdf?id=N     body: the trip's (new) PDF, header X-Trip: {file}  → {item}  same link
     PATCH  /api/trips              {id, any of the details above, active?}           → {item}
     POST   /api/trips/putaway?id=N removes the PDF and photos to free the space, keeps the details → {item}
     DELETE /api/trips?id=N         the trip, its PDF and photos, for good
   The thank-you card and its photos: see thanks.js.
   Anyone with the link (sunbirdtours.lk/itinerary/* is routed to this Worker, see wrangler.toml):
     GET    /itinerary/<key>                 the client's page
     GET    /itinerary/<key>/itinerary.pdf   the PDF (?download=1 saves it instead of opening it)
     POST   /itinerary/<key>/seen            sent by the page itself once the plan has been on the screen for a few
                                             seconds: that is when an open is counted (see noteSeen) */

import { stop, json, iso, readJson } from "./common.js";

export const PATH = "/itinerary";
const MAX_PDF = 25 * 1048576;   // the biggest PDF the team may upload (the most KV keeps under one key)
const SPACE = 950 * 1048576;    // KV's free plan holds 1 GB in all; this leaves a little to spare
const KEY_CHARS = "abcdefghijkmnpqrstuvwxyz23456789"; // no 0/o, 1/l: easy to read out on the phone
const KEY_LEN = 10;
export const KEY_RX = /^[a-z0-9]{6,32}$/;
// link previewers and robots: their visits aren't counted as the client opening the link
export const ROBOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|facebookcatalog|whatsapp|telegram|skype|discord|slack|linkedin|pinterest|embedly|vkshare|headless|curl|wget|python|node|undici|okhttp|go-http|java\//i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const tables = db => [
  db.prepare(`CREATE TABLE IF NOT EXISTS trips (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    client TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    file_name TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1,
    opens INTEGER NOT NULL DEFAULT 0,
    last_open TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL,
    created_by TEXT NOT NULL DEFAULT '',
    updated TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT ''
  )`),
];

// The columns added since the first version (2026-12-04: the guests' details and the thank-you card). D1 can't
// "ADD COLUMN IF NOT EXISTS", so the ones a database doesn't have yet are added once, the first time it's used.
const COLUMNS = {
  email: "TEXT NOT NULL DEFAULT ''", country: "TEXT NOT NULL DEFAULT ''", tour: "TEXT NOT NULL DEFAULT ''",
  date_from: "TEXT NOT NULL DEFAULT ''", date_to: "TEXT NOT NULL DEFAULT ''", people: "TEXT NOT NULL DEFAULT ''",
  note: "TEXT NOT NULL DEFAULT ''", inquiry: "INTEGER NOT NULL DEFAULT 0",
  thanks: "TEXT NOT NULL DEFAULT ''",          // the card's words and photo order (JSON), '' = not made yet
  thanks_on: "INTEGER NOT NULL DEFAULT 0",      // the guest page is live
  thanks_sent: "TEXT NOT NULL DEFAULT ''",      // when the team first sent it (or marked them thanked)
  thanks_opens: "INTEGER NOT NULL DEFAULT 0", thanks_last: "TEXT NOT NULL DEFAULT ''",
  taps: "TEXT NOT NULL DEFAULT ''",             // review buttons tapped on the guest page (JSON)
  photos: "TEXT NOT NULL DEFAULT ''",           // the uploaded photos (JSON): [{id, size, w, h}]
  photo_bytes: "INTEGER NOT NULL DEFAULT 0",
  card_v: "INTEGER NOT NULL DEFAULT 0", card_size: "INTEGER NOT NULL DEFAULT 0", // the card picture (link previews)
  put_away: "TEXT NOT NULL DEFAULT ''",         // when the PDF and photos were removed to free the space
  seen: "TEXT NOT NULL DEFAULT ''",             // each time the plan was seen (JSON): [{t: time, c: country code, d: device}]
};
let upgraded = null;
export function upgrade(db) {
  if (!upgraded) {
    upgraded = (async () => {
      const have = new Set(((await db.prepare("PRAGMA table_info(trips)").all()).results || []).map(c => c.name));
      for (const k of Object.keys(COLUMNS)) {
        if (have.has(k)) continue;
        // two first visits at the same moment may both try: "duplicate column" then just means it's done
        await db.prepare(`ALTER TABLE trips ADD COLUMN ${k} ${COLUMNS[k]}`).run()
          .catch(e => { if (!/duplicate column/i.test(String(e && e.message))) throw e; });
      }
    })().catch(e => { upgraded = null; throw e; });
  }
  return upgraded;
}

// ------------------------------------------------------------------ small helpers
export const line = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const cleanPhone = v => line(v, 40).replace(/[^\d+\-() ]/g, "");
const day = v => (DAY.test(String(v || "")) ? String(v) : "");
export const parse = (s, empty) => { try { const v = s ? JSON.parse(s) : empty; return v == null ? empty : v; } catch (e) { return empty; } };
const fileKey = (slug, version) => "itineraries/" + slug + "/v" + version + ".pdf";
export const photoKey = (slug, id) => "thanks/" + slug + "/" + id + ".jpg";
export const cardKey = (slug, v) => "thanks/" + slug + "/card-" + v + ".jpg";
export const siteUrl = env => String(env.SITE_URL || "https://sunbirdtours.lk").replace(/\/+$/, "");
const linkBase = env => String(env.TRIP_BASE || siteUrl(env) + PATH + "/");
export const thanksBase = env => String(env.THANKS_BASE || siteUrl(env) + "/thanks/");
export const whatsapp = env => String(env.WHATSAPP || "94766800130").replace(/\D/g, "");

// ------------------------------------------------------------------ who saw the itinerary
// Each time the plan is seen we keep only the time, the country (from Cloudflare, never the IP address) and the
// kind of device, so the team can tell whether it reached the right person. The privacy policy says so. The list
// is deleted a month after the trip ends, and nothing in it is ever older than six months; the plain count stays.
const SEEN_MAX_DAYS = 183, SEEN_AFTER_TRIP = 31, SEEN_MAX = 60;
// a team member's browser (the admin panel marks it when they sign in): their own opens aren't counted
const TEAM_COOKIE = /(?:^|;\s*)sb_team=1(?:;|$)/;
export function keepSeen(log, row, now = Date.now()) {
  if (!Array.isArray(log) || !log.length) return [];
  if (row.date_to && Date.parse(row.date_to + "T00:00:00Z") + (SEEN_AFTER_TRIP + 1) * 864e5 < now) return [];
  return log.filter(x => x && x.t && now - Date.parse(x.t) < SEEN_MAX_DAYS * 864e5).slice(-SEEN_MAX);
}
const seenText = log => (log.length ? JSON.stringify(log) : "");
export function deviceOf(ua) {
  if (/iPad/.test(ua)) return "iPad";
  if (/iPhone|iPod/.test(ua)) return "iPhone";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "Android phone" : "Android tablet";
  if (/Windows/.test(ua)) return "Windows computer";
  if (/CrOS/.test(ua)) return "Chromebook";
  if (/Macintosh|Mac OS X/.test(ua)) return "Mac"; // (an iPad asking for the computer version says Mac too)
  if (/Linux/.test(ua)) return "Linux computer";
  return "Other device";
}

export function store(env) {
  if (!env.TRIPS) {
    stop(503, "Client trips aren’t switched on yet: the inquiry box needs its KV space for the PDFs (TRIPS, see README.md → Client trips).", { setup: "kv" });
  }
  return env.TRIPS;
}

const usedSpace = async db => ((await db.prepare("SELECT COALESCE(SUM(size + photo_bytes + card_size), 0) AS used FROM trips").first()) || {}).used || 0;

// the free KV space is 1 GB: say so before it's full, rather than failing halfway
export async function roomFor(db, bytes, freed = 0) {
  if (await usedSpace(db) - freed + bytes > SPACE) {
    stop(507, "The space for PDFs and photos is full (1 GB). Put away or delete trips that are over, then try again.", { full: true });
  }
}

export function newSlug() {
  const b = crypto.getRandomValues(new Uint8Array(KEY_LEN));
  return [...b].map(x => KEY_CHARS[x & 31]).join(""); // 32 letters: every byte maps evenly
}

export const out = (r, env) => {
  const has = r.version > 0 && r.size > 0;
  return {
    id: r.id, slug: r.slug, link: linkBase(env) + r.slug, client: r.client, title: r.title, phone: r.phone,
    email: r.email, country: r.country, tour: r.tour, from: r.date_from, to: r.date_to, people: r.people, note: r.note,
    inquiry: r.inquiry || 0,
    has_pdf: has, file_name: has ? r.file_name : "", size: r.size, version: r.version, active: !!r.active,
    opens: r.opens, last_open: r.last_open, seen: keepSeen(parse(r.seen, []), r),
    thanks: parse(r.thanks, null), thanks_on: !!r.thanks_on, thanks_link: thanksBase(env) + r.slug,
    thanks_sent: r.thanks_sent, thanks_opens: r.thanks_opens, thanks_last: r.thanks_last, taps: parse(r.taps, {}),
    photos: parse(r.photos, []), photo_bytes: r.photo_bytes,
    card_v: r.card_v, card_url: r.card_v ? thanksBase(env) + r.slug + "/card-" + r.card_v + ".jpg" : "",
    put_away: r.put_away,
    created: r.created, created_by: r.created_by, updated: r.updated, updated_by: r.updated_by,
  };
};

// the guests' details, from what the admin panel sent; anything not sent stays as it was (row)
function details(b, row) {
  const pick = (k, clean, col) => (b[k] != null ? clean(b[k]) : row[col || k]);
  return {
    client: pick("client", v => line(v, 120)), title: pick("title", v => line(v, 160)), phone: pick("phone", cleanPhone),
    email: pick("email", v => line(v, 200)), country: pick("country", v => line(v, 80)), tour: pick("tour", v => line(v, 160)),
    date_from: pick("from", day, "date_from"), date_to: pick("to", day, "date_to"), people: pick("people", v => line(v, 120)),
    note: pick("note", v => String(v).replace(/\r/g, "").trim().slice(0, 4000)),
  };
}

// what the admin panel sends with a PDF, in the X-Trip header (URI-encoded JSON, so any name fits)
export function tripMeta(request) {
  const raw = request.headers.get("X-Trip") || "";
  if (raw.length > 6000) stop(400, "Those details are too long.");
  try {
    const m = raw ? JSON.parse(decodeURIComponent(raw)) : {};
    if (m && typeof m === "object" && !Array.isArray(m)) return m;
  } catch (e) { /* falls through */ }
  stop(400, "Could not read the trip’s details.");
}

async function readPdf(request) {
  const tooBig = "That PDF is too big: the most is 25 MB. Save it again with smaller photos (in Word: Save as → PDF → Minimum size).";
  if (Number(request.headers.get("Content-Length") || 0) > MAX_PDF) stop(413, tooBig);
  const buf = await request.arrayBuffer();
  if (!buf.byteLength) stop(400, "No PDF came with it. Please choose the file again.");
  if (buf.byteLength > MAX_PDF) stop(413, tooBig);
  const head = new Uint8Array(buf, 0, Math.min(1024, buf.byteLength));
  if (!String.fromCharCode(...head).includes("%PDF-")) stop(400, "That file isn’t a PDF. Save the itinerary as a PDF first.");
  return buf;
}

// ------------------------------------------------------------------ the team's side
export async function list({ env, db }) {
  const rows = (await db.prepare("SELECT * FROM trips ORDER BY id DESC LIMIT 500").all()).results || [];
  // the "who saw it" lists past their time are deleted for good here (the team opens this list every day)
  const old = rows.filter(r => r.seen && seenText(keepSeen(parse(r.seen, []), r)) !== r.seen);
  if (old.length) {
    await db.batch(old.map(r => db.prepare("UPDATE trips SET seen = ? WHERE id = ?").bind(seenText(keepSeen(parse(r.seen, []), r)), r.id)))
      .catch(e => console.error(e));
  }
  return json({ items: rows.map(r => out(r, env)), on: !!env.TRIPS, used: await usedSpace(db), space: SPACE });
}

// a new trip: with its PDF (the body, details in X-Trip), or only the details (JSON) and the PDF later
export async function add({ request, env, db }, me) {
  const withPdf = /application\/pdf/i.test(request.headers.get("Content-Type") || "");
  const m = withPdf ? tripMeta(request) : await readJson(request);
  const files = withPdf ? store(env) : null;
  const pdf = withPdf ? await readPdf(request) : null;
  if (pdf) await roomFor(db, pdf.byteLength);
  const inquiry = Math.max(0, Math.floor(Number(m.inquiry) || 0));
  if (inquiry) { // one trip per inquiry: a second click opens the first
    const had = await db.prepare("SELECT * FROM trips WHERE inquiry = ? LIMIT 1").bind(inquiry).first();
    if (had) return json({ item: out(had, env), existed: true });
  }
  const d = details(m, {});
  const who = me.name || me.email;
  const now = iso();
  for (let attempt = 0; attempt < 3; attempt++) {
    const slug = newSlug();
    if (await db.prepare("SELECT id FROM trips WHERE slug = ?").bind(slug).first()) continue; // (one in a million million)
    if (pdf) await files.put(fileKey(slug, 1), pdf);
    try {
      const r = await db.prepare(
        `INSERT INTO trips (slug, client, title, phone, email, country, tour, date_from, date_to, people, note, inquiry,
          file_name, size, version, created, created_by, updated, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
      ).bind(slug, d.client || "", d.title || "", d.phone || "", d.email || "", d.country || "", d.tour || "",
        d.date_from || "", d.date_to || "", d.people || "", d.note || "", inquiry,
        pdf ? line(m.file, 200) : "", pdf ? pdf.byteLength : 0, pdf ? 1 : 0, now, who, now, who).first();
      return json({ item: out(r, env) });
    } catch (e) {
      if (pdf) await files.delete(fileKey(slug, 1)).catch(() => {});
      throw e;
    }
  }
  stop(500, "Could not make a new trip. Please try again.");
}

export async function rowOf(db, id) {
  if (!id) stop(400, "Which trip?");
  const r = await db.prepare("SELECT * FROM trips WHERE id = ?").bind(id).first();
  if (!r) stop(404, "That trip isn’t there any more.");
  return r;
}

// the trip's PDF: the first one, or a new version (the link stays the same)
export async function replacePdf({ request, url, env, db }, me) {
  const files = store(env);
  const row = await rowOf(db, Number(url.searchParams.get("id")));
  const m = tripMeta(request);
  const pdf = await readPdf(request);
  const had = row.version > 0 && row.size > 0;
  await roomFor(db, pdf.byteLength, had ? row.size : 0);
  const v = row.version + 1;
  await files.put(fileKey(row.slug, v), pdf); // a key of its own, so it shows everywhere at once
  const r = await db.prepare(
    "UPDATE trips SET file_name = ?, size = ?, version = ?, active = 1, put_away = '', updated = ?, updated_by = ? WHERE id = ? AND version = ? RETURNING *"
  ).bind(line(m.file, 200) || row.file_name, pdf.byteLength, v, iso(), me.name || me.email, row.id, row.version).first();
  if (!r) {
    await files.delete(fileKey(row.slug, v)).catch(() => {});
    stop(409, "Someone else changed this PDF at the same moment. Open the trip again to see which PDF it has now.");
  }
  if (had) await files.delete(fileKey(row.slug, row.version)).catch(e => console.error(e)); // the old version
  return json({ item: out(r, env) });
}

export async function change({ request, env, db }, me) {
  const b = await readJson(request);
  const row = await rowOf(db, Number(b.id));
  const d = details(b, row);
  const r = await db.prepare(
    `UPDATE trips SET client = ?, title = ?, phone = ?, email = ?, country = ?, tour = ?, date_from = ?, date_to = ?,
      people = ?, note = ?, active = ?, updated = ?, updated_by = ? WHERE id = ? RETURNING *`
  ).bind(
    d.client, d.title, d.phone, d.email, d.country, d.tour, d.date_from, d.date_to, d.people, d.note,
    b.active != null ? (b.active ? 1 : 0) : row.active,
    iso(), me.name || me.email, row.id,
  ).first();
  return json({ item: out(r, env) });
}

// every file a trip keeps in KV: its PDF, the thank-you photos and the card picture
function keysOf(row) {
  const keys = [];
  if (row.version > 0 && row.size > 0) keys.push(fileKey(row.slug, row.version));
  for (const p of parse(row.photos, [])) if (p && p.id) keys.push(photoKey(row.slug, p.id));
  if (row.card_v) keys.push(cardKey(row.slug, row.card_v));
  return keys;
}

// after a trip, the files can go to make room: the details and the card's words stay, both links say "put away"
export async function putAway({ url, env, db }, me) {
  const row = await rowOf(db, Number(url.searchParams.get("id")));
  if (env.TRIPS) await Promise.all(keysOf(row).map(k => env.TRIPS.delete(k).catch(e => console.error(e))));
  const thanks = parse(row.thanks, null);
  if (thanks && Array.isArray(thanks.album)) thanks.album = thanks.album.filter(p => !p.id); // the site's own photos may stay
  const r = await db.prepare(
    `UPDATE trips SET size = 0, active = 0, photos = '', photo_bytes = 0, card_v = 0, card_size = 0, thanks_on = 0,
      thanks = ?, put_away = ?, updated = ?, updated_by = ? WHERE id = ? RETURNING *`
  ).bind(thanks ? JSON.stringify(thanks) : "", iso(), iso(), me.name || me.email, row.id).first();
  return json({ item: out(r, env) });
}

export async function remove({ url, env, db }) {
  const row = await rowOf(db, Number(url.searchParams.get("id")));
  if (env.TRIPS) await Promise.all(keysOf(row).map(k => env.TRIPS.delete(k)));
  await db.prepare("DELETE FROM trips WHERE id = ?").bind(row.id).run();
  return json({ ok: true });
}

// ------------------------------------------------------------------ the client's side
// Everything under /itinerary/ comes here, straight from the door in index.js (no CORS: these are pages).
export async function visit(request, env, ctx, ready) {
  const url = new URL(request.url);
  const m = request.method;
  let nonce = "", ping = false;
  try {
    nonce = newSlug() + newSlug();
    const parts = url.pathname.slice(PATH.length).split("/").filter(Boolean);
    const slug = (parts[0] || "").toLowerCase();
    const sub = parts.slice(1).join("/");
    ping = sub === "seen" && m === "POST";
    if (!ping && m !== "GET" && m !== "HEAD") return page(env, nonce, m, gone(env, "notfound"), 405);
    if (!slug) return Response.redirect(siteUrl(env) + "/", 302);
    if (!KEY_RX.test(slug) || (sub && sub !== "itinerary.pdf" && !ping)) return page(env, nonce, m, gone(env, "notfound"), 404);
    if (!env.DB) return page(env, nonce, m, gone(env, "error"), 503);
    await ready(env.DB);
    const row = await env.DB.prepare("SELECT * FROM trips WHERE slug = ?").bind(slug).first();
    if (ping) return await noteSeen(request, env, row);
    if (!row) return page(env, nonce, m, gone(env, "notfound"), 404);
    if (!row.active) return page(env, nonce, m, gone(env, "off", row), 410);
    if (!(row.version > 0 && row.size > 0)) return page(env, nonce, m, gone(env, "notyet", row), 404); // a trip with no PDF yet
    if (sub) return await servePdf(request, env, url, row);
    // (opening the page isn't counted by itself: the page tells us once the plan has really been on the screen)
    return viewer(env, row, nonce, m, url.searchParams.has("team"));
  } catch (e) {
    console.error(e);
    if (ping) return new Response(null, { status: 204 });
    return page(env, nonce || "x", m, gone(env, "error"), 500);
  }
}

// The page says the plan has been on the screen for a few seconds: someone really looked at it. Robots and link
// previews never get that far. Not counted: the team's own browsers (the sb_team mark), "See their page" (the page
// doesn't send it then), and the same device in the same country again within half an hour (a reload).
async function noteSeen(request, env, row) {
  const done = new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } }); // the same answer always
  if (!row || !row.active || !(row.version > 0 && row.size > 0)) return done;
  const ua = request.headers.get("User-Agent") || "";
  if (!ua || ROBOT.test(ua)) return done;
  if (TEAM_COOKIE.test(request.headers.get("Cookie") || "")) return done;
  const from = request.headers.get("Sec-Fetch-Site");
  if (from && from !== "same-origin") return done; // only the itinerary page itself sends this
  const now = iso();
  const cc = String((request.cf && request.cf.country) || "").toUpperCase();
  const entry = { t: now, c: /^[A-Z]{2}$/.test(cc) && cc !== "XX" && cc !== "T1" ? cc : "", d: deviceOf(ua) };
  const log = keepSeen(parse(row.seen, []), row);
  const same = log.filter(x => x.d === entry.d && x.c === entry.c).pop();
  if (same && Date.parse(now) - Date.parse(same.t) < 30 * 60000) return done;
  log.push(entry);
  await env.DB.prepare("UPDATE trips SET opens = opens + 1, last_open = ?, seen = ? WHERE id = ?")
    .bind(now, seenText(log.slice(-SEEN_MAX)), row.id).run();
  return done;
}

async function servePdf(request, env, url, row) {
  if (!env.TRIPS) return new Response("Not here.", { status: 503 });
  const etag = `"${row.slug}-v${row.version}"`; // each version's key never changes, so this is enough
  const name = "Sri Lanka itinerary" + (row.client ? " - " + row.client : "") + ".pdf";
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "");
  const headers = new Headers({
    "Content-Type": "application/pdf",
    "Content-Disposition": (url.searchParams.has("download") ? "attachment" : "inline")
      + `; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    "Cache-Control": "private, no-cache",
    ETag: etag,
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "frame-ancestors 'self'",
    "Referrer-Policy": "same-origin",
  });
  const has = (request.headers.get("If-None-Match") || "").split(",").map(t => t.trim().replace(/^W\//, ""));
  if (has.includes(etag)) return new Response(null, { status: 304, headers }); // they have this version already
  if (request.method === "HEAD") return new Response(null, { headers });
  // kept near the reader for a day after the first open there: safe, because a new version has a new key
  const pdf = await env.TRIPS.get(fileKey(row.slug, row.version), { type: "arrayBuffer", cacheTtl: 86400 });
  if (!pdf) return new Response("Not here.", { status: 404 });
  return new Response(pdf, { headers });
}

// ------------------------------------------------------------------ the pages
export const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const waLink = (num, text) => "https://wa.me/" + num + "?text=" + encodeURIComponent(text);

const PDFJS = "/js/pdfjs-6.5.438/"; // PDF.js (Mozilla), kept with the website's files: static/js/pdfjs-*/README.txt

const ogTags = (env, p) => {
  const img = siteUrl(env) + "/img/site/hero-sigiriya-view-wide.jpg";
  return `<meta name="robots" content="noindex, nofollow">
<meta name="description" content="${esc(p.desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Sunbird Lanka Tours">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.desc)}">
${p.url ? `<meta property="og:url" content="${esc(p.url)}">\n` : ""}<meta property="og:image" content="${esc(img)}">
<meta property="og:image:width" content="2009">
<meta property="og:image:height" content="1046">
<meta name="twitter:card" content="summary_large_image">`;
};

// frame: who may show the page in a frame (only the team's own view of a thank-you page, in the admin panel)
export function send(method, html, status, csp, frame = "'none'") {
  return new Response(method === "HEAD" ? null : html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "Referrer-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": ["default-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors " + frame, ...csp].join("; "),
    },
  });
}

// the "switched off" and "not found" pages: {title, desc, url, body, script}
export function page(env, nonce, method, p, status) {
  const site = siteUrl(env);
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(p.title)}</title>
${ogTags(env, p)}
<meta name="theme-color" content="#113d48">
<link rel="icon" href="${site}/favicon.png" type="image/png">
<link rel="apple-touch-icon" href="${site}/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Manrope:wght@600;700;800&family=Instrument+Serif:ital@0;1&display=swap">
<style nonce="${nonce}">${CSS.replace(/__PHOTO__/g, site + "/img/site/hero-sigiriya-view-phone.jpg").replace(/__WIDE__/g, site + "/img/site/hero-sigiriya-view-wide.jpg")}</style>
</head>
<body>
${p.body}
<footer class="foot">
  <a href="${site}/"><img src="${site}/img/logo.svg" alt="Sunbird Lanka Tours" width="120" height="45"></a>
  <p>No. 403, Elakanda Road, Hendala, Wattala, Sri Lanka<br>
  <a href="tel:+${whatsapp(env)}">+${whatsapp(env).replace(/^(\d{2})(\d{3})(\d{3})(\d+)$/, "$1 $2 $3 $4")}</a> · <a href="mailto:letstravel@sunbirdtours.lk">letstravel@sunbirdtours.lk</a></p>
</footer>
${p.script ? `<script nonce="${nonce}">${p.script}</script>` : ""}
</body>
</html>`;
  return send(method, html, status, [
    `img-src ${site} data:`, `style-src 'nonce-${nonce}' https://fonts.googleapis.com`, "font-src https://fonts.gstatic.com",
    `script-src 'nonce-${nonce}'`,
  ]);
}

// The client's link: the logo for a moment while the PDF loads, then the PDF itself, page after page,
// with nothing else but a small round "save" button. PDF.js draws the pages in the page, so it looks the
// same on every phone (Android browsers, and WhatsApp's own, can't show a PDF by themselves).
function viewer(env, row, nonce, method, team) {
  const site = siteUrl(env);
  const lib = site + PDFJS;
  const link = linkBase(env) + row.slug;
  const pdf = PATH + "/" + row.slug + "/itinerary.pdf?v=" + row.version;
  const seenUrl = team ? "" : PATH + "/" + row.slug + "/seen"; // the team's own look ("See their page") isn't counted
  const title = row.client ? "Sri Lanka itinerary for " + row.client : (row.title || "Your Sri Lanka itinerary") + " · Sunbird Lanka Tours";
  const desc = (row.title ? row.title + ". " : "") + "Your day-by-day plan from Sunbird Lanka Tours.";
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
${ogTags(env, { title, desc, url: link })}
<meta name="theme-color" content="#f7f5f0">
<link rel="icon" href="${site}/favicon.png" type="image/png">
<link rel="apple-touch-icon" href="${site}/apple-touch-icon.png">
<link rel="modulepreload" href="${lib}pdf.min.mjs">
<style nonce="${nonce}">${VIEWER_CSS}</style>
</head>
<body>
<div class="splash" id="splash">
  <img src="${site}/img/logo.svg" alt="Sunbird Lanka Tours" width="220" height="83">
  <div class="bar" id="bar"><i></i></div>
  <a class="plain" id="plain" href="${esc(pdf)}" hidden>Open the itinerary (PDF)</a>
  <noscript><a class="plain" href="${esc(pdf)}">Open the itinerary (PDF)</a></noscript>
</div>
<main class="pages" id="pages" aria-label="${esc(row.title || "The itinerary")}"></main>
<p class="note">We can see when this plan is opened, so we know it reached you. <a href="${site}/privacy-policy/#what">Privacy policy</a></p>
<a class="save" id="save" href="${esc(pdf)}&amp;download=1" aria-label="Save the PDF" title="Save the PDF" hidden>
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/></svg>
</a>
<script nonce="${nonce}">
// tell Sunbird once that the plan was seen (only the time, the country and the kind of device are kept: see the note)
window.sbSeen = function () {
  var u = ${JSON.stringify(seenUrl)};
  if (!u || window.sbSeenSent) return;
  window.sbSeenSent = true;
  try { if (!(navigator.sendBeacon && navigator.sendBeacon(u))) fetch(u, { method: "POST", keepalive: true }).catch(function () {}); } catch (e) { /* not counted, that's all */ }
};
// the PDF itself, when the page can't show it: choosing to open it counts as seeing it
document.getElementById("plain").addEventListener("click", window.sbSeen);
</script>
<script nonce="${nonce}" nomodule>document.getElementById("bar").hidden=true;document.getElementById("plain").hidden=false;</script>
<script nonce="${nonce}">setTimeout(function () { // still not showing after 15 s (a very old phone?): offer the PDF itself
  if (!document.body.classList.contains("ready")) document.getElementById("plain").hidden = false;
}, 15000);</script>
<script nonce="${nonce}" type="module">
(async () => {
const LIB = ${JSON.stringify(lib)}, PDF = ${JSON.stringify(pdf)};
const $ = id => document.getElementById(id);
const splash = $("splash"), bar = $("bar"), pages = $("pages"), save = $("save");
const shownAt = performance.now();
const fail = e => { if (e) console.error(e); bar.hidden = true; $("plain").hidden = false; };
try {
  const pdfjs = await import(LIB + "pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = LIB + "pdf.worker.min.mjs";
  const task = pdfjs.getDocument({
    url: PDF, disableRange: true, enableXfa: false,
    standardFontDataUrl: LIB + "standard_fonts/", wasmUrl: LIB + "wasm/", iccUrl: LIB + "iccs/",
  });
  task.onProgress = p => { if (p.total) bar.firstChild.style.width = Math.min(100, 100 * p.loaded / p.total) + "%"; };
  const doc = await task.promise;
  bar.firstChild.style.width = "100%";

  // a white sheet of the right shape for every page first, so the scroll bar is right from the start
  const sheets = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const box = document.createElement("div");
    box.className = "page";
    box.style.aspectRatio = vp.width + " / " + vp.height;
    pages.appendChild(box);
    sheets.push({ box, page, vp });
  }
  // a link inside the PDF ("see Day 3"): scroll to that page
  const jump = async dest => {
    try {
      const d = typeof dest === "string" ? await doc.getDestination(dest) : dest;
      const ref = d && d[0];
      const i = ref == null ? -1 : typeof ref === "object" ? await doc.getPageIndex(ref) : ref;
      if (sheets[i]) sheets[i].box.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { console.error(e); }
  };
  // the picture can't hold the PDF's own links (the website, each hotel, WhatsApp...), so each one becomes a
  // clear box laid over the picture, just where it sits on the page; only web, mail and phone links
  const addLinks = (s, notes) => {
    const w = s.vp.width, h = s.vp.height;
    for (const a of notes || []) {
      if (a.subtype !== "Link" || !a.rect) continue;
      const url = typeof a.url === "string" && /^(https?:|mailto:|tel:)/i.test(a.url) ? a.url : "";
      if (!url && !a.dest) continue;
      const [x1, y1] = s.vp.convertToViewportPoint(a.rect[0], a.rect[1]);
      const [x2, y2] = s.vp.convertToViewportPoint(a.rect[2], a.rect[3]);
      const box = { left: Math.min(x1, x2) / w, top: Math.min(y1, y2) / h, width: Math.abs(x2 - x1) / w, height: Math.abs(y2 - y1) / h };
      if (!(box.width > 0 && box.height > 0)) continue;
      const el = document.createElement("a");
      el.className = "lk";
      for (const k in box) el.style[k] = (box[k] * 100).toFixed(3) + "%";
      if (url) {
        el.href = url;
        el.title = url.replace(/^(mailto|tel):/i, "");
        if (/^https?:/i.test(url)) { el.target = "_blank"; el.rel = "noopener noreferrer"; }
      } else {
        el.href = "#";
        el.title = "Go to that page";
        el.addEventListener("click", e => { e.preventDefault(); jump(a.dest); });
      }
      s.box.appendChild(el);
    }
  };
  // each page is drawn once, a little sharper than the screen (room to zoom in), then kept as a picture,
  // which phones hold far more easily than many big drawing canvases
  const draw = async s => {
    if (s.drawn) return;
    s.drawn = true;
    const links = s.page.getAnnotations({ intent: "display" }).catch(e => { console.error(e); return []; });
    const css = s.box.clientWidth || pages.clientWidth || 800;
    const px = Math.min(2400, Math.round(css * Math.min(3, window.devicePixelRatio || 1) * 1.3));
    const vp = s.page.getViewport({ scale: px / s.vp.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    await s.page.render({ canvas, viewport: vp }).promise;
    const blob = await new Promise(ok => canvas.toBlob(ok, "image/jpeg", 0.92));
    const img = new Image();
    img.alt = "Page " + (sheets.indexOf(s) + 1);
    img.src = blob ? URL.createObjectURL(blob) : canvas.toDataURL("image/jpeg", 0.92);
    await img.decode().catch(() => {});
    s.box.appendChild(img);
    addLinks(s, await links);
    canvas.width = canvas.height = 0;
    s.page.cleanup();
  };
  await draw(sheets[0]);
  // the logo stays at least a moment, then makes way for the itinerary
  setTimeout(() => {
    document.body.classList.add("ready");
    save.hidden = false;
    setTimeout(() => splash.remove(), 700);
    // counted once the plan has been on the screen for 3 seconds in a row (a robot never gets this far)
    let wait = null;
    const watch = () => {
      clearTimeout(wait);
      if (document.visibilityState === "visible") wait = setTimeout(window.sbSeen, 3000);
    };
    document.addEventListener("visibilitychange", watch);
    watch();
  }, Math.max(0, 900 - (performance.now() - shownAt)));

  let queue = Promise.resolve(); // one page at a time, nearest first
  const io = new IntersectionObserver(seen => seen.forEach(e => {
    if (!e.isIntersecting) return;
    io.unobserve(e.target);
    const s = sheets.find(x => x.box === e.target);
    queue = queue.then(() => draw(s)).catch(err => console.error(err));
  }), { rootMargin: "200% 0px" });
  sheets.slice(1).forEach(s => io.observe(s.box));
} catch (e) { fail(e); }
})();
</script>
</body>
</html>`;
  return send(method, html, 200, [
    `img-src ${site} data: blob:`, `style-src 'nonce-${nonce}'`, `font-src ${lib} data: blob:`,
    `script-src 'nonce-${nonce}' ${lib} 'wasm-unsafe-eval'`, `worker-src ${lib} blob:`, `connect-src 'self' ${lib}`,
  ]);
}

const VIEWER_CSS = `
*,*::before,*::after{box-sizing:border-box}
[hidden]{display:none!important}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;background:#e9e6de;font:500 16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#113d48}
.splash{position:fixed;inset:0;z-index:2;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:26px;
  background:#f7f5f0;transition:opacity .6s ease}
.splash img{width:min(220px,58vw);height:auto;animation:rise .8s ease both}
.ready .splash{opacity:0;pointer-events:none}
.bar{width:min(150px,40vw);height:3px;border-radius:3px;background:rgba(17,61,72,.1);overflow:hidden;animation:rise .8s .25s ease both}
.bar i{display:block;width:0;height:100%;border-radius:3px;background:#f2c75c;transition:width .25s ease}
.plain{color:#1d75bb;font-weight:600}
.pages{max-width:920px;margin:0 auto;padding:6px 0 0;opacity:0;transition:opacity .6s ease}
.ready .pages,.ready .note{opacity:1}
.note{max-width:920px;margin:0 auto;padding:12px 76px 96px;text-align:center;font-size:12.5px;line-height:1.5;font-weight:400;color:#7d8a8c;
  opacity:0;transition:opacity .6s ease}
.note a{color:inherit}
.page{position:relative;width:100%;margin:0 0 6px;background:#fff}
.page img{display:block;width:100%;height:100%}
.lk{position:absolute;display:block;border-radius:3px;-webkit-tap-highlight-color:transparent;transition:background-color .15s ease}
.lk::after{content:"";position:absolute;inset:-3px -1px}
.lk:active,.lk:focus-visible{background:rgba(29,117,187,.2);outline:none}
@media (hover:hover){.lk:hover{background:rgba(29,117,187,.1)}}
.save{position:fixed;z-index:3;right:max(16px,env(safe-area-inset-right));bottom:max(18px,env(safe-area-inset-bottom));
  width:52px;height:52px;border-radius:50%;display:grid;place-items:center;background:rgba(255,255,255,.94);color:#113d48;
  box-shadow:0 4px 18px rgba(17,61,72,.22);animation:rise .5s ease both}
.save:active{transform:scale(.94)}
.save svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
@media (min-width:700px){
  .pages{padding:28px 28px 0}
  .note{padding:0 28px 100px}
  .page{margin-bottom:22px;box-shadow:0 2px 16px rgba(17,61,72,.12)}
}
@keyframes rise{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;

function gone(env, why, row) {
  const words = {
    off: ["This itinerary has been put away", "We switched this link off, usually because a newer version of the plan was sent. Ask us on WhatsApp and we’ll send you the latest one."],
    notyet: ["Your itinerary is nearly ready", "We’re still putting the finishing touches to your plan, and we’ll send it to you as soon as it’s ready. Ask us on WhatsApp if you have a question in the meantime."],
    notfound: ["We couldn’t find this itinerary", "The link may be cut short or mistyped. Check that you copied all of it, or ask us on WhatsApp and we’ll send it again."],
    error: ["Something went wrong on our side", "Please try again in a minute. If it still doesn’t open, ask us on WhatsApp and we’ll send you the PDF."],
  }[why];
  return goneBody(env, words[0], words[1], (why === "off" || why === "notyet") && row
    ? `Hello Sunbird, the link to my itinerary${row.client ? " (" + row.client + ")" : ""} isn’t working${why === "off" ? " any more" : " yet"}. Could you send me the latest one?`
    : "Hello Sunbird, I have a link to an itinerary that isn’t working. Could you help?");
}

// a plain page for a link that doesn't work (any more): a heading, a few words, and a WhatsApp button
export function goneBody(env, title, text, waText) {
  const site = siteUrl(env);
  const wa = waLink(whatsapp(env), waText);
  return {
    title: title + " · Sunbird Lanka Tours",
    desc: text,
    body: `
<header class="hero small">
  <a class="logo" href="${site}/"><img src="${site}/img/logo-white.svg" alt="Sunbird Lanka Tours" width="150" height="56"></a>
  <div class="hello"><h1>${esc(title)}</h1></div>
</header>
<main class="sheet">
  <p class="say">${esc(text)}</p>
  <a class="ask" href="${esc(wa)}" target="_blank" rel="noopener">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1.3-3.9A8 8 0 1 1 8 19z"/></svg>
    <span><b>Ask us on WhatsApp</b><small>Our team in Sri Lanka</small></span>
  </a>
  <p class="upd"><a href="${site}/">Visit sunbirdtours.lk</a></p>
</main>`,
  };
}

const CSS = `
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#f7f5f0;color:#4a6170;font:400 16px/1.55 Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
a{color:#1d75bb}
svg{width:22px;height:22px;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.hero{position:relative;min-height:62vh;min-height:62svh;display:flex;flex-direction:column;justify-content:space-between;padding:22px 22px 92px;color:#fff;
  background:#113d48 url("__PHOTO__") center 40%/cover no-repeat}
.hero::before{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(9,36,43,.55) 0%,rgba(9,36,43,.1) 34%,rgba(9,36,43,.5) 62%,rgba(9,36,43,.82) 100%)}
.hero>*{position:relative}
.hello{text-shadow:0 1px 18px rgba(9,36,43,.45)}
.hero.small{min-height:44vh;min-height:44svh}
.logo img{display:block;width:132px;height:auto}
.kicker{margin:0 0 10px;font:700 .74rem/1.3 Manrope,system-ui,sans-serif;letter-spacing:.22em;text-transform:uppercase;color:#f2c75c}
h1{margin:0;font:400 clamp(2.4rem,9vw,4.2rem)/1.02 "Instrument Serif",Georgia,serif;letter-spacing:-.01em;text-wrap:balance;max-width:14ch}
.sheet{position:relative;max-width:560px;margin:-64px auto 0;padding:22px;background:#fff;border-radius:18px 18px 0 0;
  box-shadow:0 -10px 40px rgba(9,36,43,.12)}
.upd{margin:12px 2px 20px;font-size:.88rem;color:#6f7a7c;text-align:center}
.ask{display:flex;align-items:center;gap:14px;padding:18px 20px;border-radius:14px;text-decoration:none;background:#113d48;color:#fff}
.ask:active{transform:translateY(1px)}
.ask b{display:block;font:800 1.08rem/1.25 Manrope,system-ui,sans-serif}
.ask small{display:block;font:500 .86rem/1.3 Inter,system-ui,sans-serif;opacity:.8}
.ask svg{color:#f2c75c;width:26px;height:26px}
.say{margin:4px 2px 20px;font-size:1.02rem}
.foot{max-width:560px;margin:0 auto;padding:30px 22px 40px;text-align:center;font-size:.84rem;color:#6f7a7c}
.foot img{display:inline-block;width:110px;height:auto;margin-bottom:8px}
.foot p{margin:0}
.foot a{color:inherit}
@media (min-width:700px){
  .hero{min-height:58vh;padding:30px 40px 110px;background-image:url("__WIDE__")}
  .hero.small{min-height:40vh}
  .logo img{width:160px}
  .sheet{margin-top:-80px;padding:28px;border-radius:18px;box-shadow:0 18px 50px rgba(9,36,43,.16)}
  .hello{max-width:560px;margin:0 auto;width:100%}
}
@media (prefers-reduced-motion:no-preference){.ask{transition:transform .15s}}
`;
