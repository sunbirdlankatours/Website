/* thanks-assets.js: what the guests' thank-you page (thanks.js) looks like. Made from the approved sketch
   (sketches/thank-you-card: guest.css and icons.js) and the emblem (desk-app/assets/emblem.svg, from the logo).
   The page carries all of it inside, so it never waits for the website's own files. */

export const GUEST_CSS = `
:root {
  --navy: #0c3460; --blue: #1f74ba; --sky: #29abe2; --text: #264660; --muted: #56718a; --star: #f2b705;
  --paper: #2baae2; --deep: #2773b7;   /* the light and dark blue of the logo itself */
  --serif: "Instrument Serif", Georgia, serif; --ui: Manrope, system-ui, sans-serif; --body: Inter, system-ui, sans-serif;
  --gap: clamp(10px, 2.2svh, 26px);
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; color: var(--text); font: 400 16px/1.5 var(--body); -webkit-font-smoothing: antialiased; }
a { color: inherit; }
p { margin: 0; }

/* under the photo: the logo's light blue, one flat colour, as on the card; one screen tall.
   The words are white (a faint shadow keeps them easy to read on the blue); dark blue picks out the names and
   the website (navy) and the buttons and icon circles (the logo's own dark blue). */
html { background: var(--paper); }
.g-card { display: flex; flex-direction: column; min-height: 100vh; min-height: 100svh; overflow-x: hidden;
  background: var(--paper); color: #fff; }
.g-sub, .g-note, .g-sign, .g-ask, .g-find-h { text-shadow: 0 1px 3px rgba(12, 52, 96, .28); }
@media (min-width: 620px) {
  html, body { background: #f4f8fb; }
  body { padding: 24px 0; }
  .g-card { width: 460px; min-height: calc(100svh - 48px); margin: 0 auto; border-radius: 20px; overflow: hidden;
    box-shadow: 0 2px 6px rgba(12, 52, 96, .06), 0 24px 60px rgba(12, 52, 96, .16); }
}

/* ---- the slideshow: all the room the words leave */
.g-photo { position: relative; flex: 1 1 0; min-height: 28svh; overflow: hidden; background: linear-gradient(180deg, #5cc6f0, #1f74ba);
  touch-action: pan-y; user-select: none; -webkit-user-select: none; }
.g-slide { position: absolute; inset: 0; opacity: 0; transition: opacity 1.4s ease; }
.g-slide.on { opacity: 1; }
.g-slide img { width: 100%; height: 100%; object-fit: cover; display: block; transform-origin: 50% 50%; will-change: transform;
  pointer-events: none; -webkit-user-drag: none; }
/* more than one photo: they can be swiped, with a finger or the mouse */
.g-swipe { cursor: grab; }
.g-swipe.dragging { cursor: grabbing; }
.g-swipe.dragging .g-slide { will-change: transform; }
.g-shade { position: absolute; left: 0; right: 0; bottom: 0; height: 45%; pointer-events: none;
  background: linear-gradient(180deg, rgba(6, 26, 44, 0), rgba(6, 26, 44, .58)); }
.g-trip { position: absolute; left: 18px; right: 18px; bottom: 36px; text-align: center; color: #fff;
  font: 700 10.5px/1.5 var(--ui); letter-spacing: .2em; text-transform: uppercase; text-shadow: 0 1px 8px rgba(0, 0, 0, .35); }
.g-trip:empty { display: none; }
.g-trip .g-keep { white-space: nowrap; }
.g-dots { position: absolute; left: 0; right: 0; bottom: 10px; display: flex; justify-content: center; gap: 2px; }
.g-dots button { width: 20px; height: 20px; padding: 0; border: 0; background: none; cursor: pointer; display: grid; place-items: center; }
.g-dots button::before { content: ""; width: 6px; height: 6px; border-radius: 3px; background: rgba(255, 255, 255, .55);
  transition: width .35s ease, background .35s ease; }
.g-dots button[aria-selected="true"]::before { width: 18px; background: #fff; }
.g-dots button:focus-visible { outline: 2px solid #fff; outline-offset: -2px; border-radius: 6px; }

/* ---- the card's words */
.g-body { flex: none; padding: var(--gap) 20px calc(var(--gap) + env(safe-area-inset-bottom)); text-align: center; }
.g-thanks { margin: 0; color: #fff; font: italic 400 clamp(44px, 8.2svh, 76px)/1 var(--serif); letter-spacing: -.005em;
  display: inline-flex; align-items: baseline; }
/* the heart: solid white, up high after the last letter (its middle .62em above the line), as on the card */
.g-heart { width: .34em; height: .313em; margin-left: .1em; flex: none; fill: #fff; transform: translateY(-.465em) rotate(8deg); }
.g-sub { margin-top: clamp(4px, .9svh, 10px); font: 600 clamp(10px, 1.45svh, 12.5px)/1.5 var(--ui);
  letter-spacing: .2em; text-transform: uppercase; text-wrap: balance; }
.g-sub:empty { display: none; }
/* their names stand out: bigger, bolder, dark blue (and they move to a line of their own rather than split) */
.g-name { display: inline-block; color: var(--navy); text-shadow: none; font-weight: 800; font-size: 1.26em; letter-spacing: .16em; }
.g-note { margin: clamp(8px, 1.6svh, 18px) auto 0; max-width: 32em; white-space: pre-line;
  font-size: clamp(14px, 2.05svh, 17px); font-weight: 500; line-height: 1.5; text-wrap: pretty; }
.g-note:empty { display: none; }
.g-sign { margin-top: clamp(2px, .6svh, 8px); font: italic 400 clamp(18px, 2.7svh, 24px)/1.25 var(--serif); }
.g-sign:empty { display: none; }

/* ---- reviews: the card's QR codes are buttons on a phone */
.g-review { margin-top: var(--gap); }
.g-ask { font: italic 400 clamp(19px, 2.9svh, 27px)/1.15 var(--serif); text-wrap: balance; }
.g-ask:empty { display: none; }
.g-stars { display: flex; justify-content: center; gap: 6px; margin-top: clamp(3px, .7svh, 8px); }
.g-stars svg { width: clamp(13px, 1.9svh, 18px); height: clamp(13px, 1.9svh, 18px); fill: var(--star); }
.g-btns { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: clamp(8px, 1.5svh, 16px); }
.g-btns:empty { display: none; }
.g-btns.one { grid-template-columns: minmax(0, 240px); justify-content: center; }
.g-btn { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; min-height: clamp(42px, 6.2svh, 54px);
  padding: 6px 10px; border-radius: 12px; background: var(--deep); color: #fff; text-decoration: none;
  box-shadow: 0 5px 14px rgba(12, 52, 96, .18); transition: transform .15s ease, background .15s ease; }
.g-btn small { font: 600 9.5px/1.2 var(--ui); letter-spacing: .14em; text-transform: uppercase; opacity: .8; }
.g-btn b { font: 700 clamp(14px, 2svh, 16px)/1.2 var(--ui); }
.g-btn:hover { background: var(--navy); }
.g-btn:active { transform: scale(.97); }
/* the brand's own mark in a small white circle, the words beside it */
.g-btn.ic { flex-direction: row; gap: 10px; text-align: left; }
.g-btn.ic .tx { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.g-mark { width: clamp(26px, 4.2svh, 32px); height: clamp(26px, 4.2svh, 32px); flex: none; border-radius: 50%; background: #fff;
  display: grid; place-items: center; box-shadow: 0 1px 3px rgba(12, 52, 96, .25); }
.g-mark svg { width: 62%; height: 62%; }
.g-mark.ta svg { fill: #000; }

/* ---- the emblem | Find us online, the icons and the website on one row */
.g-find { display: flex; align-items: center; justify-content: center; gap: clamp(12px, 2svh, 18px); margin-top: var(--gap); text-align: left; }
/* the emblem in a white ring, so its round edge shows on the blue */
.g-emblem { width: clamp(46px, 7.2svh, 68px); height: clamp(46px, 7.2svh, 68px); flex: none; display: block;
  border-radius: 50%; background: #fff; padding: 3px; box-shadow: 0 2px 8px rgba(12, 52, 96, .22); }
.g-rule { width: 2px; align-self: stretch; background: rgba(255, 255, 255, .85); border-radius: 2px; }
.g-find-text { min-width: 0; }
.g-find-h { font: italic 400 clamp(18px, 2.6svh, 23px)/1.1 var(--serif); }
/* on a narrow screen the website goes under the icons instead of off the edge */
.g-find-row { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 12px; margin-top: clamp(5px, .9svh, 9px); }
.g-icons { display: flex; gap: 6px; }
.g-icons a { width: clamp(30px, 4.4svh, 36px); height: clamp(30px, 4.4svh, 36px); border-radius: 50%; background: var(--deep);
  display: grid; place-items: center; transition: background .15s; }
.g-icons a:hover { background: var(--navy); }
.g-btn:focus-visible, .g-icons a:focus-visible, .g-site:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.g-icons svg { width: 55%; height: 55%; fill: #fff; }
.g-site { color: var(--navy); font: 800 11px/1.3 var(--ui); letter-spacing: .14em; text-decoration: none; white-space: nowrap; }
.g-find.plain .g-find-h, .g-find.plain .g-icons { display: none; }
.g-find.plain .g-find-row { margin-top: 0; }

/* very narrow phones (an old iPhone SE is 320 px) */
@media (max-width: 349px) {
  .g-body { padding-left: 14px; padding-right: 14px; }
  .g-btns { gap: 8px; }
  .g-btn small { font-size: 8.5px; letter-spacing: .1em; }
  .g-btn.ic { gap: 7px; padding-left: 7px; padding-right: 7px; }
  .g-mark { width: 26px; height: 26px; }
  .g-find { gap: 10px; }
  .g-sub { letter-spacing: .14em; }
}

/* ---- a calm arrival: the words rise in after the first photo */
.g-body > * { animation: g-rise .9s cubic-bezier(.2, .7, .2, 1) both; }
.g-body > :nth-child(1) { animation-delay: .25s; }
.g-body > :nth-child(2) { animation-delay: .35s; }
.g-body > :nth-child(3) { animation-delay: .45s; }
.g-body > :nth-child(4) { animation-delay: .55s; }
.g-body > :nth-child(5) { animation-delay: .65s; }
.g-body > :nth-child(6) { animation-delay: .75s; }
@keyframes g-rise { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) {
  .g-body > * { animation: none; }
  .g-slide { transition-duration: .6s; }
}
`;

// the brands' own one-colour marks (24 × 24), the same ones the site uses (build.py ICON)
export const ICONS = {
  "instagram": "M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077",
  "facebook": "M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z",
  "whatsapp": "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"
};

// the emblem on its own: no motto, no words
export const EMBLEM = "<svg class=\"g-emblem\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 73 73\" role=\"img\" aria-label=\"Sunbird Lanka Tours\"><g transform=\"translate(0.81 -4.61)\"><path fill=\"#ffffff\" d=\"M0,41.11a35.69,35.84 0 1,0 71.38,0a35.69,35.84 0 1,0 -71.38,0z\"/><path fill=\"#2773b7\" fill-rule=\"evenodd\" d=\"M58.8,22.53a12.82,12.82,0,0,1-2.2,3.22,8.28,8.28,0,0,1,2.48,2.5A9.36,9.36,0,0,0,56,26.35a19.68,19.68,0,0,1-1.79,1.54q-4.71,2.49-14.49,3C26.47,31.28,24.57,45.94,32.11,49c12,4.91,14.33-9.68,4.38-9.46,7.94-.91,10.35,8.2,3.73,11.21-4.95,2.41-12-.14-14.84-4.89A33.49,33.49,0,0,0,10.72,66.75a35.9,35.9,0,0,1,25-61.49A35.44,35.44,0,0,1,51.25,8.84c1,.51,2,1.05,3,1.65,3,2,4.74,4.35,5.25,6.78a5.12,5.12,0,0,1,1.42,1.26,7.16,7.16,0,0,0-1.33-.7,8.18,8.18,0,0,1-.49,4,7.24,7.24,0,0,1,1.8,2.09A7.56,7.56,0,0,0,58.8,22.53Z\"/><path fill=\"#2773b7\" d=\"M43.42,37.3a1.38,1.38 0 1,0 2.76,0a1.38,1.38 0 1,0 -2.76,0z\"/><path fill=\"#2baae2\" fill-rule=\"evenodd\" d=\"M40.19,69.25Q30.39,67.87,27.1,76a35.74,35.74,0,0,0,8.58,1,36.13,36.13,0,0,0,6.87-.66A14.69,14.69,0,0,1,40.19,69.25ZM63,18c4,6.14,2.06,15.37-2.28,22.21,3.37.37,6.08.09,7.49.22,1.84.16,2.94.67-.11,1.51a37.43,37.43,0,0,1-9.79,1.51c-.4.47-.82.92-1.25,1.35-.22.24-.43.49-.64.74a26.14,26.14,0,0,0-5.87,12.2A33.68,33.68,0,0,0,52.15,73,36,36,0,0,0,63,18Z\"/><path fill=\"#fedd00\" fill-rule=\"evenodd\" d=\"M44.51,12.57A11.91,11.91,0,0,1,41.21,10a5.49,5.49,0,0,0-9.29,2.27,10.94,10.94,0,0,1,5.24,9.36,11.06,11.06,0,0,1-1.65,5.81h3.1a14.35,14.35,0,0,0,1.26-6C39.87,17,39.31,14.37,44.51,12.57Zm-7.17-.17a1.09,1.09,0,1,1,1.08-1.09A1.08,1.08,0,0,1,37.34,12.4Z\"/><path fill=\"#fedd00\" fill-rule=\"evenodd\" d=\"M27.52,27.43A6,6,0,0,0,32,21.62a5.8,5.8,0,0,0-3.67-5.41H18.59A2.19,2.19,0,0,1,16.41,14V13.5l12,0a8.39,8.39,0,0,1,3.85,13.91Z\"/><path fill=\"#fedd00\" fill-rule=\"evenodd\" d=\"M25.94,17.8a3.8,3.8,0,0,1,3.28,2.7H18.58a2.18,2.18,0,0,1-2.17-2.18v-.53Z\"/><path fill=\"#fedd00\" fill-rule=\"evenodd\" d=\"M18.58,24.79h8.05a3.18,3.18,0,0,0,2.76-2.7h-13v.53A2.18,2.18,0,0,0,18.58,24.79Z\"/></g></svg>";
