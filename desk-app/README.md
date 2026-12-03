# SunBird Admin (Windows app)

The website's admin panel as a Windows app that sits in the taskbar. A red number on its taskbar button counts
**new inquiries + chats waiting for an answer**, and Windows notifications say what came in (a click opens it).

- The panel inside is the live one from https://sunbirdtours.lk/admin/, so whatever is pushed to the website
  shows up here too. A panel nobody has looked at for 10 minutes reloads by itself when a new version is live;
  otherwise a note offers "Reload".
- What to count and what to say is decided by the panel (`static/admin/admin.js` → "the desktop app"). This app
  only lends it what a web page can't do (`preload.js` → `window.sunbirdDesk`: the badge, notifications, flashing).
- × only puts it down in the taskbar, so the badge keeps working. To close it for good: right-click its taskbar
  button → **Quit SunBird Admin**, or the sun by the clock → Quit.
- It starts with Windows (switch it off on the sun by the clock → Start with Windows).
- A short diary for when something needs looking into: `%APPDATA%\SunBird Admin\desk.log`.

## Install

Run `SunBird-Admin-Setup-<version>.exe`. The app isn't signed (a signing certificate costs money every year), so
Windows first says "Windows protected your PC": click **More info → Run anyway**. Then sign in with your team email
and password, and right-click its taskbar button → **Pin to taskbar**.

## Build it

Needs Node.js. In this folder:

    npm install
    npm run dist        → dist/SunBird-Admin-Setup-<version>.exe

Try it without installing, against the panel on this computer (`python admin.py 8097 --no-open`):

    npm start -- --admin=http://localhost:8097/admin/ --data-dir=C:\Temp\desk-test

(`--data-dir` keeps the test's sign-in and settings apart from the installed app's.)

`npm run icons` draws the icons again from `assets/emblem.svg` (only needed after the emblem changes).

## A new version of the app

Only needed when this folder changes (the panel inside updates with the website). The installed apps look at the
newest release of the GitHub repository (package.json → build.publish) every few hours, download it quietly and
install it when they close, or at once from their notification.

1. Raise `version` in package.json (1.0.0 → 1.0.1), then `npm run dist`.
2. On GitHub: the Website repository → Releases → Draft a new release → tag `v1.0.1` (the same version).
3. Upload three files from `dist/`: `SunBird-Admin-Setup-1.0.1.exe`, `SunBird-Admin-Setup-1.0.1.exe.blockmap`
   and `latest.yml`. Publish the release.
