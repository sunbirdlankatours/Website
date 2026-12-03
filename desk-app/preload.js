'use strict';
/* What the admin panel may ask of the Windows app, as window.sunbirdDesk (static/admin/admin.js → "the desktop app").
   Only the panel's own pages get it: the website's other pages, opened by mistake, don't.

     setBadge(n, label)                       the red number on the taskbar button (0 takes it away)
     notify({title, body, tag, go, urgent})   a Windows notification; clicking it opens the app at go (a #/ address).
                                              A new one with the same tag replaces the old one; urgent ones stay
                                              on screen until clicked or closed.
     flash(on)                                the taskbar button blinks until the window is looked at
     onGo(fn)                                 fn(go) after a notification was clicked
     version                                  this app's version */

const { contextBridge, ipcRenderer } = require('electron');

const argOf = name => {
  const a = process.argv.find(x => x.startsWith('--' + name + '='));
  return a ? a.slice(name.length + 3) : '';
};
const PANEL = argOf('sunbird-admin');

// The badge, drawn like Windows' own (WhatsApp's): a plain circle in the accent colour main.js reads from Windows,
// with the number in its text colour. Windows shows it at 16 px on a 100% screen (20 at 125%, 24 at 150% …), so it
// is drawn at each of those sizes and never shrunk, which keeps the number sharp.
const lookArg = argOf('sunbird-look');
let look = /^[0-9a-f]{12}$/i.test(lookArg) ? { fill: '#' + lookArg.slice(0, 6), text: '#' + lookArg.slice(6) } : { fill: '#f46762', text: '#000000' };
const SCALES = [1, 1.25, 1.5, 1.75, 2, 2.5, 3];

function badgePicture(n, size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.beginPath();
  g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  g.fillStyle = look.fill;
  g.fill();
  const t = n > 99 ? '99+' : String(n);
  // a digit about half as tall as the circle, as in Windows' badges; more digits get smaller to fit
  const font = px => '600 ' + px + 'px "Segoe UI Variable Small", "Segoe UI Variable Text", "Segoe UI", sans-serif';
  let px = size * 0.75;
  g.font = font(px);
  let m = g.measureText(t);
  const room = size * (t.length === 1 ? 0.62 : 0.84);
  if (m.width > room) { px *= room / m.width; g.font = font(px); m = g.measureText(t); }
  // centred on the ink itself, not on the font's line box
  const inkW = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
  const inkH = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  g.fillStyle = look.text;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillText(t, (size - inkW) / 2 + m.actualBoundingBoxLeft, (size - inkH) / 2 + m.actualBoundingBoxAscent);
  return c.toDataURL('image/png');
}
const badgePictures = n => Object.fromEntries(SCALES.map(s => [s, badgePicture(n, Math.round(16 * s))]));

if (PANEL && location.origin === PANEL) {
  const goFns = [];
  let shown = null; // the badge as last set, to draw again in new colours
  const sendBadge = (n, label) => {
    shown = { n, label };
    ipcRenderer.send('desk:badge', n, label, n ? badgePictures(n) : null);
  };
  ipcRenderer.on('desk:go', (_e, go) => goFns.forEach(fn => { try { fn(go); } catch (e) { /* the panel's own trouble */ } }));
  ipcRenderer.on('desk:look', (_e, l) => {
    if (!l || !/^#[0-9a-f]{6}$/i.test(l.fill) || !/^#[0-9a-f]{6}$/i.test(l.text)) return;
    const changed = l.fill !== look.fill || l.text !== look.text;
    look = { fill: l.fill, text: l.text };
    if (changed && shown && shown.n) sendBadge(shown.n, shown.label);
  });
  contextBridge.exposeInMainWorld('sunbirdDesk', {
    version: argOf('sunbird-version'),
    setBadge(n, label) {
      sendBadge(Math.max(0, Math.floor(Number(n) || 0)), String(label || ''));
    },
    notify(o) {
      o = o || {};
      ipcRenderer.send('desk:notify', { title: String(o.title || ''), body: String(o.body || ''), tag: String(o.tag || ''),
        go: String(o.go || ''), urgent: !!o.urgent });
    },
    flash(on) { ipcRenderer.send('desk:flash', !!on); },
    onGo(fn) { if (typeof fn === 'function') goFns.push(fn); },
  });
}
