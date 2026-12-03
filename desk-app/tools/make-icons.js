'use strict';
// Draws the app's pictures from assets/emblem.svg. Run it again only after the emblem changes:  npm run icons
//   assets/icon-256.png   the installer and the app's shortcuts (electron-builder makes the .ico), notifications
//   assets/icon.ico       the window (16 to 256 px)
//   assets/tray.ico       the sun by the clock; tray-new.ico has a red dot, for when something is new

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const ASSETS = path.join(__dirname, '..', 'assets');

// an .ico file is a short list of pictures; Windows reads PNG pictures inside it
function ico(pictures) {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pictures.length, 4);
  const dir = Buffer.alloc(16 * pictures.length);
  let at = head.length + dir.length;
  pictures.forEach((p, i) => {
    const o = i * 16;
    dir[o] = p.size >= 256 ? 0 : p.size;
    dir[o + 1] = p.size >= 256 ? 0 : p.size;
    dir.writeUInt16LE(1, o + 4);   // colour planes
    dir.writeUInt16LE(32, o + 6);  // bits per pixel
    dir.writeUInt32LE(p.png.length, o + 8);
    dir.writeUInt32LE(at, o + 12);
    at += p.png.length;
  });
  return Buffer.concat([head, dir, ...pictures.map(p => p.png)]);
}

app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false });
  await w.loadURL('data:text/html;charset=utf-8,<body></body>');
  const svg = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(ASSETS, 'emblem.svg')).toString('base64');

  // the emblem at one size, drawn from the SVG at that size (sharp, not shrunk), with a red dot if asked
  const draw = async (size, dot) => {
    const url = await w.webContents.executeJavaScript(`(async () => {
      const img = new Image();
      img.src = ${JSON.stringify(svg)};
      await img.decode();
      const s = ${size}, c = document.createElement('canvas');
      c.width = c.height = s;
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, s, s);
      if (${dot ? 'true' : 'false'}) {
        const r = Math.max(3, s * 0.25), x = s - r, y = r;
        g.globalCompositeOperation = 'destination-out';
        g.beginPath(); g.arc(x, y, r + Math.max(1, s * 0.06), 0, Math.PI * 2); g.fill();
        g.globalCompositeOperation = 'source-over';
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = '#d93025'; g.fill();
      }
      return c.toDataURL('image/png');
    })()`);
    return { size, png: Buffer.from(url.split(',')[1], 'base64') };
  };

  const all = async (sizes, dot) => Promise.all(sizes.map(s => draw(s, dot)));
  fs.writeFileSync(path.join(ASSETS, 'icon-256.png'), (await draw(256)).png);
  fs.writeFileSync(path.join(ASSETS, 'icon.ico'), ico(await all([16, 20, 24, 32, 40, 48, 64, 128, 256])));
  fs.writeFileSync(path.join(ASSETS, 'tray.ico'), ico(await all([16, 20, 24, 32, 40, 48])));
  fs.writeFileSync(path.join(ASSETS, 'tray-new.ico'), ico(await all([16, 20, 24, 32, 40, 48], true)));
  // a sheet to look at them all
  const sheet = await all([16, 24, 32, 48, 256]);
  const dots = await all([16, 24, 32, 48], true);
  fs.writeFileSync(path.join(__dirname, 'icons-preview.html'), '<body style="background:#202020;padding:20px">'
    + sheet.concat(dots).map(p => `<img style="margin:8px;vertical-align:middle" src="data:image/png;base64,${p.png.toString('base64')}">`).join('')
    + '<div style="background:#f3f3f3;padding:12px;margin-top:12px">'
    + sheet.concat(dots).map(p => `<img style="margin:8px;vertical-align:middle" src="data:image/png;base64,${p.png.toString('base64')}">`).join('')
    + '</div></body>');
  console.log('icons written to ' + ASSETS);
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
