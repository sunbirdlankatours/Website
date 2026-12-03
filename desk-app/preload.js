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

// the red circle with the number, drawn here and handed to Windows as a picture
function badgePicture(n) {
  const size = 32;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.beginPath();
  g.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
  g.fillStyle = '#d93025';
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = '#ffffff';
  g.stroke();
  const t = n > 99 ? '99+' : String(n);
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '700 ' + (t.length === 1 ? 21 : t.length === 2 ? 16 : 11) + 'px "Segoe UI", Arial, sans-serif';
  g.fillText(t, size / 2, size / 2 + 1);
  return c.toDataURL('image/png');
}

if (PANEL && location.origin === PANEL) {
  const goFns = [];
  ipcRenderer.on('desk:go', (_e, go) => goFns.forEach(fn => { try { fn(go); } catch (e) { /* the panel's own trouble */ } }));
  contextBridge.exposeInMainWorld('sunbirdDesk', {
    version: argOf('sunbird-version'),
    setBadge(n, label) {
      n = Math.max(0, Math.floor(Number(n) || 0));
      ipcRenderer.send('desk:badge', n, String(label || ''), n ? badgePicture(n) : '');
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
