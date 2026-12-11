/* Sunbird admin panel.
   It works two ways, with the same screens:
   - on your computer (python admin.py): saves straight into the files and rebuilds the site;
   - on the live website (/admin/): saves through the inquiry box on Cloudflare (worker/ in the project)
     to GitHub, which rebuilds and publishes the site.
   Either way, everyone first signs in with their own email and password (checked by the inquiry box),
   and Inquiries and Team come from the inquiry box too.
   No libraries: everything is in this file. */
(function () {
  'use strict';

  const EDITABLE = ['content/', 'static/img/'];
  const IMG_RX = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
  const REGIONS = ['Cultural Triangle', 'Hill country', 'South & west coast', 'Wildlife parks', 'North & east'];
  // longest side of an uploaded photo, by folder
  const MAX_SIDE = { site: 2400, about: 2400, people: 600, logos: 600 };
  const DEFAULT_SIDE = 1800;
  // photos the design itself uses (not listed in any text file), so they can't be deleted
  const PROTECTED = ['static/img/logo.png', 'static/img/logo-white.png', 'static/img/logo.svg', 'static/img/logo-white.svg', 'static/img/emblem.svg'];
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const siteBase = location.pathname.replace(/\/admin(\/.*)?$/, '');

  // ====================================================================== small helpers
  const PROPS = new Set(['value', 'checked', 'disabled', 'selected', 'textContent', 'hidden', 'multiple', 'placeholder',
    'rows', 'type', 'accept', 'src', 'href', 'alt', 'title', 'name', 'min', 'max', 'step', 'spellcheck', 'htmlFor',
    'readOnly', 'tabIndex', 'loading', 'target', 'rel', 'id', 'autocomplete']);

  function h(sel, attrs, ...kids) {
    const m = /^([a-z0-9]*)(.*)$/i.exec(sel);
    const el = document.createElement(m[1] || 'div');
    (m[2].match(/[.#][\w-]+/g) || []).forEach(p => (p[0] === '.' ? el.classList.add(p.slice(1)) : (el.id = p.slice(1))));
    if (attrs != null && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
      kids.unshift(attrs);
      attrs = null;
    }
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (PROPS.has(k)) el[k] = v;
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
    return el;
  }

  const debounce = (fn, ms) => {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  };
  const slugify = s => (s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70);
  const basename = p => p.split('/').pop();
  const stem = p => basename(p).replace(/\.[^.]+$/, '');
  const humanize = k => (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, ' ');
  const kb = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const isQuoted = v => { v = v.trim(); return v.length >= 2 && v[0] === v[v.length - 1] && (v[0] === '"' || v[0] === "'"); };
  const unq = v => (isQuoted(v) ? v.trim().slice(1, -1) : v.trim());
  const sitePath = p => '/' + p.replace(/^static\//, ''); // static/img/a.jpg -> /img/a.jpg
  const oneLine = v => String(v == null ? '' : v).replace(/\s*\n\s*/g, ' ').trim();
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));

  function bytesToB64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function b64ToBytes(b64) {
    const s = atob(b64.replace(/\s/g, ''));
    const a = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
    return a;
  }

  // images written in the text files:  ![alt](/img/a.jpg "caption")
  const IMG_MD = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g;
  const onlyImages = s => s.trim() !== '' && s.replace(IMG_MD, '').trim() === '';
  const parseImgs = s => [...s.matchAll(IMG_MD)].map(m => ({ alt: m[1], src: m[2], title: m[3] || '' }));
  const cleanCap = s => oneLine(s).replace(/"/g, '”').replace(/[[\]]/g, '');
  const imgMd = p => `![${cleanCap(p.alt)}](${p.src}${p.title ? ` "${cleanCap(p.title)}"` : ''})`;
  const isBullet = l => /^\s*[-*]\s+\S/.test(l) && !/^\s*\*\*/.test(l);
  const bulletText = l => l.replace(/^\s*[-*]\s+/, '');

  // ====================================================================== state
  const S = {
    be: null,             // where files are read from and saved to (Local or GitHub)
    files: [],            // every editable file: {path, size, sha}
    byPath: new Map(),
    texts: new Map(),     // path -> {sha, text}
    ready: null,          // promise: all text files loaded
    editor: null,         // the open editor: {isDirty, save, discard}
    recent: new Set(),    // photos uploaded in this visit (shown first)
    cfg: {},              // admin/config.json (written by build.py)
  };

  function setFiles(files) {
    S.files = files;
    S.byPath = new Map(files.map(f => [f.path, f]));
  }

  async function getText(path) {
    const f = S.byPath.get(path);
    if (!f) throw new Error('This file does not exist any more: ' + path);
    const c = S.texts.get(path);
    if (c && c.sha === f.sha) return c.text;
    const raw = await S.be.readText(f);
    const text = raw.replace(/\r\n/g, '\n');
    // remember Windows line endings, so saving changes only the lines that changed
    S.texts.set(path, { sha: f.sha, text, crlf: raw.indexOf('\r\n') >= 0 });
    return text;
  }

  function preloadTexts() {
    const want = S.files.filter(f => f.path.startsWith('content/') && /\.(md|txt)$/.test(f.path));
    let i = 0;
    const worker = async () => {
      while (i < want.length) {
        const f = want[i++];
        try { await getText(f.path); } catch (e) { console.warn(e); }
      }
    };
    return Promise.all(Array.from({ length: 8 }, worker));
  }

  const textOf = path => (S.texts.get(path) || {}).text || '';
  const filesIn = dir => S.files.filter(f => f.path.startsWith(dir) && f.path.slice(dir.length).indexOf('/') < 0);
  const images = () => S.files.filter(f => f.path.startsWith('static/img/') && IMG_RX.test(f.path));

  function imgUrl(src) {
    if (!src) return '';
    if (/^(https?:|data:|blob:)/.test(src)) return src;
    const f = S.byPath.get('static' + src);
    return f ? S.be.imageUrl(f) : S.be.siteUrl(src);
  }
  function imgEl(src, cls) {
    const el = h('img' + (cls || ''), { src: imgUrl(src), alt: '', loading: 'lazy', draggable: 'false' });
    el.addEventListener('error', () => el.classList.add('broken'), { once: true });
    return el;
  }

  // ====================================================================== saving: on this computer
  const Local = {
    mode: 'local',
    async tree() {
      const r = await fetch('/api/tree', { cache: 'no-store' });
      if (!r.ok) throw new Error('The admin server did not answer. Is python admin.py still running?');
      return (await r.json()).files;
    },
    async readText(f) {
      const r = await fetch('/api/file?path=' + encodeURIComponent(f.path), { cache: 'no-store' });
      if (!r.ok) throw new Error('Could not open ' + f.path);
      return r.text();
    },
    imageUrl: f => '/api/file?path=' + encodeURIComponent(f.path) + '&v=' + encodeURIComponent(f.sha),
    siteUrl: u => u,
    async commit(changes, message) {
      const files = changes.map(c => (c.delete ? { path: c.path, delete: true }
        : c.bytes ? { path: c.path, base64: bytesToB64(c.bytes) } : { path: c.path, text: c.text }));
      const r = await fetch('/api/save', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files, message }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'Saving failed.');
      return { files: data.files, build: data.build };
    },
  };

  // ====================================================================== saving: to GitHub
  class Conflict extends Error {}

  function makeGitHub(cfg) {
    const store = (() => { try { return localStorage; } catch (e) { return null; } })();
    const session = (() => { try { return sessionStorage; } catch (e) { return null; } })();
    const KEY = 'sbAdminToken';
    const gh = {
      mode: 'github',
      repo: cfg.repo,
      branch: cfg.branch || 'main',
      token: (session && session.getItem(KEY)) || (store && store.getItem(KEY)) || '',
      fresh: new Map(), // photos uploaded but not published yet: path -> blob URL
      setToken(t, remember) {
        gh.token = t;
        try {
          (remember ? store : session).setItem(KEY, t);
          (remember ? session : store).removeItem(KEY);
        } catch (e) { /* private window: keep it in memory only */ }
      },
      signOut() {
        gh.token = '';
        try { store.removeItem(KEY); session.removeItem(KEY); } catch (e) { /* nothing stored */ }
      },
      async api(path, opts = {}) {
        const r = await fetch('https://api.github.com/repos/' + gh.repo + path, {
          method: opts.method || 'GET',
          headers: Object.assign({
            Authorization: 'Bearer ' + gh.token,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
          }, opts.body ? { 'Content-Type': 'application/json' } : {}),
          body: opts.body ? JSON.stringify(opts.body) : undefined,
          cache: 'no-store',
        });
        const data = r.status === 204 ? {} : await r.json().catch(() => ({}));
        if (!r.ok) {
          const e = new Error(r.status === 401 ? 'GitHub did not accept the key. Sign in again.'
            : r.status === 403 || r.status === 404 ? 'The key is not allowed to change ' + gh.repo + '. Check its permissions.'
              : data.message || 'GitHub answered with an error (' + r.status + ').');
          e.status = r.status;
          throw e;
        }
        return data;
      },
      async head() {
        const ref = await gh.api('/git/ref/heads/' + gh.branch);
        const commit = await gh.api('/git/commits/' + ref.object.sha);
        return { commit: ref.object.sha, tree: commit.tree.sha };
      },
      async fullTree(treeSha) {
        const t = await gh.api('/git/trees/' + treeSha + '?recursive=1');
        return t.tree.filter(e => e.type === 'blob');
      },
      async tree() {
        const hd = await gh.head();
        return (await gh.fullTree(hd.tree)).filter(e => EDITABLE.some(p => e.path.startsWith(p)))
          .map(e => ({ path: e.path, size: e.size, sha: e.sha }));
      },
      async readText(f) {
        const b = await gh.api('/git/blobs/' + f.sha);
        return dec.decode(b64ToBytes(b.content));
      },
      imageUrl: f => gh.fresh.get(f.path) || siteBase + sitePath(f.path),
      siteUrl: u => (u.startsWith('/') ? siteBase + u : u),
      async commit(changes, message, expected, attempt = 0) {
        const hd = await gh.head();
        const now = new Map((await gh.fullTree(hd.tree)).map(e => [e.path, e.sha]));
        for (const p of Object.keys(expected || {})) {
          if (expected[p] && now.get(p) !== expected[p]) throw new Conflict(p);
        }
        const entries = [];
        for (const c of changes) {
          if (c.delete) {
            if (now.has(c.path)) entries.push({ path: c.path, mode: '100644', type: 'blob', sha: null });
            continue;
          }
          const bytes = c.bytes || enc.encode(c.text);
          const blob = await gh.api('/git/blobs', { method: 'POST', body: { content: bytesToB64(bytes), encoding: 'base64' } });
          entries.push({ path: c.path, mode: '100644', type: 'blob', sha: blob.sha });
        }
        const tree = await gh.api('/git/trees', { method: 'POST', body: { base_tree: hd.tree, tree: entries } });
        const commit = await gh.api('/git/commits', { method: 'POST', body: { message, tree: tree.sha, parents: [hd.commit] } });
        try {
          await gh.api('/git/refs/heads/' + gh.branch, { method: 'PATCH', body: { sha: commit.sha } });
        } catch (e) {
          // someone saved at the same moment: try once more on top of their change
          if (e.status === 422 && attempt < 1) return gh.commit(changes, message, expected, attempt + 1);
          throw e;
        }
        changes.forEach(c => { if (c.blobUrl) gh.fresh.set(c.path, c.blobUrl); });
        watchPublish(commit.sha);
        return { files: await gh.tree() };
      },
      async runStatus(sha) {
        const r = await gh.api('/actions/runs?head_sha=' + sha + '&per_page=5');
        const run = (r.workflow_runs || [])[0];
        return run ? { found: true, status: run.status, conclusion: run.conclusion, url: run.html_url } : { found: false };
      },
    };
    return gh;
  }

  // ====================================================================== saving: through Cloudflare
  // On the live website the panel reads and saves the website's files through the inquiry box
  // (worker/ in the project), which keeps the GitHub key. So the team only ever signs in with their
  // own email and password, and nobody needs a GitHub key.
  function makeCloud(cfg) {
    const cl = {
      mode: 'cloud',
      repo: cfg.repo || '',
      fresh: new Map(), // photos uploaded but not published yet: path -> blob URL
      async tree() { return (await inqApi('GET', '/api/site/files')).files; },
      async readText(f) { return dec.decode(b64ToBytes((await inqApi('GET', '/api/site/file', '?sha=' + f.sha)).content)); },
      imageUrl: f => cl.fresh.get(f.path) || siteBase + sitePath(f.path),
      siteUrl: u => (u.startsWith('/') ? siteBase + u : u),
      async commit(changes, message, expected) {
        const list = [];
        for (const c of changes) {
          if (c.delete) { list.push({ path: c.path, delete: true }); continue; }
          const up = await inqApi('POST', '/api/site/upload', '', { content: bytesToB64(c.bytes || enc.encode(c.text)), encoding: 'base64' });
          list.push({ path: c.path, sha: up.sha });
        }
        let d;
        try {
          d = await inqApi('POST', '/api/site/save', '', { changes: list, message, expected: expected || {} });
        } catch (e) {
          if (e.status === 409 && e.conflict) throw new Conflict(e.conflict);
          throw e;
        }
        changes.forEach(c => { if (c.blobUrl) cl.fresh.set(c.path, c.blobUrl); });
        watchPublish(d.commit);
        return { files: await cl.tree() };
      },
      runStatus: sha => inqApi('GET', '/api/site/status', '?sha=' + sha),
    };
    return cl;
  }

  // "Publishing…" -> "Live" in the top bar, from GitHub's build of the site
  let publishTimer = null;
  function watchPublish(sha) {
    clearInterval(publishTimer);
    setStatus('busy', 'Publishing…');
    const started = Date.now();
    publishTimer = setInterval(async () => {
      if (Date.now() - started > 6 * 60 * 1000) { clearInterval(publishTimer); setStatus('', 'Saved'); return; }
      try {
        const run = await S.be.runStatus(sha);
        if (run.unknown) throw new Error('unknown');
        if (!run.found) return;
        if (run.status !== 'completed') { setStatus('busy', 'Publishing…'); return; }
        clearInterval(publishTimer);
        if (run.conclusion === 'success') setStatus('ok', 'Live on the site');
        else setStatus('bad', 'The site did not update', run.url);
      } catch (e) {
        // the key may not be allowed to read Actions: just say it was saved
        clearInterval(publishTimer);
        setStatus('ok', 'Saved · live in about a minute');
      }
    }, 6000);
  }

  // ====================================================================== committing
  async function commit(changes, message, expected) {
    const crlf = new Set(changes.filter(c => c.text != null && (S.texts.get(c.path) || {}).crlf).map(c => c.path));
    const out = changes.map(c => (crlf.has(c.path) ? Object.assign({}, c, { text: c.text.replace(/\r?\n/g, '\r\n') }) : c));
    let r;
    try {
      r = await S.be.commit(out, message, expected);
    } catch (e) {
      if (e instanceof Conflict) {
        throw new Error('Someone else changed ' + basename(e.message) + ' since you opened it. Copy your text somewhere safe, reload the page and try again.');
      }
      throw e;
    }
    setFiles(r.files);
    for (const c of changes) {
      if (c.delete) { S.texts.delete(c.path); continue; }
      if (c.bytes) S.recent.add(c.path);
      const f = S.byPath.get(c.path);
      if (c.text != null && f) S.texts.set(c.path, { sha: f.sha, text: c.text, crlf: crlf.has(c.path) });
    }
    if (r.build) {
      if (r.build.ok) setStatus('ok', 'Saved · site rebuilt');
      else showBuildError(r.build.log);
    }
    return r;
  }

  // ====================================================================== front matter (the part between --- lines)
  function parseDoc(text) {
    text = text.replace(/\r\n/g, '\n');
    const doc = { entries: [], body: text, sep: '\n\n', hasFm: false };
    if (!text.startsWith('---\n')) return doc;
    const end = text.indexOf('\n---', 4);
    if (end < 0) return doc;
    doc.hasFm = true;
    const head = text.slice(4, end);
    const rest = text.slice(end + 4);
    doc.sep = rest.match(/^\n*/)[0];
    doc.body = rest.slice(doc.sep.length);
    let help = [];
    let cur = null;
    for (const line of head.split('\n')) {
      const t = line.trim();
      const li = /^\s+-\s+(.*)$/.exec(line);
      if (li && cur) {
        cur.items.push(unq(li[1]));
        if (cur.listQuoted == null) cur.listQuoted = isQuoted(li[1]);
        cur.raw.push(line);
        cur.isList = true;
        continue;
      }
      if (!t || t.startsWith('#')) {
        doc.entries.push({ raw: line });
        if (t) help.push(t.replace(/^#+\s?/, '')); else help = [];
        cur = null;
        continue;
      }
      const i = line.indexOf(':');
      if (i > 0) {
        const rawVal = line.slice(i + 1);
        cur = { key: line.slice(0, i).trim(), value: unq(rawVal), quoted: isQuoted(rawVal), items: [], raw: [line], help: help.join(' '), isList: false };
        help = [];
        doc.entries.push(cur);
        continue;
      }
      doc.entries.push({ raw: line });
      cur = null;
    }
    doc.entries.forEach(e => { if (e.key) e.origVal = JSON.stringify(e.isList ? e.items : e.value); });
    return doc;
  }

  const fmEntry = (doc, k) => doc.entries.find(e => e.key === k);
  const fmGet = (doc, k) => { const e = fmEntry(doc, k); return e ? (e.isList ? e.items : e.value) : undefined; };

  function fmSet(doc, k, v) {
    let e = fmEntry(doc, k);
    if (!e) {
      e = { key: k, value: '', items: [], raw: [], help: '', isList: false, isNew: true, quoted: true };
      doc.entries.push(e);
      doc.hasFm = true;
    }
    if (Array.isArray(v)) { e.isList = true; e.items = v.slice(); } else { e.isList = false; e.value = v; }
    e.dirty = true;
  }

  function fmtVal(v, quoted) {
    if (typeof v === 'number') return String(v);
    v = oneLine(v);
    if (/^-?\d+$/.test(v) && !quoted) return v;
    if (quoted || v === '' || isQuoted(v)) return '"' + v + '"';
    return v;
  }

  function fmLines(e) {
    if (!e.key) return [e.raw];
    if (!e.dirty || (!e.isNew && JSON.stringify(e.isList ? e.items : e.value) === e.origVal)) return e.raw;
    if (e.isList) {
      const items = e.items.map(oneLine).filter(Boolean);
      if (!items.length) return [e.key + ':'];
      const q = e.listQuoted != null ? e.listQuoted : items.some(x => /[:#|"]/.test(x));
      return [e.key + ':', ...items.map(x => '  - ' + (q ? '"' + x + '"' : x))];
    }
    return [e.key + ': ' + fmtVal(e.value, e.quoted)];
  }

  function serializeDoc(doc, body) {
    if (!doc.hasFm) return body;
    const lines = [];
    for (const e of doc.entries) {
      if (e.isNew && (e.isList ? !e.items.some(x => oneLine(x)) : oneLine(e.value) === '')) continue;
      lines.push(...fmLines(e));
    }
    return '---\n' + lines.join('\n') + '\n---' + (doc.sep || '\n\n') + body;
  }

  // ====================================================================== what each kind of page has
  const COLS = {
    tours: {
      dir: 'content/tours/', title: 'Tours', one: 'tour', body: 'tour', folder: 'tours',
      label: m => m.title, sub: m => [m.duration, m.tagline].filter(Boolean).join(' · '),
      url: (m, slug) => m.url || '/' + slug + '/', canAdd: true, drafts: true,
      intro: 'Multi-day tours and day tours. The file name becomes the web address. A green dot is live on the website; a red dot is not live yet: see it with the eye, and publish it from its page.',
      fields: [
        ['title', 'Tour name', 'text'],
        ['tagline', 'Tagline', 'text', 'One short line under the name.'],
        ['duration', 'Length', 'text', 'For example “10 days” or “1 day”. Used to sort tours by length.'],
        ['shortest_days', 'Shortest it can be (days)', 'number', 'The fewest days the team could do this tour in. Leave empty if it only works at its set length. The Planner’s gaps use it.'],
        ['longest_days', 'Longest it can be (days)', 'number', 'The most days it could stretch to. Leave empty if it only works at its set length.'],
        ['category', 'Type', 'select', '', [['bespoke', 'Multi-day tour'], ['wildlife', 'Day tour']]],
        ['themes', 'Categories', 'themes', 'Tap to add or remove. The first one is the main category: it sets the breadcrumb.'],
        ['best_months', 'Best months', 'text', 'For example “Dec-Apr”. Shown as “Best …” on the tour.'],
        ['mixed_months', 'Mixed months', 'text', 'Months that can go either way, for example “Jul-Sep, Nov”. Other months count as off-season.'],
        ['image', 'Main photo', 'photo', 'The photo on tour cards, and at the top of the tour when there is no top photo.'],
        ['hero_image', 'Top photo (wide)', 'photo', 'The full-screen photo at the top of the tour page. Use a wide photo, 2000px or more across. Leave empty to use the main photo.'],
        ['summary', 'Short summary', 'textarea', 'Shown on tour cards and in Google results. Two sentences is plenty.'],
        ['order', 'Position in lists', 'number', 'Lower numbers come first.'],
      ],
      template: (title, slug) => `---\ntitle: "${title}"\ntagline: ""\ncategory: "bespoke"\nthemes:\n  - culture-heritage\n# weather: the months this tour is at its best, and the mixed ones (other months count as off-season)\nbest_months: "Dec-Apr"\nmixed_months: ""\nduration: "7 days"\nimage: ""\nsummary: ""\norder: 50\n# a new tour stays off the website until you press Publish on its page\ndraft: true\n---\n\nA few sentences that welcome guests to this tour.\n\n## Itinerary\n\n### Day 1 · Negombo · Arrival\n\n- Arrive at Bandaranaike International Airport (CMB)\n- Transfer to your hotel\n\n## Journey highlights\n\n- The first highlight\n\n## FAQ\n\n### Can the tour be customized?\n\nYes. Every tour is private and tailor-made.\n`,
    },
    destinations: {
      dir: 'content/destinations/', title: 'Destinations', one: 'destination', body: 'place', folder: 'places',
      // a file with "in: <a place's file name>" is a sight inside that place (build.py build_sights), with its page
      // under the place's: /destinations/ella/nine-arches-bridge/
      label: m => m.name, sub: m => [isThemeDoc(m) ? 'Theme page' : m.in ? 'Sight in ' + placeName(m.in) : m.region, m.tagline].filter(Boolean).join(' · '),
      url: (m, slug) => '/destinations/' + (m.in ? String(m.in).trim().toLowerCase() + '/' : '') + slug + '/', canAdd: true, drafts: true,
      intro: 'One page per place, at /destinations/<name>/. A sight inside a place (a waterfall, a viewpoint) has “Inside” set and its page at /destinations/<place>/<name>/. A theme page (Waterfalls, Ramayana places) gathers places from all over the island: each place is a “### Name” heading in its text.',
      // the fields only a sight uses sit together under "Sight page", open on a sight's page (detailsCard)
      sightFields: ['in', 'other_names', 'time', 'effort', 'train_ride', 'theme'],
      fields: [
        ['name', 'Place name', 'text'],
        ['in', 'Inside', 'text', 'For a sight inside one of the destinations: that destination’s file name, for example “ella”. Leave it empty for a destination.'],
        ['other_names', 'Other names', 'text', 'Other ways people write it, with commas: “Rawana Falls, Ravana Ella”. Tours that use any of them show on its page.'],
        ['time', 'Time needed', 'text', 'For example “1–2 hours”. Shown at the top of the sight’s page.'],
        ['effort', 'How hard', 'text', 'For example “Easy walk” or “Steep climb, 45 minutes”.'],
        ['train_ride', 'Train window', 'select', 'Shows the moving window onto the train to Ella, with a button to the full ride. For sights near the hill country line.', [['', 'No'], ['yes', 'Yes']]],
        ['theme', 'Theme page', 'select', 'A page of places from all over the island on one theme. Under its opening text, each place is a “### Name” heading with a photo, a few sentences and lines like “**Near:** Ella”, “**Height:** 25 m” and “**Map:** 6.84, 81.05”.', [['', 'No'], ['yes', 'Yes']]],
        ['tagline', 'Tagline', 'text'],
        ['image', 'Main photo', 'photo', 'Destination photos are tall portraits.'],
        ['region', 'Region', 'select', 'Groups the places on the Destinations page.', REGIONS.map(r => [r, r])],
        ['district', 'District', 'text', 'Sets the weather shown for this place, for example “Badulla”.'],
        ['map', 'Map pin', 'text', 'Latitude, longitude. For example “6.8667, 81.0466” (right-click the place in Google Maps to copy it).'],
        ['order', 'Position in lists', 'number'],
      ],
      template: (title) => `---\nname: "${title}"\ntagline: ""\nimage: ""\norder: 50\nregion: "Hill country"\ndistrict: ""\nmap: ""\n# a new destination stays off the website until you press Publish on its page\ndraft: true\n---\n\nA few sentences about ${title}.\n\n**Hidden gems**\n\n- A hidden gem\n\n**Best time to visit:** \n`,
    },
    categories: {
      dir: 'content/categories/', title: 'Tour categories', one: 'category', body: 'text', folder: 'tours',
      label: m => m.name, sub: m => m.tagline, url: (m, slug) => '/tours/' + slug + '/',
      intro: 'The 7 kinds of trip. A tour joins a category by listing it under its categories.',
      fields: [
        ['name', 'Name', 'text'], ['title', 'Page title', 'text'], ['word', 'Word on the home wheel', 'text'],
        ['tagline', 'Tagline', 'text'], ['image', 'Photo', 'photo'], ['focus', 'Photo focus', 'text'],
        ['description', 'Description for Google', 'textarea'], ['order', 'Position in lists', 'number'],
      ],
    },
    pages: {
      dir: 'content/pages/', title: 'Pages', one: 'page', body: 'text', folder: 'site',
      label: m => m.title, sub: m => m.url, url: m => m.url, drafts: true,
      intro: 'Home, About us, Contact and the other pages. A red dot is a page that is not live yet. Lines like {{testimonials}} insert ready-made blocks: leave them as they are.',
      fields: [], advanced: ['url', 'layout'],
    },
    posts: {
      dir: 'content/posts/', title: 'Blog posts', one: 'post', body: 'text', folder: 'blog',
      label: m => m.title, sub: m => [m.date, m.category].filter(Boolean).join(' · '), url: m => m.url,
      canAdd: true, sortDate: true,
      intro: 'Travel stories, newest first.',
      fields: [
        ['title', 'Title', 'text'], ['date', 'Date', 'date'], ['category', 'Topic', 'text'],
        ['image', 'Photo', 'photo'], ['summary', 'Summary', 'textarea'],
      ],
      advanced: ['url'],
      template: (title, slug, date) => `---\ntitle: "${title}"\ndate: "${date}"\nurl: "/${date.replace(/-/g, '/')}/${slug}/"\ncategory: ""\nimage: ""\nsummary: ""\n---\n\nStart writing here.\n`,
    },
    // the business profile for travel agents: one file, changed at #/profile (business_profile.py makes the page at
    // /profile/ and its PDF). Its fields sit in one card for each of its pages ("groups", detailsCard).
    profile: {
      dir: 'content/profile/', title: 'Business profile', one: 'business profile', body: 'none', folder: 'about', home: '#/profile',
      label: () => 'Business profile', sub: () => 'What we send to travel agents: six pages about Sunbird, as a link and as a PDF.', url: () => '/profile/',
      top: () => profileSend(),
      groups: [
        ['Page 1 · Cover', '', [
          ['cover_title', 'Big title', 'text', 'A | starts a new line.'],
          ['cover_text', 'Line under it', 'text'],
          ['cover_photo', 'Photo', 'photo'],
          ['numbers', 'Numbers under the photo', 'list', 'Each one: number | words. {tripadvisor_rating} and {tripadvisor_reviews} come from Settings.'],
        ]],
        ['Page 2 · Who we are', 'A box left empty is left out of the profile. The address and phone numbers come from Settings.', [
          ['who_title', 'Title', 'text'],
          ['who_text', 'Opening words', 'textarea'],
          ['licence_no', 'SLTDA licence number', 'text', 'Agents check this first.'],
          ['company_no', 'Company registration number', 'text', 'For example “PV 12345”.'],
          ['awards', 'Awards', 'text', 'Their names and years.'],
          ['team', 'Our team', 'text', 'For example “8 in the office, 12 driver-guides and 10 vehicles”.'],
          ['worked_with', 'Agents and companies we’ve worked with', 'text'],
          ['who_photo', 'Photo', 'photo'],
          ['rohana_note', 'About Rohana', 'textarea'],
          ['rohana_quote', 'Rohana’s own words', 'textarea'],
        ]],
        ['Page 3 · What we do', '', [
          ['do_title', 'Title', 'text'],
          ['do_photo', 'Photo', 'photo'],
          ['services', 'Services', 'list', 'Each one: name | a sentence. Six fit the page.'],
          ['vehicles', 'Vehicles', 'list', 'Each one: name | how many guests. Three fit the page.'],
          ['hotels', 'Hotels', 'list', 'Each one: photo | name | place. Four fit the page.'],
        ]],
        ['Page 4 · Where we go', 'The map, and the good months of each area, come from the website.', [
          ['where_title', 'Title', 'text'],
          ['where_text', 'Opening words', 'textarea'],
          ['tours', 'Tours to start from', 'tours', 'Seven fit the page.'],
        ]],
        ['Page 5 · Why trust us', '', [
          ['trust_title', 'Title', 'text'],
          ['trust_photo', 'Slide show: first photo', 'photo', 'The PDF has this one.'],
          ['trust_photo_2', 'Slide show: second photo', 'photo', 'Empty: left out.'],
          ['trust_photo_3', 'Slide show: third photo', 'photo', 'Empty: left out.'],
          ['quotes', 'Guests’ words', 'list', 'Each one: a few words | the guest’s name as in Guest reviews, which is where their words come from. Four fit the page.'],
          ['care_title', 'Title at the bottom', 'text'],
          ['care', 'How we travel', 'list', 'Each one: name | a sentence. Three fit the page.'],
        ]],
        ['Page 6 · How to work with us', 'The people and their numbers come from Representatives and Settings.', [
          ['work_title', 'Title', 'text'],
          ['steps', 'Steps', 'list', 'Each one: name | a sentence. Three fit the page.'],
          ['ask_title', 'Title of the list', 'text'],
          ['ask', 'What to send us for a quote', 'list'],
          ['work_photo', 'Photo', 'photo'],
        ]],
      ],
      get fields() { return this.groups.flatMap(g => g[2]); },
    },
  };

  const LISTS = {
    reviews: {
      path: 'content/testimonials.txt', title: 'Guest reviews', one: 'review',
      intro: 'Shown on the home and About pages and on every tour page, newest trip first. Use a few of the guest’s own sentences: cut with …, fix spelling only, never change their words. No photo? Their first letter is shown.',
      cols: [['name', 'Name', 'text'], ['review', 'Review', 'textarea'], ['photo', 'Photo', 'photo', 'people'],
        ['from', 'From (country)', 'text'], ['travelled', 'Travelled (like Oct 2026)', 'text'],
        ['who', 'Travelled with', 'select', [['family', 'Family'], ['couple', 'Couple'], ['friends', 'Friends'], ['solo', 'On their own']]],
        ['stars', 'Stars', 'select', [['5', '5'], ['4', '4'], ['3', '3'], ['2', '2'], ['1', '1']]],
        ['link', 'Link to the review on Tripadvisor', 'text'],
        ['tours', 'Trip was close to (optional)', 'tours', 'Pick the tours this guest’s trip was like. Their words come first on those tour pages.']],
    },
    partners: {
      path: 'content/partners.txt', title: 'Partner logos', one: 'logo',
      intro: 'Logos shown under the reviews.',
      cols: [['name', 'Name', 'text'], ['logo', 'Logo', 'photo', 'logos'], ['link', 'Link (optional)', 'text']],
    },
    vehicles: {
      path: 'content/vehicles.txt', title: 'Vehicles', one: 'vehicle',
      intro: 'Vehicles on the transport page.',
      cols: [['name', 'Name', 'text'], ['model', 'Model', 'text'], ['seats', 'Seats', 'text'], ['driving', 'Driving', 'text'], ['price', 'Price (optional)', 'text']],
    },
  };

  const RAW_FILES = [
    ['content/menu.txt', 'Menu', 'The menu at the top of every page.'],
    ['content/redirects.txt', 'Old addresses', 'Old web addresses and the new pages they lead to.'],
    ['content/data/photo-credits.txt', 'Photo credits', 'Where downloaded photos came from.'],
  ];

  function docMeta(path) {
    const d = parseDoc(textOf(path));
    const m = {};
    d.entries.forEach(e => { if (e.key) m[e.key] = e.isList ? e.items : e.value; });
    return m;
  }
  const categories = () => filesIn('content/categories/').filter(f => f.path.endsWith('.md'))
    .map(f => ({ slug: stem(f.path), ...docMeta(f.path) }))
    .sort((a, b) => (+a.order || 99) - (+b.order || 99));
  const tourList = () => filesIn('content/tours/').filter(f => f.path.endsWith('.md'))
    .map(f => ({ slug: stem(f.path), ...docMeta(f.path) }))
    .sort((a, b) => ((+a.order || 999) - (+b.order || 999)) || String(a.title || a.slug).localeCompare(String(b.title || b.slug)));
  // the destinations (not the sights inside them, which have "in: <place>")
  const isThemeDoc = m => ['yes', 'true', '1'].includes(String(m.theme || '').trim().toLowerCase());
  const placeDocs = () => filesIn('content/destinations/').filter(f => f.path.endsWith('.md'))
    .map(f => ({ slug: stem(f.path), m: docMeta(f.path) })).filter(d => !String(d.m.in || '').trim() && !isThemeDoc(d.m));
  const placeNames = () => placeDocs().map(d => d.m.name).filter(Boolean).sort();
  // a destination's name from its file name ("ella" -> "Ella"), for a sight's line in the list
  const placeName = slug => { const d = placeDocs().find(x => x.slug === String(slug).trim().toLowerCase()); return d && d.m.name || slug; };
  // the places for a day's place box: the name as itineraries write it ("Yala", not "Yala National Park"), and its region
  const placeList = () => placeDocs().map(({ m }) => ({ name: String(m.name || '').replace(/\s+National Park$/, ''), region: m.region || '' }))
    .filter(p => p.name).sort((a, b) => a.name.localeCompare(b.name));

  // A day's place: type, and pick from our destinations (names that start with what you typed come first). A day
  // that travels is "Kandy → Ella": typing -> makes the arrow, and the list then offers the next place. (The
  // browser's own suggestion list couldn't: it only matches the whole box, and anywhere in a name.)
  let pickN = 0;
  function placeInput(value, onChange, placeholder) {
    const id = 'pk' + (++pickN);
    const inp = h('input', { type: 'text', value: value || '', placeholder: placeholder || '', autocomplete: 'off', spellcheck: false,
      role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': id + '-l' });
    const box = h('div.pick-list', { id: id + '-l', role: 'listbox', hidden: true });
    let items = [], at = -1;
    const parts = () => inp.value.split(/\s*→\s*/);
    const typed = () => parts()[parts().length - 1].trim();
    const close = () => { box.hidden = true; inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant'); at = -1; };
    const light = () => {
      box.querySelectorAll('.pick-o').forEach((o, k) => { o.classList.toggle('on', k === at); o.setAttribute('aria-selected', k === at ? 'true' : 'false'); });
      const o = at >= 0 ? document.getElementById(id + '-' + at) : null;
      if (o) { inp.setAttribute('aria-activedescendant', o.id); o.scrollIntoView({ block: 'nearest' }); } else inp.removeAttribute('aria-activedescendant');
    };
    const mark = (name, q) => {
      const i = q ? name.toLowerCase().indexOf(q.toLowerCase()) : -1;
      return i < 0 ? name : [name.slice(0, i), h('b', name.slice(i, i + q.length)), name.slice(i + q.length)];
    };
    const choose = k => {
      const ps = parts();
      ps[ps.length - 1] = items[k].name;
      inp.value = ps.join(' → ');
      onChange(inp.value);
      close();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    };
    const open = () => {
      const q = typed().toLowerCase();
      const all = placeList();
      // names that start with it, then a word in the name that does (Nuwara Eliya for "E"); the middle of a word
      // only from 3 letters on
      const starts = all.filter(p => p.name.toLowerCase().startsWith(q));
      const word = all.filter(p => !starts.includes(p) && p.name.toLowerCase().split(/[\s’'-]+/).some(w => w.startsWith(q)));
      items = starts.concat(word, q.length < 3 ? [] : all.filter(p => !starts.includes(p) && !word.includes(p) && p.name.toLowerCase().includes(q)));
      if (items.length === 1 && items[0].name.toLowerCase() === q) items = [];   // already written in full
      if (!items.length) { close(); return; }
      at = q ? 0 : -1;
      box.replaceChildren(...items.map((p, k) => h('div.pick-o', { id: id + '-' + k, role: 'option', 'aria-selected': 'false',
        onmousedown: e => { e.preventDefault(); choose(k); } }, h('span', mark(p.name, q)), h('small', p.region))),
        ...(parts().length > 1 ? [] : [h('p.pick-tip', 'Travelling on the same day? Type ', h('kbd', '->'), ' for the next place.')]));
      box.hidden = false;
      inp.setAttribute('aria-expanded', 'true');
      box.scrollTop = 0;
      light();
    };
    inp.addEventListener('input', () => {
      if (/->/.test(inp.value)) inp.value = inp.value.replace(/\s*->\s*/g, ' → ');   // -> becomes the arrow
      onChange(inp.value);
      open();
    });
    inp.addEventListener('focus', open);
    inp.addEventListener('blur', () => setTimeout(close, 150));
    inp.addEventListener('keydown', e => {
      if (box.hidden) { if (e.key === 'ArrowDown') { e.preventDefault(); open(); } return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); at = Math.min(items.length - 1, at + 1); light(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, at - 1); light(); }
      else if ((e.key === 'Enter' || e.key === 'Tab') && at >= 0 && typed()) { if (e.key === 'Enter') e.preventDefault(); choose(at); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    });
    return h('div.pick', inp, box);
  }

  // ====================================================================== page shell
  const app = document.getElementById('app');
  let main, statusEl, saveBar, saveBarText;

  const NAV = [
    ['#/', 'Home', 'home'],
    ['#/dashboard', 'Dashboard', 'chart'],
    ['#/inquiries', 'Inquiries', 'mail'],
    ['#/trips', 'Client trips', 'link'],
    ['#/profile', 'Business profile', 'page'],
    ['#/team', 'Team', 'user'],
    ['#/photos', 'Photos', 'photo'],
    null,
    ['#/planner', 'Planner', 'plan'],
    null,
    ['#/c/tours', 'Tours', 'map'],
    ['#/c/destinations', 'Destinations', 'pin'],
    ['#/c/categories', 'Tour categories', 'grid'],
    ['#/c/pages', 'Pages', 'page'],
    ['#/c/posts', 'Blog posts', 'pen'],
    null,
    ['#/list/reviews', 'Guest reviews', 'quote'],
    ['#/list/partners', 'Partner logos', 'star'],
    ['#/list/vehicles', 'Vehicles', 'car'],
    null,
    ['#/settings', 'Settings', 'gear'],
    ['#/files', 'Menu & addresses', 'list'],
  ];
  const ICONS = {
    home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
    photo: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm0 11l5-5 4 4 3-3 4 4M15.5 9.5h.01',
    map: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2zm0 0v14m6-12v14',
    pin: 'M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21zm0-9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
    grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
    page: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7',
    pen: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
    quote: 'M7 17c-2 0-3-1.5-3-3.5C4 10 6 7.5 9 6l1 1.5C8.3 8.6 7.6 9.8 7.5 11H10v6zm9 0c-2 0-3-1.5-3-3.5 0-3.5 2-6 5-7.5l1 1.5c-1.7 1.1-2.4 2.3-2.5 3.5H19v6z',
    star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
    car: 'M5 16h14M6 16l1.5-5.5A2 2 0 0 1 9.4 9h5.2a2 2 0 0 1 1.9 1.5L18 16v3h-2v-1.5H8V19H6zM8 13.5h.01M16 13.5h.01',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.5 7.5 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.5 7.5 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z',
    list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
    plan: 'M9 4h6v3H9zM9 5.5H6V21h12V5.5h-3M9 13.5l2 2 4-4',
    mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
    chart: 'M4 20h16M7 20v-7M12 20V6M17 20v-10',
    link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
    chat: 'M4 20l1.3-3.9A8 8 0 1 1 8 19z',
    user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20a7 7 0 0 1 14 0',
    ext: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
    up: 'M12 19V5M5 12l7-7 7 7', down: 'M12 5v14M5 12l7 7 7-7', x: 'M6 6l12 12M18 6L6 18',
    plus: 'M12 5v14M5 12h14', upload: 'M12 16V4M7 9l5-5 5 5M4 20h16', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm9 2l-4-4',
    left: 'M15 6l-6 6 6 6', right: 'M9 6l6 6-6 6', copy: 'M9 9h10v10H9zM5 15V5h10',
    eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.5 9h17M3.5 15h17M12 3c2.4 2.5 3.6 5.5 3.6 9s-1.2 6.5-3.6 9c-2.4-2.5-3.6-5.5-3.6-9S9.6 5.5 12 3z',
    heart: 'M12 20.5s-7.5-4.6-7.5-10.3A4.2 4.2 0 0 1 12 7.6a4.2 4.2 0 0 1 7.5 2.6c0 5.7-7.5 10.3-7.5 10.3z',
    phone: 'M8 2.5h8A1.5 1.5 0 0 1 17.5 4v16a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 20V4A1.5 1.5 0 0 1 8 2.5zM10.5 18.5h3',
  };
  // live or not: a tour or page with "draft: true" is not on the website (build.py is_draft). On the live site only
  // its hidden preview is there, at /preview/<its address>; on this computer the draft is at its own address.
  const isDraft = m => /^(true|yes|1)$/i.test(String((m && m.draft) || '').trim());
  const previewUrl = (url, draft) => S.be.siteUrl(draft && S.be.mode !== 'local' ? '/preview' + url : url);
  const icon = (name, cls) => {
    const ns = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('class', 'ic' + (cls ? ' ' + cls : ''));
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', ICONS[name] || '');
    s.append(p);
    return s;
  };
  const iconBtn = (name, label, fn, disabled) => h('button.icon-btn', { type: 'button', title: label, 'aria-label': label, disabled: !!disabled, onclick: fn }, icon(name));

  function shell() {
    const nav = h('nav.side-nav', NAV.map(n => (n ? h('a.nav-link', { href: n[0], dataset: null, 'data-route': n[0] }, icon(n[2]), h('span', n[1])) : h('hr'))));
    statusEl = h('div.status');
    const siteLink = h('a.top-link', { href: S.be.siteUrl('/'), target: '_blank', rel: 'noopener' }, 'View site', icon('ext'));
    const modeChip = S.be.mode === 'local'
      ? h('span.mode-chip', { title: 'Changes are saved into the files on this computer and the site is rebuilt at once.' }, h('i'), 'On this computer')
      : h('span.mode-chip.online', { title: 'Changes are saved to the website and published about a minute later.' }, h('i'), 'Online · ' + S.be.repo);
    const me = inqAuth.user ? (inqAuth.user.name || inqAuth.user.email) : '';
    const who = me ? h('span.top-who', { title: inqAuth.user.email }, me) : null;
    const signOut = inqAuth.token || S.be.mode === 'github' ? h('button.top-link.plain', { type: 'button', onclick: signOutAll }, 'Sign out') : null;
    saveBarText = h('span.sb-text', 'You have unsaved changes');
    saveBar = h('div.save-bar', { hidden: true },
      h('div.sb-inner', saveBarText,
        h('button.btn.ghost', { type: 'button', onclick: () => S.editor && S.editor.discard() }, 'Discard'),
        h('button.btn.gold', { type: 'button', onclick: () => S.editor && S.editor.save() }, 'Save changes')));
    main = h('main.main');
    app.replaceChildren(
      h('header.topbar',
        h('a.brand', { href: '#/' }, h('img', { src: imgUrl('/img/logo-white.png'), alt: '' }), h('span', 'Admin')),
        modeChip, h('div.spacer'), statusEl, siteLink, who, signOut),
      h('div.layout', h('aside.side', nav), main),
      saveBar,
      h('div.toasts'));
  }

  function setStatus(kind, text, link) {
    if (!statusEl) return;
    statusEl.className = 'status ' + (kind || '');
    statusEl.replaceChildren(h('i'), link ? h('a', { href: link, target: '_blank', rel: 'noopener' }, text) : h('span', text));
  }

  function toast(text, opts = {}) {
    if (opts.bad) S.lastBad = String(text); // (sbAdmin says why something wasn't saved)
    const box = document.querySelector('.toasts');
    const el = h('div.toast' + (opts.bad ? '.bad' : ''), h('span', text));
    if (opts.link) el.append(h('a', { href: opts.link[1], target: opts.link[2] ? '_blank' : null }, opts.link[0]));
    box.append(el);
    requestAnimationFrame(() => el.classList.add('in'));
    const close = () => { el.classList.remove('in'); setTimeout(() => el.remove(), 300); };
    if (!opts.sticky) setTimeout(close, opts.bad ? 8000 : 4000);
    return { el, close, set(t) { el.firstChild.textContent = t; } };
  }

  function showBuildError(log) {
    dialog({
      title: 'The site could not be rebuilt',
      body: [h('p', 'Your change was saved, but the website builder stopped with this message. Undo the last change or ask for help with it.'),
        h('pre.log', log || '(no message)')],
      actions: [['OK', true]],
    });
  }

  // ====================================================================== dialogs
  function dialog({ title, body, actions, wide, onOpen }) {
    return new Promise(resolve => {
      const close = v => { wrap.classList.remove('in'); setTimeout(() => wrap.remove(), 200); document.removeEventListener('keydown', esc); resolve(v); };
      const esc = e => { if (e.key === 'Escape') close(null); };
      const foot = actions ? h('div.dlg-foot', actions.map(([label, val, cls]) => h('button.btn' + (cls ? '.' + cls : val ? '.gold' : '.ghost'), { type: 'button', onclick: () => close(typeof val === 'function' ? val() : val) }, label))) : null;
      const box = h('div.dlg' + (wide ? '.wide' : ''), { role: 'dialog', 'aria-modal': 'true' },
        h('div.dlg-head', h('h2', title), iconBtn('x', 'Close', () => close(null))),
        h('div.dlg-body', body), foot);
      const wrap = h('div.dlg-wrap', { onmousedown: e => { if (e.target === wrap) close(null); } }, box);
      document.body.append(wrap);
      document.addEventListener('keydown', esc);
      requestAnimationFrame(() => wrap.classList.add('in'));
      if (onOpen) onOpen(box, close);
    });
  }

  const confirmBox = (title, text, ok, danger) => dialog({
    title, body: h('p', text), actions: [['Cancel', false], [ok, true, danger ? 'danger' : 'gold']],
  });

  async function askText(title, label, value, hint) {
    const inp = h('input', { type: 'text', value: value || '' });
    let res = null;
    await dialog({
      title,
      body: [h('label.field', h('span.f-label', label), inp, hint ? h('span.f-help', hint) : null)],
      actions: [['Cancel', false], ['OK', () => { res = inp.value.trim(); return true; }]],
      onOpen: (box, close) => {
        inp.focus();
        inp.select();
        inp.addEventListener('keydown', e => { if (e.key === 'Enter') { res = inp.value.trim(); close(true); } });
      },
    });
    return res;
  }

  // ====================================================================== form controls
  function autoGrow(el) {
    if (!el.isConnected) return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 2 + 'px';
  }
  const growAll = root => requestAnimationFrame(() => root.querySelectorAll('textarea.grow').forEach(autoGrow));
  // text wraps differently once the web fonts arrive or the window changes size
  window.addEventListener('resize', debounce(() => growAll(document), 120));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => growAll(document));

  function textInput(value, onChange, opts = {}) {
    const el = opts.multiline
      ? h('textarea.grow', { value: value == null ? '' : value, rows: opts.rows || 2, placeholder: opts.placeholder || '' })
      : h('input', { type: opts.type || 'text', value: value == null ? '' : value, placeholder: opts.placeholder || '' });
    if (opts.list) el.setAttribute('list', opts.list);
    el.addEventListener('input', () => { if (opts.multiline) autoGrow(el); onChange(el.value); });
    return el;
  }

  function selectInput(options, value, onChange) {
    const opts = options.slice();
    if (value && !opts.some(o => o[0] === value)) opts.push([value, value]);
    const el = h('select', opts.map(o => h('option', { value: o[0], selected: o[0] === value }, o[1])));
    if (!value) el.prepend(h('option', { value: '', selected: true }, 'Choose…'));
    el.addEventListener('change', () => onChange(el.value));
    return el;
  }

  function field(label, help, control, wide) {
    return h('div.field' + (wide ? '.wide' : ''), h('span.f-label', label), control, help ? h('span.f-help', help) : null);
  }

  function folderOf(src) {
    const m = /^\/img\/([^/]+)\//.exec(src || '');
    return m ? m[1] : '';
  }

  function photoField(value, onChange, opts = {}) {
    const wrap = h('div.photo-field' + (opts.tall ? '.tall' : ''));
    const pick = () => openPicker({ folder: opts.folder || folderOf(value) || 'tours' }, p => { value = p; onChange(p); draw(); });
    const draw = () => {
      wrap.replaceChildren(
        h('button.pf-thumb', { type: 'button', onclick: pick, title: 'Choose a photo' }, value ? imgEl(value) : h('span.pf-empty', icon('plus'), 'Add photo')),
        h('div.pf-side',
          value ? h('code.pf-path', value) : h('span.muted', 'No photo yet'),
          h('div.pf-actions',
            h('button.btn.sm', { type: 'button', onclick: pick }, value ? 'Change photo' : 'Choose photo'),
            value && !opts.required ? h('button.btn.sm.ghost', { type: 'button', onclick: () => { value = ''; onChange(''); draw(); } }, 'Remove') : null)));
    };
    draw();
    return wrap;
  }

  function listField(items, onChange, opts = {}) {
    items = items.slice();
    const box = h('div.list-field');
    const emit = () => onChange(items.slice());
    const move = (i, d) => { const j = i + d; [items[i], items[j]] = [items[j], items[i]]; emit(); draw(); };
    const draw = () => {
      box.replaceChildren(
        ...items.map((it, i) => h('div.lf-row',
          h('span.lf-no', i + 1),
          textInput(it, v => { items[i] = v; emit(); }, { multiline: true, rows: 1, placeholder: opts.placeholder }),
          h('div.row-tools',
            iconBtn('up', 'Move up', () => move(i, -1), i === 0),
            iconBtn('down', 'Move down', () => move(i, 1), i === items.length - 1),
            iconBtn('x', 'Remove', () => { items.splice(i, 1); emit(); draw(); })))),
        h('button.btn.sm.add', {
          type: 'button',
          onclick: () => { items.push(''); emit(); draw(); const all = box.querySelectorAll('textarea'); if (all.length) all[all.length - 1].focus(); },
        }, icon('plus'), opts.addLabel || 'Add'));
      growAll(box);
    };
    draw();
    return box;
  }

  function themesField(value, onChange) {
    const sel = (Array.isArray(value) ? value : value ? [value] : []).slice();
    const cats = categories();
    const box = h('div.chips');
    const draw = () => box.replaceChildren(
      ...cats.map(c => {
        const i = sel.indexOf(c.slug);
        return h('button.chip' + (i >= 0 ? '.on' : ''), {
          type: 'button',
          onclick: () => { if (i >= 0) sel.splice(i, 1); else sel.push(c.slug); onChange(sel.slice()); draw(); },
        }, i >= 0 ? h('b', i + 1) : null, c.name || c.slug, i === 0 ? h('em', 'main') : null);
      }),
      ...sel.filter(s => !cats.some(c => c.slug === s)).map(s => h('span.chip.on.unknown', { title: 'No category file has this name' }, s)));
    draw();
    return box;
  }

  // the tours a guest's trip was close to (reviews list, "tours" column, kept as "family-tour, udawalawe-jeep-safari"):
  // the chosen ones as chips (tap to take one off) and a menu to add another
  function toursField(value, onChange) {
    const sel = String(value || '').split(',').map(s => s.trim()).filter(Boolean);
    const tours = tourList();
    const known = s => tours.find(t => t.slug === s);
    const box = h('div.chips');
    const draw = () => {
      const add = h('select', [h('option', { value: '' }, sel.length ? 'Add another tour…' : 'Choose a tour…')]
        .concat(tours.filter(t => !sel.includes(t.slug)).map(t => h('option', { value: t.slug }, t.title || t.slug))));
      add.addEventListener('change', () => { if (add.value) { sel.push(add.value); onChange(sel.join(', ')); draw(); } });
      box.replaceChildren(...sel.map(s => h('button.chip.on' + (known(s) ? '' : '.unknown'), {
        type: 'button', title: known(s) ? 'Take this tour off' : 'No tour file has this name',
        onclick: () => { sel.splice(sel.indexOf(s), 1); onChange(sel.join(', ')); draw(); },
      }, known(s) ? known(s).title || s : s, ' ×')), add);
    };
    draw();
    return box;
  }

  // a text box for the site's own simple text format, with buttons for photos and styles
  function mdEditor(text, onChange, opts = {}) {
    const ta = h('textarea.md.grow', { value: text, rows: opts.rows || 5, spellcheck: true, placeholder: opts.placeholder || '' });
    const strip = h('div.md-photos');
    const fire = () => { autoGrow(ta); onChange(ta.value); drawStrip(); };
    ta.addEventListener('input', fire);
    const insert = (snippet, block) => {
      const s = ta.selectionStart; const e = ta.selectionEnd; const v = ta.value;
      let before = v.slice(0, s); const after = v.slice(e);
      if (block) {
        if (before.trim() && !before.endsWith('\n\n')) before = before.replace(/\n?$/, '\n\n');
        if (after.trim()) snippet += after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
      }
      ta.value = before + snippet + after;
      const pos = (before + snippet).length;
      ta.focus();
      ta.setSelectionRange(pos, pos);
      fire();
    };
    const wrapSel = (l, r, ph) => {
      const s = ta.selectionStart; const e = ta.selectionEnd; const v = ta.value;
      const sel = v.slice(s, e) || ph;
      ta.value = v.slice(0, s) + l + sel + r + v.slice(e);
      ta.focus();
      ta.setSelectionRange(s + l.length, s + l.length + sel.length);
      fire();
    };
    const tool = (label, fn, ic) => h('button.md-tool', { type: 'button', onclick: fn }, ic ? icon(ic) : null, label);
    const tools = h('div.md-tools',
      tool('Photo', () => openPicker({ folder: opts.folder || 'tours', multi: true }, ps => insert([].concat(ps).map(p => `![](${p})`).join(' '), true)), 'photo'),
      tool('Bold', () => wrapSel('**', '**', 'bold words')),
      tool('Italic', () => wrapSel('*', '*', 'italic words')),
      opts.noHeadings ? null : tool('Heading', () => insert('### A heading', true)),
      tool('Link', async () => {
        const url = await askText('Add a link', 'Link to', '', 'A page of this site such as /contact-us/, or a full address starting with https://');
        if (url) wrapSel('[', `](${url})`, 'link words');
      }),
      tool('Button', async () => {
        const url = await askText('Add a button', 'The button opens', '/contact-us/#plan');
        if (url) insert(`[Button words](${url}){.btn}`, true);
      }),
      h('span.md-hint', 'Several photos on one line become a row.'));
    const drawStrip = () => {
      const seen = new Set();
      const pics = parseImgs(ta.value).filter(p => !seen.has(p.src) && seen.add(p.src));
      strip.replaceChildren(...pics.map(p => h('div.md-pic',
        h('button', { type: 'button', title: 'Change this photo', onclick: () => openPicker({ folder: folderOf(p.src) || opts.folder }, np => { ta.value = ta.value.split('](' + p.src).join('](' + np); fire(); }) }, imgEl(p.src)),
        iconBtn('x', 'Take this photo out of the text', () => {
          const rx = new RegExp('!\\[[^\\]]*\\]\\(' + p.src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:\\s+"[^"]*")?\\)[ \\t]?', 'g');
          ta.value = ta.value.replace(rx, '').replace(/\n{3,}/g, '\n\n');
          fire();
        }))));
      strip.hidden = !pics.length;
    };
    drawStrip();
    return h('div.md-editor', tools, ta, strip);
  }

  // ====================================================================== photos: library, picker, upload
  function folders() {
    const counts = new Map();
    images().forEach(f => {
      const parts = f.path.split('/');
      const k = parts.length > 3 ? parts[2] : '';
      counts.set(k, (counts.get(k) || 0) + 1);
    });
    const order = ['tours', 'places', 'site', 'about', 'blog', 'people', 'logos'];
    return [...counts.entries()].sort((a, b) => {
      const ia = order.indexOf(a[0]); const ib = order.indexOf(b[0]);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a[0].localeCompare(b[0]);
    });
  }
  const FOLDER_NAMES = { tours: 'Tours', places: 'Destinations', site: 'Site & home', about: 'About us', blog: 'Blog', people: 'Guests', logos: 'Logos', '': 'Main folder' };
  const folderName = k => FOLDER_NAMES[k] != null ? FOLDER_NAMES[k] : humanize(k);
  const folderDir = k => 'static/img/' + (k ? k + '/' : '');

  function photoBrowser({ folder, onPick, multi, noUpload }) {
    let cur = folders().some(f => f[0] === folder) ? folder : 'tours';
    let q = '';
    const picked = [];
    const tabs = h('div.folder-tabs');
    const grid = h('div.photo-grid');
    const search = h('input.search', { type: 'search', placeholder: 'Search photos by name' });
    search.addEventListener('input', debounce(() => { q = search.value.trim().toLowerCase(); drawGrid(); }, 120));
    const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    fileInput.addEventListener('change', async () => {
      const paths = await uploadFlow(fileInput.files, cur);
      fileInput.value = '';
      if (paths && paths.length) {
        drawTabs();
        drawGrid();
        if (onPick && !multi && paths.length === 1) onPick(paths[0]);
      }
    });
    const doneBtn = multi ? h('button.btn.gold', { type: 'button', disabled: true, onclick: () => onPick(picked.slice()) }, 'Add photos') : null;
    const drawTabs = () => tabs.replaceChildren(...folders().map(([k, n]) => h('button.ftab' + (k === cur ? '.on' : ''), {
      type: 'button', onclick: () => { cur = k; drawTabs(); drawGrid(); },
    }, folderName(k), h('small', n))));
    const drawGrid = () => {
      let list = images().filter(f => (q ? f.path.toLowerCase().includes(q) : f.path.startsWith(folderDir(cur)) && f.path.slice(folderDir(cur).length).indexOf('/') < 0));
      list.sort((a, b) => (S.recent.has(b.path) - S.recent.has(a.path)) || a.path.localeCompare(b.path));
      grid.replaceChildren(
        ...(noUpload ? [] : [h('button.tile.upload-tile', { type: 'button', onclick: () => fileInput.click() }, icon('upload'), h('b', 'Upload photos'), h('small', 'to ' + folderName(cur)))]),
        ...list.map(f => {
          const src = sitePath(f.path);
          const tile = h('button.tile' + (S.recent.has(f.path) ? '.new' : '') + (picked.includes(src) ? '.picked' : ''), {
            type: 'button', title: basename(f.path),
            onclick: () => {
              if (multi) {
                const i = picked.indexOf(src);
                if (i >= 0) picked.splice(i, 1); else picked.push(src);
                tile.classList.toggle('picked', i < 0);
                doneBtn.disabled = !picked.length;
                doneBtn.textContent = picked.length ? 'Add ' + plural(picked.length, 'photo') : 'Add photos';
              } else if (onPick) onPick(src);
              else photoDetail(f, () => { drawTabs(); drawGrid(); });
            },
          }, imgEl(src), h('span.tile-name', stem(f.path)));
          return tile;
        }));
      if (!list.length && q) grid.append(h('p.muted.empty', 'No photo matches “' + q + '”.'));
    };
    // drop photos straight onto the grid
    grid.addEventListener('dragover', e => { e.preventDefault(); grid.classList.add('drop'); });
    grid.addEventListener('dragleave', () => grid.classList.remove('drop'));
    grid.addEventListener('drop', async e => {
      e.preventDefault();
      grid.classList.remove('drop');
      if (e.dataTransfer.files.length) {
        if (noUpload) { toast('Here you can only choose the website’s photos. Upload the guests’ photos on the card itself.', { bad: true }); return; }
        const paths = await uploadFlow(e.dataTransfer.files, cur);
        if (paths && paths.length) { drawTabs(); drawGrid(); }
      }
    });
    drawTabs();
    drawGrid();
    return h('div.browser', h('div.browser-bar', tabs, h('div.browser-tools', search, doneBtn)), grid, fileInput);
  }

  function openPicker(opts, cb) {
    let closeFn;
    const browser = photoBrowser({ folder: opts.folder, multi: opts.multi, noUpload: opts.noUpload, onPick: p => { closeFn(); cb(p); } });
    dialog({ title: opts.multi ? 'Choose photos' : 'Choose a photo', body: browser, wide: true, onOpen: (box, close) => { closeFn = () => close(true); } });
  }

  function loadImg(file) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error(file.name + ' could not be read as a photo.'));
      img.src = URL.createObjectURL(file);
    });
  }

  // shrink a photo in the browser before it is uploaded, so the site stays fast
  async function prepareImage(file, folder, forceExt) {
    const ext = ((file.name.match(/\.([^.]+)$/) || [])[1] || '').toLowerCase();
    if (/svg|gif/.test(file.type) || ext === 'svg' || ext === 'gif') {
      const bytes = new Uint8Array(await file.arrayBuffer());
      return { blob: file, bytes, ext: ext === 'svg' ? 'svg' : 'gif', before: file.size, after: file.size };
    }
    let src;
    try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { src = await loadImg(file); }
    const sw = src.width || src.naturalWidth; const sh = src.height || src.naturalHeight;
    const max = MAX_SIDE[folder] || DEFAULT_SIDE;
    const k = Math.min(1, max / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * k)); const hh = Math.max(1, Math.round(sh * k));
    const outExt = forceExt || (file.type === 'image/png' && (folder === 'logos' || folder === '') ? 'png' : file.type === 'image/webp' && forceExt === 'webp' ? 'webp' : 'jpg');
    const type = outExt === 'png' ? 'image/png' : outExt === 'webp' ? 'image/webp' : 'image/jpeg';
    const c = document.createElement('canvas');
    c.width = w;
    c.height = hh;
    const ctx = c.getContext('2d');
    if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, hh); }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, w, hh);
    let blob = await new Promise(r => c.toBlob(r, type, 0.84));
    if (!blob) throw new Error(file.name + ' could not be converted.');
    if (k === 1 && blob.size >= file.size && file.type === type) blob = file; // already small: keep the original
    return { blob, bytes: new Uint8Array(await blob.arrayBuffer()), ext: outExt === 'jpg' && ext === 'jpeg' && blob === file ? 'jpeg' : outExt, w, h: hh, before: file.size, after: blob.size };
  }

  // ask for good file names, then shrink and upload the photos; returns their /img/… paths
  async function uploadFlow(fileList, folder) {
    const files = [...fileList].filter(f => /^image\//.test(f.type) || IMG_RX.test(f.name));
    if (!files.length) { toast('Those files are not photos.', { bad: true }); return []; }
    const rows = files.map(f => ({ file: f, name: slugify(stem(f.name)) || 'photo', url: URL.createObjectURL(f) }));
    const max = MAX_SIDE[folder] || DEFAULT_SIDE;
    const ok = await dialog({
      title: 'Upload ' + plural(files.length, 'photo') + ' to ' + folderName(folder),
      body: [
        h('p.muted', 'Give each photo a short name that says what it shows, for example “kandy-temple-of-the-tooth”. Good names help Google. Large photos are shrunk to ' + max + ' px on the longest side.'),
        h('div.up-list', rows.map(r => h('div.up-row', h('img', { src: r.url, alt: '' }),
          h('div.up-info', h('input', { type: 'text', value: r.name, oninput: e => { r.name = e.target.value; } }), h('small.muted', kb(r.file.size)))))),
      ],
      actions: [['Cancel', false], ['Upload', true]],
    });
    rows.forEach(r => URL.revokeObjectURL(r.url));
    if (!ok) return [];
    const t = toast('Getting ' + plural(files.length, 'photo') + ' ready…', { sticky: true });
    try {
      const taken = new Set(S.files.map(f => f.path));
      const changes = [];
      let before = 0; let after = 0;
      for (const r of rows) {
        const out = await prepareImage(r.file, folder);
        const base = slugify(r.name) || 'photo';
        let path; let n = 1;
        do { path = folderDir(folder) + base + (n > 1 ? '-' + n : '') + '.' + out.ext; n++; } while (taken.has(path));
        taken.add(path);
        before += out.before;
        after += out.after;
        changes.push({ path, bytes: out.bytes, blobUrl: URL.createObjectURL(out.blob) });
      }
      t.set('Uploading ' + plural(changes.length, 'photo') + '…');
      await commit(changes, 'Add ' + plural(changes.length, 'photo') + ' to ' + folderName(folder));
      t.close();
      toast(plural(changes.length, 'photo') + ' added' + (after < before * 0.9 ? ' · shrunk from ' + kb(before) + ' to ' + kb(after) : ''));
      return changes.map(c => sitePath(c.path));
    } catch (e) {
      t.close();
      toast(e.message, { bad: true });
      return [];
    }
  }

  function whereUsed(src) {
    const hits = [];
    for (const [path, t] of S.texts) {
      if (path.startsWith('content/') && t.text.indexOf(src) >= 0) hits.push(path);
    }
    return hits.sort();
  }

  function editorLink(path) {
    for (const k of Object.keys(COLS)) {
      if (path.startsWith(COLS[k].dir) && path.endsWith('.md')) {
        const m = docMeta(path);
        return ['#/c/' + k + '/' + encodeURIComponent(stem(path)), COLS[k].label(m) || stem(path), COLS[k].one];
      }
    }
    for (const k of Object.keys(LISTS)) if (LISTS[k].path === path) return ['#/list/' + k, LISTS[k].title, 'list'];
    if (path === 'content/settings.txt') return ['#/settings', 'Settings', 'settings'];
    return ['#/files/' + encodeURIComponent(path), basename(path), 'file'];
  }

  async function photoDetail(f, refresh) {
    await S.ready;
    const src = sitePath(f.path);
    const used = whereUsed(src);
    const prot = PROTECTED.includes(f.path);
    const img = imgEl(src, '.pd-img');
    const dims = h('span');
    img.addEventListener('load', () => { dims.textContent = img.naturalWidth + ' × ' + img.naturalHeight + ' px'; });
    const replaceInput = h('input', { type: 'file', accept: 'image/*', hidden: true });
    let closeFn;
    replaceInput.addEventListener('change', async () => {
      const file = replaceInput.files[0];
      if (!file) return;
      const ext = (f.path.match(/\.([^.]+)$/) || [])[1].toLowerCase();
      replaceInput.value = '';
      if ((ext === 'svg' || ext === 'gif') && !file.name.toLowerCase().endsWith('.' + ext)) {
        toast('This photo is a .' + ext + ' file, so choose another .' + ext + ' file to replace it.', { bad: true });
        return;
      }
      const t = toast('Replacing the photo…', { sticky: true });
      try {
        const out = await prepareImage(file, folderOf(src), ext === 'jpeg' ? 'jpg' : ext);
        await commit([{ path: f.path, bytes: out.bytes, blobUrl: URL.createObjectURL(out.blob) }], 'Replace photo ' + basename(f.path));
        t.close();
        toast('Photo replaced. Every page that uses it now shows the new one.');
        closeFn();
        refresh();
      } catch (e) { t.close(); toast(e.message, { bad: true }); }
    });
    const del = async () => {
      if (!await confirmBox('Delete this photo?', basename(f.path) + ' will be removed from the website.', 'Delete photo', true)) return;
      try {
        await commit([{ path: f.path, delete: true }], 'Delete photo ' + basename(f.path));
        toast('Photo deleted');
        closeFn();
        refresh();
      } catch (e) { toast(e.message, { bad: true }); }
    };
    const copy = () => { navigator.clipboard && navigator.clipboard.writeText(src).then(() => toast('Copied ' + src)); };
    dialog({
      title: stem(f.path), wide: true,
      body: h('div.pd',
        h('div.pd-pic', img),
        h('div.pd-info',
          h('p.kicker', folderName(folderOf(src))),
          h('div.pd-facts', h('span', kb(f.size)), dims),
          h('div.pd-path', h('code', src), iconBtn('copy', 'Copy the photo address', copy)),
          h('h3', used.length ? 'Used on' : 'Not used on any page yet'),
          used.length ? h('ul.pd-used', used.map(p => { const l = editorLink(p); return h('li', h('a', { href: l[0], onclick: () => closeFn() }, l[1]), h('small', ' · ' + l[2])); })) : null,
          h('div.pd-actions',
            h('button.btn', { type: 'button', onclick: () => replaceInput.click() }, 'Replace with another photo'),
            prot ? h('p.muted', 'The website design uses this photo, so it can be replaced but not deleted.')
              : used.length ? h('p.muted', 'To delete it, first take it out of the pages above.')
                : h('button.btn.danger-text', { type: 'button', onclick: del }, 'Delete photo')),
          h('p.muted.small', 'Replacing keeps the same address, so every page that uses it shows the new photo.'),
          replaceInput)),
      onOpen: (box, close) => { closeFn = () => close(true); },
    });
  }

  // ====================================================================== page sections (tours)
  function splitSections(body) {
    const intro = []; const secs = []; let cur = null;
    for (const l of body.split('\n')) {
      if (/^## /.test(l)) { cur = { heading: l.slice(3).trim(), lines: [] }; secs.push(cur); } else (cur ? cur.lines : intro).push(l);
    }
    return { intro, secs };
  }
  const withBlankEnd = lines => { while (lines.length && !lines[lines.length - 1].trim()) lines.pop(); lines.push(''); return lines; };
  const textLines = t => (t.trim() ? withBlankEnd(t.replace(/\s+$/, '').split('\n')) : ['']);

  function parseDays(lines) {
    const lead = []; const days = []; let cur = null;
    for (const l of lines) {
      if (/^### /.test(l)) { cur = { heading: l.slice(4).trim(), lines: [] }; days.push(cur); } else (cur ? cur.lines : lead).push(l);
    }
    days.forEach(d => {
      // "Day 4 · Kandy → Ella · Title", "Days 2–3 · Place · Title" or "Day 8 · Title" (the place is optional)
      const parts = d.heading.split(/\s+·\s+/);
      if (/^days?\s*\d/i.test(parts[0])) {
        const rest = parts.slice(1);
        d.label = parts[0];
        d.place = rest.length >= 2 ? rest[0] : '';
        d.title = rest.length >= 2 ? rest.slice(1).join(' · ') : (rest[0] || '');
      } else {
        d.label = ''; d.place = ''; d.title = d.heading;
      }
      d.bullets = []; d.photos = []; d.before = []; d.after = [];
      d.lines.forEach(l => {
        const s = l.trim();
        if (!s) return;
        if (isBullet(l)) d.bullets.push(bulletText(s));
        else if (onlyImages(s)) d.photos.push(...parseImgs(s));
        else (d.bullets.length || d.photos.length ? d.after : d.before).push(s);
      });
    });
    return { lead, days };
  }
  function daysLines(m) {
    const out = m.lead.slice();
    if (!out.length || out[out.length - 1].trim()) out.push('');
    m.days.forEach(d => {
      const head = [oneLine(d.label), oneLine(d.place), oneLine(d.title)].filter(Boolean).join(' · ');
      out.push('### ' + head, '');
      d.before.forEach(l => out.push(l, ''));
      const bl = d.bullets.map(oneLine).filter(Boolean);
      bl.forEach(b => out.push('- ' + b));
      if (d.photos.length) out.push(d.photos.map(imgMd).join(' '));
      if (bl.length || d.photos.length) out.push('');
      d.after.forEach(l => out.push(l, ''));
    });
    return out;
  }

  function parseFaq(lines) {
    const lead = []; const qs = []; let cur = null;
    for (const l of lines) {
      if (/^### /.test(l)) { cur = { q: l.slice(4).trim(), a: [] }; qs.push(cur); } else (cur ? cur.a : lead).push(l);
    }
    qs.forEach(x => { x.a = x.a.join('\n').trim(); });
    return { lead, qs };
  }
  function faqLines(m) {
    const out = m.lead.slice();
    if (!out.length || out[out.length - 1].trim()) out.push('');
    m.qs.filter(x => oneLine(x.q)).forEach(x => {
      out.push('### ' + oneLine(x.q), '');
      if (x.a.trim()) out.push(...x.a.trim().split('\n'), '');
    });
    return out;
  }

  function makeSection(s, changed) {
    const sec = { heading: s.heading, orig: s.lines, changed: false };
    const nonEmpty = s.lines.filter(l => l.trim());
    if (/^itinerary$/i.test(s.heading)) { sec.kind = 'days'; sec.m = parseDays(s.lines); }
    else if (/^faq$/i.test(s.heading)) { sec.kind = 'faq'; sec.m = parseFaq(s.lines); }
    else if (nonEmpty.length && nonEmpty.every(isBullet)) { sec.kind = 'list'; sec.items = nonEmpty.map(l => bulletText(l.trim())); }
    else { sec.kind = 'text'; sec.text = s.lines.join('\n').replace(/^\n+/, '').replace(/\s+$/, ''); }
    sec.touch = () => { sec.changed = true; changed(); };
    sec.lines = () => {
      if (!sec.changed) return sec.orig;
      if (sec.kind === 'days') return daysLines(sec.m);
      if (sec.kind === 'faq') return faqLines(sec.m);
      if (sec.kind === 'list') return ['', ...sec.items.map(oneLine).filter(Boolean).map(x => '- ' + x), ''];
      return ['', ...textLines(sec.text)];
    };
    return sec;
  }

  function tourBody(body, changed) {
    const sp = splitSections(body);
    const intro = { text: sp.intro.join('\n'), orig: sp.intro, changed: false };
    const secs = sp.secs.map(s => makeSection(s, changed));
    return {
      value() {
        const lines = intro.changed ? (intro.text.trim() ? textLines(intro.text) : []) : intro.orig.slice();
        secs.forEach(s => lines.push('## ' + oneLine(s.heading), ...s.lines()));
        return lines.join('\n');
      },
      view(col) {
        const out = [card('Opening text', 'The first paragraphs under the tour name.',
          mdEditor(intro.text.replace(/^\n+/, '').replace(/\s+$/, ''), v => { intro.text = v; intro.changed = true; changed(); }, { folder: col.folder }))];
        secs.forEach(s => out.push(sectionCard(s, col)));
        return out;
      },
    };
  }

  function card(title, help, ...kids) {
    return h('section.card', h('div.card-head', typeof title === 'string' ? h('h2', title) : title, help ? h('p.card-help', help) : null), kids);
  }

  function sectionCard(s, col) {
    const headInput = h('input.sec-title', { type: 'text', value: s.heading, title: 'The heading of this part' });
    headInput.addEventListener('input', () => { s.heading = headInput.value; s.touch(); });
    const kindHelp = { days: 'One card per day. Use a place name from Destinations so the day links to its page.', faq: 'Questions and answers. They fold open on the tour page.', list: 'One point per line.', text: '' }[s.kind];
    let content;
    if (s.kind === 'days') content = daysEditor(s, col);
    else if (s.kind === 'faq') content = faqEditor(s);
    else if (s.kind === 'list') content = listField(s.items, v => { s.items = v; s.touch(); }, { addLabel: 'Add a point' });
    else content = mdEditor(s.text, v => { s.text = v; s.touch(); }, { folder: col.folder });
    return card(headInput, kindHelp, content);
  }

  function daysEditor(s, col) {
    const box = h('div.days');
    const m = s.m;
    // plain "Day 1, Day 2 …" labels are kept in order automatically; labels like "Days 2–3" are left as typed
    const simple = () => m.days.every(d => /^Day \d+$/.test(d.label));
    const renumber = () => { if (simple()) m.days.forEach((d, i) => { d.label = 'Day ' + (i + 1); }); };
    const move = (i, dir) => {
      const j = i + dir;
      // the label belongs to the position in the trip, so it stays where it is
      const li = m.days[i].label; const lj = m.days[j].label;
      [m.days[i], m.days[j]] = [m.days[j], m.days[i]];
      m.days[i].label = li; m.days[j].label = lj;
      s.touch(); draw();
    };
    const nextLabel = () => {
      const nums = m.days.map(d => (d.label.match(/\d+/g) || []).map(Number)).flat();
      return 'Day ' + ((nums.length ? Math.max(...nums) : 0) + 1);
    };
    const bigNo = label => { const n = (label.match(/\d+/) || [''])[0]; return n ? n.padStart(2, '0') : '–'; };
    const dayCard = (d, i) => {
      const photos = h('div.day-photos');
      const drawPhotos = () => photos.replaceChildren(
        ...d.photos.map((p, k) => h('div.day-pic',
          h('button', { type: 'button', title: 'Change this photo', onclick: () => openPicker({ folder: folderOf(p.src) || col.folder }, np => { p.src = np; s.touch(); drawPhotos(); }) }, imgEl(p.src)),
          h('div.pic-tools',
            k > 0 ? iconBtn('left', 'Move left', () => { [d.photos[k - 1], d.photos[k]] = [d.photos[k], d.photos[k - 1]]; s.touch(); drawPhotos(); }) : null,
            iconBtn('x', 'Remove this photo', () => { d.photos.splice(k, 1); s.touch(); drawPhotos(); })))),
        h('button.day-add-pic', { type: 'button', onclick: () => openPicker({ folder: col.folder }, np => { d.photos.push({ alt: '', src: np, title: '' }); s.touch(); drawPhotos(); }) }, icon('plus'), 'Add photo'));
      drawPhotos();
      const no = h('div.day-no', h('small', /^days/i.test(d.label) ? 'Days' : 'Day'), bigNo(d.label));
      const label = textInput(d.label, v => { d.label = v; no.lastChild.textContent = bigNo(v); no.firstChild.textContent = /^days/i.test(v) ? 'Days' : 'Day'; s.touch(); }, { placeholder: 'Day 1' });
      label.classList.add('day-label');
      label.title = 'The day number. Write “Days 2–3” for a stay of more than one day.';
      const place = placeInput(d.place, v => { d.place = v; s.touch(); }, 'Place, e.g. Kandy or Kandy → Ella');
      const title = textInput(d.title, v => { d.title = v; s.touch(); }, { placeholder: 'What the day is about' });
      const bullets = textInput(d.bullets.join('\n'), v => { d.bullets = v.split('\n').map(x => x.replace(/^\s*[-*•]\s*/, '')); s.touch(); }, { multiline: true, rows: 3, placeholder: 'One activity per line' });
      const extra = d.before.length || d.after.length
        ? field('More text', 'Shown under the day’s activities.', textInput(d.before.concat(d.after).join('\n\n'), v => { d.before = []; d.after = v.split(/\n\s*\n/).map(x => oneLine(x)).filter(Boolean); s.touch(); }, { multiline: true, rows: 1 }), true)
        : null;
      return h('article.day',
        no,
        h('div.day-main',
          h('div.day-titles', label, place, title),
          h('div.day-grid', field('Activities', null, bullets), field('Photos', null, photos)),
          extra),
        h('div.row-tools.vertical',
          iconBtn('up', 'Move this day up', () => move(i, -1), i === 0),
          iconBtn('down', 'Move this day down', () => move(i, 1), i === m.days.length - 1),
          iconBtn('x', 'Delete this day', async () => {
            const keep = simple();
            if (await confirmBox('Delete ' + (d.label || 'this day') + '?', keep ? 'The days after it move up one.' : 'Check the day numbers of the other days afterwards.', 'Delete day', true)) {
              m.days.splice(i, 1);
              if (keep) renumber();
              s.touch(); draw();
            }
          })));
    };
    const draw = () => {
      box.replaceChildren(...m.days.map(dayCard),
        h('button.btn.add-day', {
          type: 'button',
          onclick: () => {
            m.days.push({ label: nextLabel(), place: '', title: '', bullets: [], photos: [], before: [], after: [] });
            s.touch(); draw();
            const t = box.querySelectorAll('.day-titles input');
            if (t.length) t[t.length - 2].focus();
          },
        }, icon('plus'), 'Add a day'));
      growAll(box);
    };
    draw();
    return box;
  }

  function faqEditor(s) {
    const box = h('div.faq');
    const qs = s.m.qs;
    const draw = () => {
      box.replaceChildren(...qs.map((x, i) => h('div.faq-row',
        h('div.faq-fields',
          textInput(x.q, v => { x.q = v; s.touch(); }, { placeholder: 'Question' }),
          textInput(x.a, v => { x.a = v; s.touch(); }, { multiline: true, rows: 2, placeholder: 'Answer' })),
        h('div.row-tools.vertical',
          iconBtn('up', 'Move up', () => { [qs[i - 1], qs[i]] = [qs[i], qs[i - 1]]; s.touch(); draw(); }, i === 0),
          iconBtn('down', 'Move down', () => { [qs[i + 1], qs[i]] = [qs[i], qs[i + 1]]; s.touch(); draw(); }, i === qs.length - 1),
          iconBtn('x', 'Remove', () => { qs.splice(i, 1); s.touch(); draw(); })))),
      h('button.btn.sm.add', { type: 'button', onclick: () => { qs.push({ q: '', a: '' }); s.touch(); draw(); } }, icon('plus'), 'Add a question'));
      growAll(box);
    };
    draw();
    return box;
  }

  // ====================================================================== page sections (destinations)
  function placeBody(body, changed) {
    const blocks = body.replace(/\s+$/, '').split(/\n[ \t]*\n/);
    const m = { intro: [], gems: [], attractions: [], info: [], changed: false };
    const isList = b => { const ls = b.split('\n').filter(l => l.trim()); return ls.length > 0 && ls.every(isBullet); };
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i].trim();
      const first = b.split('\n')[0].trim();
      const rest = b.split('\n').slice(1).join('\n');
      if (/^\*\*Hidden gems\*\*$/i.test(first)) {
        const src = rest.trim() ? rest : blocks[i + 1] && isList(blocks[i + 1]) ? blocks[++i] : '';
        m.gems = src.split('\n').filter(isBullet).map(l => bulletText(l.trim()));
        continue;
      }
      if (/^\*\*Top attractions\*\*$/i.test(first)) {
        const src = rest.trim() ? rest : blocks[i + 1] && onlyImages(blocks[i + 1].replace(/\n/g, ' ')) ? blocks[++i] : '';
        m.attractions = parseImgs(src).map(p => ({ src: p.src, name: p.title || p.alt }));
        continue;
      }
      const im = /^\*\*([^*]+?):\*\*\s*([\s\S]*)$/.exec(b);
      if (im) { m.info.push({ label: im[1], text: oneLine(im[2]) }); continue; }
      m.intro.push(blocks[i]);
    }
    m.introText = m.intro.join('\n\n').replace(/^\n+/, '');
    const touch = () => { m.changed = true; changed(); };
    return {
      value() {
        if (!m.changed) return body;
        const out = [];
        if (m.introText.trim()) out.push(m.introText.trim());
        const gems = m.gems.map(oneLine).filter(Boolean);
        if (gems.length) out.push('**Hidden gems**', gems.map(g => '- ' + g).join('\n'));
        const at = m.attractions.filter(a => a.src);
        if (at.length) out.push('**Top attractions**', at.map(a => imgMd({ alt: a.name, src: a.src, title: a.name })).join(' '));
        m.info.filter(x => oneLine(x.label) && oneLine(x.text)).forEach(x => out.push('**' + oneLine(x.label).replace(/:$/, '') + ':** ' + oneLine(x.text)));
        return out.join('\n\n') + '\n';
      },
      view(col) {
        return [
          card('Opening text', 'The paragraphs about the place. A short last line leads into the hidden gems.',
            mdEditor(m.introText, v => { m.introText = v; touch(); }, { folder: col.folder, noHeadings: true })),
          card('Top attractions', 'A row of tall photos with their names. Change the order with the arrows.', attractionsEditor(m, touch)),
          card('Hidden gems', 'Numbered on the page. One per line, for example “Ella Wala Falls – Swim beneath a secluded cascade”.',
            listField(m.gems, v => { m.gems = v; touch(); }, { addLabel: 'Add a hidden gem' })),
          card('Good to know', 'Short facts in the box at the bottom of the page.', infoEditor(m, touch)),
        ];
      },
    };
  }

  function attractionsEditor(m, touch) {
    const box = h('div.attractions');
    const draw = () => {
      box.replaceChildren(...m.attractions.map((a, i) => h('div.attraction',
        h('button.att-pic', { type: 'button', title: 'Change the photo', onclick: () => openPicker({ folder: 'places' }, p => { a.src = p; touch(); draw(); }) }, imgEl(a.src)),
        textInput(a.name, v => { a.name = v; touch(); }, { placeholder: 'Name' }),
        h('div.row-tools',
          iconBtn('left', 'Move left', () => { [m.attractions[i - 1], m.attractions[i]] = [m.attractions[i], m.attractions[i - 1]]; touch(); draw(); }, i === 0),
          iconBtn('right', 'Move right', () => { [m.attractions[i + 1], m.attractions[i]] = [m.attractions[i], m.attractions[i + 1]]; touch(); draw(); }, i === m.attractions.length - 1),
          iconBtn('x', 'Remove', () => { m.attractions.splice(i, 1); touch(); draw(); })))),
      h('button.attraction.att-add', { type: 'button', onclick: () => openPicker({ folder: 'places' }, p => { m.attractions.push({ src: p, name: '' }); touch(); draw(); const ins = box.querySelectorAll('.attraction input'); if (ins.length) ins[ins.length - 1].focus(); }) }, icon('plus'), 'Add attraction'));
    };
    draw();
    return box;
  }

  function infoEditor(m, touch) {
    const box = h('div.info-list');
    const labels = ['Best time to visit', 'Where to stay', 'Where to eat', 'Where to shop', 'Getting there'];
    const draw = () => {
      box.replaceChildren(...m.info.map((x, i) => h('div.info-row',
        textInput(x.label, v => { x.label = v; touch(); }, { placeholder: 'Label', list: 'dl-info' }),
        textInput(x.text, v => { x.text = v; touch(); }, { multiline: true, rows: 1, placeholder: 'Text' }),
        iconBtn('x', 'Remove', () => { m.info.splice(i, 1); touch(); draw(); }))),
      h('datalist#dl-info', labels.map(l => h('option', { value: l }))),
      h('button.btn.sm.add', { type: 'button', onclick: () => { m.info.push({ label: '', text: '' }); touch(); draw(); } }, icon('plus'), 'Add a fact'));
      growAll(box);
    };
    draw();
    return box;
  }

  function textBody(body, changed, folder) {
    let text = body;
    return {
      value: () => text,
      view: col => [card('Text', 'The page text. Lines like {{form}} insert ready-made blocks; ::: band … ::: makes a full-width section.',
        mdEditor(text, v => { text = v; changed(); }, { folder: col.folder || folder, rows: 14 }))],
    };
  }

  // a file that is all fields (the business profile): its empty text stays as it is
  const noBody = body => ({ value: () => body, view: () => [] });

  // ====================================================================== views
  function page(kicker, title, sub, ...kids) {
    return h('div.page', h('header.page-head', h('div', kicker ? h('p.kicker', kicker) : null, h('h1', title), sub ? h('p.lead', sub) : null)), kids);
  }
  function loading(text) { main.replaceChildren(h('div.page', h('p.loading', text || 'Loading…'))); }
  function setEditor(ed) { S.editor = ed; refreshSaveBar(); }
  function refreshSaveBar() {
    if (!saveBar) return; // the address changed while the panel was still opening (no page shell yet)
    const d = !!(S.editor && S.editor.isDirty());
    saveBar.hidden = !d;
    document.body.classList.toggle('has-savebar', d);
  }
  const changedSoon = debounce(refreshSaveBar, 120);

  function viewHome() {
    const n = dir => filesIn(dir).filter(f => f.path.endsWith('.md')).length;
    const hour = new Date().getHours();
    const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    const tiles = [
      ['#/inquiries', 'Inquiries', inq.counts.new ? plural(inq.counts.new, 'new letter') : 'From the website', 'Read and answer trip requests', 'mail'],
      ['#/trips', 'Client trips', tripTile(), 'Itineraries and thank-you cards', 'link'],
      ['#/dashboard', 'Dashboard', 'Graphs', 'Letters, bookings and tours', 'chart'],
      ['#/planner', 'Planner', plan.items ? plural(planTours().filter(it => counted(it.data)).length, 'tour') + ' to make' : 'New tours to make', 'The line-up and its gaps', 'plan'],
      ['#/photos', 'Photos', plural(images().length, 'photo'), 'Upload, replace and find photos', 'photo'],
      ['#/c/tours', 'Tours', plural(n('content/tours/'), 'tour'), 'Days, photos, months and text', 'map'],
      ['#/c/destinations', 'Destinations', plural(n('content/destinations/'), 'place'), 'Attractions and hidden gems', 'pin'],
      ['#/list/reviews', 'Guest reviews', 'On the home page', 'Add a new review', 'quote'],
      ['#/c/posts', 'Blog posts', plural(n('content/posts/'), 'post'), 'Write a travel story', 'pen'],
      ['#/settings', 'Settings', 'Phone, email, links', 'Contact details and switches', 'gear'],
    ];
    const how = S.be.mode === 'local'
      ? [h('b', 'Working on this computer.'), ' Saving writes into the files in this folder and rebuilds the site at once, so you can check it on ', h('a', { href: '/', target: '_blank' }, 'localhost'), '. To put changes online, upload them to GitHub as usual.']
      : [h('b', 'Working on the live website.'), ' Saving sends the change to the website, and it updates about a minute later. The status at the top shows when it is live.'];
    main.replaceChildren(page('Sunbird Lanka Tours', hello + '.', 'What would you like to change today?',
      h('div.tiles', tiles.map(t => h('a.tile-card', { href: t[0] }, icon(t[4]), h('h2', t[1]), h('p.tc-count', t[2]), h('p.tc-sub', t[3])))),
      h('div.note', how)));
  }

  function viewPhotos(folder) {
    main.replaceChildren(page('Photos', 'Photos', 'Click a photo to see where it is used, replace it or delete it. Drop new photos onto the grid to upload them.',
      photoBrowser({ folder: folder || 'tours' })));
  }

  async function viewCollection(key) {
    const col = COLS[key];
    if (!col) return notFound();
    loading();
    await S.ready;
    const docs = filesIn(col.dir).filter(f => f.path.endsWith('.md')).map(f => ({ f, slug: stem(f.path), m: docMeta(f.path) }));
    if (col.sortDate) docs.sort((a, b) => String(b.m.date || '').localeCompare(String(a.m.date || '')));
    else docs.sort((a, b) => ((+a.m.order || 999) - (+b.m.order || 999)) || String(col.label(a.m) || a.slug).localeCompare(String(col.label(b.m) || b.slug)));
    let q = '';
    let show = 'all';   // all, live or off (not live)
    const live = d => !col.drafts || !isDraft(d.m);
    const list = h('div.doc-list');
    // each row: a dot (green = live on the website, red = not live yet), the tour, and an eye that opens it as
    // visitors see it (a draft: its hidden preview)
    const draw = () => list.replaceChildren(...docs.filter(d => (!q || (String(col.label(d.m) || '') + ' ' + d.slug).toLowerCase().includes(q))
      && (show === 'all' || (show === 'live') === live(d))).map(d => {
      const url = col.url(d.m, d.slug);
      const name = col.label(d.m) || d.slug;
      return h('div.doc-row.dr-split' + (live(d) ? '' : '.is-off'),
        h('a.dr-link', { href: '#/c/' + key + '/' + encodeURIComponent(d.slug) },
          h('div.dr-img', d.m.image && typeof d.m.image === 'string' ? imgEl(d.m.image) : null),
          h('div.dr-text', h('b', col.drafts ? h('i.dot.' + (live(d) ? 'live' : 'off'), { title: live(d) ? 'Live on the website' : 'Not live yet' }) : null, name),
            h('small', col.sub(d.m) || d.f.path)),
          d.m.order != null && d.m.order !== '' && !col.sortDate ? h('span.dr-order', '#' + d.m.order) : null,
          h('span.dr-go', 'Edit')),
        url ? h('a.dr-eye', { href: previewUrl(url, !live(d)), target: '_blank', rel: 'noopener',
          title: live(d) ? 'See it on the website' : 'Preview: see it as visitors will', 'aria-label': 'Preview ' + name }, icon('eye')) : null);
    }));
    const filter = h('div.live-filter', { role: 'group', 'aria-label': 'Show' });
    const drawFilter = () => {
      const nLive = docs.filter(live).length;
      filter.replaceChildren(...[['all', 'All', docs.length], ['live', 'Live', nLive], ['off', 'Not live', docs.length - nLive]].map(([k, label, n]) =>
        h('button.lf' + (show === k ? '.on' : ''), { type: 'button', 'aria-pressed': show === k ? 'true' : 'false', onclick: () => { show = k; drawFilter(); draw(); } },
          k === 'all' ? null : h('i.dot.' + k), label, h('b', String(n)))));
    };
    const search = h('input.search', { type: 'search', placeholder: 'Search ' + col.title.toLowerCase() });
    search.addEventListener('input', () => { q = search.value.trim().toLowerCase(); draw(); });
    drawFilter();
    draw();
    main.replaceChildren(page(null, col.title, col.intro,
      h('div.list-bar', h('div.lb-left', search, col.drafts && docs.some(d => !live(d)) ? filter : null),
        col.canAdd ? h('button.btn.gold', { type: 'button', onclick: () => newDoc(key) }, icon('plus'), 'New ' + col.one) : null),
      list));
  }

  async function newDoc(key) {
    const col = COLS[key];
    const title = await askText('New ' + col.one, col.one === 'destination' ? 'Place name' : 'Title', '', 'You can change everything else after this.');
    if (!title) return;
    const today = new Date().toISOString().slice(0, 10);
    let slug = slugify(title) || col.one;
    if (key === 'posts') slug = slug.slice(0, 60);
    const fileSlug = key === 'posts' ? today + '-' + slug : slug;
    if (S.byPath.has(col.dir + fileSlug + '.md')) { toast('There is already a ' + col.one + ' with that name.', { bad: true }); return; }
    S.pendingNew = { key, slug: fileSlug, text: col.template(title.replace(/"/g, '”'), slug, today) };
    location.hash = '#/c/' + key + '/' + encodeURIComponent(fileSlug);
  }

  async function viewDoc(key, slug) {
    const col = COLS[key];
    if (!col) return notFound();
    const path = col.dir + slug + '.md';
    loading();
    await S.ready;
    let text; let isNew = false;
    if (S.pendingNew && S.pendingNew.key === key && S.pendingNew.slug === slug) { text = S.pendingNew.text; isNew = true; S.pendingNew = null; }
    else if (!S.byPath.has(path)) return notFound();
    else text = await getText(path);
    const ed = { key, col, path, slug, orig: isNew ? '' : text, sha: isNew ? null : S.byPath.get(path).sha, isNew, raw: false };

    const build = t => {
      ed.doc = parseDoc(t);
      const fn = col.body === 'tour' ? tourBody : col.body === 'place' ? placeBody : col.body === 'none' ? noBody : textBody;
      ed.body = fn(ed.doc.body, changedSoon, col.folder);
    };
    build(text);
    ed.current = () => (ed.raw ? ed.rawText : serializeDoc(ed.doc, ed.body.value()));
    ed.isDirty = () => ed.isNew || ed.current() !== ed.orig;
    ed.discard = async () => {
      if (ed.isNew) { setEditor(null); location.hash = '#/c/' + key; return; }
      if (!await confirmBox('Discard your changes?', 'The ' + col.one + ' goes back to how it was when you last saved.', 'Discard changes', true)) return;
      ed.raw = false; build(ed.orig); draw(); refreshSaveBar();
    };
    ed.save = async (why) => {
      const t = ed.current();
      const label = col.label(docMeta0(t)) || slug;
      saveBarText.textContent = 'Saving…';
      let ok = false;
      try {
        const wasNew = ed.isNew;
        await commit([{ path, text: t }], (typeof why === 'string' ? why : (wasNew ? 'Add ' : 'Update ')) + col.one + ': ' + label, ed.sha ? { [path]: ed.sha } : null);
        ed.orig = t; ed.isNew = false; ed.sha = S.byPath.get(path).sha;
        // the form already matches what was saved; redraw only when the screen itself changes
        if (ed.raw || wasNew) { ed.raw = false; build(t); draw(); }
        else { const h1 = main.querySelector('.page-head h1'); if (h1) h1.textContent = label; }
        const m0 = docMeta0(t);
        toast('Saved “' + label + '”', { link: [col.drafts && isDraft(m0) ? 'Preview' : 'View page', previewUrl(col.url(m0, slug) || '/', col.drafts && isDraft(m0)), true] });
        ok = true;
      } catch (e) { toast(e.message, { bad: true }); }
      saveBarText.textContent = 'You have unsaved changes';
      refreshSaveBar();
      return ok;
    };
    // Publish: "draft: false", saved (with any other changes), and the tour or page goes live. Take it off: a draft again.
    ed.setLive = async on => {
      if (ed.raw) { build(ed.rawText); ed.raw = false; }
      const label = col.label(docMeta0(ed.current())) || slug;
      const local = S.be.mode === 'local';
      const ok = on
        ? await confirmBox('Publish “' + label + '”?', local
          ? 'It stops being a draft in the file on this computer. It goes on the live website once the files are uploaded to GitHub.'
          : 'It goes live on the website about a minute after you press Publish: in the lists, the tour search and on Google. Make sure the team has written and checked every day of it.', 'Publish')
        : await confirmBox('Take “' + label + '” off the website?', 'It becomes a draft again: visitors can’t open it any more, and it leaves the lists and the tour search. You can still edit it, preview it and publish it again.', 'Take it off', true);
      if (!ok) { draw(); return; }
      fmSet(ed.doc, 'draft', on ? 'false' : 'true');
      if (await ed.save(on ? 'Publish ' : 'Take off the website: ')) {
        draw();
        if (on && !local) toast('“' + label + '” goes live in about a minute.');
      }
    };
    ed.apply = t => { ed.raw = false; build(t); draw(); refreshSaveBar(); }; // (sbAdmin: a changed text, as if typed)
    ed.remove = async () => {
      const label = col.label(docMeta0(ed.current())) || slug;
      if (!await confirmBox('Delete “' + label + '”?', 'The page will be removed from the website. Its photos stay in the photo library.', 'Delete ' + col.one, true)) return;
      try {
        await commit([{ path, delete: true }], 'Delete ' + col.one + ': ' + label);
        setEditor(null);
        toast('Deleted “' + label + '”');
        location.hash = '#/c/' + key;
      } catch (e) { toast(e.message, { bad: true }); }
    };

    const draw = () => {
      const m = docMeta0(ed.current());
      const url = col.url(m, slug);
      const rawBtn = h('button.btn.sm.ghost', {
        type: 'button',
        onclick: () => {
          if (ed.raw) { build(ed.rawText); ed.raw = false; } else { ed.rawText = ed.current(); ed.raw = true; }
          draw();
        },
      }, ed.raw ? 'Back to the form' : 'Edit as text');
      // live or not (tours and pages): a green or red dot, Preview (as visitors see it) and Publish / Take it off
      const draft = col.drafts && isDraft(m);
      const state = col.drafts ? h('p.live-state.' + (draft ? 'off' : 'live'), h('i.dot.' + (draft ? 'off' : 'live')),
        draft ? (ed.isNew ? 'Not live: a new ' + col.one + ' stays off the website until you publish it'
          : 'Not live yet: visitors can’t see it. Preview shows it as they will.')
          : 'Live on the website') : null;
      const head = h('header.page-head',
        h('div', col.home ? null : h('p.kicker', h('a', { href: '#/c/' + key }, col.title), ' / ', ed.isNew ? 'New' : basename(path)),
          h('h1', col.label(m) || slug), col.sub(m) ? h('p.lead', col.sub(m)) : null, state),
        h('div.head-actions',
          url && !ed.isNew ? (col.drafts
            ? h('a.btn.sm.ghost', { href: previewUrl(url, isDraft(docMeta0(ed.orig))), target: '_blank', rel: 'noopener',
              title: 'Opens the last saved version, as visitors see it' }, icon('eye'), 'Preview')
            : h('a.btn.sm.ghost', { href: S.be.siteUrl(url), target: '_blank', rel: 'noopener' }, 'View on site', icon('ext'))) : null,
          col.drafts && draft ? h('button.btn.sm.gold', { type: 'button', onclick: () => ed.setLive(true) }, icon('globe'), 'Publish') : null,
          rawBtn,
          col.drafts && !draft && !ed.isNew ? h('button.btn.sm.danger-text', { type: 'button', onclick: () => ed.setLive(false) }, 'Take off the website') : null,
          (col.canAdd && !ed.isNew) ? h('button.btn.sm.danger-text', { type: 'button', onclick: ed.remove }, 'Delete') : null));
      let content;
      if (ed.raw) {
        const ta = h('textarea.raw.grow', { value: ed.rawText, spellcheck: false });
        ta.addEventListener('input', () => { ed.rawText = ta.value; autoGrow(ta); changedSoon(); });
        content = [h('div.note', 'This is the whole file as text. The part between the --- lines holds the settings; keep each setting on one line.'), ta];
      } else {
        // (the top card is made once, so what's typed in it stays when the form is drawn again)
        content = [col.top ? (ed.top = ed.top || col.top()) : null, detailsCard(ed), ...ed.body.view(col)];
      }
      const dl = h('datalist#dl-places', placeNames().map(n => h('option', { value: n })));
      main.replaceChildren(h('div.page.doc', head, content, dl));
      growAll(main);
    };
    draw();
    setEditor(ed);
  }

  function docMeta0(text) {
    const d = parseDoc(text);
    const m = {};
    d.entries.forEach(e => { if (e.key) m[e.key] = e.isList ? e.items : e.value; });
    return m;
  }

  function inferType(key, val) {
    if (Array.isArray(val)) return 'list';
    if (/(^|_)(image|photo|logo|picture)$/.test(key) || /^\/img\/\S+\.(jpe?g|png|webp|gif|svg)$/i.test(val || '')) return 'photo';
    if (String(val || '').length > 70 || /(description|summary|text|intro)$/.test(key)) return 'textarea';
    return 'text';
  }

  function detailsCard(ed) {
    const doc = ed.doc;
    const col = ed.col;
    const shown = new Set();
    const fields = [];
    const advanced = [];
    const control = (key, type, opts) => {
      const e = fmEntry(doc, key);
      const val = e ? (e.isList ? e.items : e.value) : (type === 'themes' || type === 'list' ? [] : '');
      const set = v => { fmSet(doc, key, v); changedSoon(); };
      switch (type) {
        case 'photo': return photoField(val, set, { folder: col.folder, tall: col.body === 'place' });
        case 'textarea': return textInput(val, set, { multiline: true, rows: 2 });
        case 'number': return textInput(val, v => set(/^-?\d+$/.test(v.trim()) ? Number(v.trim()) : v), { type: 'number' });
        case 'date': return textInput(val, set, { type: 'date' });
        case 'select': return selectInput(opts || [], val, set);
        case 'themes': return themesField(val, set);
        case 'tours': return toursField(Array.isArray(val) ? val.join(', ') : val, set);
        case 'list': return listField(Array.isArray(val) ? val : val ? [val] : [], set);
        default: return textInput(val, set);
      }
    };
    const wideType = t => ['photo', 'textarea', 'themes', 'list', 'tours'].includes(t);
    const sight = [];   // (destinations) the fields only a sight uses
    for (const [key, label, type, help, opts] of col.fields) {
      shown.add(key);
      const e = fmEntry(doc, key);
      ((col.sightFields || []).includes(key) ? sight : fields).push(field(label, help || (e && e.help) || '', control(key, type, opts), wideType(type)));
    }
    doc.entries.filter(e => e.key && !col.groups && !shown.has(e.key) && !(col.drafts && e.key === 'draft')).forEach(e => {
      const type = inferType(e.key, e.isList ? e.items : e.value);
      const f = field(humanize(e.key), e.help, control(e.key, type), wideType(type));
      ((col.advanced || []).includes(e.key) ? advanced : fields).push(f);
    });
    if (col.groups) { // (the business profile) a card for each group of fields
      let at = 0;
      return col.groups.map(([title, help, list]) => h('section.card.details',
        h('div.card-head', h('h2', title), help ? h('p.card-help', help) : null), h('div.fields', fields.slice(at, at += list.length))));
    }
    const box = h('section.card.details', h('div.card-head', h('h2', 'Details')), h('div.fields', fields));
    if (sight.length) {
      const fe = fmEntry(doc, 'in');
      const te = fmEntry(doc, 'theme');
      const more = h('details.advanced', h('summary', 'Sight or theme page (a waterfall inside a destination; waterfalls all over the island)'), h('div.fields', sight));
      more.open = !!(fe && String(fe.value || '').trim()) || !!(te && String(te.value || '').trim());
      box.append(more);
    }
    if (advanced.length) box.append(h('details.advanced', h('summary', 'Advanced'), h('div.fields', advanced)));
    return box;
  }

  // ------------------------------------------------------------------ "a | b | c" list files
  async function viewList(key) {
    const L = LISTS[key];
    if (!L) return notFound();
    loading();
    await S.ready;
    const exists = S.byPath.has(L.path);
    const text = exists ? await getText(L.path) : '';
    const ed = { orig: text, sha: exists ? S.byPath.get(L.path).sha : null };
    const parse = t => {
      const lines = t.replace(/\s+$/, '').split('\n');
      const head = []; const rows = []; const tail = [];
      lines.forEach(l => {
        const isRow = l.trim() && !l.trim().startsWith('#');
        if (isRow) rows.push(l.split('|').map(c => c.trim()));
        else (rows.length ? tail : head).push(l);
      });
      return { head, rows, tail };
    };
    let model = parse(text);
    const serialize = () => {
      const rows = model.rows.map(r => {
        const cells = L.cols.map((c, i) => oneLine(r[i] || '').replace(/\|/g, '/'));
        while (cells.length > 1 && !cells[cells.length - 1]) cells.pop();
        return cells.join(' | ');
      }).filter(r => r.replace(/[|\s]/g, ''));
      const head = model.head.slice();
      if (head.length && head[head.length - 1].trim()) head.push('');
      return head.concat(rows, model.tail).join('\n') + '\n';
    };
    // compare with the list as first read (tidied the same way), so opening a list never counts as a change
    ed.base = serialize();
    ed.isDirty = () => serialize() !== ed.base;
    ed.discard = async () => {
      if (!await confirmBox('Discard your changes?', 'The list goes back to how it was.', 'Discard changes', true)) return;
      model = parse(ed.orig); ed.base = serialize(); draw(); refreshSaveBar();
    };
    ed.save = async () => {
      const t = serialize();
      saveBarText.textContent = 'Saving…';
      try {
        await commit([{ path: L.path, text: t }], 'Update ' + L.title.toLowerCase(), ed.sha ? { [L.path]: ed.sha } : null);
        ed.orig = t; ed.sha = S.byPath.get(L.path).sha;
        model = parse(t); ed.base = serialize(); draw();
        toast('Saved ' + L.title.toLowerCase());
      } catch (e) { toast(e.message, { bad: true }); }
      saveBarText.textContent = 'You have unsaved changes';
      refreshSaveBar();
    };
    ed.model = () => model; // (sbAdmin changes the rows, then redraws)
    ed.redraw = () => { draw(); refreshSaveBar(); };
    const list = h('div.rows');
    const draw = () => {
      const rows = model.rows;
      list.replaceChildren(...rows.map((r, i) => {
        const photoCol = L.cols.findIndex(c => c[2] === 'photo');
        const fieldsEls = L.cols.map((c, ci) => {
          if (c[2] === 'photo') return null;
          if (c[2] === 'select') return field(c[1], null, selectInput(c[3], r[ci] || '', v => { r[ci] = v; changedSoon(); }));
          if (c[2] === 'tours') return field(c[1], c[3] || null, toursField(r[ci] || '', v => { r[ci] = v; changedSoon(); }), true);
          return field(c[1], null, textInput(r[ci] || '', v => { r[ci] = v; changedSoon(); }, { multiline: c[2] === 'textarea', rows: c[2] === 'textarea' ? 3 : 1 }), c[2] === 'textarea');
        });
        return h('div.row-card',
          photoCol >= 0 ? h('div.rc-photo', photoField(r[photoCol] || '', v => { r[photoCol] = v; changedSoon(); }, { folder: L.cols[photoCol][3] })) : null,
          h('div.rc-fields.fields', fieldsEls),
          h('div.row-tools.vertical',
            iconBtn('up', 'Move up', () => { [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]]; draw(); changedSoon(); }, i === 0),
            iconBtn('down', 'Move down', () => { [rows[i + 1], rows[i]] = [rows[i], rows[i + 1]]; draw(); changedSoon(); }, i === rows.length - 1),
            iconBtn('x', 'Remove', async () => {
              if (await confirmBox('Remove this ' + L.one + '?', (r[0] || 'It') + ' will be taken off the website when you save.', 'Remove', true)) { rows.splice(i, 1); draw(); changedSoon(); }
            })));
      }));
      growAll(list);
    };
    draw();
    main.replaceChildren(page(null, L.title, L.intro,
      h('div.list-bar', h('span.muted', plural(model.rows.length, L.one)),
        h('button.btn.gold', { type: 'button', onclick: () => { model.rows.unshift(L.cols.map(() => '')); draw(); changedSoon(); const f = list.querySelector('input, textarea'); if (f) f.focus(); } }, icon('plus'), 'Add ' + L.one)),
      list));
    setEditor(ed);
  }

  // ------------------------------------------------------------------ settings.txt
  async function viewSettings() {
    const path = 'content/settings.txt';
    loading();
    await S.ready;
    const text = await getText(path);
    const ed = { orig: text, sha: S.byPath.get(path).sha };
    let lines;
    const parse = t => t.replace(/\n$/, '').split('\n').map(l => {
      const t2 = l.trim();
      if (!t2 || t2.startsWith('#') || l.indexOf(':') < 1) return { raw: l };
      const i = l.indexOf(':');
      const rawVal = l.slice(i + 1);
      return { raw: l, key: l.slice(0, i).trim(), value: unq(rawVal), quoted: isQuoted(rawVal) };
    });
    lines = parse(text);
    const serialize = () => lines.map(x => (x.key && x.dirty ? x.key + ': ' + (x.quoted ? '"' + oneLine(x.value) + '"' : oneLine(x.value)) : x.raw)).join('\n') + '\n';
    ed.isDirty = () => serialize() !== ed.orig;
    ed.discard = async () => {
      if (!await confirmBox('Discard your changes?', 'The settings go back to how they were.', 'Discard changes', true)) return;
      lines = parse(ed.orig); draw(); refreshSaveBar();
    };
    ed.save = async () => {
      const t = serialize();
      saveBarText.textContent = 'Saving…';
      try {
        await commit([{ path, text: t }], 'Update settings', { [path]: ed.sha });
        ed.orig = t; ed.sha = S.byPath.get(path).sha; lines = parse(t); draw();
        toast('Settings saved');
      } catch (e) { toast(e.message, { bad: true }); }
      saveBarText.textContent = 'You have unsaved changes';
      refreshSaveBar();
    };
    ed.lines = () => lines; // (sbAdmin changes values, then redraws)
    ed.redraw = () => { draw(); refreshSaveBar(); };
    const body = h('div');
    const LABELS = { web3forms_key: 'Enquiry form key (web3forms)', inquiry_api: 'Inquiry box address (Cloudflare)', tawk_chat: 'Live chat (tawk.to)', chat_box: 'Our own chat box (on / off)',google_tag: 'Google tag (analytics)', phone_link: 'Phone (for the call link)', phone2: 'Second phone', phone2_link: 'Second phone (for the call link)', whatsapp: 'WhatsApp number', email2: 'Second email', admin_repo: 'GitHub repository', admin_branch: 'GitHub branch', tripadvisor_rating: 'Tripadvisor score (like 4.9)', tripadvisor_reviews: 'Number of Tripadvisor reviews', google_review: 'Google review link (for thank-you cards)' };
    const draw = () => {
      // blank lines split the file into groups; a group's first note is its title
      const groups = [];
      let cur = null;
      lines.forEach(x => {
        const t = x.raw.trim();
        if (!t) { cur = null; return; }
        if (!cur) { cur = { help: [], fields: [] }; groups.push(cur); }
        if (x.key) cur.fields.push(x);
        else if (t.startsWith('#')) {
          const note = t.replace(/^#+\s?/, '');
          if (cur.fields.length) cur.fields.push({ note }); else cur.help.push(note);
        }
      });
      const named = groups.filter(g => g.fields.length);
      body.replaceChildren(...named.map((g, gi) => {
        // a short first note is the whole title; a long one is cut at its first ":" or "("
        const title = g.help[0] ? (g.help[0].length <= 48 ? g.help[0] : g.help[0].replace(/[:(].*$/, '').trim()) : gi === 0 ? 'Company' : 'More';
        const help = g.help[0] ? [g.help[0].slice(title.length).replace(/^[\s:]+/, '').replace(/^\((.*)\)$/, '$1')].concat(g.help.slice(1)).filter(Boolean).join(' ') : '';
        return h('section.card',
          h('div.card-head', h('h2', title), help ? h('p.card-help', help) : null),
          h('div.fields', g.fields.map(x => {
            if (x.note) return h('p.f-note.wide', x.note);
            const set = v => { x.value = v; x.dirty = true; changedSoon(); };
            const yesno = /^(yes|no)$/i.test(x.value);
            const ctl = yesno ? selectInput([['yes', 'Yes'], ['no', 'No']], x.value.toLowerCase(), set)
              : textInput(x.value, set, { multiline: x.value.length > 70, rows: 2 });
            return field(LABELS[x.key] || humanize(x.key), null, ctl, x.value.length > 70);
          })));
      }));
      growAll(body);
    };
    draw();
    main.replaceChildren(page(null, 'Settings', 'Contact details, social links and switches used all over the site.', body));
    setEditor(ed);
  }

  // ------------------------------------------------------------------ other text files
  async function viewFiles(path) {
    if (!path) {
      main.replaceChildren(page(null, 'Menu & addresses', 'Small text files that run parts of the site. Each starts with notes on how it works.',
        h('div.doc-list', RAW_FILES.filter(r => S.byPath.has(r[0])).map(r => h('a.doc-row', { href: '#/files/' + encodeURIComponent(r[0]) },
          h('div.dr-icon', icon('list')), h('div.dr-text', h('b', r[1]), h('small', r[2])), h('span.dr-go', 'Edit'))))));
      return;
    }
    if (!S.byPath.has(path) || !/^content\/.+\.txt$/.test(path)) return notFound();
    loading();
    const text = await getText(path);
    const info = RAW_FILES.find(r => r[0] === path) || [path, basename(path), ''];
    const ed = { orig: text, sha: S.byPath.get(path).sha, cur: text };
    const ta = h('textarea.raw.grow', { value: text, spellcheck: false });
    ta.addEventListener('input', () => { ed.cur = ta.value; autoGrow(ta); changedSoon(); });
    ed.isDirty = () => ed.cur !== ed.orig;
    ed.apply = t => { ta.value = ed.cur = t; autoGrow(ta); refreshSaveBar(); }; // (sbAdmin)
    ed.discard = async () => {
      if (!await confirmBox('Discard your changes?', 'The file goes back to how it was.', 'Discard changes', true)) return;
      ta.value = ed.cur = ed.orig; autoGrow(ta); refreshSaveBar();
    };
    ed.save = async () => {
      const t = ed.cur.endsWith('\n') ? ed.cur : ed.cur + '\n';
      try {
        await commit([{ path, text: t }], 'Update ' + basename(path), { [path]: ed.sha });
        ed.orig = ed.cur = t; ta.value = t; ed.sha = S.byPath.get(path).sha;
        toast('Saved ' + info[1].toLowerCase());
      } catch (e) { toast(e.message, { bad: true }); }
      refreshSaveBar();
    };
    main.replaceChildren(page(h('a', { href: '#/files' }, 'Menu & addresses'), info[1], info[2], ta));
    growAll(main);
    setEditor(ed);
  }

  // ------------------------------------------------------------------ inquiries
  // Trip letters and enquiry forms from the website. They are kept by the inquiry box, a Cloudflare
  // Worker (worker/ in the project) at the address inquiry_api in settings.txt. The team signs in to it
  // with their own email and password (the Team page), apart from saving the website's files.
  // the way a letter goes (2026-12-07): the reply carries the itinerary ("replied" = Itinerary sent), they like it and
  // book (Booked: from then on they're under Client trips), or they don't (Closed)
  const INQ_STATUS = [['new', 'New'], ['replied', 'Itinerary sent'], ['booked', 'Booked'], ['closed', 'Closed']];
  const inq = { items: null, counts: {}, more: false, filter: 'new', q: '', error: null };
  const inqBase = () => String(S.cfg.inquiry_api || '').replace(/\/+$/, '');

  // the sign-in pass the inquiry box hands out, kept in this browser
  const INQ_KEY = 'sbInquiryPass';
  const inqAuth = {
    token: '',
    user: null, // {id, email, name} once checked
    load() {
      try { inqAuth.token = sessionStorage.getItem(INQ_KEY) || localStorage.getItem(INQ_KEY) || ''; } catch (e) { /* storage blocked */ }
    },
    set(token, remember) {
      inqAuth.token = token;
      try {
        (remember ? localStorage : sessionStorage).setItem(INQ_KEY, token);
        (remember ? sessionStorage : localStorage).removeItem(INQ_KEY);
      } catch (e) { /* private window: keep it in memory only */ }
    },
    clear() {
      inqAuth.token = '';
      inqAuth.user = null;
      inq.items = null;
      plan.items = null;
      trip.items = null;
      try { localStorage.removeItem(INQ_KEY); sessionStorage.removeItem(INQ_KEY); } catch (e) { /* nothing stored */ }
      stopWatch();
      setInquiryBadge();
    },
  };

  async function inqApi(method, path, query, body) {
    let r;
    try {
      r = await fetch(inqBase() + path + (query || ''), {
        method, cache: 'no-store',
        headers: Object.assign({ Accept: 'application/json' },
          inqAuth.token ? { Authorization: 'Bearer ' + inqAuth.token } : {},
          body ? { 'Content-Type': 'application/json' } : {}),
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      const err = new Error('Could not reach the inquiry box. Check the internet connection, or its address under Settings.');
      err.status = 0;
      throw err;
    }
    const data = await r.json().catch(() => null);
    if (!r.ok || !data) {
      const e = new Error((data && (data.error || data.message)) || 'The inquiry box did not answer (' + r.status + ').');
      e.status = r.status;
      e.setup = data && data.setup;
      e.conflict = data && data.conflict;
      if (r.status === 401 && data && data.signin) { // the sign-in ran out or was ended: sign in again
        inqAuth.clear();
        if (S.started) setTimeout(() => teamLogin(e.message), 0);
      }
      throw e;
    }
    return data;
  }

  async function loadInquiries() {
    const d = await inqApi('GET', '/api/inquiries');
    inq.items = d.items; inq.counts = d.counts || {}; inq.more = !!d.more; inq.error = null;
    setInquiryBadge();
    return d;
  }

  function setInquiryBadge() {
    deskBadge(); // and the red number on the desktop app's taskbar button
    const a = document.querySelector('.nav-link[data-route="#/inquiries"]');
    if (!a) return;
    const n = inq.counts.new || 0;
    let b = a.querySelector('.nav-badge');
    if (!n) { if (b) b.remove(); return; }
    if (!b) { b = h('b.nav-badge'); a.append(b); }
    b.textContent = n > 99 ? '99+' : n;
    b.title = plural(n, 'new inquiry', 'new inquiries');
  }

  const whenText = iso => {
    const t = new Date(iso);
    if (isNaN(t)) return '';
    const mins = Math.round((Date.now() - t) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return mins + ' min ago';
    if (mins < 60 * 24 && t.getDate() === new Date().getDate()) return Math.round(mins / 60) + ' h ago';
    const y = new Date(Date.now() - 864e5);
    if (t.toDateString() === y.toDateString()) return 'yesterday';
    return t.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: t.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  };
  const fullDate = iso => { const t = new Date(iso); return isNaN(t) ? '' : t.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' }); };
  const waDigits = p => { const d = String(p || '').replace(/[^\d+]/g, '').replace(/^00/, '+'); return d.replace(/\D/g, '').length >= 8 ? d.replace(/\D/g, '') : ''; };
  // a travel agent's form from /travel-agents/ (build.py agent_form): the agency is the first line of its message
  const isAgent = it => (it.data || {}).form === 'Agent form';
  const agencyOf = it => ((/^Agency: (.+)$/m.exec((it.data || {}).message || '') || [])[1] || '').trim();
  const inqTrip = it => {
    const d = it.data || {};
    if (isAgent(it)) return ['Travel agent', agencyOf(it)].filter(Boolean).join(' · ');
    return [d.tour || (d.form === 'Letter' ? 'Trip plan' : 'Enquiry'), daysText(d.days), d.arrival || d.arrival_date].filter(Boolean).join(' · ');
  };
  const daysText = v => (/^\d+$/.test(v || '') ? plural(+v, 'day') : v);
  // a travel agent gets an answer rather than an itinerary, so theirs says Replied
  const statusName = (s, it) => (s === 'replied' && it && isAgent(it) ? 'Replied' : (INQ_STATUS.find(x => x[0] === s) || [s, s])[1]);
  const statusPill = (s, it) => h('span.inq-pill.' + s, statusName(s, it));

  function inquiryBlocked(e) {
    if (!inqBase()) {
      return h('div.note', h('b', 'The inquiry box isn’t connected yet.'),
        ' Add its address under ', h('a', { href: '#/settings' }, 'Settings'), ' → Inquiry box address (it ends in .workers.dev). ',
        'Until then, letters and forms only arrive by email, if the Web3Forms key is filled in.');
    }
    if (e && e.status === 503 && e.setup === 'off') {
      return h('div.note', h('b', 'Making accounts is switched off. '), e.message);
    }
    if (e && e.status === 503) {
      return h('div.note', h('b', 'The inquiry box can’t reach its database.'),
        ' In Cloudflare open the Worker → Bindings and check that ', h('code', 'DB'), ' is connected to the sunbird-inquiries database.');
    }
    return h('div.note', h('b', 'The inquiries could not be loaded. '), (e && e.message) || '');
  }

  // the sign-in screen for the whole panel: sign in with your team email and password, or make an
  // account with the setup code. The inquiry box on Cloudflare checks it.
  function teamLogin(note) {
    clearInterval(publishTimer);
    S.started = false;
    app.replaceChildren(h('div.login', h('div.login-box',
      h('img.login-logo', { src: siteBase + '/img/logo.png', alt: 'Sunbird Lanka Tours' }),
      h('h1', 'Admin'),
      inqSignIn(() => start(), note))));
  }

  async function signOutAll() {
    try { if (inqAuth.token) await inqApi('POST', '/api/logout', ''); } catch (e) { /* signed out here anyway */ }
    inqAuth.clear();
    if (S.be && S.be.mode === 'github') S.be.signOut();
    location.reload();
  }

  // the sign-in form; done() runs once signed in
  function inqSignIn(done, error) {
    const box = h('div.signin');
    const draw = (mode, msgText) => {
      const field = (label, input, help) => h('label.field', h('span.f-label', label), input, help ? h('span.f-help', help) : null);
      const code = h('input', { type: 'password', autocomplete: 'off' });
      const name = h('input', { type: 'text', autocomplete: 'name' });
      const email = h('input', { type: 'email', autocomplete: 'username', placeholder: 'you@sunbirdtours.lk' });
      const pass = h('input', { type: 'password', autocomplete: mode === 'in' ? 'current-password' : 'new-password' });
      const remember = h('input', { type: 'checkbox', checked: true });
      const msg = h('p.login-error', msgText || '');
      const btn = h('button.btn.gold', { type: 'submit' }, mode === 'in' ? 'Sign in' : 'Make my account');
      const form = h('form.inq-login-form',
        mode === 'in'
          ? [field('Email', email), field('Password', pass)]
          : [field('Setup code', code, 'The secret called SETUP_CODE that you added to the inquiry box in Cloudflare.'),
            field('Your name', name), field('Email', email),
            field('Password', pass, '8 characters or more. If this email is already on the team, this sets a new password for it.')],
        h('label.check', remember, ' Stay signed in on this device'),
        h('div.inq-login-bar', btn,
          h('button.link-btn', { type: 'button', onclick: () => draw(mode === 'in' ? 'setup' : 'in') },
            mode === 'in' ? 'First time, or forgot your password?' : 'Back to sign in')),
        msg);
      form.addEventListener('submit', async ev => {
        ev.preventDefault();
        btn.disabled = true;
        msg.textContent = mode === 'in' ? 'Checking…' : 'Making the account…';
        try {
          const d = mode === 'in'
            ? await inqApi('POST', '/api/login', '', { email: email.value, password: pass.value })
            : await inqApi('POST', '/api/setup', '', { code: code.value, name: name.value, email: email.value, password: pass.value });
          inqAuth.set(d.token, remember.checked);
          inqAuth.user = d.user;
          markTeamDevice();
          inq.items = null;
          await done();
          toast(mode === 'in' ? 'Signed in as ' + (d.user.name || d.user.email)
            : (d.reset ? 'New password set' : 'Account made') + ' · signed in as ' + (d.user.name || d.user.email));
        } catch (e) {
          btn.disabled = false;
          msg.textContent = e.message;
        }
      });
      box.replaceChildren(
        h('p.signin-help', mode === 'in'
          ? 'Sign in with your own team email and password.'
          : 'Make an account with the setup code: for the first account, or to set a new password when one is forgotten.'),
        form);
      setTimeout(() => (mode === 'in' ? email : code).focus(), 0);
    };
    draw('in', error);
    return box;
  }

  async function viewInquiries(id) {
    const blank = body => main.replaceChildren(page('Website', 'Inquiries', 'Trip letters and enquiry forms sent from the website.', body));
    if (!inqBase()) return blank(inquiryBlocked(null));
    if (!inqAuth.token) return teamLogin();
    if (!inq.items) {
      loading('Opening the inquiry box…');
      try { await loadInquiries(); } catch (e) {
        inq.error = e;
        if (e.status === 401) return; // the sign-in screen is shown
        return blank(inquiryBlocked(e));
      }
    }
    if (id) {
      // a letter newer than the list in memory: fetch the list again
      if (!inq.items.some(x => x.id === Number(id))) await loadInquiries().catch(() => { /* "not found" says it */ });
      // the client trips too: the one made for this inquiry holds its itinerary link
      if (!trip.items) await loadTrips().catch(() => { /* the page says so where the itinerary goes */ });
      return viewInquiry(Number(id));
    }

    const chips = h('div.inq-chips');
    const search = h('input.search', { type: 'search', placeholder: 'Search names, emails, tours…', value: inq.q });
    const list = h('div.doc-list.inq-list');
    const draw = () => {
      const all = inq.items.length;
      // "Travel agents" keeps the agents' forms apart (they show under New, Replied… too, so none is missed)
      const counts = Object.assign({ all, agents: inq.items.filter(isAgent).length }, inq.counts);
      chips.replaceChildren(...INQ_STATUS.concat([['all', 'All'], ['agents', 'Travel agents']]).map(([k, label]) => h('button.inq-chip' + (inq.filter === k ? '.on' : ''),
        { type: 'button', onclick: () => { inq.filter = k; draw(); } }, label, h('b', String(counts[k] || 0)))));
      const q = inq.q.trim().toLowerCase();
      const rows = inq.items.filter(it => (inq.filter === 'all' || it.status === inq.filter || (inq.filter === 'agents' && isAgent(it)))
        && (!q || [it.name, it.email, it.phone, it.country, it.tour, (it.data || {}).message, it.note].join(' ').toLowerCase().includes(q)));
      if (!rows.length) {
        list.replaceChildren(h('p.inq-empty', q ? 'Nothing matches that search.'
          : inq.filter === 'new' ? 'No new inquiries. New letters and forms from the website appear here.' : 'Nothing here yet.'));
        return;
      }
      list.replaceChildren(...rows.map(it => h('a.doc-row.inq-row' + (it.status === 'new' ? '.unread' : ''), { href: '#/inquiries/' + it.id },
        h('div.inq-av' + (isAgent(it) ? '.agent' : ''), (it.name || '?').trim().charAt(0).toUpperCase()),
        h('div.dr-text', h('b', it.name, it.country ? h('span.inq-country', ' · ' + it.country) : null), h('small', inqTrip(it))),
        h('div.inq-side', h('small.inq-when', { title: fullDate(it.created) }, whenText(it.created)), statusPill(it.status, it)))));
    };
    search.addEventListener('input', debounce(() => { inq.q = search.value; draw(); }, 120));
    const reload = async () => {
      setStatus('busy', 'Checking for new letters…');
      try { await loadInquiries(); draw(); setStatus('ok', 'Up to date'); } catch (e) { toast(e.message, { bad: true }); setStatus('bad', 'Could not check'); }
    };
    draw();
    main.replaceChildren(page('Website', 'Inquiries', 'Trip letters and enquiry forms sent from the website, newest first. Open one, reply with the itinerary, and mark it Booked when they say yes.',
      h('div.list-bar', chips, h('div.inq-tools', search, h('button.btn.sm', { type: 'button', onclick: reload }, 'Refresh'))),
      list,
      inq.more ? h('p.muted.small', 'Showing the newest 300.') : null));
  }

  function viewInquiry(id) {
    const it = inq.items.find(x => x.id === id);
    if (!it) return notFound();
    const d = it.data || {};
    const back = h('a', { href: '#/inquiries' }, 'Inquiries');
    const first = (it.name || '').trim().split(/\s+/)[0] || '';
    const subject = 'Re: ' + (it.subject || (d.tour ? 'Your ' + d.tour + ' enquiry' : 'Your trip to Sri Lanka')).replace(/\s+–\s+[^–]*$/, '');
    // the client trip made for this letter (one per inquiry): it holds the itinerary link that goes with the reply,
    // and once they book it's their page under Client trips
    const tr = trip.items && trip.items.find(t => t.inquiry === it.id);
    const linkReady = !!(tr && tr.has_pdf && tr.active);
    const mail = 'mailto:' + encodeURIComponent(it.email) + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent('Dear ' + first + ',\n\n'
      + (linkReady ? 'Here is the itinerary we made for you:\n' + tr.link + '\n\nYou can open it on your phone, save the PDF and share the link with everyone travelling with you.\n\n' : ''));
    const wa = waDigits(it.phone);
    const waHref = linkReady ? tripWa(Object.assign({}, tr, { client: first || tr.client, phone: tr.phone || it.phone })) : 'https://wa.me/' + wa;
    // sending the reply with the link in it marks the letter Itinerary sent
    const replied = () => { if (linkReady && it.status === 'new') setStatusTo('replied'); };

    const setStatusTo = async s => {
      if (s === it.status) return;
      const was = it.status;
      try {
        await inqApi('PATCH', '/api/inquiries', '', { id: it.id, status: s });
        it.updated_by = 'You';
        it.updated = new Date().toISOString();
        inq.counts[was] = Math.max(0, (inq.counts[was] || 1) - 1);
        inq.counts[s] = (inq.counts[s] || 0) + 1;
        it.status = s;
        setInquiryBadge();
        if (s === 'booked' || was === 'booked') return handOver(s === 'booked');
        drawStatus();
        toast('Marked ' + statusName(s, it).toLowerCase());
      } catch (e) { toast(e.message, { bad: true }); }
    };
    inqOpen = { id: it.id, setStatusTo }; // (sbAdmin.inquiries.status)
    const seg = h('div.seg');
    const drawStatus = () => seg.replaceChildren(...INQ_STATUS.map(([k]) => h('button' + (it.status === k ? '.on.' + k : ''),
      { type: 'button', 'aria-pressed': it.status === k ? 'true' : 'false', onclick: () => setStatusTo(k) }, statusName(k, it))));
    drawStatus();

    // their trip, with what this letter says already filled in
    const travellers = d.travellers || [d.adults && plural(+d.adults || 0, 'adult'), +d.children ? plural(+d.children, 'child', 'children') : ''].filter(Boolean).join(', ');
    const MON3 = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const dayOf = v => { // "2027-03-12" or "12 March 2027" (the letter)
      if (/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return v;
      const m = /^(\d{1,2})\s+([a-z]+)\s+(\d{4})$/i.exec(String(v || '').trim());
      const mi = m ? MON3.indexOf(m[2].slice(0, 3).toLowerCase()) : -1;
      return mi < 0 ? '' : m[3] + '-' + String(mi + 1).padStart(2, '0') + '-' + String(+m[1]).padStart(2, '0');
    };
    const tripFromLetter = () => {
      const from = dayOf(d.arrival_date) || dayOf(d.arrival);
      const days = parseInt((String(d.days || '').match(/\d+/) || [''])[0], 10);
      return { inquiry: it.id, client: it.name || '', phone: it.phone || '', email: it.email || '', country: d.country || '', tour: d.tour || '',
        from, to: from && days > 0 ? addDaysIso(from, days - 1) : '', people: travellers };
    };
    const keepTrip = item => {
      if (!trip.items) trip.items = [];
      const i = trip.items.findIndex(t => t.id === item.id);
      if (i < 0) trip.items.unshift(item); else trip.items[i] = item;
    };
    const tripsError = e => (e.status === 404 ? 'The inquiry box doesn’t have client trips yet: it has to be sent to Cloudflare again.' : e.message);
    const again = () => { if (location.hash === '#/inquiries/' + it.id) viewInquiry(id); };

    // Booked: they move to Client trips (the trip holding their itinerary, or a new one with the letter's details).
    // Taken back: they leave it again, and the trip waits here.
    const handOver = async yes => {
      if (!yes) { toast('Marked ' + statusName(it.status, it).toLowerCase() + '. ' + (tr ? 'Their trip is off the Client trips list.' : '')); return again(); }
      let item = tr;
      try {
        if (!item) { item = (await inqApi('POST', '/api/trips', '', tripFromLetter())).item; keepTrip(item); }
        toast('Booked · ' + (it.name ? it.name + ' is' : 'they’re') + ' in Client trips now', { link: ['Open', '#/trips/' + item.id] });
      } catch (e) { toast('Marked booked, but their client trip could not be made: ' + tripsError(e), { bad: true }); }
      again();
    };

    // ---- the itinerary that goes with the reply: drop the PDF, the link is made, the reply buttons carry it
    const itinCard = () => {
      if (!trip.items) {
        return h('section.card', h('div.card-head', h('h2', 'Itinerary')),
          h('div.note', h('b', 'Client trips could not be loaded, '), 'so the itinerary can’t be added here right now. Open ', h('a', { href: '#/trips' }, 'Client trips'), ' to see why.'));
      }
      const bar = h('div.tr-progress', { hidden: true }, h('i'));
      const progress = p => { bar.firstChild.style.width = Math.round(p * 100) + '%'; };
      const upload = async (fl, text, drop) => {
        bar.hidden = false;
        drop.show('Uploading ' + fl.name + '…');
        try {
          let item;
          if (tr) item = (await tripSend('/api/trips/pdf', '?id=' + tr.id, fl, { file: fl.name }, progress)).item;
          else {
            const r = await tripSend('/api/trips', '', fl, Object.assign(tripFromLetter(), { file: fl.name }), progress);
            item = r.item; // made from another computer meanwhile: give that one the PDF
            if (r.existed) item = (await tripSend('/api/trips/pdf', '?id=' + item.id, fl, { file: fl.name }, progress)).item;
          }
          keepTrip(item);
          toast(tr && tr.has_pdf ? 'New PDF uploaded. The same link now shows it.' : 'The link is ready. Reply by email or WhatsApp: it’s in the message.');
          again();
        } catch (e) { bar.hidden = true; drop.show(text); toast(tripsError(e), { bad: true }); }
      };
      if (!tr || !tr.has_pdf) {
        const text = 'Drop the itinerary PDF here, or click to choose it';
        const drop = pdfDrop(text, fl => upload(fl, text, drop));
        return h('section.card.inq-itin', h('div.card-head', h('h2', 'Itinerary'),
          h('p.card-help', tr && tr.put_away ? 'Put away ' + whenText(tr.put_away) + ': the PDF was removed to free space. Upload one again to use the same link.'
            : 'Make the plan in Word as usual, save it as a PDF and drop it here. You get a link for ' + (first || 'them') + ', and the reply buttons above put it in the message.')),
        drop.box, bar);
      }
      const text = 'Changed the plan? Drop the new PDF here: the link stays the same, so there’s nothing new to send.';
      const drop = pdfDrop(text, async fl => {
        if (!await confirmBox('Replace the PDF?', '“' + fl.name + '” takes the place of “' + (tr.file_name || 'the old PDF') + '”. The link stays the same, so '
          + (first || 'they') + ' see the new version as soon as it’s uploaded.', 'Replace')) return;
        upload(fl, text, drop);
      });
      return h('section.card.inq-itin', h('div.card-head', h('h2', 'Itinerary'), seenHelp(tr)), seenList(tr),
      tr.active ? null : h('div.note', h('b', 'This link is switched off. '), 'Switch it on again on ', h('a', { href: '#/trips/' + tr.id }, 'their trip page'), '.'),
      h('div.tr-link', h('input', { type: 'text', readOnly: true, value: tr.link, onfocus: e => e.target.select() }),
        h('button.btn', { type: 'button', onclick: () => copyLink(tr.link) }, icon('copy'), 'Copy link'),
        h('a.btn', { href: tr.link + '?team', target: '_blank', rel: 'noopener', title: 'See the page they see (your visit isn’t counted)' }, icon('ext'), 'See their page')),
      h('p.tr-file', icon('page'), h('b', tr.file_name || 'itinerary.pdf'), ' · ' + kb(tr.size) + (tr.version > 1 ? ' · version ' + tr.version : '')),
      drop.box, bar);
    };

    const facts = [
      ['Email', h('a', { href: 'mailto:' + it.email }, it.email)],
      ['Phone / WhatsApp', it.phone ? (wa ? h('a', { href: 'https://wa.me/' + wa, target: '_blank', rel: 'noopener' }, it.phone) : it.phone) : null],
      ['Agency', isAgent(it) ? agencyOf(it) : null],
      ['Country', d.country],
      ['Travellers', travellers],
      ['Arriving', d.arrival || d.arrival_date],
      ['Length', daysText(d.days)],
      ['Dates', d.dates],
      ['They’d love', d.interests],
      ['Tour', d.tour],
      ['Sent from', d.page ? h('a', { href: d.page, target: '_blank', rel: 'noopener' }, d.page.replace(/^https?:\/\/[^/]+/, '') || '/') : null],
      ['Last changed', it.updated_by ? it.updated_by + (it.updated ? ' · ' + whenText(it.updated) : '') : null],
    ].filter(f => f[1]);

    const noteBox = h('textarea.grow', { rows: 3, value: it.note || '', placeholder: 'Only the team sees this. For example: sent the 10-day plan, waiting for dates.' });
    const noteBtn = h('button.btn.sm', { type: 'button', disabled: true }, 'Save note');
    noteBox.addEventListener('input', () => { noteBtn.disabled = noteBox.value === (it.note || ''); autoGrow(noteBox); });
    noteBtn.addEventListener('click', async () => {
      noteBtn.disabled = true;
      try { await inqApi('PATCH', '/api/inquiries', '', { id: it.id, note: noteBox.value }); it.note = noteBox.value; toast('Note saved'); } catch (e) { noteBtn.disabled = false; toast(e.message, { bad: true }); }
    });
    const del = async () => {
      if (!await confirmBox('Delete this inquiry?', 'The letter from ' + (it.name || 'this traveller') + ' is removed for good. This can’t be undone.', 'Delete', true)) return;
      try {
        await inqApi('DELETE', '/api/inquiries', '?id=' + it.id);
        inq.items = inq.items.filter(x => x !== it);
        inq.counts[it.status] = Math.max(0, (inq.counts[it.status] || 1) - 1);
        setInquiryBadge();
        toast('Inquiry deleted');
        location.hash = '#/inquiries';
      } catch (e) { toast(e.message, { bad: true }); }
    };

    main.replaceChildren(page(back, it.name || 'Inquiry', [d.form === 'Letter' ? 'Trip letter' : isAgent(it) ? 'Travel agent' : 'Enquiry form', fullDate(it.created)].filter(Boolean).join(' · '),
      h('div.inq-actions',
        h('a.btn.gold', { href: mail, onclick: replied, title: linkReady ? 'Opens your email with the itinerary link in it' : null }, icon('mail'), 'Reply by email'),
        wa || linkReady ? h('a.btn', { href: waHref, target: '_blank', rel: 'noopener', onclick: replied,
          title: linkReady ? 'Opens WhatsApp with the itinerary link in the message' : 'Opens WhatsApp with ' + it.phone }, icon('chat'), 'WhatsApp') : null,
        it.status === 'booked' && tr ? h('a.btn', { href: '#/trips/' + tr.id }, icon('link'), 'Their client trip') : null,
        h('div.spacer'), seg),
      itinCard(),
      h('div.inq-detail',
        h('section.card.inq-letter', h('div.card-head', h('h2', d.form === 'Letter' ? 'Their letter' : 'Their message')),
          h('div.inq-msg', d.message || '(no message)')),
        h('section.card', h('div.card-head', h('h2', 'Details')),
          h('dl.inq-facts', facts.map(([k, v]) => [h('dt', k), h('dd', v)])))),
      h('section.card', h('div.card-head', h('h2', 'Notes for the team')), noteBox, h('p.inq-note-bar', noteBtn)),
      h('p', h('button.btn.danger-text.sm', { type: 'button', onclick: del }, 'Delete this inquiry'))));
    growAll(main);
  }

  // ------------------------------------------------------------------ team
  // Who may use the admin panel: each person signs in with their own email and password.
  async function viewTeam() {
    const blank = body => main.replaceChildren(page('Website', 'Team', 'Who can sign in to the admin panel.', body));
    if (!inqBase()) return blank(inquiryBlocked(null));
    if (!inqAuth.token) return teamLogin();
    loading('Opening the team list…');
    let d;
    try { d = await inqApi('GET', '/api/team'); } catch (e) {
      if (e.status === 401) return; // the sign-in screen is shown
      return blank(inquiryBlocked(e));
    }
    const me = d.items.find(m => m.id === d.me) || { id: d.me, name: '', email: '' };
    const who = m => m.name || m.email;
    const field = (label, input, help) => h('label.field', h('span.f-label', label), input, help ? h('span.f-help', help) : null);

    // you: a new password, or sign out
    const cur = h('input', { type: 'password', autocomplete: 'current-password' });
    const fresh = h('input', { type: 'password', autocomplete: 'new-password' });
    const pwBtn = h('button.btn.sm', { type: 'submit' }, 'Change my password');
    const pwForm = h('form.fields', field('Current password', cur), field('New password', fresh, '8 characters or more.'),
      h('div.field.wide.inq-login-bar', pwBtn));
    pwForm.addEventListener('submit', async ev => {
      ev.preventDefault();
      pwBtn.disabled = true;
      try {
        await inqApi('PATCH', '/api/team', '', { id: me.id, current: cur.value, password: fresh.value });
        cur.value = fresh.value = '';
        toast('Password changed. Your other devices are signed out.');
      } catch (e) { toast(e.message, { bad: true }); }
      pwBtn.disabled = false;
    });
    // everyone on the team
    const list = h('div.doc-list.team-list');
    const drawList = () => list.replaceChildren(...d.items.map(m => {
      const row = h('div.doc-row.team-row');
      const av = () => h('div.inq-av', (who(m) || '?').trim().charAt(0).toUpperCase());
      const setPw = () => {
        const inp = h('input', { type: 'text', autocomplete: 'off', placeholder: 'New password, 8 characters or more' });
        const save = h('button.btn.sm.gold', { type: 'submit' }, 'Save');
        const f = h('form.team-pw', inp, save, h('button.btn.sm.ghost', { type: 'button', onclick: () => plain() }, 'Cancel'));
        f.addEventListener('submit', async ev => {
          ev.preventDefault();
          save.disabled = true;
          try {
            await inqApi('PATCH', '/api/team', '', { id: m.id, password: inp.value });
            toast('New password set for ' + who(m) + '. Tell them yourself.');
            plain();
          } catch (e) { save.disabled = false; toast(e.message, { bad: true }); }
        });
        row.replaceChildren(av(), h('div.dr-text', h('b', who(m)), f));
        inp.focus();
      };
      const remove = async () => {
        if (!await confirmBox('Remove ' + who(m) + '?', 'They won’t be able to sign in to the inquiries any more.', 'Remove', true)) return;
        try {
          await inqApi('DELETE', '/api/team', '?id=' + m.id);
          d.items = d.items.filter(x => x !== m);
          drawList();
          toast(who(m) + ' removed');
        } catch (e) { toast(e.message, { bad: true }); }
      };
      const plain = () => row.replaceChildren(...[av(),
        h('div.dr-text', h('b', who(m), m.id === d.me ? h('span.inq-country', ' · you') : null),
          h('small', [m.name ? m.email : null, m.last_login ? 'last signed in ' + whenText(m.last_login) : 'hasn’t signed in yet'].filter(Boolean).join(' · '))),
        m.id === d.me ? null : h('div.team-acts',
          h('button.btn.sm', { type: 'button', onclick: setPw }, 'New password'),
          h('button.btn.sm.danger-text', { type: 'button', onclick: remove }, 'Remove'))].filter(Boolean));
      plain();
      return row;
    }));
    drawList();

    // add someone
    const nName = h('input', { type: 'text', autocomplete: 'off' });
    const nEmail = h('input', { type: 'email', autocomplete: 'off' });
    const nPass = h('input', { type: 'text', autocomplete: 'off' });
    const addBtn = h('button.btn.gold.sm', { type: 'submit' }, icon('plus'), 'Add to the team');
    teamOpen = { fill: (name, email) => { nName.value = name || ''; nEmail.value = email || ''; nPass.scrollIntoView({ block: 'center' }); nPass.focus(); } };
    const addForm = h('form.fields', field('Name', nName), field('Email', nEmail),
      field('A password for them', nPass, '8 characters or more. Tell it to them yourself, for example on WhatsApp. They can change it on this page.'),
      h('div.field.wide.inq-login-bar', addBtn));
    addForm.addEventListener('submit', async ev => {
      ev.preventDefault();
      addBtn.disabled = true;
      try {
        const r = await inqApi('POST', '/api/team', '', { name: nName.value, email: nEmail.value, password: nPass.value });
        d.items.push(r.item);
        d.items.sort((a, b) => who(a).localeCompare(who(b)));
        drawList();
        nName.value = nEmail.value = nPass.value = '';
        toast(who(r.item) + ' can now sign in');
      } catch (e) { toast(e.message, { bad: true }); }
      addBtn.disabled = false;
    });

    main.replaceChildren(page('Website', 'Team', 'Everyone here can sign in to the admin panel, each with their own email and password.',
      h('section.card', h('div.card-head', h('h2', 'You'),
        h('p.card-help', 'Signed in as ', h('b', who(me)), me.name ? ' (' + me.email + ')' : '', '. ',
          h('button.link-btn', { type: 'button', onclick: signOutAll }, 'Sign out'))), pwForm),
      h('section.card', h('div.card-head', h('h2', 'The team')), list),
      h('section.card', h('div.card-head', h('h2', 'Add someone'),
        h('p.card-help', 'Everyone on the team can change the website and read every inquiry, so only add people you trust.')), addForm)));
  }

  // ------------------------------------------------------------------ client trips
  // One page per booked client: who they are and when they travel, their itinerary PDF sent as a link
  // (sunbirdtours.lk/itinerary/<key>), and after the trip a thank-you card with a page of its own
  // (sunbirdtours.lk/thanks/<key>, the same key). The inquiry box keeps it all in Cloudflare (the words in D1, the
  // PDFs and photos in Workers KV, 1 GB free), never in the website's files, which are public on GitHub
  // (worker/src/trips.js and thanks.js).
  const trip = { items: null, on: true, used: 0, space: 0, filter: 'all', form: false };
  const TRIP_MAX = 25 * 1048576;

  async function loadTrips() {
    const d = await inqApi('GET', '/api/trips');
    trip.items = d.items; trip.on = d.on !== false; trip.used = d.used || 0; trip.space = d.space || 0;
    return d;
  }

  // sends a file (an itinerary PDF, a photo, the card picture) to the inquiry box, with a progress bar (fetch
  // can't show how far an upload is); meta goes in the X-Trip header
  function tripSend(path, query, file, meta, onProgress, type) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('POST', inqBase() + path + (query || ''));
      x.setRequestHeader('Accept', 'application/json');
      x.setRequestHeader('Authorization', 'Bearer ' + inqAuth.token);
      x.setRequestHeader('Content-Type', type || 'application/pdf');
      if (meta) x.setRequestHeader('X-Trip', encodeURIComponent(JSON.stringify(meta)));
      x.upload.onprogress = e => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
      x.onload = () => {
        let data = null;
        try { data = JSON.parse(x.responseText); } catch (e) { /* not JSON */ }
        if (x.status >= 200 && x.status < 300 && data) return resolve(data);
        const err = new Error((data && (data.error || data.message)) || 'The inquiry box did not answer (' + x.status + ').');
        err.status = x.status;
        err.setup = data && data.setup;
        if (x.status === 401 && data && data.signin) { inqAuth.clear(); setTimeout(() => teamLogin(err.message), 0); }
        reject(err);
      };
      x.onerror = () => { const e = new Error('Could not reach the inquiry box. Check the internet connection and try again.'); e.status = 0; reject(e); };
      x.send(file);
    });
  }

  const tripName = it => it.client || it.title || it.file_name || 'Client trip';
  const tripMsg = it => (it.client ? 'Hello ' + it.client + ',' : 'Hello,') + '\n\nHere is your Sri Lanka itinerary from Sunbird Lanka Tours'
    + (it.title ? ' (' + it.title + ')' : '') + ':\n' + it.link
    + '\n\nYou can open it on your phone, save the PDF, and share the link with everyone travelling with you.';
  const tripWa = it => 'https://wa.me/' + waDigits(it.phone) + '?text=' + encodeURIComponent(tripMsg(it));
  const thanksMsg = it => (it.client ? 'Hello ' + it.client + ',' : 'Hello,') + '\n\nThank you for travelling with Sunbird Lanka Tours! '
    + 'We made you a little thank-you card with photos from your trip:\n' + it.thanks_link
    + '\n\nIf you enjoyed your time with us, a review on Tripadvisor or Google would mean a lot to us.';
  const thanksWa = it => 'https://wa.me/' + waDigits(it.phone) + '?text=' + encodeURIComponent(thanksMsg(it));
  const tripOpened = it => (it.opens ? 'Opened ' + plural(it.opens, 'time') + ' · last ' + whenText(it.last_open) : 'Not opened yet');
  // Who saw the itinerary (2026-12-07): each time the plan was really on someone's screen, the Worker keeps the time,
  // the country and the kind of device (never more; deleted a month after the trip). Here: one line per device and
  // country, and whether that's the country their letter came from.
  const regionNames = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch (e) { return null; } })();
  const countryName = c => { if (!c) return 'country unknown'; try { return (regionNames && regionNames.of(c)) || c; } catch (e) { return c; } };
  const COUNTRY_ALSO = { GB: ['uk', 'england', 'scotland', 'wales', 'northern ireland', 'great britain', 'britain'],
    US: ['usa', 'us', 'america', 'united states of america'], AE: ['uae'], NL: ['holland'], TR: ['turkey'], CZ: ['czech republic'],
    KR: ['korea'], RU: ['russia'], DE: ['deutschland'], CH: ['schweiz', 'suisse'] };
  const sameCountry = (c, text) => {
    const t = String(text || '').toLowerCase().replace(/^the\s+/, '').trim();
    return !!c && !!t && (t === countryName(c).toLowerCase() || (COUNTRY_ALSO[c] || []).includes(t));
  };
  const SEEN_HELP = 'Counted once the plan has been on their screen for a few seconds. Link previews, “See their page” and browsers where one of you is signed in to this panel aren’t counted.';
  const seenHelp = it => h('p.card-help', tripOpened(it) + '. ' + SEEN_HELP);
  function seenList(it) {
    const g = new Map();
    for (const x of it.seen || []) {
      const k = x.d + '|' + x.c;
      const o = g.get(k) || { d: x.d, c: x.c, n: 0, last: '' };
      o.n++;
      if (x.t > o.last) o.last = x.t;
      g.set(k, o);
    }
    if (!g.size) return null;
    return h('ul.tr-seen', [...g.values()].sort((a, b) => (a.last < b.last ? 1 : -1)).map(o => h('li',
      h('b', o.d), ' · ' + countryName(o.c) + ' · ' + plural(o.n, 'time') + ', last ' + whenText(o.last),
      sameCountry(o.c, it.country) ? h('span.tr-seen-tag.ok', '✓ same country as their letter')
        : o.c === 'LK' ? h('span.tr-seen-tag', 'maybe one of us?') : null)));
  }
  // this browser is the team's: when one of you opens a client's itinerary link here, it isn't counted (trips.js)
  const markTeamDevice = () => {
    try { document.cookie = 'sb_team=1; path=/itinerary; max-age=31536000; samesite=lax' + (location.protocol === 'https:' ? '; secure' : ''); } catch (e) { /* cookies blocked */ }
  };
  async function copyLink(link) {
    try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch (e) { window.prompt('Copy this link:', link); }
  }
  const tripButtons = (it, small) => [
    h('button.btn' + (small ? '.sm' : '.gold'), { type: 'button', onclick: () => copyLink(it.link) }, icon('copy'), small ? 'Copy' : 'Copy link'),
    h('a.btn' + (small ? '.sm' : ''), { href: tripWa(it), target: '_blank', rel: 'noopener', title: it.phone ? 'Opens WhatsApp with ' + it.phone : 'Opens WhatsApp: choose who to send it to' }, icon('chat'), small ? 'WhatsApp' : 'Send on WhatsApp'),
  ];

  // ---- the business profile's send card (#/profile): its first page, its one link, and a message to an agent
  const PROFILE_LINK = 'https://sunbirdtours.lk/profile';
  const PROFILE_PDF = '/profile/Sunbird-Lanka-Tours-Business-Profile.pdf'; // (business_profile.py names it)
  function profileSend() {
    const see = S.be.siteUrl('/profile/');
    // a small picture of the first page: the page itself, shrunk
    const frame = h('iframe', { src: see, title: 'The profile’s first page', tabIndex: -1, scrolling: 'no', loading: 'lazy' });
    frame.addEventListener('load', () => { try { frame.contentDocument.documentElement.classList.add('in-admin'); } catch (e) { /* another address: shown as it is */ } });
    const link = h('input', { type: 'text', value: PROFILE_LINK, readOnly: true, 'aria-label': 'The link', onclick: () => link.select() });
    const name = h('input', { type: 'text', placeholder: 'For example “Anna”', autocomplete: 'off' });
    const phone = h('input', { type: 'text', inputmode: 'tel', placeholder: 'With the country code', autocomplete: 'off' });
    const mail = h('input', { type: 'email', placeholder: 'name@agency.com', autocomplete: 'off' });
    const words = () => 'Hello' + (name.value.trim() ? ' ' + name.value.trim() : '') + ',\n\nThank you for your interest in working with Sunbird Lanka Tours. '
      + 'Here is our business profile:\n' + PROFILE_LINK + '\n\nSend us your client’s dates and wishes, and we’ll plan the trip with you.\n\nSunbird Lanka Tours';
    const msg = h('textarea.grow', { value: words(), rows: 7 });
    let own = false; // the team has typed in the message itself: the name box doesn't write over it any more
    msg.addEventListener('input', () => { own = true; autoGrow(msg); });
    const wa = h('a.btn.gold', { target: '_blank', rel: 'noopener' }, icon('chat'), 'Send on WhatsApp');
    const em = h('a.btn', {}, icon('mail'), 'Send by email');
    const links = () => {
      wa.href = 'https://wa.me/' + waDigits(phone.value) + '?text=' + encodeURIComponent(msg.value);
      em.href = 'mailto:' + encodeURIComponent(mail.value.trim()) + '?subject=' + encodeURIComponent('Business profile: Sunbird Lanka Tours') + '&body=' + encodeURIComponent(msg.value);
    };
    [name, phone, mail, msg].forEach(el => el.addEventListener('input', () => { if (el === name && !own) { msg.value = words(); autoGrow(msg); } links(); }));
    links();
    return h('section.card.bp-send',
      h('a.bp-shot', { href: see, target: '_blank', rel: 'noopener', title: 'Open the profile' }, frame),
      h('div.bp-do',
        h('div.card-head', h('h2', 'Send it to an agent'), h('p.card-help', 'One link for every agent. It opens on a phone or a computer, and they can save it as a PDF.')),
        h('div.tr-link', link,
          h('button.btn', { type: 'button', onclick: () => copyLink(PROFILE_LINK) }, icon('copy'), 'Copy link'),
          h('a.btn', { href: S.be.siteUrl(PROFILE_PDF), download: true }, icon('down'), 'Download PDF')),
        h('div.fields',
          tf('Agent’s name', name), tf('WhatsApp number', phone), tf('Email', mail), tf('Message', msg, null, true)),
        h('div.tr-end', wa, em)));
  }

  // ---- dates: where a trip is (no dates yet, coming up, on tour now, over)
  const isoDay = t => t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
  const dayNum = v => { const p = String(v || '').split('-'); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 864e5); };
  const addDaysIso = (v, n) => { const p = v.split('-'); return isoDay(new Date(+p[0], +p[1] - 1, +p[2] + n)); };
  function tripPhase(it) {
    const a = it.from || it.to, b = it.to || it.from;
    if (!a) return 'nodates';
    const now = isoDay(new Date());
    return now < a ? 'coming' : now <= b ? 'touring' : 'done';
  }
  // the trip is over and the guests haven't been thanked yet
  const toThank = it => tripPhase(it) === 'done' && !it.thanks_sent && !it.put_away;
  const tripDates = it => (it.from || it.to ? SunbirdCard.dateLine(it.from, it.to) : '');
  function phaseText(it) {
    const p = tripPhase(it), now = dayNum(isoDay(new Date()));
    if (p === 'nodates') return 'No dates yet';
    if (p === 'coming') { const n = dayNum(it.from || it.to) - now; return n === 1 ? 'Starts tomorrow' : 'Starts in ' + plural(n, 'day'); }
    if (p === 'touring') { const a = dayNum(it.from || it.to), b = dayNum(it.to || it.from); return 'On tour now · day ' + (now - a + 1) + ' of ' + (b - a + 1); }
    const n = now - dayNum(it.to || it.from);
    return n === 1 ? 'Ended yesterday' : n < 60 ? 'Ended ' + n + ' days ago' : 'Ended ' + plural(Math.round(n / 30.4), 'month') + ' ago';
  }
  // Client trips lists the clients who booked. A trip made from an inquiry holds the itinerary sent with the reply,
  // so it joins the list when the inquiry is marked Booked; one made here (no inquiry) is booked already. Trips made
  // before FLOW_FROM came from the old "Make a client trip" button, which was only for booked clients.
  const FLOW_FROM = '2026-12-07T06:40:00Z';
  function tripBooked(it) {
    if (!it.inquiry || String(it.created) < FLOW_FROM) return true;
    if (!inq.items) return false; // not known yet
    const q = inq.items.find(x => x.id === it.inquiry);
    return !q || q.status === 'booked'; // gone from the newest 300 (or deleted): settled long ago
  }
  const bookedTrips = () => (trip.items || []).filter(tripBooked);
  const TRIP_FILTERS = [
    ['all', 'All', () => true, null, 'No client trips yet. When they say yes, mark their inquiry Booked, or click “New client trip”.'],
    ['coming', 'Coming up', it => ['coming', 'nodates'].includes(tripPhase(it)), (a, b) => (a.from || a.to || '9').localeCompare(b.from || b.to || '9'), 'No trips coming up.'],
    ['touring', 'On tour now', it => tripPhase(it) === 'touring', (a, b) => (a.to || a.from).localeCompare(b.to || b.from), 'Nobody is on tour right now.'],
    ['done', 'Finished', it => tripPhase(it) === 'done', (a, b) => (b.to || b.from).localeCompare(a.to || a.from), 'No finished trips yet.'],
    ['thank', 'To thank', toThank, (a, b) => (a.to || a.from).localeCompare(b.to || b.from), 'Everyone whose trip is over has been thanked.'],
  ];
  const tripTile = () => {
    if (!trip.items) return 'Itineraries & thank-yous';
    const all = bookedTrips(), n = all.filter(toThank).length;
    return n ? n + ' to thank' : plural(all.length, 'trip');
  };
  // (a finished trip without an itinerary, such as a card for a past guest, needs no pill: it won't get one now)
  const pdfPill = it => (!it.has_pdf ? (it.put_away ? h('span.inq-pill', 'Put away') : tripPhase(it) === 'done' ? null : h('span.inq-pill', 'No itinerary yet'))
    : !it.active ? h('span.inq-pill', 'Itinerary link off')
    : it.opens ? h('span.inq-pill.replied', 'Itinerary opened') : h('span.inq-pill', 'Itinerary not opened'));
  const thanksPill = it => (it.thanks_sent ? h('span.inq-pill.booked', 'Thanked')
    : it.thanks ? h('span.inq-pill.new', 'Card not sent yet') : toThank(it) ? h('span.inq-pill.new', 'To thank') : null);

  // the tours on the website, offered when the tour is typed (any other name is fine too)
  const tourOptions = () => {
    let names = [];
    try { names = tourList().map(t => oneLine(t.title || '')).filter(Boolean); } catch (e) { /* the website isn't connected */ }
    return h('datalist#tr-tours', names.map(n => h('option', { value: n })));
  };
  const tf = (label, input, help, wide) => h('label.field' + (wide ? '.wide' : ''), h('span.f-label', label), input, help ? h('span.f-help', help) : null);
  // the guests' details as inputs (the new trip form and the trip page)
  function tripFields(v) {
    const inp = (k, attrs) => h('input', Object.assign({ type: 'text', autocomplete: 'off', value: v[k] || '' }, attrs));
    const f = {
      client: inp('client', { placeholder: 'For example: Anna & Tom Müller' }),
      phone: inp('phone', { placeholder: 'For example: +49 151 2345 6789' }),
      email: inp('email', { type: 'email', placeholder: 'For example: anna@example.com' }),
      country: inp('country', { placeholder: 'For example: Germany' }),
      tour: inp('tour', { list: 'tr-tours', placeholder: 'Pick a tour or type one' }),
      from: inp('from', { type: 'date' }),
      to: inp('to', { type: 'date' }),
      people: inp('people', { placeholder: 'For example: 2 adults, 1 child' }),
      title: inp('title', { placeholder: 'Your Sri Lanka itinerary' }),
      note: h('textarea.grow', { rows: 2, value: v.note || '', placeholder: 'Only the team sees this. For example: vegetarian, a birthday on day 5, the driver is Nimal.' }),
    };
    // the last day can't be before the first
    const keep = () => { f.to.min = f.from.value || ''; if (f.to.value && f.from.value && f.to.value < f.from.value) f.to.value = f.from.value; };
    f.from.addEventListener('change', keep);
    keep();
    f.note.addEventListener('input', () => autoGrow(f.note));
    return f;
  }
  const tripValues = f => { const o = {}; Object.keys(f).forEach(k => { o[k] = f[k].value.trim(); }); return o; };
  const datesWrong = v => {
    if (!(v.from && v.to && v.to < v.from)) return false;
    toast('The last day is before the first day. Please check the dates.', { bad: true });
    return true;
  };

  // a box to drop a PDF on (or click to choose one); pick(file) gets the file once it's checked
  function pdfDrop(text, pick) {
    const input = h('input', { type: 'file', accept: 'application/pdf,.pdf', hidden: true });
    const shown = h('span.tr-drop-text', text);
    const box = h('label.tr-drop', icon('upload'), shown, h('small', 'PDF, up to 25 MB'), input);
    const take = f => {
      if (!f) return;
      if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { toast('That isn’t a PDF. Save the itinerary as a PDF first.', { bad: true }); return; }
      if (f.size > TRIP_MAX) { toast('That PDF is ' + kb(f.size) + '. The most is 25 MB: save it again with smaller photos (in Word: Save as → PDF → Minimum size).', { bad: true }); return; }
      pick(f);
    };
    input.addEventListener('change', () => { take(input.files[0]); input.value = ''; });
    box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('drop'); });
    box.addEventListener('dragleave', () => box.classList.remove('drop'));
    box.addEventListener('drop', e => { e.preventDefault(); box.classList.remove('drop'); take(e.dataTransfer.files[0]); });
    return { box, show: t => { shown.textContent = t; } };
  }

  function tripsBlocked(e) {
    if (e && e.setup === 'kv') {
      return h('div.note', h('b', 'Client trips aren’t switched on yet. '), 'The inquiry box needs its KV space for the PDFs and photos (',
        h('code', 'npx wrangler kv namespace create sunbird-trips'), ', then send the inquiry box to Cloudflare again; README.md → Client trips).');
    }
    if (e && e.status === 404) {
      return h('div.note', h('b', 'The inquiry box doesn’t have client trips yet. '), 'Its new version (with trips.js) still has to be sent to Cloudflare with ', h('code', 'npx wrangler deploy'), '.');
    }
    return inquiryBlocked(e);
  }

  // ====================================================================== dashboard (2026-12-07)
  // Two parts. "Tours": what's on now and what's coming (it looks ahead, so no time picker). "Letters and
  // bookings": the letters that came in during the chosen time, how far each got, which tours and countries.
  // Every letter ever sent counts (the Worker's /api/stats: no names or messages); the trips come from Client
  // trips. The graphs are drawn here by hand: one blue for "booked", a grey for the rest; each has a table too.
  const dash = { stats: null, period: (() => { try { return localStorage.getItem('sbDashPeriod') || '90'; } catch (e) { return '90'; } })() };
  const DASH_PERIODS = [['30', 'Last 30 days'], ['90', 'Last 3 months'], ['365', 'Last 12 months'], ['all', 'All time']];
  const C_KEY = '#2773b7', C_REST = '#c8d3de';
  const fmt = n => Number(n || 0).toLocaleString('en');
  const pct = (a, b) => (b ? Math.round(a / b * 100) + '%' : '–');
  const svgEl = (tag, attrs, ...kids) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k in attrs || {}) if (attrs[k] != null) el.setAttribute(k, attrs[k]);
    for (const k of kids.flat()) if (k != null) el.append(k);
    return el;
  };
  const guestsOf = t => { const n = (String(t.people || '').match(/\d+/g) || []).reduce((a, x) => a + Number(x), 0); return n > 0 && n < 300 ? n : 0; };
  const daysAgo = iso => Math.max(0, Math.floor((Date.now() - new Date(iso)) / 864e5));

  // one tooltip for every graph: the number first, then what it is. The same shows on keyboard focus.
  let dashTip = null;
  window.addEventListener('hashchange', () => { if (dashTip) dashTip.hidden = true; });
  function tipOn(el, lines) {
    const show = e => {
      if (!dashTip) { dashTip = h('div.dash-tip', { role: 'tooltip' }); document.body.append(dashTip); }
      dashTip.replaceChildren(...lines().map(l => h('div', l[0] !== '' ? h('b', l[0]) : null, l[1] ? (l[0] !== '' ? ' ' : '') + l[1] : null)));
      dashTip.hidden = false;
      const r = el.getBoundingClientRect(), pointer = e && e.type === 'pointermove';
      const x = pointer ? e.clientX : r.left + r.width / 2, y = pointer ? e.clientY : r.top;
      const w = dashTip.offsetWidth, ht = dashTip.offsetHeight;
      dashTip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, x - w / 2)) + 'px';
      dashTip.style.top = (y - ht - 14 < 8 ? y + 20 : y - ht - 14) + 'px';
    };
    const hide = () => { if (dashTip) dashTip.hidden = true; };
    el.addEventListener('pointermove', show);
    el.addEventListener('focus', show);
    el.addEventListener('pointerleave', hide);
    el.addEventListener('blur', hide);
    el.setAttribute('tabindex', '0');
    el.setAttribute('aria-label', lines().map(l => l.filter(Boolean).join(' ')).join(', '));
  }

  // clean steps for the left-hand numbers (0, 5, 10…), never more than five lines
  function yScale(max) {
    const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000].find(s => max / s <= 4) || 10000;
    const top = Math.max(step, Math.ceil(max / step) * step), ticks = [];
    for (let v = 0; v <= top; v += step) ticks.push(v);
    return { top, ticks };
  }
  // a column with only its top corners rounded (the end that shows the number), square on the baseline
  const colPath = (x, y, w, ht, r) => (r
    ? `M${x},${y + ht}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + ht}Z`
    : `M${x},${y}h${w}v${ht}h${-w}Z`);

  // columns along time: each a stack from the baseline up (the "booked" part first), 2px of white between parts
  function columnChart(holder, buckets, colors, o) {
    const W = Math.max(260, holder.clientWidth || 600), H = o.height || 200, L = 36, R = 6, T = 10, B = 26;
    const pw = W - L - R, ph = H - T - B;
    const { top, ticks } = yScale(Math.max(1, ...buckets.map(b => b.values.reduce((a, v) => a + v, 0))));
    const y = v => T + ph - v / top * ph;
    const svg = svgEl('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'dash-svg', role: 'group', 'aria-label': o.label });
    for (const t of ticks) {
      svg.append(svgEl('line', { x1: L, x2: W - R, y1: Math.round(y(t)) + 0.5, y2: Math.round(y(t)) + 0.5, class: t ? 'grid' : 'base' }));
      svg.append(svgEl('text', { x: L - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'tick' }, fmt(t)));
    }
    const band = pw / buckets.length, bw = Math.max(3, Math.min(24, band * 0.62));
    const every = Math.max(1, Math.ceil((o.labelWidth || 44) / band));
    buckets.forEach((b, i) => {
      const cx = L + band * i + band / 2, last = b.values.reduce((k, v, j) => (v > 0 ? j : k), -1);
      let base = 0;
      b.values.forEach((v, j) => {
        if (!v) return;
        const y0 = y(base), y1 = y(base + v), ht = Math.max(1, y0 - y1 - (base > 0 ? 2 : 0));
        svg.append(svgEl('path', { d: colPath(cx - bw / 2, y1, bw, ht, j === last ? Math.min(4, bw / 2, ht) : 0), fill: colors[j] }));
        base += v;
      });
      if ((buckets.length - 1 - i) % every === 0) svg.append(svgEl('text', { x: cx, y: H - 7, 'text-anchor': 'middle', class: 'tick' }, b.label));
      const hit = svgEl('rect', { x: L + band * i, y: T, width: band, height: ph, class: 'hit' });
      tipOn(hit, () => o.tip(b));
      svg.append(hit);
    });
    holder.replaceChildren(svg);
  }

  // one row per name: a bar for the letters, its booked part first (blue), the figures at the end
  function rankBars(rows, unit) {
    const max = Math.max(1, ...rows.map(r => r.total));
    return h('div.dash-rank', rows.map(r => {
      const row = h('div.dr-row', h('span.dr-name', r.name),
        h('span.dr-track', r.booked ? h('i.key', { style: { width: r.booked / max * 100 + '%' } }) : null,
          r.total > r.booked ? h('i', { style: { width: (r.total - r.booked) / max * 100 + '%' } }) : null),
        h('span.dr-num', fmt(r.total), h('small', r.booked ? ' · ' + fmt(r.booked) + ' booked' : '')));
      tipOn(row, () => [[fmt(r.total), r.total === 1 ? unit : unit + 's'], [fmt(r.booked), 'booked'], ['', r.name]]);
      return row;
    }));
  }

  // a graph in a card, with a Table button that shows the same numbers as a table
  function dashCard(title, help, body, table, draw) {
    const holder = h('div.dash-body', body);
    const tableBox = h('div.dash-table-box', { hidden: true });
    const btn = h('button.btn.sm.dash-tbl', { type: 'button', 'aria-pressed': 'false', onclick: () => {
      const on = tableBox.hidden;
      tableBox.hidden = !on;
      holder.hidden = on;
      btn.setAttribute('aria-pressed', String(on));
      btn.textContent = on ? 'Graph' : 'Table';
      if (on && !tableBox.firstChild) {
        const [head, rows] = table();
        tableBox.append(h('table.dash-table', h('thead', h('tr', head.map(x => h('th', x)))),
          h('tbody', rows.map(r => h('tr', r.map(x => h('td', x)))))));
      }
    } }, 'Table');
    const card = h('section.card.dash-card', h('div.card-head.dash-head', h('div', h('h2', title), help ? h('p.card-help', help) : null), table ? btn : null), holder, tableBox);
    card.draw = draw ? () => { if (!holder.hidden) draw(holder); } : null;
    return card;
  }
  const legend = items => h('div.dash-legend', items.map(([c, t]) => h('span', h('i', { style: { background: c } }), t)));

  async function loadStats() {
    dash.stats = (await inqApi('GET', '/api/stats')).items || [];
  }

  async function viewDashboard() {
    const blank = body => main.replaceChildren(page('Website', 'Dashboard', null, body));
    if (!inqBase()) return blank(inquiryBlocked(null));
    if (!inqAuth.token) return teamLogin();
    if (!dash.stats || !trip.items) loading('Counting the letters and tours…');
    try { await Promise.all([loadStats(), loadTrips()]); } catch (e) {
      if (e.status === 401) return;
      if (e.status === 404) return blank(h('div.note', h('b', 'The inquiry box doesn’t count for the dashboard yet. '), 'Its new version still has to be sent to Cloudflare with ', h('code', 'npx wrangler deploy'), '.'));
      if (!dash.stats || !trip.items) return blank(inquiryBlocked(e));
      toast(e.message, { bad: true }); // offline for a moment: show what we had
    }
    if (location.hash.replace(/^#\/?/, '') !== 'dashboard') return; // they went elsewhere meanwhile
    drawDashboard();
  }

  function drawDashboard() {
    const now = new Date(), today = isoDay(now), todayN = dayNum(today);
    const statusOf = new Map(dash.stats.map(s => [s.id, s.status]));
    // booked trips: the same rule as Client trips (tripBooked), with every letter known here
    const booked = trip.items.filter(t => !t.inquiry || String(t.created) < FLOW_FROM || (statusOf.get(t.inquiry) || 'booked') === 'booked');
    const cards = [];

    // ---------------------------------------------------------------- tours: now and next
    const touring = booked.filter(t => tripPhase(t) === 'touring');
    const soon = booked.filter(t => tripPhase(t) === 'coming' && dayNum(t.from || t.to) - todayN <= 30);
    const thank = booked.filter(toThank).sort((a, b) => (a.to || a.from).localeCompare(b.to || b.from));
    // an itinerary sent at least 3 days ago that nobody has opened (booked or not: that's when a nudge matters)
    const unopened = trip.items.filter(t => t.has_pdf && t.active && !t.opens && tripPhase(t) !== 'done'
      && statusOf.get(t.inquiry) !== 'closed' && daysAgo(t.version > 1 ? t.updated : t.created) >= 3)
      .sort((a, b) => String(a.version > 1 ? a.updated : a.created).localeCompare(String(b.version > 1 ? b.updated : b.created)));
    const guests = list => list.reduce((a, t) => a + guestsOf(t), 0);
    // (a tile with a list below scrolls to it: the address stays, so Back still leaves the dashboard)
    const toList = e => { e.preventDefault(); const el = document.getElementById('dash-follow'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    const tile = (label, value, sub, list) => h(list ? 'a.dash-stat' : 'div.dash-stat', list ? { href: '#/dashboard', onclick: toList } : null,
      h('span.ds-label', label), h('b.ds-value', fmt(value)), h('span.ds-sub', sub));
    const tourTiles = h('div.dash-stats',
      tile('On tour now', touring.length, touring.length ? plural(guests(touring), 'guest') : 'Nobody today'),
      tile('Starting in the next 30 days', soon.length, soon.length ? plural(guests(soon), 'guest') : 'None yet'),
      tile('To thank', thank.length, thank.length ? 'Trip over, no card yet' : 'Everyone thanked', thank.length > 0),
      tile('Itinerary not opened', unopened.length, unopened.length ? 'Sent 3 or more days ago' : 'All opened', unopened.length > 0));

    // the next three months as a timeline: one row per trip, today marked
    const from = addDaysIso(today, -7), span = 98, start = dayNum(from), end = start + span;
    const at = d => (d - start) / span * 100 + '%';
    const inView = booked.filter(t => (t.from || t.to) && dayNum(t.from || t.to) < end && dayNum(t.to || t.from) >= start)
      .sort((a, b) => (a.from || a.to).localeCompare(b.from || b.to));
    const shown = inView.slice(0, 40);
    const months = [];
    for (let m = new Date(now.getFullYear(), now.getMonth(), 1); dayNum(isoDay(m)) < end; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
      const d = dayNum(isoDay(m));
      if (d > start) months.push(h('span.tl-month', { style: { left: at(d) } }, m.toLocaleDateString('en-GB', { month: 'short' })));
    }
    const todayLine = () => h('i.tl-today', { style: { left: at(todayN) } });
    const timeline = shown.length ? h('div.dash-tl',
      h('div.tl-row.tl-head', h('span.tl-name'), h('div.tl-track', months)),
      shown.map(t => {
        const a = Math.max(start, dayNum(t.from || t.to)), b = Math.min(end, dayNum(t.to || t.from) + 1), ph = tripPhase(t);
        const bar = h('a.tl-bar' + (ph === 'done' ? '.past' : ''), { href: '#/trips/' + t.id,
          style: { left: at(a), width: Math.max(0.9, (b - a) / span * 100) + '%' } });
        tipOn(bar, () => [['', tripName(t)], ['', tripDates(t)], ['', phaseText(t)], guestsOf(t) ? [fmt(guestsOf(t)), 'guests'] : null].filter(Boolean));
        return h('div.tl-row', h('a.tl-name', { href: '#/trips/' + t.id }, h('b', tripName(t)),
          ph === 'touring' ? h('span.inq-pill.booked', 'On tour') : null, t.tour ? h('small', t.tour) : null),
        h('div.tl-track', todayLine(), bar));
      }),
      inView.length > shown.length ? h('p.card-help', '+ ' + plural(inView.length - shown.length, 'more trip') + ' in ', h('a', { href: '#/trips' }, 'Client trips'), '.') : null)
      : h('p.dash-empty', 'No booked trips in the next three months yet.');
    cards.push(dashCard('The next three months', 'Every booked trip from last week to three months ahead. The gold line is today; click a trip to open it.', timeline,
      () => [['Guests', 'Tour', 'Dates', 'Where it is'], inView.map(t => [tripName(t), t.tour || '', tripDates(t), phaseText(t)])]));

    // tours starting each month, the coming twelve
    const monthsAhead = [];
    for (let i = 0; i < 12; i++) {
      const m = new Date(now.getFullYear(), now.getMonth() + i, 1), key = isoDay(m).slice(0, 7);
      const list = booked.filter(t => (t.from || t.to || '').slice(0, 7) === key);
      monthsAhead.push({ label: m.toLocaleDateString('en-GB', { month: 'short' }), long: m.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }),
        values: [list.length], guests: guests(list), unknown: list.filter(t => !guestsOf(t)).length });
    }
    const aheadTip = b => [[fmt(b.values[0]), b.values[0] === 1 ? 'tour starts' : 'tours start'],
      [fmt(b.guests), 'guests' + (b.unknown ? ' (' + b.unknown + ' without a number)' : '')], ['', b.long]];
    cards.push(dashCard('Tours starting each month', 'The next twelve months, so busy and quiet months show early. Point at a month for its guests.',
      h('div.dash-chart'),
      () => [['Month', 'Tours', 'Guests'], monthsAhead.map(b => [b.long, fmt(b.values[0]), fmt(b.guests)])],
      el => columnChart(el, monthsAhead, [C_KEY], { label: 'Tours starting each month', tip: aheadTip })));

    // the follow-ups: itineraries nobody opened, and guests to thank
    const followRow = (href, name, what) => h('a.dash-follow-row', { href }, h('b', name), h('span', what));
    cards.push(h('section.card.dash-card#dash-follow', h('div.dash-follow',
      h('div', h('h2', 'Itinerary not opened'), h('p.card-help', 'Sent 3 or more days ago and not opened yet: check the message reached them.'),
        unopened.length ? unopened.slice(0, 12).map(t => followRow(t.inquiry ? '#/inquiries/' + t.inquiry : '#/trips/' + t.id, tripName(t),
          'Sent ' + plural(daysAgo(t.version > 1 ? t.updated : t.created), 'day') + ' ago')) : h('p.dash-empty', 'Every itinerary sent has been opened.')),
      h('div', h('h2', 'To thank'), h('p.card-help', 'Their trip is over and they haven’t had a thank-you card yet.'),
        thank.length ? thank.slice(0, 12).map(t => followRow('#/trips/' + t.id, tripName(t), phaseText(t))) : h('p.dash-empty', 'Everyone has been thanked.')))));

    // ---------------------------------------------------------------- letters and bookings, in the chosen time
    const p = dash.period;
    const letters = dash.stats.filter(s => s.form !== 'Agent form'); // travel agents write for business, not a trip
    const first = letters.length ? new Date(letters.reduce((m, s) => (s.created < m ? s.created : m), letters[0].created)) : now; // the oldest letter
    const days = p === 'all' ? Math.max(1, Math.ceil((now - first) / 864e5) + 1) : Number(p);
    const fromMs = p === 'all' ? new Date(first.getFullYear(), first.getMonth(), 1).getTime() : now - days * 864e5;
    const inRange = (s, a, b) => { const t = new Date(s.created).getTime(); return t >= a && t < b; };
    const L = letters.filter(s => inRange(s, fromMs, now.getTime() + 1));
    const prev = p === 'all' ? null : letters.filter(s => inRange(s, fromMs - days * 864e5, fromMs));
    const sum = list => {
      const sent = list.filter(s => s.status === 'replied' || s.status === 'booked').length;
      const bk = list.filter(s => s.status === 'booked');
      const waits = bk.filter(s => s.booked).map(s => Math.max(0, (new Date(s.booked) - new Date(s.created)) / 864e5)).sort((a, b) => a - b);
      const median = waits.length ? Math.round(waits[Math.floor((waits.length - 1) / 2)] + (waits.length % 2 ? 0 : (waits[waits.length / 2] - waits[Math.floor((waits.length - 1) / 2)]) / 2)) : null;
      return { n: list.length, sent, booked: bk.length, rate: list.length ? bk.length / list.length : 0, wait: median };
    };
    const S = sum(L), P = prev ? sum(prev) : null;
    const before = { 30: 'the 30 days before', 90: 'the 3 months before', 365: 'the 12 months before' }[p];
    const delta = (a, b, lowerIsBetter, asPct) => {
      if (!P || b == null || a == null) return null;
      const d = asPct ? Math.round((a - b) * 100) : a - b;
      if (!d) return h('span.ds-delta', 'Same as ' + before);
      const good = lowerIsBetter ? d < 0 : d > 0;
      return h('span.ds-delta.' + (good ? 'up' : 'down'), (d > 0 ? '↑ ' : '↓ ') + Math.abs(d) + (asPct ? ' points' : '') + ' vs ' + before);
    };
    const stat = (label, value, sub, dl) => h('div.dash-stat', h('span.ds-label', label), h('b.ds-value', value), sub ? h('span.ds-sub', sub) : null, dl);
    const letterTiles = h('div.dash-stats',
      stat('Letters', fmt(S.n), null, delta(S.n, P && P.n)),
      stat('Itinerary sent', fmt(S.sent), pct(S.sent, S.n) + ' of the letters', delta(S.sent, P && P.sent)),
      stat('Booked', fmt(S.booked), pct(S.booked, S.n) + ' of the letters', delta(S.booked, P && P.booked)),
      stat('Days to book', S.wait == null ? '–' : fmt(S.wait), S.wait == null ? 'No bookings yet' : 'Usual wait from letter to booking', delta(S.wait, P && P.wait, true)));

    // the way a letter goes: how many got an itinerary, how many booked
    const steps = [['Letters', S.n], ['Itinerary sent', S.sent], ['Booked', S.booked]];
    const funnel = h('div.dash-funnel', steps.map(([name, n]) => {
      const row = h('div.df-row', h('span.df-name', name), h('span.df-track', h('i', { style: { width: (S.n ? n / S.n * 100 : 0) + '%' } })),
        h('span.df-num', fmt(n), h('small', ' · ' + pct(n, S.n))));
      tipOn(row, () => [[fmt(n), name.toLowerCase()], [pct(n, S.n), 'of the letters']]);
      return row;
    }));

    // letters over time: days, weeks or months, the booked ones in blue
    const buckets = [];
    const unit = p === '30' ? 'day' : p === '90' ? 'week' : 'month';
    if (unit === 'day') {
      for (let i = days - 1; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i); buckets.push({ a: d, b: new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1) }); }
    } else if (unit === 'week') {
      const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7);
      for (let i = 12; i >= 0; i--) { const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * i); buckets.push({ a: d, b: new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7) }); }
    } else {
      const n = p === 'all' ? (now.getFullYear() - first.getFullYear()) * 12 + now.getMonth() - first.getMonth() + 1 : 12;
      for (let i = n - 1; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); buckets.push({ a: d, b: new Date(d.getFullYear(), d.getMonth() + 1, 1) }); }
    }
    const dm = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    for (const b of buckets) {
      const list = letters.filter(s => inRange(s, b.a.getTime(), b.b.getTime()));
      const bk = list.filter(s => s.status === 'booked').length;
      b.values = [bk, list.length - bk];
      b.label = unit === 'month' ? b.a.toLocaleDateString('en-GB', buckets.length > 12 ? { month: 'short', year: '2-digit' } : { month: 'short' }) : dm(b.a);
      b.long = unit === 'day' ? b.a.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
        : unit === 'week' ? 'Week of ' + dm(b.a) : b.a.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    }
    const timeTip = b => [[fmt(b.values[0] + b.values[1]), b.values[0] + b.values[1] === 1 ? 'letter' : 'letters'], [fmt(b.values[0]), 'booked'], ['', b.long]];

    // which tours, and where from: the top eight, the rest together
    const ranked = (key, otherName) => {
      const g = new Map();
      for (const s of L) {
        const name = key(s);
        if (!name) continue;
        const k = name.toLowerCase();
        const o = g.get(k) || { name, total: 0, booked: 0 };
        o.total++;
        if (s.status === 'booked') o.booked++;
        g.set(k, o);
      }
      const all = [...g.values()].sort((a, b) => b.total - a.total || b.booked - a.booked || a.name.localeCompare(b.name));
      const top = all.slice(0, 8), rest = all.slice(8);
      if (rest.length) top.push({ name: otherName + ' (' + rest.length + ')', total: rest.reduce((a, r) => a + r.total, 0), booked: rest.reduce((a, r) => a + r.booked, 0) });
      return { rows: top, all };
    };
    const tours = ranked(s => String(s.tour || '').trim(), 'Other tours');
    const noTour = L.filter(s => !String(s.tour || '').trim()).length;
    const countries = ranked(s => String(s.country || '').trim() || (s.from ? countryName(s.from) : ''), 'Other countries');
    const keyLegend = legend([[C_KEY, 'Booked'], [C_REST, 'Not booked (yet)']]);
    const rankTable = (first) => [[first, 'Letters', 'Booked'], r => r.all.map(x => [x.name, fmt(x.total), fmt(x.booked)])];

    const filterRow = h('div.dash-filter', { role: 'group', 'aria-label': 'Time' },
      DASH_PERIODS.map(([k, t]) => h('button.chip' + (k === p ? '.on' : ''), { type: 'button', 'aria-pressed': String(k === p),
        onclick: () => { dash.period = k; try { localStorage.setItem('sbDashPeriod', k); } catch (e) { /* fine */ } const y = window.scrollY; drawDashboard(); window.scrollTo(0, y); } }, t)));

    const letterCards = [
      dashCard('Letters', 'Each ' + unit + ', with the ones that booked in blue.', [keyLegend, h('div.dash-chart')],
        () => [[unit[0].toUpperCase() + unit.slice(1), 'Letters', 'Booked'], buckets.map(b => [b.long, fmt(b.values[0] + b.values[1]), fmt(b.values[0])])],
        el => columnChart(el.querySelector('.dash-chart'), buckets, [C_KEY, C_REST], { label: 'Letters each ' + unit, tip: timeTip, labelWidth: unit === 'month' ? 36 : 48 })),
      dashCard('From letter to booking', 'Of the letters that came in, how many got an itinerary and how many booked. Letters from the last weeks may still book.', funnel,
        () => [['Step', 'Letters', 'Of all'], steps.map(([name, n]) => [name, fmt(n), pct(n, S.n)])]),
      dashCard('Which tours', 'The tours they wrote about' + (noTour ? ' (' + plural(noTour, 'letter') + ' didn’t name one)' : '') + '.',
        tours.rows.length ? [keyLegend.cloneNode(true), rankBars(tours.rows, 'letter')] : h('p.dash-empty', 'No letters named a tour in this time.'),
        () => { const [hd, f] = rankTable('Tour'); return [hd, f(tours)]; }),
      dashCard('Where they come from', 'The country in their letter.',
        countries.rows.length ? [keyLegend.cloneNode(true), rankBars(countries.rows, 'letter')] : h('p.dash-empty', 'No letters in this time.'),
        () => { const [hd, f] = rankTable('Country'); return [hd, f(countries)]; }),
    ];
    letterCards[0].classList.add('dash-wide');
    letterCards[1].classList.add('dash-wide');

    const refresh = h('button.btn.sm', { type: 'button', onclick: async () => {
      root.classList.add('dash-busy');
      try { await Promise.all([loadStats(), loadTrips()]); drawDashboard(); } catch (e) { toast(e.message, { bad: true }); root.classList.remove('dash-busy'); }
    } }, 'Refresh');
    const root = page('Website', 'Dashboard', 'How the letters, bookings and tours are going. Updated when you open it.',
      h('div.dash-section-head', h('h2', 'Tours'), refresh),
      tourTiles, cards,
      h('div.dash-section-head', h('h2', 'Letters and bookings'), h('p.card-help', 'Travel agents’ letters aren’t counted here.')),
      filterRow, letterTiles, h('div.dash-grid', letterCards));
    root.classList.add('dash');
    main.replaceChildren(root);
    const drawn = [...cards, ...letterCards].filter(c => c.draw);
    const drawAll = () => drawn.forEach(c => c.draw());
    drawAll();
    // the graphs are drawn to the width they have: again when it changes (a turned phone, a wider window)
    let w = root.clientWidth;
    const ro = new ResizeObserver(debounce(() => {
      if (!root.isConnected) return ro.disconnect();
      if (root.clientWidth !== w) { w = root.clientWidth; drawAll(); }
    }, 150));
    ro.observe(root);
  }

  async function viewTrips(id, sub) {
    const lead = 'Everyone who booked, from the day they say yes to the thank-you card. They come here when their inquiry is marked Booked.';
    const blank = body => main.replaceChildren(page('Website', 'Client trips', lead, body));
    if (!inqBase()) return blank(inquiryBlocked(null));
    if (!inqAuth.token) return teamLogin();
    // fetched every time, so "Opened 3 times" is up to date
    if (!trip.items) loading('Opening the client trips…');
    try { await loadTrips(); } catch (e) {
      if (e.status === 401) return; // the sign-in screen is shown
      if (!trip.items || e.status !== 0) return blank(tripsBlocked(e));
      toast(e.message, { bad: true }); // offline for a moment: show what we had
    }
    // which inquiries are booked (the list shows only theirs)
    if (!inq.items) await loadInquiries().catch(e => { inq.error = e; });
    if (id === 'past-guest') return viewThanks(0); // a card for a past guest: the maker straight away
    if (id) return sub === 'thanks' ? viewThanks(Number(id)) : viewTrip(Number(id));

    // ---- a new trip: the guests' details, and the itinerary PDF now or later
    const f = tripFields({});
    let file = null;
    const drop = pdfDrop('The itinerary PDF: drop it here or click to choose it. You can also add it later.', fl => {
      file = fl;
      drop.box.classList.add('has');
      drop.show(fl.name + ' · ' + kb(fl.size));
    });
    const bar = h('div.tr-progress', { hidden: true }, h('i'));
    const msg = h('span.muted.small');
    const make = h('button.btn.gold', { type: 'submit' }, icon('plus'), 'Make the trip');
    const form = h('form.tr-new',
      h('div.fields',
        tf('Client’s name', f.client, 'On their itinerary page (“Prepared for …”) and their thank-you card.'),
        tf('Client’s WhatsApp number', f.phone, 'For the Send on WhatsApp buttons here; the client never sees it.'),
        tf('Tour', f.tour, null, true),
        tf('First day', f.from), tf('Last day', f.to),
        tf('Travellers', f.people)),
      drop.box,
      h('div.field.tr-make', make, msg),
      bar,
      tourOptions());
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      const v = tripValues(f);
      if (!v.client) { toast('Write the client’s name first.', { bad: true }); f.client.focus(); return; }
      if (datesWrong(v)) { f.to.focus(); return; }
      make.disabled = true;
      try {
        let r;
        if (file) {
          bar.hidden = false;
          r = await tripSend('/api/trips', '', file, Object.assign(v, { file: file.name }),
            p => { bar.firstChild.style.width = Math.round(p * 100) + '%'; msg.textContent = p < 1 ? 'Uploading… ' + Math.round(p * 100) + '%' : 'Making the link…'; });
        } else {
          msg.textContent = 'Making the trip…';
          r = await inqApi('POST', '/api/trips', '', v);
        }
        trip.items.unshift(r.item);
        trip.form = false;
        toast(file ? 'Trip made. The itinerary link is ready to send.' : 'Trip made for ' + tripName(r.item) + '. Add the itinerary when it’s ready.');
        location.hash = '#/trips/' + r.item.id;
      } catch (e) {
        make.disabled = false;
        bar.hidden = true;
        msg.textContent = '';
        toast(e.message, { bad: true });
      }
    });
    const newCard = h('section.card.tr-new-card', { hidden: !(trip.form || !bookedTrips().length) },
      h('div.card-head', h('h2', 'New client trip'), h('p.card-help', 'For a client who didn’t write through the website. For one who did, send the itinerary from their inquiry and mark it Booked: their details come with it.')), form);

    const newBtn = h('button.btn.gold', { type: 'button', onclick: () => {
      trip.form = newCard.hidden;
      newCard.hidden = !trip.form;
      if (trip.form) { newCard.scrollIntoView({ block: 'nearest' }); f.client.focus(); }
    } }, icon('plus'), 'New client trip');
    // a card for a past guest (who travelled before Client trips was here): straight to the card maker
    const pastBtn = h('a.btn', { href: '#/trips/past-guest' }, icon('heart'), 'Card for a past guest');

    // ---- every trip, by where it is
    const q = h('input.search', { type: 'search', placeholder: 'Search names and tours…' });
    const chips = h('div.seg.tr-filter');
    const list = h('div.doc-list.tr-list');
    const drawChips = () => chips.replaceChildren(...TRIP_FILTERS.map(([k, label, test]) => {
      const n = bookedTrips().filter(test).length;
      return h('button' + (trip.filter === k ? '.on' : '') + (k === 'thank' && n ? '.due' : ''),
        { type: 'button', 'aria-pressed': trip.filter === k ? 'true' : 'false', onclick: () => { trip.filter = k; drawChips(); draw(); } }, label, h('b', String(n)));
    }));
    const row = it => {
      const ph = tripPhase(it);
      const go = toThank(it) ? h('a.btn.sm.gold', { href: '#/trips/' + it.id + (it.thanks ? '' : '/thanks') }, icon('heart'), it.thanks ? 'Send the card' : 'Make the card') : null;
      return h('div.doc-row.team-row.tr-row' + (it.put_away ? '.off' : ''),
        h('div.inq-av.tr-' + ph, tripName(it).trim().charAt(0).toUpperCase()),
        h('div.dr-text',
          h('a.tr-name', { href: '#/trips/' + it.id }, tripName(it), it.tour ? h('span.inq-country', ' · ' + it.tour) : null),
          h('small', [tripDates(it), phaseText(it)].filter(Boolean).join(' · ')),
          h('span.tr-flags', pdfPill(it), thanksPill(it))),
        h('div.team-acts', go, !go && it.has_pdf && it.active && ph !== 'done' ? tripButtons(it, true) : null,
          h('a.btn.sm.ghost', { href: '#/trips/' + it.id }, 'Open')));
    };
    const draw = () => {
      const [, , test, order, none] = TRIP_FILTERS.find(x => x[0] === trip.filter) || TRIP_FILTERS[0];
      const s = q.value.trim().toLowerCase();
      const rows = bookedTrips().filter(it => test(it) && (!s || [it.client, it.title, it.tour, it.phone, it.email, it.country, it.people, it.created_by].join(' ').toLowerCase().includes(s)));
      if (order) rows.sort(order);
      list.replaceChildren(...(rows.length ? rows.map(row) : [h('p.inq-empty', s ? 'Nothing matches that search.' : none)]));
    };
    q.addEventListener('input', debounce(draw, 120));
    drawChips();
    draw();

    // the free space for PDFs and photos (1 GB): shown always, and as a warning when it's nearly full
    const share = trip.space ? trip.used / trip.space : 0;
    const space = trip.space ? h('p.tr-space' + (share > 0.8 ? '.full' : ''),
      h('span.tr-meter', h('i', { style: { width: Math.min(100, Math.max(share ? 1 : 0, share * 100)).toFixed(1) + '%' } })),
      'Space for PDFs and photos: ' + kb(trip.used) + ' of ' + (trip.space >= 900 * 1048576 ? '1 GB' : kb(trip.space)) + ' used',
      share > 0.8 ? '. Nearly full: open trips that are over and click “Put away”.' : '') : null;

    main.replaceChildren(page('Website', 'Client trips', lead,
      trip.on ? null : tripsBlocked({ setup: 'kv' }),
      newCard,
      h('div.list-bar', chips, h('div.inq-tools.tr-tools', bookedTrips().length > 6 ? q : null, pastBtn, newBtn)),
      list,
      space));
    growAll(main);
  }

  function viewTrip(id) {
    const it = trip.items.find(x => x.id === id);
    if (!it) return notFound();
    const back = h('a', { href: '#/trips' }, 'Client trips');
    const put = item => { Object.assign(it, item); };
    const again = () => viewTrip(id);
    const ph = tripPhase(it);
    const progress = bar => p => { bar.firstChild.style.width = Math.round(p * 100) + '%'; };

    // ---- the guests and their trip
    const f = tripFields(it);
    const save = h('button.btn.sm.gold', { type: 'submit', disabled: true }, 'Save');
    const dirty = () => { save.disabled = Object.keys(f).every(k => f[k].value.trim() === String(it[k] || '').trim()); };
    Object.keys(f).forEach(k => { f[k].addEventListener('input', dirty); f[k].addEventListener('change', dirty); });
    const details = h('form.fields',
      tf('Client’s name', f.client, 'On their itinerary page (“Prepared for …”) and their thank-you card.'),
      tf('WhatsApp number', f.phone, 'For the Send on WhatsApp buttons; the client never sees it.'),
      tf('Email', f.email), tf('Country', f.country),
      tf('Tour', f.tour, null, true),
      tf('First day', f.from), tf('Last day', f.to),
      tf('Travellers', f.people),
      tf('Itinerary heading', f.title, 'The big heading on their itinerary page. Empty: “Your Sri Lanka itinerary”.'),
      tf('Notes for the team', f.note, null, true),
      h('div.field.tr-make', save, it.inquiry ? h('a.small', { href: '#/inquiries/' + it.inquiry }, 'Their inquiry →') : null),
      tourOptions());
    details.addEventListener('submit', async ev => {
      ev.preventDefault();
      const v = tripValues(f);
      if (datesWrong(v)) { f.to.focus(); return; }
      save.disabled = true;
      try {
        put((await inqApi('PATCH', '/api/trips', '', Object.assign({ id: it.id }, v))).item);
        toast('Saved. Their pages show it straight away.');
        again();
      } catch (e) { dirty(); toast(e.message, { bad: true }); }
    });

    // ---- the itinerary: the first PDF, or the link to send and a new version of the PDF
    const pdfCard = () => {
      const bar = h('div.tr-progress', { hidden: true }, h('i'));
      if (!it.has_pdf) {
        const text = 'Drop the itinerary PDF here, or click to choose it';
        const drop = pdfDrop(text, async fl => {
          bar.hidden = false;
          drop.show('Uploading ' + fl.name + '…');
          try {
            put((await tripSend('/api/trips/pdf', '?id=' + it.id, fl, { file: fl.name }, progress(bar))).item);
            toast('Itinerary uploaded. The link is ready to send.');
            again();
          } catch (e) { bar.hidden = true; drop.show(text); toast(e.message, { bad: true }); }
        });
        return h('section.card', h('div.card-head', h('h2', 'Itinerary'),
          h('p.card-help', it.put_away ? 'Put away ' + whenText(it.put_away) + ': the PDF was removed to free space. Upload one again to use the link again.'
            : 'Upload the PDF and the link is ready to send. They open it on their phone, save it, and share it with everyone travelling with them.')),
        drop.box, bar);
      }
      const text = 'Drop the new PDF here, or click to choose it';
      const drop = pdfDrop(text, async fl => {
        if (!await confirmBox('Replace the PDF?', '“' + fl.name + '” takes the place of “' + (it.file_name || 'the old PDF') + '”. The link stays the same, so ' + (it.client || 'the client') + ' sees the new version as soon as it’s uploaded.', 'Replace')) return;
        bar.hidden = false;
        drop.show('Uploading ' + fl.name + '…');
        try {
          put((await tripSend('/api/trips/pdf', '?id=' + it.id, fl, { file: fl.name }, progress(bar))).item);
          toast('New PDF uploaded. The same link now shows it.');
          again();
        } catch (e) { bar.hidden = true; drop.show(text); toast(e.message, { bad: true }); }
      });
      const onOff = async () => {
        const on = !it.active;
        if (!on && !await confirmBox('Switch off the itinerary link?', 'Anyone who opens it sees “This itinerary has been put away” and a button to ask you on WhatsApp. You can switch it on again later.', 'Switch off')) return;
        try {
          put((await inqApi('PATCH', '/api/trips', '', { id: it.id, active: on })).item);
          toast(on ? 'The link works again' : 'Link switched off');
          again();
        } catch (e) { toast(e.message, { bad: true }); }
      };
      return h('section.card', h('div.card-head', h('h2', 'Itinerary'), seenHelp(it)), seenList(it),
      it.active ? null : h('div.note', h('b', 'This link is switched off. '), 'Anyone who opens it sees “This itinerary has been put away”.'),
      h('div.tr-link', h('input', { type: 'text', readOnly: true, value: it.link, onfocus: e => e.target.select() }), it.active ? tripButtons(it) : null,
        h('a.btn', { href: it.link + '?team', target: '_blank', rel: 'noopener', title: 'See the page the client sees (your visit isn’t counted)' }, icon('ext'), 'See their page')),
      h('p.tr-file', icon('page'), h('b', it.file_name || 'itinerary.pdf'), ' · ' + kb(it.size) + (it.version > 1 ? ' · version ' + it.version : '')),
      drop.box, bar,
      h('p.tr-card-foot', h('span.f-help', 'Changed the itinerary? Upload the new PDF above: the link stays the same, so there’s nothing new to send.'),
        h('button.btn.sm', { type: 'button', onclick: onOff }, it.active ? 'Switch off the link' : 'Switch the link on again')));
    };

    // ---- the thank-you card: make it after the trip, send it, see what they did with it
    const thanksCard = () => {
      const edit = h('a.btn' + (it.thanks ? '' : '.gold'), { href: '#/trips/' + it.id + '/thanks' }, icon('heart'), it.thanks ? 'Change the card' : 'Make the card');
      if (!it.thanks) {
        return h('section.card.ty-card' + (toThank(it) ? '.due' : ''), h('div.card-head', h('h2', 'Thank-you card'),
          h('p.card-help', ph === 'done'
            ? 'The trip is over: make ' + (it.client || 'them') + ' a thank-you card, with photos of them, a few words and buttons to review us. They get it as a picture and as a page of their own.'
            : 'After the trip' + (it.to ? ' (it ends on ' + SunbirdCard.dateLine(it.to, it.to) + ')' : '') + ', make them a thank-you card here: photos of them, a few words and buttons to review us.')),
        h('div.tr-link', edit));
      }
      const mark = async (sent, quiet) => {
        try {
          put((await inqApi('PATCH', '/api/trips/thanks', '', { id: it.id, sent })).item);
          if (!quiet) toast(sent ? 'Marked as thanked' : 'Marked as not sent yet');
          again();
        } catch (e) { toast(e.message, { bad: true }); }
      };
      const onOff = async () => {
        const on = !it.thanks_on;
        if (!on && !await confirmBox('Take their page down?', 'Anyone who opens their thank-you link sees “This page has been put away”. You can put it up again later.', 'Take it down')) return;
        try {
          put((await inqApi('PATCH', '/api/trips/thanks', '', { id: it.id, on })).item);
          toast(on ? 'Their page is up again' : 'Their page is down');
          again();
        } catch (e) { toast(e.message, { bad: true }); }
      };
      const t = it.taps || {};
      const taps = [['tripadvisor', 'Tripadvisor'], ['google', 'Google']].filter(([k]) => t[k] && t[k].n).map(([k, name]) => name + ' ' + plural(t[k].n, 'time'));
      const facts = [
        it.thanks_sent ? ['ok', 'Sent ' + whenText(it.thanks_sent)] : ['', 'Not sent yet'],
        it.thanks_on ? (it.thanks_opens ? ['ok', 'Their page opened ' + plural(it.thanks_opens, 'time') + ' · last ' + whenText(it.thanks_last)] : ['', 'Their page isn’t opened yet'])
          : ['off', 'Their page is down'],
        taps.length ? ['ok', 'Review buttons tapped: ' + taps.join(' · ')] : null,
      ].filter(Boolean);
      const thumb = it.card_url && it.thanks_on ? h('a.ty-thumb', { href: '#/trips/' + it.id + '/thanks', title: 'Change the card' },
        h('img', { src: it.card_url, alt: 'The card', onerror: e => { e.target.parentNode.remove(); } })) : null;
      return h('section.card.ty-card' + (toThank(it) ? '.due' : ''), h('div.card-head', h('h2', 'Thank-you card'),
        h('p.card-help', 'Their page: ', h('a', { href: it.thanks_link + '?team', target: '_blank', rel: 'noopener' }, it.thanks_link.replace(/^https?:\/\//, '')),
          '. Link previews and your own visits through “See their page” aren’t counted.')),
      h('div.ty-sum', thumb,
        h('div.ty-sum-text',
          h('ul.ty-facts', facts.map(([k, x]) => h('li' + (k ? '.' + k : ''), x))),
          it.thanks_on ? h('div.tr-link',
            h('a.btn.gold', { href: thanksWa(it), target: '_blank', rel: 'noopener', title: it.phone ? 'Opens WhatsApp with ' + it.phone : 'Opens WhatsApp: choose who to send it to', onclick: () => { if (!it.thanks_sent) mark(true, true); } }, icon('chat'), 'Send on WhatsApp'),
            h('button.btn', { type: 'button', onclick: () => copyLink(it.thanks_link) }, icon('copy'), 'Copy link'),
            h('a.btn', { href: it.thanks_link + '?team', target: '_blank', rel: 'noopener' }, icon('ext'), 'See their page')) : null,
          h('div.tr-link', edit,
            h('button.btn.sm.ghost', { type: 'button', onclick: () => mark(!it.thanks_sent) }, it.thanks_sent ? 'Mark as not sent yet' : 'Mark as thanked'),
            h('button.btn.sm.ghost', { type: 'button', onclick: onOff }, it.thanks_on ? 'Take their page down' : 'Put their page up again')))));
    };

    // ---- the end: free the space, or delete it all
    const files = (it.has_pdf ? it.size : 0) + (it.photo_bytes || 0);
    const putAway = async () => {
      if (!await confirmBox('Put this trip away?', 'The itinerary PDF and the thank-you photos are deleted for good, to free ' + kb(files) + ' of space. '
        + 'The details, the notes and the card’s words stay here, and both their links then say the page has been put away.', 'Put away', true)) return;
      try {
        put((await inqApi('POST', '/api/trips/putaway', '?id=' + it.id)).item);
        toast('Put away. ' + kb(files) + ' of space freed.');
        again();
      } catch (e) { toast(e.message, { bad: true }); }
    };
    const del = async () => {
      if (!await confirmBox('Delete this trip?', 'Everything for ' + tripName(it) + ' is removed for good: the details and notes, the itinerary PDF, the thank-you card and its photos. Both their links stop working. This can’t be undone.', 'Delete', true)) return;
      try {
        await inqApi('DELETE', '/api/trips', '?id=' + it.id);
        trip.items = trip.items.filter(x => x !== it);
        toast('Trip deleted');
        location.hash = '#/trips';
      } catch (e) { toast(e.message, { bad: true }); }
    };

    // a finished trip that never had an itinerary (a card for a past guest) shows only the card
    const cards = ph === 'done' ? [thanksCard(), it.has_pdf || it.put_away ? pdfCard() : null].filter(Boolean) : [pdfCard(), thanksCard()];
    main.replaceChildren(page(back, tripName(it), [it.tour, tripDates(it), phaseText(it)].filter(Boolean).join(' · '),
      it.put_away ? h('div.note', h('b', 'Put away ' + whenText(it.put_away) + '. '), 'The PDF and photos were deleted to free space; the details and the card’s words are kept.') : null,
      cards,
      h('section.card', h('div.card-head', h('h2', 'Guests & trip'),
        h('p.card-help', 'Made ' + fullDate(it.created) + (it.created_by ? ' by ' + it.created_by : '') + (it.updated_by && it.updated !== it.created ? ' · last changed by ' + it.updated_by + ' ' + whenText(it.updated) : ''))),
      details),
      h('p.tr-end', files > 0 ? h('button.btn.sm', { type: 'button', onclick: putAway }, 'Put away (free ' + kb(files) + ')') : null,
        h('button.btn.sm.danger-text', { type: 'button', onclick: del }, 'Delete this trip'))));
    growAll(main);
  }

  // ------------------------------------------------------------------ the thank-you card (a trip → Make the card)
  // The card maker from the approved sketch (sketches/thank-you-card). card.js draws the card (the same drawing
  // as the downloads), qr.js makes the review codes. The guests' photos are uploaded to the inquiry box with the
  // trip (never into the website's files: those are public); the website's own photos can be added too. Saving
  // keeps the words and the photo order with the trip, and a small picture of the card that WhatsApp shows as the
  // link's preview. The inquiry box makes the guests' page from that (worker/src/thanks.js).
  const TY_MAX = 20;
  const TY_SITE = /^\/img\/[\w\-./]+\.(jpe?g|png|webp)$/i; // the website's photos the guests' page can show
  const G_REVIEW = 'https://g.page/r/CV_D8_JaMmQ6EAI/review'; // until settings.txt has google_review
  const tyUrls = new Map(); // "trip/photo" -> a blob: URL of the photo, so it's fetched once

  // a guest photo comes through the sign-in as a blob: (so the card can still be saved as a picture)
  function tyPhotoUrl(tripId, p) {
    if (!p.id) return Promise.resolve(imgUrl(p.src));
    const k = tripId + '/' + p.id;
    if (!tyUrls.has(k)) {
      tyUrls.set(k, fetch(inqBase() + '/api/trips/photo?id=' + tripId + '&photo=' + encodeURIComponent(p.id), { headers: { Authorization: 'Bearer ' + inqAuth.token } })
        .then(r => { if (!r.ok) throw new Error('That photo could not be opened (' + r.status + ').'); return r.blob(); })
        .then(b => URL.createObjectURL(b))
        .catch(e => { tyUrls.delete(k); throw e; }));
    }
    return tyUrls.get(k);
  }

  // the links on the card, from settings.txt
  async function siteLinks() {
    let text = '';
    try { await S.ready; text = await getText('content/settings.txt'); } catch (e) { /* the website isn't connected: the defaults */ }
    const get = k => ((new RegExp('^' + k + ':[ \\t]*(.*)$', 'm').exec(text) || [])[1] || '').trim().replace(/^["']|["']$/g, '');
    return { tripadvisor: get('tripadvisor'), google: get('google_review') || G_REVIEW, instagram: get('instagram'), facebook: get('facebook'), whatsapp: get('whatsapp') };
  }

  async function viewThanks(id) {
    // id 0: a card for a past guest (who travelled before Client trips was here). Their trip is made from the card's
    // names and dates when it's first saved, and the photos wait in this browser till then: leaving without saving
    // leaves nothing behind.
    const it = id ? trip.items.find(x => x.id === id) : { id: 0, client: '', tour: '', from: '', to: '', photos: [] };
    if (!it) {
      if (tyFill) { const f = tyFill; tyFill = null; f.done({ ok: false, why: 'There is no client trip ' + id + '. sbCards.list() gives the trips.' }); }
      return notFound();
    }
    const here = id ? '#/trips/' + id + '/thanks' : '#/trips/past-guest';
    loading('Opening the card…');
    const L = await siteLinks();
    await SunbirdCard.load(imgUrl('/img/emblem.svg'));
    if (location.hash !== here) return; // they went somewhere else meanwhile

    // the card: what was saved, or a start made from the trip
    const insta = /instagram\.com\/([^/?#]+)/.exec(L.instagram || '');
    const st = Object.assign({
      size: 'phone', opening: 'Thank you', subline: 'for travelling with us', names: it.client || '', tour: it.tour || '',
      from: it.from || '', to: it.to || '', note: '', sign: 'The Sunbird Lanka Tours team',
      social: true, handle: insta ? '@' + insta[1] : '', qrLine: 'Loved your trip? Leave us a review!', rating: true,
      qr: !!L.tripadvisor, qrLink: L.tripadvisor, gqr: !!L.google, gLink: L.google,
    }, it.thanks ? JSON.parse(JSON.stringify(it.thanks)) : {});
    st.album = (st.album || []).filter(p => p.id || p.src);
    // photos uploaded but not on the card yet (from another computer, or before a save): at the end
    (it.photos || []).forEach(p => { if (!st.album.some(a => a.id === p.id)) st.album.push({ id: p.id, cx: 0.5, cy: 0.5, zoom: 1 }); });
    const TEXT = ['opening', 'subline', 'names', 'tour', 'from', 'to', 'note', 'sign', 'handle', 'qrLine', 'qrLink', 'gLink'];
    const CHECK = ['social', 'rating', 'qr', 'gqr'];
    const payload = () => {
      const o = { size: st.size };
      TEXT.concat(CHECK).forEach(k => { o[k] = st[k]; });
      o.album = st.album.map(p => Object.assign(p.id ? { id: p.id } : p.local ? { local: p.local } : { src: p.src }, { cx: +(+p.cx).toFixed(4), cy: +(+p.cy).toFixed(4), zoom: +(+p.zoom).toFixed(3) }));
      o.links = { instagram: L.instagram, facebook: L.facebook, whatsapp: L.whatsapp };
      return o;
    };
    let snap = JSON.stringify(payload());

    // the loaded photos (the card's is the album's first)
    const imgs = new Map();
    const keyOf = p => (p.id ? 'id:' + p.id : p.local ? 'local:' + p.local : p.src);
    // a new guest's photos, kept here until the first save sends them: key -> {blob, w, h, url}
    const locals = new Map();
    let localN = 0;
    const urlOf = p => (p.local ? Promise.resolve(locals.get(p.local).url) : tyPhotoUrl(it.id, p));
    Object.defineProperty(st, 'photo', {
      enumerable: true,
      get() { const p = st.album[0]; return p ? { img: imgs.get(keyOf(p)) || null, cx: p.cx, cy: p.cy, zoom: p.zoom } : {}; },
    });

    // ---- the form
    const inp = (k, attrs) => h('input', Object.assign({ type: 'text', name: k, autocomplete: 'off' }, attrs));
    const chk = (k, label, wide) => h('label.check.field' + (wide ? '.wide' : ''), h('input', { type: 'checkbox', name: k }), ' ' + label);
    const noteHelp = h('span.f-help', 'Up to about four lines fit.');
    const qrHelp = h('span.f-help'), gHelp = h('span.f-help');
    const busy = h('span.small.ty-busy', { 'aria-live': 'polite' });
    const albumEl = h('div.ty-album');
    const albumCount = h('p.f-help.ty-album-count');
    const zoom = h('input', { type: 'range', name: 'zoom', min: 1, max: 3, step: 0.01, value: 1 });
    const fileIn = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    const phoneIn = h('input', { type: 'text', autocomplete: 'off', placeholder: 'For example: +44 7700 900123' });
    phoneIn.addEventListener('input', changedSoon);
    const form = h('form.ty-form', { autocomplete: 'off', onsubmit: e => e.preventDefault() },
      h('section.card', h('div.card-head', h('h2', 'Who it’s for'),
        id ? null : h('p.card-help', 'Their names and the days of their trip. When you save the card, they join Client trips.')),
        h('div.fields',
          tf('Big words', inp('opening', { placeholder: 'Thank you' })),
          tf('Guest names', inp('names', { placeholder: 'Anna & Tom' })),
          tf('Small line under them', inp('subline', { placeholder: 'for travelling with us' }), 'The guest names go at the end of this line.', true),
          tf('Tour', inp('tour', { list: 'tr-tours', placeholder: 'Pick a tour or type one' }), null, true),
          tf('First day', inp('from', { type: 'date' })), tf('Last day', inp('to', { type: 'date' })),
          id ? null : tf('Their WhatsApp number', phoneIn, 'Not a must. For the Send on WhatsApp button; they never see it.', true))),
      h('section.card', h('div.card-head', h('h2', 'Photos'),
        h('p.card-help', 'Photos of the guests on their trip. The first one is on the card; their page plays them all as a slideshow. They are kept with this trip, not on the website.')),
        h('div.ty-photo-row',
          h('label.btn.gold', fileIn, icon('upload'), 'Upload their photos'),
          h('button.btn', { type: 'button', onclick: () => pickSite() }, icon('photo'), 'Add the website’s photos'),
          h('span.muted.small', 'or drop photos on the card'), busy),
        albumEl, albumCount,
        h('label.field.ty-zoom', h('span.f-label', 'Zoom (the photo on the card)'), zoom)),
      h('section.card', h('div.card-head', h('h2', 'Your words')),
        h('div.fields',
          h('label.field.wide', h('span.f-label', 'Note'), h('textarea', { name: 'note', rows: 4, placeholder: 'A few words to them: what you enjoyed about their trip, a moment you remember…' }), noteHelp),
          tf('Signed', inp('sign', { placeholder: 'The Sunbird Lanka Tours team' }), null, true))),
      h('section.card', h('div.card-head', h('h2', 'Find us online'),
        h('p.card-help', 'Next to the emblem: Instagram, Facebook and WhatsApp, your name on them, and the website.')),
        h('div.fields',
          chk('social', 'Show “Find us online”', true),
          tf('Name under the icons', inp('handle', { spellcheck: false, placeholder: '@sunbirdtours.srilanka' }), null, true))),
      h('section.card', h('div.card-head', h('h2', 'Reviews'),
        h('p.card-help', 'The line and stars at the bottom, between the two QR codes that open your Tripadvisor and Google review pages. On their page the codes are buttons.')),
        h('div.fields',
          tf('Review line', inp('qrLine', { placeholder: 'Loved your trip? Leave us a review!' }), null, true),
          chk('rating', 'Five stars under it', true),
          chk('qr', 'Tripadvisor QR code'), chk('gqr', 'Google QR code'),
          tf('Tripadvisor link', inp('qrLink', { spellcheck: false }), null, true),
          tf('Google review link', inp('gLink', { spellcheck: false, placeholder: 'https://g.page/r/…/review' }), null, true))),
      tourOptions());
    form.elements.qrLink.parentNode.append(qrHelp);
    form.elements.gLink.parentNode.append(gHelp);
    TEXT.forEach(k => { form.elements[k].value = st[k] || ''; });
    CHECK.forEach(k => { form.elements[k].checked = !!st[k]; });
    const syncFields = () => {
      form.elements.handle.disabled = !st.social;
      form.elements.qrLink.disabled = !st.qr;
      form.elements.gLink.disabled = !st.gqr;
    };
    syncFields();
    form.addEventListener('input', e => {
      const k = e.target.name;
      if (TEXT.includes(k)) st[k] = e.target.value;
      else if (CHECK.includes(k)) st[k] = e.target.checked;
      else if (k === 'zoom') { if (st.album[0]) st.album[0].zoom = +e.target.value; }
      else return;
      syncFields(); redraw(); changedSoon();
    });

    // ---- the album
    async function loadImgs() {
      await Promise.all(st.album.map(async p => {
        if (imgs.has(keyOf(p))) return;
        const url = await urlOf(p).catch(() => null);
        if (!url) return;
        const img = new Image();
        img.src = url;
        await img.decode().catch(() => {});
        imgs.set(keyOf(p), img);
      }));
      redraw();
    }
    const tool = (label, title, fn, off) => h('button.ty-a-tool', { type: 'button', title, 'aria-label': title, disabled: !!off, onclick: fn }, label);
    const touchy = window.matchMedia && matchMedia('(hover: none)').matches; // a phone or tablet: no mouse
    function renderAlbum() {
      albumEl.replaceChildren(...st.album.map((p, i) => {
        const im = h('img', { alt: '' });
        urlOf(p).then(u => { im.src = u; }).catch(() => im.classList.add('broken'));
        return h('div.ty-a' + (i === 0 ? '.first' : ''), { 'data-i': i },
          h('button.ty-a-pic', { type: 'button', title: i ? 'Put this photo on the card' : 'This photo is on the card', onclick: () => move(i, 0) }, im),
          h('span.ty-a-n', i === 0 ? 'On the card' : String(i + 1)),
          p.id || p.local ? null : h('span.ty-a-site', 'Website'),
          h('div.ty-a-tools',
            tool('‹', 'Move earlier', () => move(i, i - 1), i === 0),
            tool('›', 'Move later', () => move(i, i + 1), i === st.album.length - 1),
            tool('×', p.id ? 'Delete this photo' : 'Take it off the card', () => removePhoto(p))));
      }));
      const n = st.album.length;
      albumCount.textContent = n ? plural(n, 'photo') + ' · the first is on the card, their page plays them all in this order.'
        + (n > 1 ? (touchy ? ' Hold a photo, then drag it to move it.' : ' Drag a photo to move it.') : '') : 'No photos yet';
      zoom.value = st.album[0] ? st.album[0].zoom : 1;
      zoom.disabled = !st.album[0];
    }
    function changed() { renderAlbum(); loadImgs(); changedSoon(); }

    // ---- drag a photo to another place in the order: with the mouse at once, with a finger after a short hold
    // (so a finger can still scroll the page over the photos). The others move aside as it passes.
    let lift = null, skipClick = false;
    const tiles = () => [...albumEl.children];
    function liftPlace(x, y) {
      const t = lift.tile, ar = albumEl.getBoundingClientRect();
      t.style.transform = 'translate(' + (x - lift.dx - ar.left - t.offsetLeft) + 'px, ' + (y - lift.dy - ar.top - t.offsetTop) + 'px) scale(1.05)';
    }
    function liftStart(tile, x, y) {
      const ar = albumEl.getBoundingClientRect();
      lift = { tile, dx: x - ar.left - tile.offsetLeft, dy: y - ar.top - tile.offsetTop };
      tile.classList.add('lift');
      albumEl.classList.add('sorting');
      liftPlace(x, y);
    }
    function liftMove(x, y) {
      const t = lift.tile, ar = albumEl.getBoundingClientRect();
      // the photo it's over: it takes that place, and the ones between move one along
      const over = tiles().find(o => {
        if (o === t) return false;
        const l = ar.left + o.offsetLeft, tp = ar.top + o.offsetTop;
        return x >= l && x <= l + o.offsetWidth && y >= tp && y <= tp + o.offsetHeight;
      });
      if (over) {
        const all = tiles(), was = new Map(all.map(o => [o, [o.offsetLeft, o.offsetTop]]));
        albumEl.insertBefore(t, all.indexOf(t) < all.indexOf(over) ? over.nextSibling : over);
        all.forEach(o => {
          if (o === t || !o.animate) return;
          const [l, tp] = was.get(o), ddx = l - o.offsetLeft, ddy = tp - o.offsetTop;
          if (ddx || ddy) o.animate([{ transform: 'translate(' + ddx + 'px, ' + ddy + 'px)' }, { transform: 'none' }], { duration: 180, easing: 'ease-out' });
        });
      }
      liftPlace(x, y);
    }
    function liftEnd(cancel) {
      if (!lift) return;
      const order = tiles().map(o => Number(o.dataset.i));
      lift = null;
      albumEl.classList.remove('sorting');
      skipClick = true;
      setTimeout(() => { skipClick = false; }, 0);
      if (cancel || order.every((v, i) => v === i)) { renderAlbum(); return; } // put back as it was
      const next = order.map(i => st.album[i]);
      st.album.splice(0, st.album.length, ...next);
      changed();
    }
    // the mouse (or a pen)
    albumEl.addEventListener('pointerdown', e => {
      if (e.pointerType === 'touch' || e.button !== 0 || lift || st.album.length < 2) return;
      const tile = e.target.closest('.ty-a');
      if (!tile || e.target.closest('.ty-a-tool')) return;
      const x0 = e.clientX, y0 = e.clientY, pid = e.pointerId;
      const onMove = ev => {
        if (ev.pointerId !== pid) return;
        if (!lift) {
          if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
          try { albumEl.setPointerCapture(pid); } catch (er) { /* fine without */ }
          liftStart(tile, x0, y0);
        }
        liftMove(ev.clientX, ev.clientY);
      };
      const onUp = ev => {
        if (ev.pointerId !== pid) return;
        albumEl.removeEventListener('pointermove', onMove);
        albumEl.removeEventListener('pointerup', onUp);
        albumEl.removeEventListener('pointercancel', onUp);
        if (lift) liftEnd(ev.type === 'pointercancel');
      };
      albumEl.addEventListener('pointermove', onMove);
      albumEl.addEventListener('pointerup', onUp);
      albumEl.addEventListener('pointercancel', onUp);
    });
    // a finger: hold still a moment, then drag (moving straight away scrolls the page as usual)
    let hold = null;
    albumEl.addEventListener('touchstart', e => {
      if (lift || e.touches.length !== 1 || st.album.length < 2) return;
      const tile = e.target.closest('.ty-a');
      if (!tile || e.target.closest('.ty-a-tool')) return;
      const x0 = e.touches[0].clientX, y0 = e.touches[0].clientY;
      if (hold) clearTimeout(hold.timer);
      hold = { x0, y0, timer: setTimeout(() => { hold = null; liftStart(tile, x0, y0); if (navigator.vibrate) navigator.vibrate(12); }, 350) };
    }, { passive: true });
    albumEl.addEventListener('touchmove', e => {
      const p = e.touches[0];
      if (hold) {
        if (Math.hypot(p.clientX - hold.x0, p.clientY - hold.y0) > 8) { clearTimeout(hold.timer); hold = null; }
        return;
      }
      if (!lift) return;
      e.preventDefault(); // the page stays still while a photo is carried
      liftMove(p.clientX, p.clientY);
    }, { passive: false });
    const touchEnd = e => {
      if (hold) { clearTimeout(hold.timer); hold = null; return; }
      if (!lift) return;
      e.preventDefault(); // (no tap on the photo after it's put down)
      liftEnd(e.type === 'touchcancel');
    };
    albumEl.addEventListener('touchend', touchEnd);
    albumEl.addEventListener('touchcancel', touchEnd);
    albumEl.addEventListener('contextmenu', e => { if (lift || hold) e.preventDefault(); }); // a long press isn't "save image"
    albumEl.addEventListener('dragstart', e => e.preventDefault());
    albumEl.addEventListener('click', e => { if (skipClick) { e.stopPropagation(); e.preventDefault(); } }, true);
    function move(i, j) {
      if (j < 0 || j >= st.album.length || i === j) return;
      const [p] = st.album.splice(i, 1);
      st.album.splice(j, 0, p);
      changed();
    }
    async function removePhoto(p) {
      if (p.id) {
        if (!await confirmBox('Delete this photo?', 'It comes off the card and their page, and is deleted for good.', 'Delete', true)) return;
        try {
          Object.assign(it, (await inqApi('DELETE', '/api/trips/photo', '?id=' + it.id + '&photo=' + encodeURIComponent(p.id))).item);
        } catch (e) { toast(e.message, { bad: true }); return; }
        // the saved card doesn't have it any more either
        const s = JSON.parse(snap);
        s.album = s.album.filter(a => a.id !== p.id);
        snap = JSON.stringify(s);
      }
      if (p.local) { URL.revokeObjectURL(locals.get(p.local).url); locals.delete(p.local); }
      const i = st.album.indexOf(p);
      if (i >= 0) st.album.splice(i, 1);
      changed();
    }
    // the guests' photos: made about 1800 px, sent to the inquiry box, and put before the website's photos
    async function addFiles(files) {
      const list = [...files].filter(fl => /^image\//.test(fl.type) || /\.(jpe?g|png|webp|heic)$/i.test(fl.name));
      if (!list.length) return;
      let failed = 0, full = false, last = null;
      for (let n = 0; n < list.length; n++) {
        if (st.album.length >= TY_MAX) { full = true; break; }
        busy.textContent = 'Adding photo ' + (n + 1) + ' of ' + list.length + '…';
        try {
          const pic = await prepareImage(list[n], 'guests', 'jpg');
          let add;
          if (it.id) {
            const r = await tripSend('/api/trips/photo', '?id=' + it.id, pic.blob, { w: pic.w, h: pic.h }, null, 'image/jpeg');
            Object.assign(it, r.item);
            tyUrls.set(it.id + '/' + r.photo.id, Promise.resolve(URL.createObjectURL(pic.blob)));
            add = { id: r.photo.id };
          } else { // a new guest: kept here until the first save
            const key = 'p' + (++localN);
            locals.set(key, { blob: pic.blob, w: pic.w, h: pic.h, url: URL.createObjectURL(pic.blob) });
            add = { local: key };
          }
          const at = st.album.findIndex(p => !p.id && !p.local);
          st.album.splice(at < 0 ? st.album.length : at, 0, Object.assign(add, { cx: 0.5, cy: 0.5, zoom: 1 }));
          changed();
        } catch (e) { failed++; last = e; console.warn(e); }
      }
      busy.textContent = '';
      if (failed) toast(plural(failed, 'photo') + ' could not be added' + (last && last.status ? ': ' + last.message : '. Please use JPG or PNG (iPhone HEIC photos need to be saved as JPG first).'), { bad: true });
      if (full) toast('A card holds ' + TY_MAX + ' photos at most.', { bad: true });
    }
    fileIn.addEventListener('change', () => { addFiles(fileIn.files); fileIn.value = ''; });
    // the website's photos (chosen from the Photos library; nothing is uploaded to the website from here)
    function pickSite() {
      openPicker({ multi: true, folder: 'tours', noUpload: true }, picks => {
        const add = [].concat(picks).filter(src => TY_SITE.test(src) && !st.album.some(p => p.src === src));
        if (add.length < [].concat(picks).length) toast('Some of those photos are on the card already, or their file names don’t suit their page.', { bad: true });
        add.slice(0, Math.max(0, TY_MAX - st.album.length)).forEach(src => st.album.push({ src, cx: 0.5, cy: 0.5, zoom: 1 }));
        changed();
      });
    }

    // ---- the card, drawn again on every change
    const canvas = h('canvas');
    const stage = h('div.ty-stage', canvas, h('div.ty-drop', 'Drop the photos here'));
    const hint = h('p.muted.small.ty-hint');
    ['dragenter', 'dragover'].forEach(t => stage.addEventListener(t, e => { e.preventDefault(); stage.classList.add('drop'); }));
    ['dragleave', 'drop'].forEach(t => stage.addEventListener(t, () => stage.classList.remove('drop')));
    stage.addEventListener('drop', e => { e.preventDefault(); addFiles(e.dataTransfer.files); });
    // drag to move, wheel to zoom (the card's photo, on the photo part of the card only)
    const toCard = e => { const r = canvas.getBoundingClientRect(); const k = SunbirdCard.W / r.width; return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k, k }; };
    let lastPhoto = null, drag = null;
    const onPhoto = e => {
      const p = toCard(e), r = lastPhoto;
      return st.photo.img && r && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
    };
    canvas.addEventListener('pointerdown', e => {
      if (!onPhoto(e)) return;
      drag = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId); canvas.classList.add('grabbing');
    });
    canvas.addEventListener('pointermove', e => {
      if (!drag) { canvas.classList.toggle('grab', !!onPhoto(e)); return; }
      const r = lastPhoto, k = toCard(e).k, p = st.album[0], img = st.photo.img;
      const b = SunbirdCard.photoBox(img, r.w, r.h, p);
      p.cx = b.cx - (e.clientX - drag.x) * k / b.w;
      p.cy = b.cy - (e.clientY - drag.y) * k / b.h;
      const c = SunbirdCard.photoBox(img, r.w, r.h, p); // kept inside the frame
      p.cx = c.cx; p.cy = c.cy;
      drag = { x: e.clientX, y: e.clientY };
      redraw();
    });
    const end = () => { if (drag) { drag = null; canvas.classList.remove('grabbing'); changedSoon(); } };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    // the card beside the form (a wide window): scrolling on the photo zooms it. The card above the form (a narrow
    // window, where it fills the page): scrolling moves the page, and pinching or Ctrl + scrolling zooms.
    const stacked = () => !stage.parentNode || getComputedStyle(stage.parentNode).position !== 'sticky';
    canvas.addEventListener('wheel', e => {
      if (!onPhoto(e) || (stacked() && !e.ctrlKey && !e.metaKey)) return;
      e.preventDefault();
      const p = st.album[0];
      p.zoom = Math.min(3, Math.max(1, p.zoom * Math.exp(-e.deltaY * 0.0015)));
      zoom.value = p.zoom;
      redraw(); changedSoon();
    }, { passive: false });

    const sizeBar = h('div.seg.ty-size',
      h('button', { type: 'button', 'data-size': 'phone' }, 'For WhatsApp'),
      h('button', { type: 'button', 'data-size': 'print' }, 'For print (5×7 in)'));
    const markSize = () => sizeBar.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.size === st.size));
    sizeBar.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { st.size = b.dataset.size; markSize(); redraw(); changedSoon(); } });
    markSize();

    let queued = false;
    function redraw() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        if (!canvas.isConnected) return;
        const { W, H } = SunbirdCard.layout(st.size);
        const cssW = stage.clientWidth || 420, dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssW * dpr * H / W);
        const res = SunbirdCard.draw(canvas.getContext('2d'), st, canvas.width / W, { draft: true });
        lastPhoto = res.photo;
        hint.textContent = 'Drag the photo to move it · ' + (stacked() ? 'pinch or Ctrl + scroll on it to zoom' : 'scroll on it to zoom');
        noteHelp.classList.toggle('warn', res.noteCut);
        noteHelp.textContent = res.noteCut ? 'Too long: the end is cut off on the card. Please make it a little shorter.' : 'Up to about four lines fit.';
        const ta = res.codes.qr || {}, gg = res.codes.gqr || {};
        qrHelp.classList.toggle('warn', !!(ta.empty || ta.error));
        qrHelp.textContent = ta.error ? 'This link is too long for a QR code.'
          : ta.empty ? 'Paste your Tripadvisor link here. Until then the code is left off the card.'
          : ta.version >= 7 ? 'A long link makes a busy code. It scans fine, but a short link would scan even more easily in print.' : '';
        gHelp.classList.toggle('warn', !!(gg.empty || gg.error));
        gHelp.textContent = gg.error ? 'This link is too long for a QR code.'
          : gg.empty ? 'Paste your Google review link here. Until then the Google code is left off the card.'
          : 'In your Google Business Profile, “Ask for reviews” gives this link.';
      });
    }
    const ro = new ResizeObserver(() => { if (!stage.isConnected) ro.disconnect(); else redraw(); });
    ro.observe(stage);
    const fontsDone = () => { if (!canvas.isConnected) document.fonts.removeEventListener('loadingdone', fontsDone); else redraw(); };
    document.fonts.addEventListener('loadingdone', fontsDone);

    // ---- the card as a picture: the downloads, the preview, and the small one for link previews
    async function setDpi(blob, dpi) {
      const b = new Uint8Array(await blob.arrayBuffer());
      // JFIF header: units at byte 13, x/y density at 14-17
      if (b[2] === 0xFF && b[3] === 0xE0 && String.fromCharCode(b[6], b[7], b[8], b[9]) === 'JFIF') {
        b[13] = 1; b[14] = dpi >> 8; b[15] = dpi & 255; b[16] = dpi >> 8; b[17] = dpi & 255;
      }
      return new Blob([b], { type: 'image/jpeg' });
    }
    async function makeBlob(size, width, quality) {
      const { W, H } = SunbirdCard.layout(size), scale = (width || SunbirdCard.SIZES[size].out) / W;
      const c = document.createElement('canvas');
      c.width = Math.round(W * scale); c.height = Math.round(H * scale);
      const ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      SunbirdCard.draw(ctx, Object.assign({}, st, { size }), scale);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', quality || 0.92));
      if (!blob) throw new Error('The card could not be made into a picture.');
      return { blob: size === 'print' && !width ? await setDpi(blob, 300) : blob, width: c.width, height: c.height };
    }
    async function download(size) {
      try {
        const { blob } = await makeBlob(size);
        const who = String(st.names || 'guests').toLowerCase().replace(/&/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'guests';
        const a = h('a', { href: URL.createObjectURL(blob), download: 'thank-you-' + who + '-' + (size === 'print' ? 'print' : 'whatsapp') + '.jpg' });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } catch (e) { toast(e.message, { bad: true }); }
    }

    // ---- the two full-screen views: the card alone, and their page on a phone
    let lastFocus = null;
    const openLayer = (el, focus) => {
      lastFocus = document.activeElement;
      el.hidden = false; document.body.classList.add('viewing');
      requestAnimationFrame(() => el.classList.add('open'));
      focus.focus();
    };
    const closeLayer = el => {
      el.classList.remove('open'); document.body.classList.remove('viewing');
      setTimeout(() => { el.hidden = true; }, 220);
      if (lastFocus) lastFocus.focus();
    };
    const xBtn = (label, fn) => h('button.ty-x', { type: 'button', 'aria-label': label, title: label + ' (Esc)', onclick: fn }, icon('x'));
    // the card alone: exactly the picture that gets downloaded
    const viewImg = h('img', { alt: 'The thank-you card, as it will be sent' });
    const viewCard = h('div.ty-view-card', viewImg);
    const viewNote = h('p.ty-view-note');
    const viewSize = h('div.seg',
      h('button', { type: 'button', 'data-size': 'phone' }, 'For WhatsApp'),
      h('button', { type: 'button', 'data-size': 'print' }, 'For print (5×7 in)'));
    const viewX = xBtn('Close the preview', () => closeLayer(view));
    const view = h('div.ty-view', { hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Card preview' },
      h('div.ty-view-bar', viewSize, h('span.spacer'),
        h('button.btn.gold', { type: 'button', onclick: () => download(st.size) }, icon('down'), 'Download'), viewX),
      viewCard, viewNote);
    let viewUrl = null, viewTurn = 0;
    async function showView() {
      viewSize.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.size === st.size));
      const turn = ++viewTurn;
      viewCard.classList.add('busy');
      const { blob } = await makeBlob(st.size);
      if (turn !== viewTurn) return; // a newer one is on its way
      if (viewUrl) URL.revokeObjectURL(viewUrl);
      viewUrl = URL.createObjectURL(blob);
      viewImg.src = viewUrl;
      await viewImg.decode().catch(() => {});
      viewCard.classList.remove('busy');
      const g = st.gqr && !String(st.gLink || '').trim(), t = st.qr && !String(st.qrLink || '').trim();
      viewNote.textContent = g || t ? 'No ' + (g && t ? 'Tripadvisor or Google' : g ? 'Google' : 'Tripadvisor') + ' link yet, so that code is not on the card.' : '';
    }
    view.addEventListener('click', e => { if (e.target === view || e.target === viewCard) closeLayer(view); });
    viewSize.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || b.dataset.size === st.size) return;
      st.size = b.dataset.size; markSize(); redraw(); changedSoon(); showView();
    });
    // their page, as it is saved, in a phone-sized frame (laid out at a real phone's size, then shrunk to fit)
    const gframe = h('iframe', { title: 'Their page' });
    const phoneBox = h('div.ty-phone-box', h('div.ty-phone', gframe));
    const gstage = h('div.ty-gview-stage', phoneBox);
    const phoneSize = h('p.ty-phone-size');
    const gTitle = h('span.ty-gview-title');
    const gOpen = h('a.btn', { target: '_blank', rel: 'noopener' }, icon('ext'), 'Open in a new tab');
    const gX = xBtn('Close their page', () => { closeLayer(gview); setTimeout(() => { gframe.src = 'about:blank'; }, 230); });
    const gview = h('div.ty-view.ty-gview', { hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Their page' },
      h('div.ty-view-bar', gTitle, h('span.spacer'), gOpen, gX), gstage, phoneSize);
    const fitPhone = () => {
      if (gview.hidden) return;
      const k = Math.min(1, (gstage.clientHeight - 22) / 864, (gstage.clientWidth - 40) / 410);
      phoneBox.style.setProperty('--k', Math.max(0.2, k).toFixed(4));
      phoneSize.textContent = k < 0.995 ? 'A 390 × 844 phone, shown at ' + Math.round(k * 100) + '% to fit this window' : 'A 390 × 844 phone';
    };
    const onResize = () => { if (!gview.isConnected) window.removeEventListener('resize', onResize); else fitPhone(); };
    window.addEventListener('resize', onResize);
    gview.addEventListener('click', e => { if (e.target === gview || e.target === gstage) gX.click(); });
    const showGuest = () => {
      if (!it.thanks) { toast('Save the card first: their page is made from the saved card.', { bad: true }); return; }
      if (!it.thanks_on) { toast('Their page is down. Put it up again on the trip page to see it.', { bad: true }); return; }
      gTitle.textContent = ed.isDirty() ? 'Their page as last saved: save to see your changes on it' : 'Their page, as it looks on a phone';
      gOpen.href = it.thanks_link + '?team';
      gframe.src = it.thanks_link + '?team&t=' + Date.now();
      openLayer(gview, gX);
      fitPhone();
    };
    const onKey = e => {
      if (!view.isConnected) { document.removeEventListener('keydown', onKey); return; }
      if (e.key !== 'Escape') return;
      if (lift) { liftEnd(true); return; } // a photo being dragged goes back
      if (!view.hidden) closeLayer(view);
      else if (!gview.hidden) gX.click();
    };
    document.addEventListener('keydown', onKey);

    // ---- saving: the words and photo order, then the small picture WhatsApp shows with the link
    const ed = {
      isDirty: () => (it.id && !it.thanks) || JSON.stringify(payload()) !== snap || (!it.id && !!phoneIn.value.trim()),
      discard: async () => {
        if (!await confirmBox('Discard your changes?', it.thanks ? 'The card goes back to how it was last saved.'
          : it.id ? 'Nothing of this card is kept (photos you uploaded stay with the trip).' : 'Nothing of this card is kept.', 'Discard changes', true)) return;
        if (!it.thanks) { setEditor(null); location.hash = it.id ? '#/trips/' + it.id : '#/trips'; return; }
        viewThanks(id);
      },
      save: async () => {
        const first = !it.thanks, made = !it.id;
        const names = String(st.names || '').trim();
        if (made) {
          const bad = (text, k) => { toast(text, { bad: true }); form.elements[k].focus(); return { ok: false, why: text }; };
          if (!names) return bad('Write the guest names first.', 'names');
          if (!st.from || !st.to) return bad('Add the first and last day of their trip.', st.from ? 'to' : 'from');
          if (st.to < st.from) return bad('The last day is before the first day. Please check the dates.', 'to');
        }
        saveBarText.textContent = 'Saving…';
        try {
          if (!it.id) { // a past guest: their trip, from the card
            const r = await inqApi('POST', '/api/trips', '', { client: names, tour: String(st.tour || '').trim(), from: st.from, to: st.to, phone: phoneIn.value.trim() });
            Object.assign(it, r.item);
            trip.items.unshift(it);
          }
          // photos still waiting here go up first, in their order
          for (const p of st.album.filter(a => a.local)) {
            const w = locals.get(p.local);
            const r = await tripSend('/api/trips/photo', '?id=' + it.id, w.blob, { w: w.w, h: w.h }, null, 'image/jpeg');
            Object.assign(it, r.item);
            tyUrls.set(it.id + '/' + r.photo.id, Promise.resolve(w.url));
            imgs.set('id:' + r.photo.id, imgs.get('local:' + p.local));
            locals.delete(p.local);
            delete p.local;
            p.id = r.photo.id;
          }
          const o = payload();
          Object.assign(it, (await inqApi('PATCH', '/api/trips/thanks', '', { id: it.id, thanks: o })).item);
          snap = JSON.stringify(o);
          // a trip without a tour (such as a card for a past guest) takes the card's, so the list shows it
          if (!it.tour && o.tour) {
            try { Object.assign(it, (await inqApi('PATCH', '/api/trips', '', { id: it.id, tour: o.tour })).item); } catch (e) { console.warn(e); }
          }
          try {
            const pic = await makeBlob('phone', 720, 0.86);
            Object.assign(it, (await tripSend('/api/trips/card', '?id=' + it.id, pic.blob, null, null, 'image/jpeg')).item);
          } catch (e) {
            console.warn(e);
            toast('The card is saved, but not its picture for WhatsApp’s link preview: ' + e.message, { bad: true });
          }
          toast(made ? 'Card saved, and their page is up. They’re with the finished trips in Client trips now.'
            : first ? 'Card saved, and their page is up. Send it from the trip page.' : 'Card saved. Their page shows it now.',
            { link: [made ? 'Send it' : 'Back to the trip', '#/trips/' + it.id] });
          // a new guest's card has its own address from now on
          if (location.hash !== '#/trips/' + it.id + '/thanks') { location.replace('#/trips/' + it.id + '/thanks'); return { ok: true, id: it.id }; }
        } catch (e) {
          toast(e.message, { bad: true });
          saveBarText.textContent = 'You have unsaved changes';
          refreshSaveBar();
          return { ok: false, why: e.message };
        }
        saveBarText.textContent = 'You have unsaved changes';
        refreshSaveBar();
        return { ok: true, id: it.id };
      },
    };

    const back = id ? h('a', { href: '#/trips/' + it.id }, tripName(it)) : h('a', { href: '#/trips' }, 'Client trips');
    main.replaceChildren(page(back, id ? 'Thank-you card' : 'Card for a past guest', id
      ? 'Photos of them and a few words. Save it, then send it from the trip page: they get their own page with the photos as a slideshow, and the card as a picture for WhatsApp or print.'
      : 'Make their card here: names, dates, photos and a few words. Save it, then send it: they get their own page with the photos as a slideshow, and the card as a picture for WhatsApp or print.',
      it.put_away ? h('div.note', h('b', 'This trip is put away. '), 'Its photos were deleted; new ones can be added.') : null,
      h('div.ty-wrap', form,
        h('aside.ty-side',
          h('div.ty-bar', sizeBar,
            h('div.ty-bar-btns',
              h('button.btn', { type: 'button', onclick: () => { openLayer(view, viewX); showView(); } }, icon('eye'), 'Preview'),
              h('button.btn', { type: 'button', onclick: showGuest }, icon('phone'), 'Their page'))),
          stage,
          hint,
          h('div.ty-actions',
            h('button.btn.gold', { type: 'button', onclick: () => download('phone') }, icon('down'), 'Download for WhatsApp'),
            h('button.btn', { type: 'button', onclick: () => download('print') }, icon('down'), 'Download for print')),
          h('p.muted.small.ty-sizes', 'WhatsApp: 1080 × 1350 px picture. Print: 1500 × 2100 px, 300 dpi (5 × 7 in).'))),
      view, gview));
    setEditor(ed);
    renderAlbum();
    redraw();
    loadImgs();

    // a fill from sbCards.fill (Claude in the browser, in one step): just like typing it in, and nothing saved yet
    function fillCard(d) {
      const filled = [], warnings = [];
      const put = (k, v) => {
        const el = form.elements[k];
        el.value = String(v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        filled.push(k);
      };
      for (const k of ['from', 'to']) if (d[k] != null && !/^\d{4}-\d{2}-\d{2}$/.test(d[k])) { warnings.push(k + ' must look like 2026-09-14: left out.'); delete d[k]; }
      const FIELDS = { names: 'names', tour: 'tour', from: 'from', to: 'to', note: 'note', sign: 'sign', opening: 'opening', subline: 'subline', reviewLine: 'qrLine' };
      Object.keys(FIELDS).forEach(k => { if (d[k] != null) put(FIELDS[k], d[k]); });
      if (d.phone != null) {
        if (it.id) warnings.push('This trip already exists: its WhatsApp number is on the trip page, so it was not changed.');
        else { phoneIn.value = String(d.phone); phoneIn.dispatchEvent(new Event('input')); filled.push('phone'); }
      }
      const add = [].concat(d.photos || []);
      add.forEach(src => {
        if (!TY_SITE.test(src)) warnings.push('Not one of the website’s photos (/img/…): ' + src);
        else if (st.album.length >= TY_MAX) warnings.push('A card holds ' + TY_MAX + ' photos at most.');
        else if (!st.album.some(p => p.src === src)) st.album.push({ src, cx: 0.5, cy: 0.5, zoom: 1 });
      });
      if (add.length) changed();
      redraw();
      if (/Too long/.test(noteHelp.textContent)) warnings.push('The note is too long for the card: the end is cut off. Make it shorter.');
      toast('Filled in. Add their photos, check the card, then save it.');
      return { ok: true, card: here, filled, photos: st.album.length, warnings };
    }
    tyOpen = { here, ed, fill: fillCard }; // so sbCards.fill({ update: true }) can change this card while it's open
    if (tyFill && tyFill.hash === here) {
      const f = tyFill;
      tyFill = null;
      try { f.done(fillCard(Object.assign({}, f.data))); } catch (e) { f.done({ ok: false, why: e.message }); }
    }
  }

  // ---- for Claude in the browser: a thank-you card in one step instead of clicking through the page
  // (the steps are in .claude/skills/sunbird-thank-you-card, kept on the team's computer). It works with the sign-in
  // of whoever is signed in here, and saves nothing until save().
  //   await sbCards.list('thank')   the trips by Client trips' chips (all, coming, touring, done, thank)
  //   await sbCards.fill({ names, tour, from, to, phone, note, sign, photos: ['/img/…'], trip: id })
  //                                 opens the card (a past guest, or trip id's) and fills it in
  //   await sbCards.fill({ update: true, tour: '…' })   changes the card that's open now (saved or not)
  //   await sbCards.save()          saves the card that's open, as the Save button does
  let tyFill = null, tyOpen = null;
  const tyNotIn = { ok: false, why: 'Not signed in to the admin: ask the user to sign in here first.' };
  window.sbCards = {
    async list(which) {
      if (!inqAuth.token) return tyNotIn;
      try {
        await loadTrips();
        if (!inq.items) await loadInquiries().catch(() => {});
      } catch (e) { return e.status === 401 ? tyNotIn : { ok: false, why: e.message }; }
      const [, , test] = TRIP_FILTERS.find(x => x[0] === which) || TRIP_FILTERS[0];
      return {
        ok: true,
        trips: bookedTrips().filter(test).map(t => ({
          id: t.id, name: tripName(t), tour: t.tour || '', from: t.from || '', to: t.to || '', phase: tripPhase(t),
          card: t.thanks_sent ? 'sent' : t.thanks ? 'saved' : 'none',
        })),
      };
    },
    fill(data) {
      if (!inqAuth.token) return Promise.resolve(tyNotIn);
      if (data && data.update) {
        if (!tyOpen || S.editor !== tyOpen.ed || location.hash !== tyOpen.here) return Promise.resolve({ ok: false, why: 'No thank-you card is open to change.' });
        const d = Object.assign({}, data);
        delete d.update; delete d.trip;
        try { return Promise.resolve(tyOpen.fill(d)); } catch (e) { return Promise.resolve({ ok: false, why: e.message }); }
      }
      if (S.editor && S.editor.isDirty()) return Promise.resolve({ ok: false, why: 'Something open here has unsaved changes. To change the card that is open, use fill({ update: true, … }); otherwise ask the user to save or discard it first.' });
      const id = data && data.trip ? Number(data.trip) : 0;
      const hash = id ? '#/trips/' + id + '/thanks' : '#/trips/past-guest';
      return new Promise(resolve => {
        const timer = setTimeout(() => { tyFill = null; resolve({ ok: false, why: 'The card maker didn’t open in time.' }); }, 20000);
        tyFill = { hash, data: data || {}, done: r => { clearTimeout(timer); resolve(r); } };
        if (location.hash === hash) route(); else location.hash = hash;
      });
    },
    async save() {
      if (!S.editor || !/^#\/trips\/(past-guest|\d+\/thanks)$/.test(location.hash)) return { ok: false, why: 'No thank-you card is open.' };
      const r = await S.editor.save();
      if (!r || !r.ok) return { ok: false, why: (r && r.why) || 'Not saved.' };
      const t = (trip.items || []).find(x => x.id === r.id) || {};
      return { ok: true, trip: r.id, card: '#/trips/' + r.id + '/thanks', page: t.thanks_link || '', next: 'Send it from the trip page: #/trips/' + r.id };
    },
  };

  // ---- sbAdmin: everything the panel does, one call each, for Claude in the browser (the steps are in
  // .claude/skills/sunbird-admin, kept on the team's computer). It works with the sign-in of whoever is signed in
  // here, through the panel's own screens and calls. Website changes are filled in on screen and saved only with
  // save: true or sbAdmin.save(). Anything that can't be undone (deleting, putting away) answers { ask } first and
  // happens only when called again with { yes: true }, after the user said yes. sbAdmin.help() lists the calls.
  let inqOpen = null, teamOpen = null;
  const sbOk = o => Object.assign({ ok: true }, o);
  const sbNo = why => ({ ok: false, why });
  const sbAsk = what => ({ ok: false, ask: what, then: 'Ask the user in chat. Only after they say yes, call it again with { yes: true }.' });
  const sbBad = fallback => { const w = S.lastBad || fallback; S.lastBad = ''; return w; };
  const sbDirty = () => !!(S.editor && S.editor.isDirty());
  const sbBusy = () => sbNo('The screen open now (' + location.hash + ') has unsaved changes. Ask the user to save or discard them first (sbAdmin.save() / sbAdmin.discard()).');
  const sbIn = () => (inqAuth.token ? null : tyNotIn);
  const sbDay = iso => String(iso || '').slice(0, 10);
  const sbDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

  // opens a screen the way a click would and waits until it's drawn; keep: leave it as it is when it's open already
  async function sbGo(hash, keep) {
    if (keep && location.hash === hash && S.editor) return null;
    if (sbDirty()) return sbBusy();
    if (location.hash !== hash) location.hash = hash; // (its hashchange then finds it drawn already)
    lastHash = location.hash;
    inqOpen = teamOpen = null;
    S.lastBad = '';
    await route();
    return null;
  }
  // draws the screen again after a change, if it's the one open (and has nothing unsaved)
  const sbRefresh = async hash => { if (hash && location.hash === hash && !sbDirty()) { lastHash = hash; await route(); } };

  async function sbSite() {
    if (!S.be) return sbNo('The admin isn’t open yet: ask the user to sign in.');
    if (S.siteError) return sbNo(S.siteError);
    await S.ready;
    return null;
  }

  async function sbSave(why) {
    const ed = S.editor;
    if (/^#\/trips\/(past-guest|\d+\/thanks)$/.test(location.hash) && ed) return sbCards.save();
    if (!ed) return sbNo('Nothing is open to save.');
    if (!ed.isDirty()) return sbOk({ saved: false, note: 'Nothing to save: it is as it was.' });
    S.lastBad = '';
    let r;
    try { r = await ed.save(why); } catch (e) { return sbNo(e.message); }
    if (r === false || ed.isDirty()) return sbNo(sbBad('Not saved.'));
    return sbOk({ saved: true, note: S.be && S.be.mode === 'local' ? 'Saved in the files on this computer.' : 'Saved. Website changes are live in about a minute.' });
  }

  // after a fill: say what changed, and save it when asked to
  async function sbAfter(r, save, why) {
    const out = sbOk({ changed: r.changed, warnings: r.warnings, open: location.hash });
    if (!r.changed.length) return Object.assign(out, { note: 'Nothing was changed.' });
    if (!save) return Object.assign(out, { saved: false, note: 'Filled in on screen, not saved yet. sbAdmin.save() saves it.' });
    const s = await sbSave(why);
    return s.ok ? Object.assign(out, { saved: s.saved, note: s.note }) : Object.assign(s, { changed: r.changed, warnings: r.warnings });
  }

  // replace: [old, new] or [[old, new], …]; each old text must be there exactly once
  function sbReplace(t, pairs, changed, warnings) {
    const list = !pairs ? [] : Array.isArray(pairs[0]) ? pairs : [pairs];
    for (const [a0, b] of list) {
      const a = String(a0 || '');
      const n = a ? t.split(a).length - 1 : 0;
      if (n !== 1) { warnings.push('“' + a.slice(0, 50) + '” is ' + (n ? 'there ' + n + ' times' : 'not there') + ', so it wasn’t replaced: give more of the words around it.'); continue; }
      t = t.replace(a, () => String(b == null ? '' : b));
      changed.push('text');
    }
    return t;
  }
  const sbPhotoOk = v => !v || /^https?:/.test(v) || S.byPath.has('static' + v);

  // a page's file with changed fields, body, replacements and live state
  function sbChangeDoc(col, text, ch) {
    const changed = [], warnings = [];
    const doc = parseDoc(text);
    const known = new Set(col.fields.map(f => f[0]));
    doc.entries.forEach(e => { if (e.key && e.key !== 'draft') known.add(e.key); });
    Object.entries(ch.fields || {}).forEach(([k, v]) => {
      if (k === 'draft') { warnings.push('Use live: true / false to publish it or take it off.'); return; }
      if (!known.has(k)) { warnings.push('There is no field “' + k + '”. Fields: ' + [...known].join(', ')); return; }
      const spec = col.fields.find(f => f[0] === k) || [];
      if (spec[2] === 'photo' && !sbPhotoOk(v)) { warnings.push(k + ': there is no photo ' + v + ' on the website (sbAdmin.photos.find). Left as it was.'); return; }
      if (spec[2] === 'select' && !spec[4].some(o => o[0] === v)) { warnings.push(k + ' is one of: ' + spec[4].map(o => o[0]).join(', ') + '. Left as it was.'); return; }
      fmSet(doc, k, Array.isArray(v) ? v.map(String) : spec[2] === 'number' && /^-?\d+$/.test(String(v).trim()) ? Number(v) : String(v == null ? '' : v));
      changed.push(k);
    });
    let why;
    if (ch.live != null) {
      if (!col.drafts) warnings.push(col.title + ' are always live: there is nothing to publish.');
      else if (isDraft(docMeta0(text)) === !!ch.live) {
        fmSet(doc, 'draft', ch.live ? 'false' : 'true');
        changed.push(ch.live ? 'published' : 'taken off the website');
        why = ch.live ? 'Publish ' : 'Take off the website: ';
      }
    }
    let body = doc.body;
    if (ch.body != null) { body = String(ch.body); changed.push('body'); }
    const t = sbReplace(serializeDoc(doc, body), ch.replace, changed, warnings);
    return { text: t, changed, warnings, why };
  }

  const sbRows = t => String(t || '').replace(/\s+$/, '').split('\n').filter(l => l.trim() && !l.trim().startsWith('#')).map(l => l.split('|').map(c => c.trim()));
  const sbRowObj = (L, r, i) => { const o = { n: i + 1 }; L.cols.forEach((c, ci) => { if (r[ci]) o[c[0]] = r[ci]; }); return o; };
  function sbCells(L, row, cells, out) {
    Object.entries(row).forEach(([k, v]) => {
      const ci = L.cols.findIndex(c => c[0] === k);
      if (ci < 0) { out.warnings.push('There is no “' + k + '”. Columns: ' + L.cols.map(c => c[0]).join(', ')); return; }
      const c = L.cols[ci];
      v = String(v == null ? '' : v);
      if (c[2] === 'select' && v && !c[3].some(o => o[0] === v)) { out.warnings.push(k + ' is one of: ' + c[3].map(o => o[0]).join(', ') + '. Left as it was.'); return; }
      if (c[2] === 'photo' && !sbPhotoOk(v)) { out.warnings.push(k + ': there is no photo ' + v + ' on the website. Left as it was.'); return; }
      cells[ci] = v;
      out.changed.push(k);
    });
  }
  async function sbListDo(key, o, fn) {
    const L = LISTS[key];
    if (!L) return sbNo('Lists: ' + Object.keys(LISTS).join(', '));
    const no = await sbSite(); if (no) return no;
    const stop = await sbGo('#/list/' + key, true); if (stop) return stop;
    const ed = S.editor;
    if (!ed || !ed.model) return sbNo('The list didn’t open.');
    const out = { changed: [], warnings: [] };
    fn(L, ed.model().rows, out);
    if (out.fail) return sbNo(out.fail);
    if (out.changed.length) ed.redraw();
    return sbAfter(out, o && o.save);
  }

  const SB_TECH = { inquiry_api: 'the admin and the inquiry box', admin_repo: 'saving the website', admin_branch: 'saving the website',
    web3forms_key: 'the enquiry form', google_tag: 'Google Analytics and Ads', tawk_chat: 'the live chat' };
  const SB_FILES = { menu: 'content/menu.txt', redirects: 'content/redirects.txt', credits: 'content/data/photo-credits.txt' };
  const sbInqStatus = s => { const k = String(s || '').toLowerCase(); const f = INQ_STATUS.find(([a, b]) => a === k || b.toLowerCase() === k); return f ? f[0] : null; };
  async function sbInq(id) {
    const no = sbIn(); if (no) return [no];
    try {
      if (!inq.items) await loadInquiries();
      if (id != null && !inq.items.some(x => x.id === Number(id))) await loadInquiries();
    } catch (e) { return [sbNo(e.message)]; }
    if (id == null) return [null];
    const it = inq.items.find(x => x.id === Number(id));
    return it ? [null, it] : [sbNo('No inquiry ' + id + '. sbAdmin.inquiries.list() gives them.')];
  }
  const SB_TRIP = ['client', 'phone', 'email', 'country', 'tour', 'from', 'to', 'people', 'title', 'note'];
  async function sbTrip(id) {
    const no = sbIn(); if (no) return [no];
    try { if (!trip.items || (id != null && !trip.items.some(x => x.id === Number(id)))) await loadTrips(); } catch (e) { return [sbNo(e.message)]; }
    if (id == null) return [null];
    const it = trip.items.find(x => x.id === Number(id));
    return it ? [null, it] : [sbNo('No client trip ' + id + '. sbAdmin.trips.list() gives them.')];
  }
  function sbTripVals(ch, warnings) {
    const v = {};
    Object.entries(ch || {}).forEach(([k, x]) => {
      if (!SB_TRIP.includes(k)) { warnings.push('Trips have no “' + k + '”: they have ' + SB_TRIP.join(', ')); return; }
      if ((k === 'from' || k === 'to') && x && !sbDate(x)) { warnings.push(k + ' must look like 2026-09-14: left as it was.'); return; }
      v[k] = String(x == null ? '' : x).trim();
    });
    return v;
  }
  const sbTripOut = it => ({
    id: it.id, client: it.client || '', tour: it.tour || '', from: it.from || '', to: it.to || '', phase: tripPhase(it), people: it.people || '',
    phone: it.phone || '', email: it.email || '', country: it.country || '', title: it.title || '', note: it.note || '', inquiry: it.inquiry || null,
    itinerary: it.has_pdf ? { link: it.link, on: !!it.active, file: it.file_name || '', opened: it.opens || 0 } : it.put_away ? 'put away' : 'none yet',
    card: it.thanks ? { page: it.thanks_link, sent: !!it.thanks_sent, up: !!it.thanks_on } : 'none yet', open: '#/trips/' + it.id,
  });
  async function sbTripDo(id, fn, done) {
    const [no, it] = await sbTrip(id); if (no) return no;
    try { Object.assign(it, (await fn(it)).item); } catch (e) { return sbNo(e.message); }
    await sbRefresh('#/trips/' + it.id);
    return sbOk(done);
  }
  async function sbPlan(id) {
    const no = sbIn(); if (no) return [no];
    try { if (!plan.items) await loadPlanner(); } catch (e) { return [sbNo(e.message)]; }
    if (id == null) return [null];
    const it = plan.items.find(x => x.id === Number(id));
    return it ? [null, it] : [sbNo('No planner item ' + id + '. sbAdmin.planner.list() gives them.')];
  }
  const sbPlanName = it => it.data.tour_name || it.data.name || it.data.title || 'Untitled';
  const sbPlanAt = it => (it.kind === 'tour' ? '#/planner/tour/' + it.id : '#/planner/reference');

  const SB_HELP = [
    'All calls are awaited. Answers: { ok: true, … }, { ok: false, why } or { ok: false, ask } (ask the user, then call again with { yes: true }).',
    'find(words) · open("#/…") · save() · discard()',
    'site.list(kind, words?) · site.read(kind, slug, { body: false }?) · site.edit(kind, slug, { fields: {…}, body, replace: [[old, new]], live: true|false, save: true })',
    'site.add(kind, title, { fields, body, live, save }) · site.remove(kind, slug, { yes })   kinds: ' + Object.keys(COLS).join(', ') + ' (add: tours, destinations, posts)',
    'lists.read(list) · lists.add(list, row, { n, save }) · lists.edit(list, n, changes, { save }) · lists.move(list, n, to, { save }) · lists.remove(list, n, { yes })   lists: ' + Object.keys(LISTS).join(', '),
    'settings.read() · settings.edit({ key: value }, { save, yes })   files.read(name) · files.edit(name, { text | replace, save })   files: ' + Object.keys(SB_FILES).join(', '),
    'photos.find(words) · photos.remove("/img/…", { yes })   (new photos: the user drops them on open("#/photos/tours"))',
    'inquiries.list({ status, q, limit }) · inquiries.read(id) · inquiries.status(id, new|replied|booked|closed) · inquiries.note(id, text) · inquiries.remove(id, { yes })',
    'trips.list(all|coming|touring|done|thank, words?) · trips.read(id) · trips.add({ client, phone, email, country, tour, from, to, people, title, note }) · trips.edit(id, { … })',
    'trips.link(id, on) · trips.page(id, on) · trips.thanked(id, sent) · trips.putAway(id, { yes }) · trips.remove(id, { yes })   cards.list / cards.fill / cards.save: thank-you cards',
    'planner.list(tour|note) · planner.read(id) · planner.add(tour|note, data) · planner.edit(id, changes) · planner.remove(id, { yes })',
    'team.list() · team.add(name, email) (the user types the password) · team.remove(id, { yes }) · stats(from?, to?)',
  ];

  window.sbAdmin = {
    help: () => SB_HELP,
    cards: window.sbCards,

    async find(words) {
      const s = String(words || '').toLowerCase().trim();
      if (!s) return sbNo('Give some words to look for.');
      const hits = [];
      if (!(await sbSite())) {
        Object.keys(COLS).forEach(kind => filesIn(COLS[kind].dir).filter(f => f.path.endsWith('.md')).forEach(f => {
          const name = COLS[kind].label(docMeta(f.path)) || stem(f.path);
          if ((name + ' ' + stem(f.path)).toLowerCase().includes(s)) hits.push({ area: 'site', kind, slug: stem(f.path), name });
        }));
        Object.keys(LISTS).forEach(key => sbRows(textOf(LISTS[key].path)).forEach((r, i) => {
          if (String(r[0] || '').toLowerCase().includes(s)) hits.push({ area: 'lists', list: key, n: i + 1, name: r[0] });
        }));
      }
      if (inqAuth.token) {
        await Promise.all([inq.items || loadInquiries().catch(() => {}), trip.items || loadTrips().catch(() => {}), plan.items || loadPlanner().catch(() => {})]);
        (inq.items || []).forEach(it => { if ([it.name, it.email].join(' ').toLowerCase().includes(s)) hits.push({ area: 'inquiries', id: it.id, name: it.name, status: it.status, date: sbDay(it.created) }); });
        (trip.items || []).forEach(t => { if ([t.client, t.tour].join(' ').toLowerCase().includes(s)) hits.push({ area: 'trips', id: t.id, name: tripName(t), tour: t.tour || '', from: t.from || '' }); });
        (plan.items || []).forEach(it => { if (sbPlanName(it).toLowerCase().includes(s)) hits.push({ area: 'planner', id: it.id, kind: it.kind, name: sbPlanName(it) }); });
      }
      return sbOk({ hits: hits.slice(0, 25), more: hits.length > 25 ? hits.length - 25 : 0 });
    },

    async open(where) {
      if (!/^#\//.test(where || '')) return sbNo('Give a screen, like "#/trips/12" or "#/c/tours/ella-train".');
      return (await sbGo(where)) || sbOk({ open: location.hash });
    },
    save: () => sbSave(),
    async discard() {
      const ed = S.editor;
      if (!ed || !ed.isDirty()) return sbOk({ note: 'Nothing unsaved.' });
      const back = ed.isNew && ed.key ? '#/c/' + ed.key : location.hash;
      setEditor(null);
      if (location.hash !== back) location.hash = back;
      lastHash = location.hash;
      await route();
      return sbOk({ note: 'The unsaved changes are gone.' });
    },

    // ---- website pages: tours, destinations, categories, pages, blog posts (saving = live in about a minute)
    site: {
      async list(kind, words) {
        const col = COLS[kind]; if (!col) return sbNo('kind is one of: ' + Object.keys(COLS).join(', '));
        const no = await sbSite(); if (no) return no;
        const s = String(words || '').toLowerCase();
        const items = filesIn(col.dir).filter(f => f.path.endsWith('.md')).map(f => {
          const m = docMeta(f.path), slug = stem(f.path);
          return { slug, name: col.label(m) || slug, live: !col.drafts || !isDraft(m), sub: col.sub(m) || '' };
        }).filter(x => !s || (x.name + ' ' + x.slug).toLowerCase().includes(s));
        return sbOk({ kind, items });
      },
      async read(kind, slug, o = {}) {
        const col = COLS[kind]; if (!col) return sbNo('kind is one of: ' + Object.keys(COLS).join(', '));
        const no = await sbSite(); if (no) return no;
        const path = col.dir + slug + '.md';
        const where = '#/c/' + kind + '/' + encodeURIComponent(slug);
        const open = location.hash === where && S.editor && S.editor.current;
        if (!open && !S.byPath.has(path)) return sbNo('No ' + col.one + ' “' + slug + '”. sbAdmin.site.list("' + kind + '") gives them.');
        const d = parseDoc(open ? S.editor.current() : await getText(path));
        const fields = {};
        d.entries.forEach(e => { if (e.key) fields[e.key] = e.isList ? e.items : e.value; });
        return sbOk({ kind, slug, live: !col.drafts || !isDraft(fields), url: col.url(fields, slug) || '', fields, body: o.body === false ? undefined : d.body, open: where, unsaved: open ? sbDirty() : false });
      },
      async edit(kind, slug, ch = {}) {
        const col = COLS[kind]; if (!col) return sbNo('kind is one of: ' + Object.keys(COLS).join(', '));
        const no = await sbSite(); if (no) return no;
        const where = '#/c/' + kind + '/' + encodeURIComponent(slug);
        const fresh = location.hash === where && S.editor && S.editor.isNew;
        if (!fresh && !S.byPath.has(col.dir + slug + '.md')) return sbNo('No ' + col.one + ' “' + slug + '”. sbAdmin.site.list("' + kind + '") gives them.');
        const stop = await sbGo(where, true); if (stop) return stop;
        const ed = S.editor;
        if (!ed || !ed.apply) return sbNo('The ' + col.one + ' didn’t open.');
        const r = sbChangeDoc(col, ed.current(), ch);
        if (r.changed.length) ed.apply(r.text);
        return sbAfter(r, ch.save, r.why);
      },
      async add(kind, title, ch = {}) {
        const col = COLS[kind]; if (!col) return sbNo('kind is one of: ' + Object.keys(COLS).join(', '));
        if (!col.canAdd || !col.template) return sbNo('New ' + col.title.toLowerCase() + ' can’t be added here (only tours, destinations and blog posts).');
        const no = await sbSite(); if (no) return no;
        if (sbDirty()) return sbBusy();
        title = String(title || '').trim();
        if (!title) return sbNo('Give it a title.');
        const today = new Date().toISOString().slice(0, 10);
        let slug = slugify(title) || col.one;
        if (kind === 'posts') slug = slug.slice(0, 60);
        const fileSlug = kind === 'posts' ? today + '-' + slug : slug;
        if (S.byPath.has(col.dir + fileSlug + '.md')) return sbNo('There is already a ' + col.one + ' “' + fileSlug + '”: change it with site.edit.');
        S.pendingNew = { key: kind, slug: fileSlug, text: col.template(title.replace(/"/g, '”'), slug, today) };
        const stop = await sbGo('#/c/' + kind + '/' + encodeURIComponent(fileSlug)); if (stop) return stop;
        const ed = S.editor;
        if (!ed || !ed.apply) return sbNo('The new ' + col.one + ' didn’t open.');
        const r = sbChangeDoc(col, ed.current(), ch);
        ed.apply(r.text);
        r.changed.unshift('new ' + col.one);
        return Object.assign(await sbAfter(r, ch.save, r.why), { slug: fileSlug, live: col.drafts ? !isDraft(docMeta0(ed.current())) : true });
      },
      async remove(kind, slug, o = {}) {
        const col = COLS[kind]; if (!col) return sbNo('kind is one of: ' + Object.keys(COLS).join(', '));
        if (!col.canAdd) return sbNo(col.title + ' can’t be deleted here.');
        const no = await sbSite(); if (no) return no;
        const path = col.dir + slug + '.md';
        if (!S.byPath.has(path)) return sbNo('No ' + col.one + ' “' + slug + '”.');
        const label = col.label(docMeta(path)) || slug;
        if (!o.yes) return sbAsk('Delete the ' + col.one + ' “' + label + '” from the website for good? (Its photos stay in the photo library.'
          + (col.drafts ? ' To hide it but keep it, take it off the website instead: site.edit(…, { live: false, save: true }).)' : ')'));
        const where = '#/c/' + kind + '/' + encodeURIComponent(slug);
        if (sbDirty() && location.hash !== where) return sbBusy();
        try { await commit([{ path, delete: true }], 'Delete ' + col.one + ': ' + label); } catch (e) { return sbNo(e.message); }
        if (location.hash === where) { setEditor(null); await sbGo('#/c/' + kind); } else await sbRefresh('#/c/' + kind);
        return sbOk({ deleted: label });
      },
    },

    // ---- guest reviews, partner logos, vehicles: rows numbered from 1, as on the screen
    lists: {
      async read(key) {
        const L = LISTS[key]; if (!L) return sbNo('Lists: ' + Object.keys(LISTS).join(', '));
        const no = await sbSite(); if (no) return no;
        const open = location.hash === '#/list/' + key && S.editor && S.editor.model;
        const rows = open ? S.editor.model().rows : sbRows(S.byPath.has(L.path) ? await getText(L.path) : '');
        return sbOk({ list: key, columns: L.cols.map(c => c[0]), rows: rows.map((r, i) => sbRowObj(L, r, i)), unsaved: open ? sbDirty() : false });
      },
      add(key, row, o = {}) {
        return sbListDo(key, o, (L, rows, out) => {
          const cells = L.cols.map(() => '');
          sbCells(L, row || {}, cells, out);
          if (!out.changed.length) return;
          const at = o.n ? Math.max(0, Math.min(rows.length, o.n - 1)) : 0;
          rows.splice(at, 0, cells);
          out.changed.unshift('new row ' + (at + 1));
        });
      },
      edit(key, n, ch, o = {}) {
        return sbListDo(key, o, (L, rows, out) => { if (!rows[n - 1]) { out.fail = 'There is no row ' + n + '.'; return; } sbCells(L, ch || {}, rows[n - 1], out); });
      },
      move(key, n, to, o = {}) {
        return sbListDo(key, o, (L, rows, out) => {
          if (!rows[n - 1] || to < 1 || to > rows.length) { out.fail = 'Rows go from 1 to ' + rows.length + '.'; return; }
          if (n !== to) { rows.splice(to - 1, 0, rows.splice(n - 1, 1)[0]); out.changed.push('row ' + n + ' → ' + to); }
        });
      },
      async remove(key, n, o = {}) {
        const r = await window.sbAdmin.lists.read(key);
        if (!r.ok) return r;
        const row = r.rows[n - 1];
        if (!row) return sbNo('There is no row ' + n + '.');
        const L = LISTS[key], name = row[L.cols[0][0]] || 'row ' + n;
        if (!o.yes) return sbAsk('Take the ' + L.one + ' “' + name + '” (row ' + n + ') off the website?');
        return sbListDo(key, { save: true }, (L2, rows, out) => { rows.splice(n - 1, 1); out.changed.push('removed ' + name); });
      },
    },

    // ---- settings.txt (only the settings that are there), and the menu, old addresses and photo credits
    settings: {
      async read() {
        const no = await sbSite(); if (no) return no;
        const values = {};
        (await getText('content/settings.txt')).split('\n').forEach(l => {
          const i = l.indexOf(':');
          if (l.trim() && !l.trim().startsWith('#') && i > 0) values[l.slice(0, i).trim()] = unq(l.slice(i + 1));
        });
        return sbOk({ values });
      },
      async edit(ch, o = {}) {
        const no = await sbSite(); if (no) return no;
        const tech = Object.keys(ch || {}).filter(k => SB_TECH[k]);
        if (tech.length && !o.yes) return sbAsk('Change ' + tech.map(k => k + ' (it runs ' + SB_TECH[k] + ')').join(', ') + '? A wrong value stops that part working.');
        const stop = await sbGo('#/settings', true); if (stop) return stop;
        const ed = S.editor;
        if (!ed || !ed.lines) return sbNo('Settings didn’t open.');
        const out = { changed: [], warnings: [] };
        Object.entries(ch || {}).forEach(([k, v]) => {
          const x = ed.lines().find(l => l.key === k);
          if (!x) { out.warnings.push('There is no setting “' + k + '” (new settings can’t be added here).'); return; }
          x.value = String(v == null ? '' : v); x.dirty = true; out.changed.push(k);
        });
        if (out.changed.length) ed.redraw();
        return sbAfter(out, o.save);
      },
    },
    files: {
      async read(name) {
        const p = SB_FILES[name]; if (!p) return sbNo('Files: ' + Object.keys(SB_FILES).join(', '));
        const no = await sbSite(); if (no) return no;
        if (!S.byPath.has(p)) return sbNo('The file ' + p + ' isn’t there.');
        return sbOk({ name, text: await getText(p) });
      },
      async edit(name, ch = {}) {
        const p = SB_FILES[name]; if (!p) return sbNo('Files: ' + Object.keys(SB_FILES).join(', '));
        const no = await sbSite(); if (no) return no;
        const stop = await sbGo('#/files/' + encodeURIComponent(p), true); if (stop) return stop;
        const ed = S.editor;
        if (!ed || !ed.apply) return sbNo('The file didn’t open.');
        const out = { changed: [], warnings: [] };
        let t = ed.cur;
        if (ch.text != null) { t = String(ch.text); out.changed.push('text'); }
        t = sbReplace(t, ch.replace, out.changed, out.warnings);
        if (t !== ed.cur) ed.apply(t);
        return sbAfter(out, ch.save);
      },
    },

    // ---- the photo library (new photos: the user drops them on the Photos screen)
    photos: {
      async find(words) {
        const no = await sbSite(); if (no) return no;
        const s = String(words || '').toLowerCase();
        const hits = images().filter(f => f.path.toLowerCase().includes(s));
        return sbOk({ count: hits.length, photos: hits.slice(0, 30).map(f => { const src = sitePath(f.path); return { src, used: whereUsed(src).map(p => editorLink(p)[1]) }; }) });
      },
      async remove(src, o = {}) {
        const no = await sbSite(); if (no) return no;
        const path = 'static' + src;
        if (!S.byPath.has(path) || !IMG_RX.test(path)) return sbNo('No photo at ' + src + '. sbAdmin.photos.find("…") finds it.');
        if (PROTECTED.includes(path)) return sbNo('That’s the logo: it can’t be deleted.');
        const used = whereUsed(src).map(p => editorLink(p)[1]);
        if (!o.yes) return sbAsk('Delete the photo ' + basename(path) + ' from the website for good?' + (used.length ? ' It is still used on: ' + used.join(', ') + ' (they would show no photo there).' : ' Nothing uses it.'));
        if (sbDirty()) return sbBusy();
        try { await commit([{ path, delete: true }], 'Delete photo ' + basename(path)); } catch (e) { return sbNo(e.message); }
        if (location.hash.startsWith('#/photos')) await sbRefresh(location.hash);
        return sbOk({ deleted: src });
      },
    },

    // ---- inquiries (letters and forms from the website). Replying is the user's: they send it from the inquiry.
    inquiries: {
      async list(o = {}) {
        const [no] = await sbInq(); if (no) return no;
        const st = o.status ? sbInqStatus(o.status) : null;
        if (o.status && !st) return sbNo('status is one of: ' + INQ_STATUS.map(x => x[0]).join(', '));
        const s = String(o.q || '').toLowerCase();
        const rows = inq.items.filter(it => (!st || it.status === st) && (!s || [it.name, it.email, it.phone, (it.data || {}).country, (it.data || {}).tour].join(' ').toLowerCase().includes(s)));
        return sbOk({ counts: inq.counts, total: rows.length, items: rows.slice(0, o.limit || 30).map(it => ({
          id: it.id, name: it.name, status: it.status, date: sbDay(it.created), country: (it.data || {}).country || '', tour: (it.data || {}).tour || '',
          kind: (it.data || {}).form === 'Letter' ? 'letter' : isAgent(it) ? 'agent' : 'form' })) });
      },
      async read(id) {
        const [no, it] = await sbInq(id); if (no) return no;
        if (!trip.items) await loadTrips().catch(() => {});
        const tr = trip.items && trip.items.find(t => t.inquiry === it.id);
        return sbOk({ id: it.id, name: it.name, email: it.email, phone: it.phone, status: it.status, note: it.note || '', date: sbDay(it.created), details: it.data || {}, trip: tr ? tr.id : null, open: '#/inquiries/' + it.id });
      },
      async status(id, s) {
        const k = sbInqStatus(s);
        if (!k) return sbNo('status is one of: ' + INQ_STATUS.map(x => x[0] + ' (' + x[1] + ')').join(', '));
        const [no, it] = await sbInq(id); if (no) return no;
        const stop = await sbGo('#/inquiries/' + it.id); if (stop) return stop;
        if (!inqOpen || inqOpen.id !== it.id) return sbNo('The inquiry didn’t open.');
        S.lastBad = '';
        await inqOpen.setStatusTo(k);
        const bad = sbBad('');
        if (it.status !== k) return sbNo(bad || 'The status didn’t change.');
        const tr = trip.items && trip.items.find(t => t.inquiry === it.id);
        return sbOk({ status: k, trip: k === 'booked' && tr ? tr.id : undefined, warning: bad || undefined });
      },
      async note(id, text) {
        const [no, it] = await sbInq(id); if (no) return no;
        const note = String(text == null ? '' : text);
        try { await inqApi('PATCH', '/api/inquiries', '', { id: it.id, note }); } catch (e) { return sbNo(e.message); }
        it.note = note;
        await sbRefresh('#/inquiries/' + it.id);
        return sbOk({ note });
      },
      async remove(id, o = {}) {
        const [no, it] = await sbInq(id); if (no) return no;
        if (!o.yes) return sbAsk('Delete the inquiry from ' + (it.name || 'this traveller') + ' (' + sbDay(it.created) + ') for good? It can’t be undone.');
        try { await inqApi('DELETE', '/api/inquiries', '?id=' + it.id); } catch (e) { return sbNo(e.message); }
        inq.items = inq.items.filter(x => x !== it);
        inq.counts[it.status] = Math.max(0, (inq.counts[it.status] || 1) - 1);
        setInquiryBadge();
        if (location.hash === '#/inquiries/' + it.id) await sbGo('#/inquiries'); else await sbRefresh('#/inquiries');
        return sbOk({ deleted: it.name || String(it.id) });
      },
    },

    // ---- client trips (thank-you cards: cards.*). PDFs and photos: the user drops them on the trip page.
    trips: {
      async list(which, words) {
        const [no] = await sbTrip(); if (no) return no;
        const f = TRIP_FILTERS.find(x => x[0] === (which || 'all'));
        if (!f) return sbNo('which is one of: ' + [...new Set(TRIP_FILTERS.map(x => x[0]))].join(', '));
        const s = String(words || '').toLowerCase();
        return sbOk({ trips: bookedTrips().filter(f[2]).filter(t => !s || [t.client, t.tour, t.country].join(' ').toLowerCase().includes(s)).map(t => ({
          id: t.id, client: tripName(t), tour: t.tour || '', from: t.from || '', to: t.to || '', phase: tripPhase(t),
          itinerary: t.has_pdf ? (t.active ? 'on' : 'off') : 'none', card: t.thanks_sent ? 'sent' : t.thanks ? 'saved' : 'none' })) });
      },
      async read(id) { const [no, it] = await sbTrip(id); return no || sbOk(sbTripOut(it)); },
      async add(v0) {
        const [no] = await sbTrip(); if (no) return no;
        const warnings = [];
        const v = sbTripVals(v0, warnings);
        if (!v.client) return sbNo('Give the client’s name (client).');
        if (v.from && v.to && v.to < v.from) return sbNo('The last day (to) is before the first (from).');
        if (sbDirty()) return sbBusy();
        let r;
        try { r = await inqApi('POST', '/api/trips', '', v); } catch (e) { return sbNo(e.message); }
        trip.items.unshift(r.item);
        await sbGo('#/trips/' + r.item.id);
        return sbOk({ trip: r.item.id, warnings, note: 'Made. The itinerary PDF: the user drops it on the trip page.' });
      },
      async edit(id, ch) {
        const [no, it] = await sbTrip(id); if (no) return no;
        const warnings = [];
        const v = sbTripVals(ch, warnings);
        if (!Object.keys(v).length) return sbNo('Nothing to change. ' + warnings.join(' '));
        if ('client' in v && !v.client) return sbNo('The client’s name can’t be empty.');
        const from = 'from' in v ? v.from : it.from, to = 'to' in v ? v.to : it.to;
        if (from && to && to < from) return sbNo('The last day would be before the first.');
        const r = await sbTripDo(id, x => inqApi('PATCH', '/api/trips', '', Object.assign({ id: x.id }, v)), { changed: Object.keys(v), warnings });
        if (r.ok) r.note = 'Saved: their itinerary and card pages show it straight away.';
        return r;
      },
      link: (id, on) => sbTripDo(id, it => inqApi('PATCH', '/api/trips', '', { id: it.id, active: !!on }), { itineraryLink: on ? 'on' : 'off' }),
      async page(id, on) {
        const [no, it] = await sbTrip(id); if (no) return no;
        if (!it.thanks) return sbNo('This trip has no thank-you card yet.');
        return sbTripDo(id, x => inqApi('PATCH', '/api/trips/thanks', '', { id: x.id, on: !!on }), { cardPage: on ? 'up' : 'down' });
      },
      async thanked(id, sent) {
        const [no, it] = await sbTrip(id); if (no) return no;
        if (!it.thanks) return sbNo('This trip has no thank-you card yet.');
        return sbTripDo(id, x => inqApi('PATCH', '/api/trips/thanks', '', { id: x.id, sent: !!sent }), { thanked: !!sent });
      },
      async putAway(id, o = {}) {
        const [no, it] = await sbTrip(id); if (no) return no;
        const files = (it.has_pdf ? it.size : 0) + (it.photo_bytes || 0);
        if (!files) return sbNo('There is nothing to put away: no PDF or photos.');
        if (!o.yes) return sbAsk('Put ' + tripName(it) + '’s trip away? The itinerary PDF and the thank-you photos are deleted for good (' + kb(files) + '). The details and the card’s words stay, and both their links say the page has been put away.');
        return sbTripDo(id, x => inqApi('POST', '/api/trips/putaway', '?id=' + x.id), { putAway: kb(files) + ' freed' });
      },
      async remove(id, o = {}) {
        const [no, it] = await sbTrip(id); if (no) return no;
        if (!o.yes) return sbAsk('Delete ' + tripName(it) + '’s trip for good? The details and notes, the itinerary PDF, the thank-you card and its photos all go, and both their links stop working. It can’t be undone.');
        try { await inqApi('DELETE', '/api/trips', '?id=' + it.id); } catch (e) { return sbNo(e.message); }
        trip.items = trip.items.filter(x => x !== it);
        if (new RegExp('^#/trips/' + it.id + '(/|$)').test(location.hash)) { setEditor(null); await sbGo('#/trips'); } else await sbRefresh('#/trips');
        return sbOk({ deleted: tripName(it) });
      },
    },

    // ---- planner: tour ideas and notes (only the team sees them)
    planner: {
      async list(kind) {
        const [no] = await sbPlan(); if (no) return no;
        return sbOk({ items: plan.items.filter(it => !kind || it.kind === kind).map(it => ({ id: it.id, kind: it.kind, name: sbPlanName(it), status: it.data.status, priority: it.data.priority })) });
      },
      async read(id) { const [no, it] = await sbPlan(id); return no || sbOk({ id: it.id, kind: it.kind, data: it.data, open: sbPlanAt(it) }); },
      async add(kind, data = {}) {
        if (kind !== 'tour' && kind !== 'note') return sbNo('kind is tour or note.');
        const [no] = await sbPlan(); if (no) return no;
        const d = kind === 'tour' ? Object.assign({ priority: 2, status: 'Idea' }, data) : Object.assign({ title: '', text: '' }, data);
        if (kind === 'tour' && !d.name) return sbNo('Give the idea a working name (name).');
        if (kind === 'note' && !d.title) return sbNo('Give the note a title.');
        if (kind === 'tour' && !PL_STATUS.includes(d.status)) return sbNo('status is one of: ' + PL_STATUS.join(', '));
        if (sbDirty()) return sbBusy();
        let r;
        try { r = await inqApi('POST', '/api/planner', '', { kind, data: d }); } catch (e) { return sbNo(e.message); }
        plan.items.push(r.item);
        await sbGo(sbPlanAt(r.item));
        return sbOk({ id: r.item.id, open: sbPlanAt(r.item) });
      },
      async edit(id, ch = {}) {
        const [no, it] = await sbPlan(id); if (no) return no;
        if (ch.status && !PL_STATUS.includes(ch.status)) return sbNo('status is one of: ' + PL_STATUS.join(', '));
        if (sbDirty() && location.hash === sbPlanAt(it)) return sbBusy();
        try { Object.assign(it, (await inqApi('PATCH', '/api/planner', '', { id: it.id, version: it.version, data: Object.assign({}, it.data, ch) })).item); } catch (e) {
          return sbNo(e.conflict ? 'Someone else changed it meanwhile: read it again, then retry.' : e.message);
        }
        await sbRefresh(sbPlanAt(it));
        return sbOk({ changed: Object.keys(ch) });
      },
      async remove(id, o = {}) {
        const [no, it] = await sbPlan(id); if (no) return no;
        if (!o.yes) return sbAsk('Delete the ' + (it.kind === 'tour' ? 'tour idea' : 'note') + ' “' + sbPlanName(it) + '” for good?' + (it.kind === 'tour' ? ' (To keep it for later, set its status to Dropped instead.)' : ''));
        try { await inqApi('DELETE', '/api/planner', '?id=' + it.id); } catch (e) { return sbNo(e.message); }
        plan.items = plan.items.filter(x => x !== it);
        if (location.hash === sbPlanAt(it) && it.kind === 'tour') { setEditor(null); await sbGo('#/planner'); } else await sbRefresh(location.hash.startsWith('#/planner') ? location.hash : '');
        return sbOk({ deleted: sbPlanName(it) });
      },
    },

    // ---- team: who can sign in. Passwords are the user's own to type.
    team: {
      async list() {
        const no = sbIn(); if (no) return no;
        try {
          const d = await inqApi('GET', '/api/team');
          return sbOk({ members: d.items.map(m => ({ id: m.id, name: m.name || '', email: m.email, you: m.id === d.me, lastSignedIn: sbDay(m.last_login) || 'never' })) });
        } catch (e) { return sbNo(e.message); }
      },
      async add(name, email) {
        const no = sbIn(); if (no) return no;
        if (!email) return sbNo('Give their email.');
        const stop = await sbGo('#/team'); if (stop) return stop;
        if (!teamOpen) return sbNo('The team page didn’t open.');
        teamOpen.fill(name, email);
        return sbOk({ note: 'Name and email are filled in on the Team page. The user types a password for them there and clicks “Add to the team”.' });
      },
      async remove(id, o = {}) {
        const no = sbIn(); if (no) return no;
        let d;
        try { d = await inqApi('GET', '/api/team'); } catch (e) { return sbNo(e.message); }
        const m = d.items.find(x => x.id === Number(id));
        if (!m) return sbNo('No team member ' + id + '. sbAdmin.team.list() gives them.');
        if (m.id === d.me) return sbNo('That’s who is signed in now: nobody can remove themselves.');
        if (!o.yes) return sbAsk('Remove ' + (m.name || m.email) + ' from the team? They can’t sign in to the admin any more.');
        try { await inqApi('DELETE', '/api/team', '?id=' + m.id); } catch (e) { return sbNo(e.message); }
        await sbRefresh('#/team');
        return sbOk({ removed: m.name || m.email });
      },
    },

    // ---- the dashboard's numbers, in words: letters in a period (from, to: YYYY-MM-DD; default this month)
    async stats(from, to) {
      const no = sbIn(); if (no) return no;
      try { await Promise.all([loadStats(), loadTrips()]); } catch (e) { return sbNo(e.message); }
      const today = isoDay(new Date());
      from = sbDate(from) ? from : today.slice(0, 8) + '01';
      to = sbDate(to) ? to : today;
      const inP = dash.stats.filter(s => sbDay(s.created) >= from && sbDay(s.created) <= to);
      const tally = f => { const m = {}; inP.forEach(s => { const k = f(s) || '(none)'; m[k] = (m[k] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, n]) => k + ': ' + n).join(', '); };
      const booked = bookedTrips(), now = dayNum(today);
      return sbOk({
        from, to, letters: inP.length, byStatus: tally(s => s.status), byCountry: tally(s => s.country), byTour: tally(s => s.tour), byKind: tally(s => s.form),
        onTourNow: booked.filter(t => tripPhase(t) === 'touring').map(tripName),
        startingIn30Days: booked.filter(t => tripPhase(t) === 'coming' && dayNum(t.from || t.to) - now <= 30).map(t => tripName(t) + ' (' + t.from + ')'),
        toThank: booked.filter(toThank).map(tripName),
      });
    },
  };

  // ------------------------------------------------------------------ planner
  // The tours the team means to make, so the tour search has a good answer for every kind of traveller, and
  // where the line-up has gaps. Planned tours and notes are kept by the inquiry box, so only the team sees
  // them (the website's files are public on GitHub). The gaps are worked out from the real tour files plus
  // the planned tours that aren't live or dropped yet.
  const PL_STATUS = ['Idea', 'Writing', 'Ready', 'Live', 'Dropped'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const WX = { G: 'best weather', M: 'mixed', R: 'rainy' };
  // The gaps are counted the way the tour search (/tours/) counts: its moments, its five lengths and who's coming,
  // each tour's moments and its weather along the route from the rain records. The build writes all of that to
  // /data/planner.json (build.py planner_data), so the Planner always measures what the search really shows.
  let finder = null;
  async function loadFinder() {
    if (finder) return finder;
    const r = await fetch('/data/planner.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error('The tour search data (data/planner.json) isn’t there yet. It appears after the next build of the site.');
    finder = await r.json();
    return finder;
  }
  // who's coming, the tour search's own rules (site.js rank): a tour suits a couple when it's romance, a family with
  // kids when it's family fun, friends when it's adventure, parents when it's an easy 2 to 12 days; anyone, any tour
  const WHO_ROWS = [
    ['Couples', 'romance', t => t.words.includes('romance')],
    ['Families with kids', 'family fun', t => t.words.includes('family fun')],
    ['Friends', 'adventure', t => t.words.includes('adventure')],
    ['With parents', 'easy, 2–12 days', t => !t.words.includes('adventure') && t.days > 1 && t.days <= 12],
    ['Any traveller', 'every tour', () => true],
  ];
  const routeCode = cs => { const sc = cs.reduce((a, c) => a + (c === 'G' ? 2 : c === 'M' ? 1 : 0), 0) / cs.length; return sc >= 1.5 ? 'G' : sc >= 0.9 ? 'M' : 'R'; };
  // a planned tour's weather month by month, from its places' rain records (as build.py route_code does for a tour)
  const placesWx = slugs => {
    const ps = finder ? finder.places.filter(p => (slugs || []).includes(p[1]) && p[2]) : [];
    return ps.length ? MON.map((_, m) => routeCode(ps.map(p => p[2].charAt(m)))).join('') : '';
  };
  const bandOf = days => (finder ? finder.len.findIndex(([, lo, hi]) => days >= lo && days <= hi) : -1);
  const lenHead = ([, lo, hi]) => (lo === hi ? lo + ' day' : hi > 90 ? lo + '+ days' : lo + '–' + hi + ' days');
  const plan = { items: null, filter: 'all' };
  const capWord = w => String(w || '').charAt(0).toUpperCase() + String(w || '').slice(1);
  const planTours = () => (plan.items || []).filter(it => it.kind === 'tour');
  const planNotes = () => (plan.items || []).filter(it => it.kind === 'note');
  const counted = d => !['Live', 'Dropped'].includes(d.status); // a live one counts from its real tour file instead

  // the trip words of the tour search (each category's "word"), in the categories' order
  const tripWords = () => {
    const w = categories().map(c => c.word).filter(Boolean);
    return w.length ? w : ['beaches', 'safaris', 'family fun', 'history', 'romance', 'wellness', 'adventure'];
  };


  // the tours on the website (as of the last build), and the planned ones, in one shape for counting gaps
  const siteTours = () => (finder ? finder.tours : []).map(t => ({ days: t.days, words: t.words || [], moments: t.moments || [], wx: t.wx || '' }));
  // (ideas from before the Planner counted moments had a "main" kind and "also" kinds, and typed months)
  const ideaWords = d => d.words || [d.main].concat(d.also || []).filter(Boolean);
  const planShape = d => ({ days: +d.days || 0, words: ideaWords(d), moments: d.moments || [], wx: placesWx(d.places) || d.months || '' });
  // the counts the gaps are made of
  const anyMonth = (list, m) => list.filter(t => t.days > 1 && t.wx.charAt(m) === 'G').length;
  const momentMonth = (list, k, m) => list.filter(t => t.days > 1 && t.moments.includes(k) && t.wx.charAt(m) === 'G').length;
  const momentLen = (list, k, b) => list.filter(t => t.moments.includes(k) && bandOf(t.days) === b).length;
  const whoLen = (list, w, b) => list.filter(t => WHO_ROWS[w][2](t) && bandOf(t.days) === b).length;

  async function loadPlanner() {
    plan.items = (await inqApi('GET', '/api/planner')).items;
  }

  function planBlocked(e) {
    if (!inqBase() || (e && e.status === 503)) return inquiryBlocked(e);
    if (e && e.status === 404) {
      return h('div.note', h('b', 'The planner isn’t switched on in the inquiry box yet. '),
        'The inquiry box on Cloudflare needs its new version: run ', h('code', 'npx wrangler deploy'), ' in the worker folder.');
    }
    return h('div.note', h('b', 'The planner could not be loaded. '), (e && e.message) || '');
  }

  // twelve small squares, one per month: gold = best weather, sand = mixed, blue = rainy. With onChange,
  // clicking a month goes best → mixed → rainy → not set.
  function monthStrip(code, onChange) {
    let c = String(code || '').padEnd(12, ' ').slice(0, 12).split('');
    const box = h('div.mstrip' + (onChange ? '.edit' : ''));
    const draw = () => box.replaceChildren(...MON.map((m, i) => {
      const v = c[i].trim();
      const label = m + ': ' + (WX[v] || 'not set');
      if (!onChange) return h('i.' + (v || 'x'), { title: label }, m.charAt(0));
      return h('button.' + (v || 'x'), {
        type: 'button', title: label + ' (click to change)', 'aria-label': label,
        onclick: () => {
          c[i] = v === 'G' ? 'M' : v === 'M' ? 'R' : v === 'R' ? ' ' : 'G';
          const s = c.join('');
          onChange(s.trim() ? s : '');
          draw();
        },
      }, h('span', m.charAt(0)), h('small', m));
    }));
    draw();
    return box;
  }
  const wxKey = () => h('span.pl-key', ['G', 'M', 'R'].map(k => h('span', h('i.' + k), capWord(WX[k]))));

  function segInput(options, value, onChange) {
    const box = h('div.seg');
    const draw = () => box.replaceChildren(...options.map(([k, label]) => {
      const on = String(value) === String(k);
      return h('button' + (on ? '.on.' + slugify(String(k)) : ''), { type: 'button', 'aria-pressed': on ? 'true' : 'false', onclick: () => { value = k; onChange(k); draw(); } }, label);
    }));
    draw();
    return box;
  }

  function wordChips(sel, words, onChange) {
    sel = (sel || []).slice();
    const box = h('div.chips');
    const draw = () => box.replaceChildren(...words.map(w => {
      const on = sel.includes(w);
      return h('button.chip' + (on ? '.on' : ''), { type: 'button', onclick: () => { sel = on ? sel.filter(x => x !== w) : sel.concat([w]); onChange(sel.slice()); draw(); } }, capWord(w));
    }));
    draw();
    return box;
  }

  // chips to pick several of [value, label]
  function pickChips(options, sel, onChange) {
    sel = (sel || []).slice();
    const box = h('div.chips');
    const draw = () => box.replaceChildren(...options.map(([v, label]) => {
      const on = sel.includes(v);
      return h('button.chip' + (on ? '.on' : ''), { type: 'button', onclick: () => { sel = on ? sel.filter(x => x !== v) : sel.concat([v]); onChange(sel.slice()); draw(); } }, label);
    }));
    draw();
    return box;
  }

  // the tour-search answers a planned tour would give a first tour to (or a second choice), against the site's
  // tours and the other planned ones
  function fixesOf(d, others) {
    const t = planShape(d), b = bandOf(t.days), F = finder, out = [], second = [];
    const chip = k => (F.moments.find(x => x[0] === k) || [k, k])[1];
    const monthsOf = test => MON.filter((_, m) => t.days > 1 && t.wx.charAt(m) === 'G' && test(m));
    const say = ms => (ms.length > 5 ? ms.slice(0, 4).join(', ') + ' and ' + (ms.length - 4) + ' more months' : ms.join(', '));
    if (b >= 0 && !others.some(o => bandOf(o.days) === b)) out.push('The first tour of ' + F.len[b][0]);
    const anyM = monthsOf(m => anyMonth(others, m) === 0);
    if (anyM.length) out.push('A sunny tour in ' + say(anyM));
    t.moments.forEach(k => {
      if (b >= 0) {
        const n = momentLen(others, k, b);
        if (n === 0) out.push(chip(k) + ' · ' + F.len[b][0]); else if (n === 1) second.push(chip(k) + ' · ' + F.len[b][0]);
      }
      const none = monthsOf(m => momentMonth(others, k, m) === 0);
      if (none.length) out.push(chip(k) + ' in ' + say(none));
    });
    WHO_ROWS.forEach(([name, , fits], w) => {
      if (b < 0 || !fits(t) || w === WHO_ROWS.length - 1) return;
      const n = whoLen(others, w, b);
      if (n === 0) out.push(name + ' · ' + F.len[b][0]); else if (n === 1) second.push(name + ' · ' + F.len[b][0]);
    });
    return { out, second };
  }

  const planPill = s => h('span.pl-pill.' + slugify(s || 'Idea'), s || 'Idea');

  function planTabs(on) {
    const n = planTours().filter(it => it.data.status !== 'Dropped').length;
    return h('nav.seg.pl-tabs', [['', 'New tours', n], ['gaps', 'Gaps'], ['reference', 'Reference']].map(([k, label, c]) =>
      h('a' + (on === k ? '.on' : ''), { href: '#/planner' + (k ? '/' + k : '') }, label, c != null ? h('b', String(c)) : null)));
  }
  const planPage = (on, sub, ...kids) => main.replaceChildren(page('Line-up', 'Planner', sub, planTabs(on), kids));

  async function viewPlanner(tab, id) {
    const blank = body => main.replaceChildren(page('Line-up', 'Planner', 'The tours we mean to make, and the gaps in the line-up.', body));
    if (!inqBase()) return blank(planBlocked(null));
    if (!inqAuth.token) return teamLogin();
    if (!plan.items) {
      loading('Opening the planner…');
      try { await loadPlanner(); } catch (e) {
        if (e.status === 401) return; // the sign-in screen is shown
        return blank(planBlocked(e));
      }
    }
    if (!finder) { try { await loadFinder(); } catch (e) { if (tab === 'gaps' || tab === 'tour') return blank(h('div.note', h('b', 'The gaps can’t be counted yet. '), e.message)); } }
    if (tab === 'tour' && id === 'new') { viewPlanList(); return newPlanTour(); }
    if (tab === 'tour') return viewPlanTour(Number(id));
    if (tab === 'gaps') return viewGaps();
    if (tab === 'reference') return viewReference();
    if (tab) return notFound();
    return viewPlanList();
  }

  function viewPlanList() {
    const items = planTours();
    const counts = { all: items.length };
    items.forEach(it => { const s = it.data.status || 'Idea'; counts[s] = (counts[s] || 0) + 1; });
    const chips = h('div.inq-chips');
    const list = h('div.doc-list.pl-list');
    const draw = () => {
      chips.replaceChildren(...[['all', 'All']].concat(PL_STATUS.map(s => [s, s])).map(([k, label]) => h('button.inq-chip' + (plan.filter === k ? '.on' : ''),
        { type: 'button', onclick: () => { plan.filter = k; draw(); } }, label, h('b', String(counts[k] || 0)))));
      const rows = items.filter(it => plan.filter === 'all' || (it.data.status || 'Idea') === plan.filter)
        .sort((a, b) => ((+a.data.priority || 9) - (+b.data.priority || 9)) || String(a.data.slot || '~').localeCompare(String(b.data.slot || '~')) || a.id - b.id);
      if (!rows.length) {
        list.replaceChildren(h('p.inq-empty', plan.filter === 'all' ? 'No planned tours yet. Add the first idea.' : 'None here.'));
        return;
      }
      list.replaceChildren(...rows.map(it => {
        const d = it.data;
        const chips = finder ? (d.moments || []).map(k => (finder.moments.find(x => x[0] === k) || [k, k])[1]) : [];
        const mo = chips.length > 2 ? chips.slice(0, 2).join(', ') + ' +' + (chips.length - 2) : chips.join(', ');
        return h('a.doc-row.pl-row', { href: '#/planner/tour/' + it.id },
          h('span.pl-pri.p' + (d.priority || 0), { title: d.priority ? 'Priority ' + d.priority : 'No priority yet' }, d.priority || '–'),
          h('div.dr-text', h('b', d.tour_name || d.name || 'Untitled idea'),
            h('small', [d.tour_name && d.name !== d.tour_name ? d.name : '', mo, d.days ? plural(+d.days, 'day') : ''].filter(Boolean).join(' · '))),
          monthStrip(planShape(d).wx),
          planPill(d.status));
      }));
    };
    draw();
    planPage('', 'The tours we mean to make, best first. Each one fills a gap where the tour search has nothing good to show. Open one to fill in its route, highlights and the rest.',
      h('div.list-bar', chips, h('a.btn.gold', { href: '#/planner/tour/new' }, icon('plus'), 'New tour idea')),
      list,
      h('p.muted.small.pl-foot', 'Priority 1 = make it first. Months: ', wxKey()));
  }

  async function newPlanTour() {
    const name = await askText('New tour idea', 'Working name', '', 'For example “Beach week on the east coast”. You can change it, and fill in the rest, after this.');
    if (!name) { location.replace('#/planner'); return; }
    try {
      const r = await inqApi('POST', '/api/planner', '', { kind: 'tour', data: { name, priority: 2, status: 'Idea' } });
      plan.items.push(r.item);
      location.replace('#/planner/tour/' + r.item.id);
    } catch (e) {
      toast(e.message, { bad: true });
      location.replace('#/planner');
    }
  }

  function viewPlanTour(id) {
    let it = planTours().find(x => x.id === id);
    if (!it) return notFound();
    let d = JSON.parse(JSON.stringify(it.data));
    if (!d.words && (d.main || d.also)) d.words = ideaWords(d);   // (an idea from before: its kinds, in one list)
    let orig = JSON.stringify(d);
    const set = (k, v) => { d[k] = v; changedSoon(); };
    const words = tripWords();
    const txt = (k, opts) => textInput(d[k], v => set(k, v), opts);
    const area = (k, rows, placeholder) => txt(k, { multiline: true, rows: rows || 2, placeholder });
    const head = h('p.lead');
    const drawHead = () => head.replaceChildren([it.data.slot, it.updated_by ? 'Last changed by ' + it.updated_by + (it.updated ? ' · ' + whenText(it.updated) : '') : '']
      .filter(Boolean).join(' · '));

    const ed = {
      isDirty: () => JSON.stringify(d) !== orig,
      discard: () => { setEditor(null); viewPlanTour(id); },
      save: async () => {
        setStatus('busy', 'Saving…');
        try {
          const r = await inqApi('PATCH', '/api/planner', '', { id: it.id, version: it.version, data: d });
          Object.assign(it, r.item);
          d = JSON.parse(JSON.stringify(it.data));
          orig = JSON.stringify(d);
          refreshSaveBar();
          drawHead();
          title.textContent = d.tour_name || d.name || 'Untitled idea';
          setStatus('ok', 'Saved');
          toast('Saved');
        } catch (e) {
          setStatus('bad', 'Not saved');
          if (!e.conflict) { toast(e.message, { bad: true }); return; }
          try { await loadPlanner(); } catch (e2) { toast(e2.message, { bad: true }); return; }
          const fresh = planTours().find(x => x.id === id);
          if (!fresh) { toast('This tour was deleted by someone else.', { bad: true }); return; }
          const pick = await dialog({
            title: 'Someone else changed this tour',
            body: h('p', e.message, ' Keep your version (it replaces theirs) or load theirs (your changes here are lost)?'),
            actions: [['Load their version', 'theirs', 'ghost'], ['Keep mine', 'mine']],
          });
          if (pick === 'theirs') { setEditor(null); viewPlanTour(id); setStatus('ok', 'Their version loaded'); }
          if (pick === 'mine') { it = fresh; ed.save(); }
        }
      },
    };

    const del = async () => {
      if (!await confirmBox('Delete this tour idea?', '“' + (d.tour_name || d.name || 'This idea') + '” is removed from the planner for good. This can’t be undone. (To keep it for later, set its status to Dropped instead.)', 'Delete', true)) return;
      try {
        await inqApi('DELETE', '/api/planner', '?id=' + it.id);
        plan.items = plan.items.filter(x => x.id !== it.id);
        setEditor(null);
        toast('Deleted');
        location.hash = '#/planner';
      } catch (e) { toast(e.message, { bad: true }); }
    };

    const F = finder;
    const wxBox = h('div'), fixBox = h('div');
    const redraw = () => {
      if (!F) return;
      const wx = placesWx(d.places);
      wxBox.replaceChildren(wx ? monthStrip(wx) : h('p.muted.small', 'Pick its places first.'), wx ? h('p.muted.small', wxKey()) : '');
      const others = siteTours().concat(planTours().filter(x => x.id !== it.id && counted(x.data)).map(x => planShape(x.data)));
      const f = fixesOf(d, others);
      fixBox.replaceChildren(
        f.out.length ? h('div.chips.pl-fix', f.out.map(x => h('span.chip.on', x))) : h('p.muted.small', +d.days ? 'Nothing new yet: every answer it covers already has a tour.' : 'Give it its days, moments and places.'),
        f.second.length ? h('p.muted.small', 'A second choice for: ' + f.second.join('; ') + '.') : '');
    };
    redraw();
    const title = h('h1', d.tour_name || d.name || 'Untitled idea');
    drawHead();
    main.replaceChildren(h('div.page',
      h('header.page-head', h('div', h('p.kicker', h('a', { href: '#/planner' }, 'Planner')), title, head)),
      h('section.card', h('div.card-head', h('h2', 'What the tour should be'),
        h('p.card-help', 'Described the way the tour search matches tours. The weather and the answers it fixes work themselves out.')),
      h('div.fields',
        field('Working name', 'A placeholder until the tour has its real name.', txt('name')),
        field('Priority', '1 = make it first.', segInput([[1, '1'], [2, '2'], [3, '3']], d.priority, v => set('priority', v))),
        F ? field('Moments it will have', 'What travellers pick in the tour search: “we’d love ___”.', pickChips(F.moments, d.moments, v => { set('moments', v); redraw(); }), true) : null,
        F ? field('Places it stops at', 'Its overnight places. The weather comes from their rain records.', pickChips(F.places.map(p => [p[1], p[0]]), d.places, v => { set('places', v); redraw(); }), true) : null,
        field('Days', 'How long it is planned for. The tour search goes by this one number.', h('div.pl-num', textInput(d.days, v => { set('days', v.trim() === '' ? '' : Math.max(1, Math.round(+v) || 1)); redraw(); }, { type: 'number' }))),
        field('Kinds of trip', 'Romance counts it for couples, family fun for families with kids, adventure for friends.', wordChips(ideaWords(d), words, v => { set('words', v); redraw(); })),
        F ? field('Weather along the route', 'Worked out from the places, month by month.', wxBox, true) : null,
        F ? field('Tour search answers it fixes', 'Worked out against the tours on the site and the other planned ones.', fixBox, true) : null,
        field('Why we need it', null, area('why', 3), true),
        field('What people search for', null, area('search')),
        field('Notes for the team', null, area('notes'), true))),
      h('section.card.pl-team', h('div.card-head', h('h2', 'The team fills in'),
        h('p.card-help', 'Written by the team, by hand. When it’s ready, it becomes a real tour under Tours.')),
      h('div.fields',
        field('Tour name', 'The name guests will see.', txt('tour_name')),
        field('Status', null, segInput(PL_STATUS.map(s => [s, s]), d.status || 'Idea', v => set('status', v))),
        field('Route: places day by day', 'The overnight place for each day, for example: D1 Negombo · D2 Negombo → Sigiriya · D3 Minneriya …', area('route', 4), true),
        field('Starts and ends', 'For example “Airport (CMB) → Colombo”. Day trips: the towns or hotels you pick up from, and how many hours.', txt('starts')),
        field('Longest drive (hours)', 'The longest day on the road, so nobody is surprised.', txt('drive')),
        field('3 highlights', 'Three short lines in your words. The tour search shows them as the reasons a tour fits.', area('highlights', 3), true),
        field('Pace', null, selectInput([['Easy', 'Easy'], ['Medium', 'Medium'], ['Active', 'Active']], d.pace || '', v => set('pace', v))),
        field('Stays', null, selectInput([['Comfort', 'Comfort'], ['Boutique', 'Boutique'], ['Luxury', 'Luxury'], ['Mixed', 'Mixed']], d.stays || '', v => set('stays', v))),
        field('Price from (US$ per person, 2 sharing)', 'The lowest real price in low season. Leave empty for “Price on request”.', txt('price')),
        field('Photo ready?', 'One wide photo, at least 1600 px across.', selectInput([['Yes', 'Yes'], ['No', 'No']], d.photo || '', v => set('photo', v))))),
      h('p', h('button.btn.danger-text.sm', { type: 'button', onclick: del }, 'Delete this tour idea'))));
    growAll(main);
    setEditor(ed);
  }

  // one table of gaps: each square counts the tours (with the planned ones) that answer that row and column; a blue
  // ring where the planned tours lift a square out of the red or the grey (hover for before and after)
  function gapTable(cols, rows, now, after) {
    return h('div.gap-scroll', h('table.gap-grid.gaps',
      h('thead', h('tr', h('th', ''), cols.map(([top, small]) => h('th', top, small ? h('small', small) : null)))),
      h('tbody', rows.map(([label, small, count]) => h('tr' + (small === 'all' ? '.gap-all' : ''),
        h('th', label, small && small !== 'all' ? h('small', small) : null),
        cols.map((_, i) => {
          const a = count(after, i), n = count(now, i);
          return h('td.z' + Math.min(a, 2) + (a > n && n < 2 ? '.lift' : ''), { title: a > n ? 'Now ' + n + ', with the planned tours ' + a : '' }, String(a));
        }))))));
  }

  async function viewGaps() {
    loading('Working out the gaps…');
    const F = finder;
    const now = siteTours();
    const after = now.concat(planTours().filter(it => counted(it.data)).map(it => planShape(it.data)));
    const nPlanned = after.length - now.length;
    const months = MON.map(m => [m]);
    const lens = F.len.map(l => [lenHead(l), l[0]]);
    const card = (title, help, body) => h('section.card', h('div.card-head', h('h2', title), h('p.card-help', help)), body);
    planPage('gaps', 'Where the tour search has nothing good to show, counted the way it counts. Red = no tour, sand = only one, green = a real choice' +
      (nPlanned ? '; a blue ring = one of the ' + plural(nPlanned, 'planned tour') + ' fills it.' : '.') +
      ' The tours on the site as of its last build' + (F.built ? ' (' + F.built + ')' : '') + '.',
      card('Moments, month by month', 'Tours of 2 days or more that have the moment and are sunny along their route that month (from the rain records, as the search shows them).',
        gapTable(months, [['Any tour', 'all', (l, m) => anyMonth(l, m)]].concat(F.moments.map(([k, chip]) => [chip, '', (l, m) => momentMonth(l, k, m)])), now, after)),
      card('Moments and length', 'The search’s five lengths. A tour counts for the length its days fall in.',
        gapTable(lens, F.moments.map(([k, chip]) => [chip, '', (l, i) => momentLen(l, k, i)]), now, after)),
      card('Who’s coming and length', 'The search’s own rules for who a tour suits, from its kinds of trip.',
        gapTable(lens, WHO_ROWS.map(([name, why], w) => [name, why, (l, i) => whoLen(l, w, i)]), now, after)));
  }

  async function viewReference() {
    loading();
    await S.ready;
    try { await loadFinder(); } catch (e) { /* the weather table says it's missing */ }
    const bt = filesIn('content/pages/').map(f => f.path).find(p => /^weather_regions:/m.test(textOf(p)));
    const m = bt ? docMeta(bt) : {};
    const events = Array.isArray(m.weather_events) ? m.weather_events : [];
    const regions = finder ? finder.regions : [];
    const weather = regions.length
      ? h('div.gap-scroll', h('table.gap-grid.wx',
        h('thead', h('tr', h('th', ''), MON.map(x => h('th', x)))),
        h('tbody', regions.map(([name, places, code]) => h('tr', h('th', name, places ? h('small', places) : null),
          String(code).split('').map((c, i) => h('td.wx-' + c, { title: MON[i] + ': ' + WX[c] }, c)))))))
      : h('p.muted', 'The weather areas aren’t there yet: they come with the next build of the site.');

    const notesBox = h('div');
    const drawNotes = () => notesBox.replaceChildren(...planNotes().map(noteCard),
      h('button.btn.sm.add', { type: 'button', onclick: addNote }, icon('plus'), 'Add a note'));
    const addNote = async () => {
      const t = await askText('New note', 'Title', '', 'For example “Search check, March 2027”.');
      if (!t) return;
      try {
        const r = await inqApi('POST', '/api/planner', '', { kind: 'note', data: { title: t, text: '' } });
        plan.items.push(r.item);
        drawNotes();
      } catch (e) { toast(e.message, { bad: true }); }
    };
    function noteCard(it) {
      const box = h('textarea.grow', { rows: 6, value: it.data.text || '' });
      const btn = h('button.btn.sm', { type: 'button', disabled: true }, 'Save note');
      box.addEventListener('input', () => { btn.disabled = box.value === (it.data.text || ''); autoGrow(box); });
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          const r = await inqApi('PATCH', '/api/planner', '', { id: it.id, version: it.version, data: Object.assign({}, it.data, { text: box.value }) });
          Object.assign(it, r.item);
          toast('Note saved');
        } catch (e) {
          btn.disabled = false;
          toast(e.message, { bad: true });
          if (e.conflict) { try { await loadPlanner(); drawNotes(); growAll(notesBox); } catch (e2) { /* keep what is shown */ } }
        }
      });
      const del = async () => {
        if (!await confirmBox('Delete this note?', '“' + (it.data.title || 'This note') + '” is removed for good.', 'Delete', true)) return;
        try {
          await inqApi('DELETE', '/api/planner', '?id=' + it.id);
          plan.items = plan.items.filter(x => x !== it);
          drawNotes();
        } catch (e) { toast(e.message, { bad: true }); }
      };
      return h('section.card.pl-note', h('div.card-head', h('h2', it.data.title || 'Note'),
        h('p.card-help', it.updated_by ? 'Last changed by ' + it.updated_by + (it.updated ? ' · ' + whenText(it.updated) : '') : '')),
      box, h('p.inq-note-bar', btn, ' ', h('button.btn.danger-text.sm', { type: 'button', onclick: del }, 'Delete')));
    }
    drawNotes();

    const GUIDE = [
      ['Moments', 'What travellers pick in the tour search (“we’d love ___”). A tour has one when a day stops at its places or its page names it.'],
      ['Places', 'The overnight places. They give the weather along the route, month by month.'],
      ['Days', 'One number. The search sorts by length from it: 1, 2–6, 7–8, 9–13, 14+ days.'],
      ['Kinds of trip', 'Romance = couples, family fun = families with kids, adventure = friends; an easy 2–12 days suits parents.'],
      ['Route', 'The overnight place for each day, written by the team.'],
      ['Day trips', 'Where you pick up from, and how many hours.'],
      ['3 highlights', 'Three short lines in your words: the reasons a tour fits.'],
      ['Summary', 'One full sentence, under 25 words.'],
      ['Photo', 'One wide photo, at least 1600 px across.'],
    ];
    planPage('reference', 'What the Planner counts with: the weather, and what each tour needs.',
      h('section.card', h('div.card-head', h('h2', 'Weather by month'),
        h('p.card-help', 'From 20 years of rain records, as the site shows it (the build works it out).')), weather,
      events.length ? h('details.pl-events', h('summary', 'What’s on each month'), h('dl', events.map((e, i) => [h('dt', MON[i]), h('dd', e)]))) : null),
      h('section.card', h('div.card-head', h('h2', 'What each tour needs'),
        h('p.card-help', 'So the tour search can match it well.')),
      h('dl.pl-guide', GUIDE.map(([k, v]) => [h('dt', k), h('dd', v)]))),
      h('h2.pl-notes-title', 'Notes'), notesBox);
    growAll(main);
  }

  function notFound() {
    main.replaceChildren(page(null, 'Not found', 'That page of the admin panel does not exist.', h('a.btn', { href: '#/' }, 'Back to the start')));
  }

  // ====================================================================== the desktop app
  // SunBird Admin, the Windows app (desk-app/ in the project), opens this same panel from the website and lends
  // it what a web page can't do, as window.sunbirdDesk (desk-app/preload.js):
  //   setBadge(n, label)                       the red number on the app's taskbar button (0 takes it away)
  //   notify({title, body, tag, go, urgent})   a Windows notification; a click opens the app at go (a #/ address)
  //   flash(on)                                the taskbar button blinks until someone looks
  //   onGo(fn)                                 fn(go) after a notification was clicked
  // What to count and what to say lives here, so a new kind of alert comes with an ordinary push to the website.
  // The badge is new inquiries + chats waiting for an answer:
  //   - inquiries are asked for every 2 minutes (15 seconds with python admin.py), and when the window comes back
  //   - chats come on a live line to the inquiry box (the one the phone app uses), the moment a traveller writes
  // In an ordinary browser there's no sunbirdDesk and none of this runs.
  const desk = window.sunbirdDesk || null;
  const W = {
    on: false, timer: 0, ticks: 0, busy: false,
    line: null, opened: false, lineTimer: 0, pingTimer: 0, tries: 0, bye: '',
    chats: new Map(), // the open chats: id → summary, as the inquiry box sends it
    seen: null,       // what this computer has told about already: {inq: highest inquiry id, chats: {id: updated}}
  };
  const watchEvery = () => (S.cfg.mode === 'local' ? 15e3 : 120e3);
  const seenKey = () => 'sbDeskSeen.' + ((inqAuth.user && inqAuth.user.id) || 0);
  function seenLoad() {
    let v = null;
    try { v = JSON.parse(localStorage.getItem(seenKey()) || 'null'); } catch (e) { /* start afresh */ }
    // null: the first time on this computer, so what's there already isn't news
    W.seen = { inq: v && Number.isFinite(v.inq) ? v.inq : null, chats: v && v.chats && typeof v.chats === 'object' ? v.chats : null };
  }
  const seenSave = () => { try { localStorage.setItem(seenKey(), JSON.stringify(W.seen)); } catch (e) { /* storage blocked */ } };

  if (desk) {
    desk.onGo(go => { if (go && /^#\//.test(go) && go !== location.hash) location.hash = go; });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && W.on) watchInquiries(); });
    window.addEventListener('online', () => {
      if (!W.on) return;
      watchInquiries();
      if (!W.line) { clearTimeout(W.lineTimer); openLine(); }
    });
  }

  function startWatch() {
    if (!desk || W.on || !inqBase() || !inqAuth.token) return;
    W.on = true;
    W.bye = '';
    seenLoad();
    watchInquiries();
    watchChats();
    openLine();
    W.timer = setInterval(() => {
      watchInquiries();
      if (++W.ticks % 5 === 0) watchChats(); // now and then the chats too, in case the live line missed something
    }, watchEvery());
  }

  function stopWatch() {
    if (!W.on) return;
    W.on = false;
    clearInterval(W.timer);
    closeLine();
    W.chats.clear();
    W.seen = null;
    W.opened = false;
    deskBadge();
  }

  // the red number on the taskbar: new inquiries + chats waiting for an answer
  let badgeWas = '';
  const waitingChats = () => [...W.chats.values()].filter(c => c.status === 'open' && c.unread > 0);
  function deskBadge() {
    if (!desk) return;
    const letters = W.on ? inq.counts.new || 0 : 0;
    const chats = W.on ? waitingChats().length : 0;
    const n = letters + chats;
    const label = [letters ? plural(letters, 'new inquiry', 'new inquiries') : '',
      chats ? plural(chats, 'chat') + ' waiting for an answer' : ''].filter(Boolean).join(', ');
    document.title = (n ? '(' + n + ') ' : '') + 'Sunbird admin';
    if (!chats) desk.flash(false);
    if (badgeWas === n + label) return;
    badgeWas = n + label;
    desk.setBadge(n, label || 'Nothing new');
  }

  // new inquiries: the list again, and a notification for each letter this computer hasn't told about
  async function watchInquiries() {
    if (!W.on || W.busy) return;
    W.busy = true;
    let d;
    try { d = await inqApi('GET', '/api/inquiries'); } catch (e) { return; } finally { W.busy = false; } // offline: next time
    if (!W.on) return;
    const items = d.items || [];
    const before = inq.items ? inq.items.map(it => it.id + it.status).join() : null;
    const had = new Map((inq.items || []).map(it => [it.id, it]));
    // the same objects stay (an inquiry open on screen keeps working), with what the inquiry box says now
    inq.items = items.map(it => (had.has(it.id) ? Object.assign(had.get(it.id), it) : it));
    inq.counts = d.counts || {};
    inq.more = !!d.more;
    inq.error = null;
    setInquiryBadge();
    // the list on screen shows them, unless someone is typing a search
    if (before !== null && before !== inq.items.map(it => it.id + it.status).join()
      && /^#\/inquiries\/?$/.test(location.hash) && !(document.activeElement && document.activeElement.type === 'search')) route();

    const top = items.reduce((m, it) => Math.max(m, it.id), 0);
    if (W.seen.inq == null) { W.seen.inq = top; seenSave(); return; }
    const fresh = items.filter(it => it.id > W.seen.inq && it.status === 'new');
    if (top > W.seen.inq) { W.seen.inq = top; seenSave(); }
    if (fresh.length > 3) {
      desk.notify({ title: plural(fresh.length, 'new inquiry', 'new inquiries'), body: fresh.map(it => it.name).filter(Boolean).slice(0, 5).join(', '),
        tag: 'inquiries', go: '#/inquiries' });
    } else {
      fresh.reverse().forEach(it => desk.notify({
        title: 'New inquiry from ' + (it.name || 'a traveller'),
        body: [inqTrip(it), (it.data || {}).country || it.country].filter(Boolean).join(' · '),
        tag: 'inquiry-' + it.id, go: '#/inquiries/' + it.id }));
    }
  }

  // the open chats, all at once: when the watch starts, when the live line opens again, and now and then
  async function watchChats() {
    if (!W.on) return;
    let d;
    try { d = await inqApi('GET', '/api/chats'); } catch (e) { return; }
    if (!W.on) return;
    W.chats = new Map((d.items || []).map(c => [c.id, c]));
    const first = W.seen.chats == null;
    if (first) W.seen.chats = {};
    // chats that started or were written in while this computer wasn't listening (asleep, offline)
    for (const c of waitingChats()) {
      if (!first && W.seen.chats[c.id] !== c.updated) tellChat(c, c.last_text);
      W.seen.chats[c.id] = c.updated;
    }
    for (const id of Object.keys(W.seen.chats)) if (!W.chats.has(Number(id))) delete W.seen.chats[id];
    seenSave();
    deskBadge();
  }

  function tellChat(c, text) {
    const me = inqAuth.user && inqAuth.user.id;
    if (c.member && me && c.member !== me) return; // a colleague is answering it: their phone hears about it
    desk.notify({
      title: (c.name || 'A traveller') + ' is chatting on the website',
      body: (text ? '“' + text + '”\n' : '') + 'Answer in the SunBird app on your phone.',
      tag: 'chat-' + c.id, go: '', urgent: true });
    desk.flash(true);
  }

  // the live line (WebSocket) to the inquiry box's doorbell (worker/src/desk.js)
  function openLine() {
    if (!W.on || W.line || W.bye === 'signed out' || typeof WebSocket === 'undefined') return;
    clearTimeout(W.lineTimer);
    let ws;
    try {
      ws = new WebSocket(inqBase().replace(/^http/i, 'ws') + '/api/chat/live', ['sunbird', 'team.' + inqAuth.token]);
    } catch (e) { return lineAgain(); }
    W.line = ws;
    ws.onopen = () => {
      W.tries = 0;
      ws.send('ping');
      clearInterval(W.pingTimer);
      W.pingTimer = setInterval(() => { try { ws.send('ping'); } catch (e) { /* closing */ } }, 30e3);
      if (W.opened) watchChats(); // open again after a break: catch up
      W.opened = true;
    };
    ws.onmessage = ev => {
      if (ev.data === 'pong') return;
      let m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      lineNews(m);
    };
    ws.onerror = () => { /* onclose follows */ };
    ws.onclose = () => {
      clearInterval(W.pingTimer);
      if (W.line !== ws) return;
      W.line = null;
      lineAgain();
    };
  }
  function lineAgain() {
    clearTimeout(W.lineTimer);
    if (!W.on || W.bye === 'signed out') return;
    W.tries++;
    W.lineTimer = setTimeout(openLine, Math.min(120e3, 2e3 * 2 ** Math.min(W.tries, 6)));
  }
  function closeLine() {
    clearTimeout(W.lineTimer);
    clearInterval(W.pingTimer);
    const ws = W.line;
    W.line = null;
    if (ws) { ws.onclose = null; try { ws.close(); } catch (e) { /* closed */ } }
  }

  function lineNews(m) {
    if (!m || !W.on) return;
    if (m.t === 'bye') { // signed out somewhere: the next question to the inquiry box shows the sign-in
      W.bye = m.why || 'bye';
      if (m.why === 'signed out') watchInquiries();
      return;
    }
    if (m.t === 'gone') { W.chats.delete(m.chat); deskBadge(); return; }
    if ((m.t === 'message' || m.t === 'chat') && m.summary) {
      const c = m.summary;
      if (c.status === 'open') W.chats.set(c.id, c); else W.chats.delete(c.id);
      if (m.t === 'message' && m.message && m.message.who === 'visitor') {
        if (W.seen.chats) { W.seen.chats[c.id] = c.updated; seenSave(); }
        tellChat(c, m.message.text);
      }
      deskBadge();
    }
  }

  // ====================================================================== a new version of the panel
  // build.py (and admin.py) put a fingerprint of the panel's files in config.json. Every 5 minutes, and when the
  // window comes back, the panel asks for config.json again: a new fingerprint means the website was published with
  // a changed panel, so a note offers to reload. In the desktop app a panel nobody has looked at for 10 minutes,
  // with nothing unsaved, reloads by itself.
  const NV = { timer: 0, found: false, note: null, hiddenAt: document.hidden ? Date.now() : 0 };
  document.addEventListener('visibilitychange', () => {
    NV.hiddenAt = document.hidden ? Date.now() : 0;
    if (!document.hidden) checkVersion();
  });
  function watchVersion() {
    if (NV.timer || !S.cfg.build) return;
    NV.timer = setInterval(checkVersion, 5 * 60e3);
  }
  async function checkVersion() {
    if (!S.cfg.build || !S.started) return;
    if (!NV.found) {
      let cfg = null;
      try { cfg = await (await fetch('config.json?t=' + Date.now(), { cache: 'no-store' })).json(); } catch (e) { return; }
      if (!cfg || !cfg.build || cfg.build === S.cfg.build) return;
      NV.found = true;
    }
    const quiet = desk && document.hidden && NV.hiddenAt && Date.now() - NV.hiddenAt > 10 * 60e3
      && !(S.editor && S.editor.isDirty()) && !document.querySelector('.dlg-wrap');
    if (quiet) return location.reload();
    if (!NV.note) {
      NV.note = toast('A new version of the admin panel is ready.', { sticky: true });
      NV.note.el.append(h('button.toast-btn', { type: 'button', onclick: () => location.reload() }, 'Reload'));
    }
  }

  // ====================================================================== routing
  let lastHash = location.hash;
  let skipHash = false;

  function route() {
    const parts = (location.hash.replace(/^#\/?/, '') || '').split('/').map(decodeURIComponent);
    setEditor(null);
    document.body.classList.remove('viewing'); // a full-screen view left open (the card maker's preview)
    document.querySelectorAll('.nav-link').forEach(a => {
      const r = a.getAttribute('data-route').replace(/^#\/?/, '');
      a.classList.toggle('on', r === '' ? parts[0] === '' : (parts.slice(0, r.split('/').length).join('/') === r));
    });
    window.scrollTo(0, 0);
    const [a, b, c] = parts;
    // editing the website isn't connected yet (no GitHub key in Cloudflare): Inquiries, Team, Planner and Client trips still work
    if (S.siteError && !['inquiries', 'team', 'planner', 'trips', 'dashboard'].includes(a)) {
      return main.replaceChildren(page('Website', 'Editing the website isn’t connected yet', null,
        h('div.note', S.siteError, ' Until then, Inquiries and Team work as usual.'),
        h('p', h('a.btn', { href: '#/inquiries' }, icon('mail'), 'Inquiries'), ' ', h('a.btn', { href: '#/team' }, icon('user'), 'Team'))));
    }
    if (!a) return viewHome();
    if (a === 'photos') return viewPhotos(b);
    if (a === 'inquiries') return viewInquiries(b).catch(showError);
    if (a === 'team') return viewTeam().catch(showError);
    if (a === 'trips') return viewTrips(b, c).catch(showError);
    if (a === 'dashboard') return viewDashboard().catch(showError);
    if (a === 'planner') return viewPlanner(b, c).catch(showError);
    if (a === 'profile') return viewDoc('profile', 'business-profile').catch(showError);
    if (a === 'c' && c) return viewDoc(b, c).catch(showError);
    if (a === 'c') return viewCollection(b).catch(showError);
    if (a === 'list') return viewList(b).catch(showError);
    if (a === 'settings') return viewSettings().catch(showError);
    if (a === 'files') return viewFiles(parts.slice(1).join('/')).catch(showError);
    return notFound();
  }

  function showError(e) {
    console.error(e);
    main.replaceChildren(page(null, 'Something went wrong', e.message || String(e), h('button.btn', { type: 'button', onclick: () => location.reload() }, 'Reload')));
  }

  window.addEventListener('hashchange', () => {
    if (skipHash) { skipHash = false; return; }
    if (location.hash === lastHash) return; // drawn already (sbAdmin opens screens itself)
    if (S.editor && S.editor.isDirty() && !window.confirm('You have unsaved changes. Leave without saving them?')) {
      skipHash = true;
      location.hash = lastHash;
      return;
    }
    lastHash = location.hash;
    route();
  });
  window.addEventListener('beforeunload', e => {
    if (S.editor && S.editor.isDirty()) { e.preventDefault(); e.returnValue = ''; }
  });
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (S.editor && S.editor.isDirty()) S.editor.save();
    }
  });

  // ====================================================================== sign in (live website only)
  function loginScreen(gh, error) {
    const inp = h('input', { type: 'password', placeholder: 'github_pat_…', autocomplete: 'off' });
    const remember = h('input', { type: 'checkbox', checked: true });
    const msg = h('p.login-error', error || '');
    const go = async () => {
      const t = inp.value.trim();
      if (!t) return;
      msg.textContent = 'Checking…';
      gh.token = t;
      try {
        await gh.api('');
        gh.setToken(t, remember.checked);
        start();
      } catch (e) { msg.textContent = e.message; }
    };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    app.replaceChildren(h('div.login',
      h('div.login-box',
        h('img.login-logo', { src: siteBase + '/img/logo.png', alt: 'Sunbird Lanka Tours' }),
        h('h1', 'Admin'),
        h('p', 'To save changes, the panel needs a GitHub key that may change the website’s files. You only do this once per device.'),
        h('label.field', h('span.f-label', 'GitHub key'), inp),
        h('label.check', remember, ' Remember on this device'),
        h('button.btn.gold.wide', { type: 'button', onclick: go }, 'Sign in'),
        msg,
        h('details.howto', h('summary', 'How to get a key'),
          h('ol',
            h('li', 'Sign in to GitHub and open ', h('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener' }, 'New fine-grained token'), '.'),
            h('li', 'Name it “Sunbird admin” and choose an expiry date.'),
            h('li', 'Repository access: ', h('b', 'Only select repositories'), ' → ', h('b', gh.repo.split('/')[1] || gh.repo), '.'),
            h('li', 'Permissions → Repository permissions: ', h('b', 'Contents: Read and write'), '. Also ', h('b', 'Actions: Read-only'), ' if you want to see when the site is live.'),
            h('li', 'Generate the token, copy it and paste it above.')),
          h('p.muted', 'The key stays in this browser only. Anyone who has it can change the website, so don’t share it. Sign out on shared computers.')))));
    inp.focus();
  }

  // ====================================================================== start
  async function start() {
    app.replaceChildren(h('p.boot', 'Opening the admin panel…'));
    S.siteError = '';
    try {
      setFiles(await S.be.tree());
    } catch (e) {
      if (S.be.mode === 'github' && (e.status === 401 || e.status === 403 || e.status === 404)) { S.be.signOut(); return loginScreen(S.be, e.message); }
      if (S.be.mode === 'cloud' && e.status === 401) return; // the sign-in screen is shown
      if (S.be.mode === 'cloud' && e.setup === 'github') {
        S.siteError = e.message; // Inquiries and Team still work
        setFiles([]);
      } else {
        app.replaceChildren(h('div.login', h('div.login-box', h('h1', 'Could not open the files'), h('p', e.message), h('button.btn', { type: 'button', onclick: () => location.reload() }, 'Try again'))));
        return;
      }
    }
    S.ready = preloadTexts();
    shell();
    S.started = true;
    setStatus('', S.be.mode === 'local' ? 'Ready' : 'Signed in');
    route();
    // the number of new inquiries, next to Inquiries in the menu (the desktop app keeps it up to date itself)
    if (desk) startWatch();
    // (the desktop app's watch fetches them itself, straight away)
    const inqReady = !desk && inqBase() && inqAuth.token && !inq.items ? loadInquiries().catch(e => { inq.error = e; }) : Promise.resolve();
    // the client trips, for "2 to thank" on the home page (only the booked ones count, so the inquiries first)
    if (inqBase() && inqAuth.token && !trip.items) {
      Promise.all([loadTrips(), inqReady]).then(() => {
        const t = document.querySelector('.tile-card[href="#/trips"] .tc-count');
        if (t) t.textContent = tripTile();
      }).catch(() => { /* Client trips says why when it's opened */ });
    }
    watchVersion();
  }

  // with an inquiry box, everyone signs in with their own email and password before anything else
  async function checkSignIn() {
    if (!inqAuth.token) return teamLogin();
    app.replaceChildren(h('p.boot', 'Checking your sign-in…'));
    try {
      inqAuth.user = (await inqApi('GET', '/api/me')).user;
      markTeamDevice();
    } catch (e) {
      if (e.status === 401) return teamLogin(e.message);
      app.replaceChildren(h('div.login', h('div.login-box', h('h1', 'Could not check your sign-in'), h('p', e.message),
        h('button.btn', { type: 'button', onclick: () => location.reload() }, 'Try again'))));
      return;
    }
    return start();
  }

  async function boot() {
    let cfg = {};
    try { cfg = await (await fetch('config.json', { cache: 'no-store' })).json(); } catch (e) { /* no config */ }
    S.cfg = cfg;
    inqAuth.load();
    if (cfg.mode === 'local') S.be = Local;
    else if (inqBase()) S.be = makeCloud(cfg); // saving goes through the inquiry box
    else if (cfg.repo) S.be = makeGitHub(cfg); // no inquiry box: saving needs a GitHub key
    else {
      app.replaceChildren(h('div.login', h('div.login-box', h('h1', 'Admin is not set up'),
        h('p', 'Add the line “inquiry_api: …” (the inquiry box) to content/settings.txt, or open the panel on your computer with python admin.py.'))));
      return;
    }
    if (inqBase()) return checkSignIn();
    if (S.be.mode === 'github' && !S.be.token) return loginScreen(S.be);
    return start();
  }

  boot();
})();
