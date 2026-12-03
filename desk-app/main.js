'use strict';
/* SunBird Admin: the website's admin panel (sunbirdtours.lk/admin/) as a Windows app.

   The panel itself comes from the website every time it opens, so whatever is pushed to the website shows up
   here too. This frame only adds what a web page can't do, for the panel to use (preload.js → window.sunbirdDesk):
   - the red number on the taskbar button (and a red dot on the sun by the clock)
   - Windows notifications that open the right page when clicked
   - the taskbar button flashing while a traveller waits in the chat
   What to count and what to say is decided by the panel (static/admin/admin.js → "the desktop app").

   It also keeps itself going: it starts with Windows, the window's × only puts it down in the taskbar, and it
   updates itself from the releases of the website's GitHub repository (README.md → "A new version of the app").

   Try it against the panel on this computer:  npm start -- --admin=http://localhost:8097/admin/ */

const { app, BrowserWindow, Tray, Menu, Notification, nativeImage, ipcMain, shell, dialog, clipboard, screen, systemPreferences, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');

const APP_ID = 'lk.sunbirdtours.admin';
const NAME = 'SunBird Admin';
const ASSETS = path.join(__dirname, 'assets');
const adminArg = process.argv.find(a => a.startsWith('--admin='));
const ADMIN = new URL(adminArg ? adminArg.slice('--admin='.length) : process.env.SUNBIRD_ADMIN_URL || 'https://sunbirdtours.lk/admin/');
const LOGIN_ARGS = ['--minimized'];

let win = null;
let tray = null;
let quitting = false;
let badge = { n: 0, label: '' };
let updateReady = '';
let updater = null;
let checkByHand = false;

// ------------------------------------------------------------------ the badge's colours, as Windows draws its own
// Windows' own badges (WhatsApp's, Mail's) are the accent colour: its light shade with a black number on a dark taskbar,
// its dark shade with a white number on a light one. The shades are in the accent palette (8 colours, lightest first).
function badgeLook() {
  const reg = (key, value) => {
    try { return execFileSync('reg', ['query', key, '/v', value], { windowsHide: true, encoding: 'utf8', timeout: 3000 }); } catch (e) { return ''; }
  };
  const palette = (/AccentPalette\s+REG_BINARY\s+([0-9A-F]{64})/i.exec(reg('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Accent', 'AccentPalette')) || [])[1];
  const lightBar = /SystemUsesLightTheme\s+REG_DWORD\s+0x0*1\s/i.test(reg('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', 'SystemUsesLightTheme') + ' ');
  const shade = i => '#' + palette.slice(i * 8, i * 8 + 6).toLowerCase();
  if (palette) return lightBar ? { fill: shade(4), text: '#ffffff' } : { fill: shade(1), text: '#000000' };
  let accent = '';
  try { accent = systemPreferences.getAccentColor(); } catch (e) { /* not on this Windows */ }
  return { fill: /^[0-9a-f]{6}/i.test(accent) ? '#' + accent.slice(0, 6) : '#f46762', text: '#ffffff' };
}
let look = { fill: '#f46762', text: '#000000' };
function lookAgain() {
  const was = JSON.stringify(look);
  look = badgeLook();
  if (JSON.stringify(look) !== was && win && !win.isDestroyed()) win.webContents.send('desk:look', look); // the panel draws it again
}

// ------------------------------------------------------------------ small things kept between runs
const settingsFile = () => path.join(app.getPath('userData'), 'desk.json');
let settings = {};
function loadSettings() {
  try { settings = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {}; } catch (e) { settings = {}; }
}
function saveSettings() {
  try { fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)); } catch (e) { log('settings: ' + e.message); }
}

// a short diary in the app's folder (%APPDATA%\SunBird Admin\desk.log), for when something needs looking into
function log(line) {
  try {
    const f = path.join(app.getPath('userData'), 'desk.log');
    if (fs.existsSync(f) && fs.statSync(f).size > 300e3) fs.renameSync(f, f + '.old');
    fs.appendFileSync(f, new Date().toISOString() + '  ' + line + '\n');
  } catch (e) { /* no diary then */ }
}

// tests keep their own folder (--data-dir=…), apart from the real app's %APPDATA%\SunBird Admin
const dataArg = process.argv.find(a => a.startsWith('--data-dir='));
if (dataArg) app.setPath('userData', path.resolve(dataArg.slice('--data-dir='.length)));

// ------------------------------------------------------------------ one copy only
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (argv.includes('--quit')) return quit(); // "Quit SunBird Admin" on the taskbar button's right-click list
    showWindow();
  });
  app.setAppUserModelId(APP_ID); // the same as the installer's shortcuts: pins, badge and notifications belong together
  app.whenReady().then(start);
}

function start() {
  loadSettings();
  log('start ' + app.getVersion() + ' → ' + ADMIN.href + (process.argv.includes('--minimized') ? ' (minimized)' : ''));
  look = badgeLook();
  // a new accent colour, or the taskbar switched between light and dark
  systemPreferences.on('accent-color-changed', () => setTimeout(lookAgain, 300));
  nativeTheme.on('updated', () => setTimeout(lookAgain, 300));
  appMenu();
  makeWindow();
  makeTray();
  if (app.isPackaged) {
    // the first time: start with Windows (it can be switched off on the sun by the clock)
    if (!settings.loginItemSet) { setStartWithWindows(true); settings.loginItemSet = true; saveSettings(); }
    app.setUserTasks([{ program: process.execPath, arguments: '--quit', iconPath: process.execPath, iconIndex: 0,
      title: 'Quit ' + NAME, description: 'Close ' + NAME + ' for good (no more badges or notifications)' }]);
    setupUpdates();
  }
}

// ------------------------------------------------------------------ the window
const inPanel = url => {
  try { const u = new URL(url); return u.origin === ADMIN.origin && u.pathname.startsWith(ADMIN.pathname); } catch (e) { return false; }
};
const fromPanel = e => !!(win && e.sender === win.webContents && e.senderFrame && inPanel(e.senderFrame.url));

function makeWindow() {
  const b = settings.bounds || {};
  const onScreen = b.width && screen.getAllDisplays().some(d => {
    const a = d.workArea;
    return b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80;
  });
  win = new BrowserWindow({
    width: onScreen ? b.width : 1280, height: onScreen ? b.height : 860,
    x: onScreen ? b.x : undefined, y: onScreen ? b.y : undefined,
    minWidth: 820, minHeight: 560,
    title: NAME,
    icon: path.join(ASSETS, 'icon.ico'),
    backgroundColor: '#f7f5f0',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
      additionalArguments: ['--sunbird-admin=' + ADMIN.origin, '--sunbird-version=' + app.getVersion(),
        '--sunbird-look=' + look.fill.slice(1) + look.text.slice(1)],
    },
  });
  win.setMenuBarVisibility(false);
  // started with Windows: straight to the taskbar, without taking the keyboard from whatever opens next
  if (process.argv.includes('--minimized')) { win.showInactive(); win.minimize(); }
  else { if (b.maximized) win.maximize(); win.show(); }

  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; });
  wc.on('will-navigate', (e, url) => {
    if (inPanel(url)) return;
    e.preventDefault();
    outside(url); // the website itself, WhatsApp, email: in their own programs
  });
  wc.on('did-fail-load', (_e, code, desc, url, mainFrame) => {
    if (!mainFrame || code === -3) return; // -3: replaced by another page
    log('could not open ' + url + ': ' + desc);
    win.loadFile(path.join(__dirname, 'offline.html'), { query: { admin: ADMIN.href, why: desc } });
  });
  // the panel has unsaved changes and the page is about to go (reload, quit)
  wc.on('will-prevent-unload', e => {
    const r = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Leave', 'Stay'], defaultId: 1, cancelId: 1,
      title: NAME, message: 'You have unsaved changes.', detail: 'Leave without saving them?' });
    if (r === 0) e.preventDefault();
  });
  wc.on('context-menu', (_e, p) => contextMenu(p));
  wc.on('did-finish-load', () => wc.send('desk:look', look)); // the colours as they are now (they may have changed)
  wc.on('render-process-gone', (_e, d) => { log('page stopped: ' + d.reason); if (d.reason !== 'clean-exit') setTimeout(() => win && win.loadURL(ADMIN.href), 2000); });
  // the mouse's back and forward buttons
  win.on('app-command', (_e, cmd) => {
    const hist = wc.navigationHistory;
    if (cmd === 'browser-backward' && hist.canGoBack()) hist.goBack();
    if (cmd === 'browser-forward' && hist.canGoForward()) hist.goForward();
  });

  win.on('focus', () => { flashing = false; win.flashFrame(false); });
  // × puts it down in the taskbar: it keeps watching for inquiries and chats there
  win.on('close', e => {
    keepBounds();
    if (quitting) return;
    e.preventDefault();
    win.minimize();
    if (!settings.toldAboutClose) {
      settings.toldAboutClose = true;
      saveSettings();
      toast({ title: NAME + ' is still on', body: 'It waits in the taskbar to tell you about new inquiries and chats. To close it for good, right-click its taskbar button → Quit ' + NAME + '.', tag: 'still-on' });
    }
  });
  // Windows is shutting down or signing out: let it close (× would only minimize it)
  win.on('query-session-end', () => { quitting = true; });
  win.on('session-end', () => { quitting = true; });
  win.on('resize', debounce(keepBounds, 800));
  win.on('move', debounce(keepBounds, 800));

  win.loadURL(ADMIN.href);
}

function keepBounds() {
  if (!win || win.isDestroyed() || win.isMinimized()) return;
  settings.bounds = Object.assign(win.getNormalBounds(), { maximized: win.isMaximized() });
  saveSettings();
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
}

function outside(url) {
  let u;
  try { u = new URL(url); } catch (e) { return; }
  if (['https:', 'http:', 'mailto:', 'tel:', 'whatsapp:'].includes(u.protocol)) shell.openExternal(u.href).catch(e => log('open ' + u.href + ': ' + e.message));
}

function quit() {
  quitting = true;
  app.quit();
}

const debounce = (fn, ms) => { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; };

// right-click: copy and paste, spelling, links
function contextMenu(p) {
  const items = [];
  if (p.misspelledWord) {
    for (const s of p.dictionarySuggestions.slice(0, 5)) items.push({ label: s, click: () => win.webContents.replaceMisspelling(s) });
    items.push({ label: 'Add to dictionary', click: () => win.webContents.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: 'separator' });
  }
  if (p.linkURL && /^(https?|mailto|tel):/.test(p.linkURL) && !inPanel(p.linkURL)) {
    items.push({ label: 'Open link', click: () => outside(p.linkURL) }, { label: 'Copy link', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
  }
  if (p.isEditable) {
    items.push({ role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy },
      { role: 'paste', enabled: p.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll' });
  } else if (p.selectionText && p.selectionText.trim()) {
    items.push({ role: 'copy' });
  }
  if (p.mediaType === 'image' && p.srcURL) items.push({ label: 'Copy picture', click: () => win.webContents.copyImageAt(p.x, p.y) });
  while (items.length && items[items.length - 1].type === 'separator') items.pop();
  if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
}

// no menu bar, but its keys work: Ctrl+R / F5 reload, Ctrl + and − zoom, Alt+← back, Ctrl+Shift+I for the tools
function appMenu() {
  const wc = () => win && win.webContents;
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'App', submenu: [
      { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: reloadPanel },
      { label: 'Reload ', accelerator: 'F5', click: reloadPanel, visible: false },
      { label: 'Back', accelerator: 'Alt+Left', click: () => wc() && wc().navigationHistory.canGoBack() && wc().navigationHistory.goBack() },
      { label: 'Forward', accelerator: 'Alt+Right', click: () => wc() && wc().navigationHistory.canGoForward() && wc().navigationHistory.goForward() },
      { type: 'separator' },
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomIn', accelerator: 'CmdOrCtrl+=', visible: false }, { role: 'zoomOut' },
      { type: 'separator' },
      { role: 'toggleDevTools' },
      { label: 'Quit', accelerator: 'CmdOrCtrl+Q', click: quit },
    ] },
    { role: 'editMenu' },
  ]));
}

function reloadPanel() {
  if (!win) return;
  if (inPanel(win.webContents.getURL())) win.webContents.reload();
  else win.loadURL(ADMIN.href);
}

// ------------------------------------------------------------------ what the panel asks for (preload.js)
// the number on the taskbar button: the panel draws it (preload.js, one PNG per screen scale) and says what it means
ipcMain.on('desk:badge', (e, n, label, pictures) => {
  if (!fromPanel(e)) return;
  n = Math.max(0, Math.min(99999, Math.floor(Number(n) || 0)));
  label = String(label || '').slice(0, 200);
  let img = null;
  if (n && pictures && typeof pictures === 'object') {
    img = nativeImage.createEmpty();
    for (const [scale, url] of Object.entries(pictures)) {
      const s = Number(scale);
      if (s >= 1 && s <= 4 && typeof url === 'string' && url.startsWith('data:image/png;base64,') && url.length < 100e3) {
        img.addRepresentation({ scaleFactor: s, dataURL: url });
      }
    }
  }
  win.setOverlayIcon(img && !img.isEmpty() ? img : null, img ? label : '');
  if (badge.n !== n) log('badge ' + n + (label ? ' (' + label + ')' : ''));
  badge = { n, label };
  setTray();
});

ipcMain.on('desk:notify', (e, o) => {
  if (!fromPanel(e) || !o || typeof o !== 'object') return;
  const text = (v, max) => String(v == null ? '' : v).slice(0, max);
  const go = text(o.go, 300);
  toast({ title: text(o.title, 150) || NAME, body: text(o.body, 500), tag: text(o.tag, 80), go: /^#\//.test(go) ? go : '', urgent: !!o.urgent });
});

let flashing = false;
ipcMain.on('desk:flash', (e, on) => {
  if (!fromPanel(e)) return;
  on = !!on;
  if (on === flashing) return;
  if (on && win.isFocused()) return; // they're looking already
  flashing = on;
  // Windows keeps a finished flash lit until the window is opened; stopping only ends one still blinking
  win.flashFrame(on);
  log('flash ' + (on ? 'on' : 'off'));
});

// ------------------------------------------------------------------ Windows notifications
// Kept, so a click still works on one that has moved to the notification centre; one with the same tag replaces it.
const shown = [];
function toast({ title, body, tag, go, urgent, onClick }) {
  if (!Notification.isSupported()) return;
  if (tag) {
    for (const old of shown.filter(s => s.tag === tag)) { try { old.n.close(); } catch (e) { /* gone */ } }
  }
  const n = new Notification({ title, body, icon: path.join(ASSETS, 'icon-256.png'), silent: false, timeoutType: urgent ? 'never' : 'default' });
  n.on('click', () => {
    showWindow();
    if (onClick) onClick();
    else if (go) win.webContents.send('desk:go', go);
  });
  n.on('failed', (_e, err) => log('notification failed: ' + err));
  shown.push({ tag, n });
  while (shown.length > 40) shown.shift();
  n.show();
  log('notified: ' + title);
}

// ------------------------------------------------------------------ the sun by the clock
const trayImage = dot => nativeImage.createFromPath(path.join(ASSETS, dot ? 'tray-new.ico' : 'tray.ico'));
function makeTray() {
  tray = new Tray(trayImage(false));
  tray.on('click', showWindow);
  setTray();
}
function setTray() {
  if (!tray) return;
  tray.setImage(trayImage(badge.n > 0));
  tray.setToolTip(NAME + (badge.n ? ' · ' + badge.label : ''));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open ' + NAME, click: showWindow },
    { label: 'Reload the panel', click: () => { showWindow(); reloadPanel(); } },
    { type: 'separator' },
    { label: 'Start with Windows', type: 'checkbox', checked: startsWithWindows(), enabled: app.isPackaged, click: i => setStartWithWindows(i.checked) },
    updateReady
      ? { label: 'Restart to update to ' + updateReady, click: installUpdate }
      : { label: 'Check for a new version', enabled: !!updater, click: () => checkUpdates(true) },
    { label: 'Version ' + app.getVersion(), enabled: false },
    { type: 'separator' },
    { label: 'Quit ' + NAME, click: quit },
  ]));
}

function startsWithWindows() {
  return app.isPackaged && app.getLoginItemSettings({ args: LOGIN_ARGS }).openAtLogin;
}
function setStartWithWindows(on) {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: !!on, args: LOGIN_ARGS });
  log('start with Windows: ' + (on ? 'on' : 'off'));
  setTray();
}

// ------------------------------------------------------------------ new versions of the app itself
// Only the frame (this folder) needs it: the panel inside comes fresh from the website. electron-updater looks at the
// newest release of the GitHub repository in package.json → build.publish, downloads it quietly, and installs it when
// the app closes, or at once from the notification or the sun's menu.
function setupUpdates() {
  try { updater = require('electron-updater').autoUpdater; } catch (e) { log('no updater: ' + e.message); return; }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.logger = { info: () => {}, warn: m => log('update: ' + m), error: m => log('update: ' + m), debug: () => {} };
  updater.on('update-available', i => log('update found: ' + i.version));
  updater.on('update-not-available', () => {
    if (checkByHand) toast({ title: NAME + ' is up to date', body: 'You have the newest version, ' + app.getVersion() + '.', tag: 'update' });
    checkByHand = false;
  });
  updater.on('error', e => {
    log('update check failed: ' + (e && e.message ? e.message.split('\n')[0] : e));
    if (checkByHand) toast({ title: 'Could not check for a new version', body: 'Try again later. ' + NAME + ' keeps working as it is.', tag: 'update' });
    checkByHand = false;
  });
  updater.on('update-downloaded', i => {
    updateReady = i.version;
    checkByHand = false;
    setTray();
    toast({ title: 'A new version of ' + NAME + ' is ready', body: 'Click here to restart it now (a few seconds). Otherwise it updates the next time it closes.', tag: 'update', onClick: installUpdate });
  });
  setTimeout(() => checkUpdates(false), 60e3);
  setInterval(() => checkUpdates(false), 6 * 3600e3);
  setTray();
}
function checkUpdates(byHand) {
  if (!updater || updateReady) return;
  checkByHand = byHand;
  updater.checkForUpdates().catch(() => { /* reported by 'error' */ });
}
function installUpdate() {
  if (!updater) return;
  quitting = true;
  updater.quitAndInstall(true, true); // quietly, then open again
}

app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => app.quit());
