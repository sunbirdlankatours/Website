/* Sunbird Lanka Tours – Kurutu gee, the guests' wall (/kurutu-gee/, build.py kurutu_gee).
   At Sigiriya, travellers scratched verses into the polished Mirror Wall for hundreds of years. This page is our
   own wall:
   1. the wall itself, glazed plaster drawn with WebGL: a small sun follows the pointer (on phones the tilt of the
      phone, or the finger) and rakes across it, so the bumps, the trowel marks and the faint old scratches show
   2. the guests' lines are real text, carved with CSS (a pale scratch with a dark lip on the side towards the sun
      and a bright one on the other); the same sun moves those lips and makes the words near it glint
   3. each line scratches itself in, word by word, the first time it comes on screen
   4. "Write your line" opens the writing cover (a white card, like the trip letter): the guest writes, presses "Scratch it", the letters are carved one
      by one with a little plaster dust, and the view pulls back to the wall with their line on it. A copy of the
      site on this computer is a sandbox: nothing is sent. */
(function () {
  "use strict";
  var d = document, root = d.documentElement, kg = d.querySelector(".kg");
  if (!kg) return;
  var calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var coarse = window.matchMedia("(pointer: coarse)").matches;
  var sandbox = location.protocol === "file:" ||
    /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\]|0\.0\.0\.0|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2})$/
      .test(location.hostname);
  var now = function () { return window.performance ? performance.now() : Date.now(); };

  // ---- the sun: where it is (x, y on the screen, s = how strong) and where it is going
  var vw = window.innerWidth, vh = window.innerHeight;
  var sun = { x: vw * .3, y: vh * .32, s: 0 }, aim = { x: vw * .3, y: vh * .32 };
  var lastHand = -1e9, tilt = null, born = now();
  var hand = function (x, y) { aim.x = x; aim.y = y; lastHand = now(); ask(); };
  window.addEventListener("mousemove", function (e) { hand(e.clientX, e.clientY); }, { passive: true });
  window.addEventListener("touchstart", function (e) { var t = e.touches[0]; if (t) hand(t.clientX, t.clientY); }, { passive: true });
  window.addEventListener("touchmove", function (e) { var t = e.touches[0]; if (t) hand(t.clientX, t.clientY); }, { passive: true });
  // a phone's tilt moves the sun: leaning it left or right, and towards or away from you (held at about 45°)
  var onTilt = function (e) {
    if (e.gamma == null || e.beta == null) return;
    tilt = { x: Math.max(-1, Math.min(1, e.gamma / 35)), y: Math.max(-1, Math.min(1, (e.beta - 45) / 30)) };
    ask();
  };
  if (coarse && window.DeviceOrientationEvent) {
    if (typeof DeviceOrientationEvent.requestPermission === "function") {
      // iPhones ask first, and only after a tap
      var askTilt = function () {
        window.removeEventListener("touchend", askTilt);
        DeviceOrientationEvent.requestPermission().then(function (r) {
          if (r === "granted") window.addEventListener("deviceorientation", onTilt);
        }).catch(function () { /* the finger still moves the sun */ });
      };
      window.addEventListener("touchend", askTilt);
    } else {
      window.addEventListener("deviceorientation", onTilt);
    }
  }
  // where the sun goes when nobody is moving it: the tilt, or a slow drift over the wall (still for calm settings)
  var idleAim = function (t) {
    if (now() - lastHand < (coarse ? 2600 : 3200)) return false;
    if (tilt) { aim.x = vw * (.5 + tilt.x * .42); aim.y = vh * (.45 + tilt.y * .38); return true; }
    if (calm) return false;
    aim.x = vw * (.5 + .36 * Math.sin(t / 5300));
    aim.y = vh * (.42 + .24 * Math.sin(t / 7700 + 1.3));
    return true;
  };

  // ---- 1. the wall (WebGL). The plaster's bumps, trowel marks, pits and faint old scratches are worked out once,
  // into a small map that repeats (seen at two sizes, turned, so it never looks tiled); its colour patches, stains
  // and run-down streaks come from noise in the shader, so the wall never repeats as you scroll down it.
  var sky = kg.querySelector(".kg-sky"), cv = kg.querySelector(".kg-gl"), gl = null, uni = {}, scale = 1;
  try {
    gl = cv.getContext("webgl", { alpha: false, antialias: false, depth: false, stencil: false,
                                  powerPreference: "low-power", preserveDrawingBuffer: false });
  } catch (e) { gl = null; }

  function plasterMap(N) {
    var seed = 20260101, rnd = function () { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    var h = new Float32Array(N * N), i, x, y;
    // repeating value noise: gx cells across, gy down (so it joins up at the edges)
    var layer = function (gx, gy, amp, ridge) {
      var g = new Float32Array(gx * gy), c0 = new Int32Array(N), c1 = new Int32Array(N), tx = new Float32Array(N);
      for (i = 0; i < g.length; i++) g[i] = rnd();
      for (x = 0; x < N; x++) {
        var f = x / N * gx, i0 = Math.floor(f), t = f - i0;
        tx[x] = t * t * (3 - 2 * t); c0[x] = i0 % gx; c1[x] = (i0 + 1) % gx;
      }
      for (y = 0; y < N; y++) {
        var fy = y / N * gy, j0 = Math.floor(fy), ty = fy - j0, r0 = (j0 % gy) * gx, r1 = ((j0 + 1) % gy) * gx;
        ty = ty * ty * (3 - 2 * ty);
        for (x = 0; x < N; x++) {
          var a = g[r0 + c0[x]], b = g[r0 + c1[x]], c = g[r1 + c0[x]], e = g[r1 + c1[x]];
          var top = a + (b - a) * tx[x], v = top + (c + (e - c) * tx[x] - top) * ty;
          if (ridge) v = 1 - Math.abs(v * 2 - 1);
          h[y * N + x] += v * amp;
        }
      }
    };
    layer(4, 4, .3); layer(8, 8, .2); layer(16, 16, .12); layer(32, 32, .07);
    layer(64, 64, .045); layer(128, 128, .028); layer(256, 256, .016);
    layer(6, 40, .14);           // long trowel strokes
    layer(10, 10, .07, true);    // soft creases
    // little pits in the lime
    for (var k = 0; k < 700; k++) {
      var px = rnd() * N, py = rnd() * N, rr = .8 + rnd() * 2.2, dp = .03 + rnd() * .09;
      for (y = Math.floor(py - rr - 1); y <= py + rr + 1; y++) {
        for (x = Math.floor(px - rr - 1); x <= px + rr + 1; x++) {
          var dd = Math.hypot(x - px, y - py) / rr;
          if (dd < 1) h[((y + N) % N) * N + (x + N) % N] -= dp * (1 - dd * dd);
        }
      }
    }
    // faint old writing all over it, like the real wall: rows of scribbled "words", and stray long scratches
    var sc = d.createElement("canvas"), cx = sc.getContext("2d");
    sc.width = sc.height = N;
    cx.strokeStyle = "#fff"; cx.lineCap = "round"; cx.lineJoin = "round";
    var draw = function (pts, w, a) {
      cx.lineWidth = w; cx.globalAlpha = a;
      for (var ox = -N; ox <= N; ox += N) {
        for (var oy = -N; oy <= N; oy += N) {
          cx.beginPath();
          for (var q = 0; q < pts.length; q++) cx[q ? "lineTo" : "moveTo"](pts[q][0] + ox, pts[q][1] + oy);
          cx.stroke();
        }
      }
    };
    for (k = 0; k < 30; k++) {
      var bx = rnd() * N, by = rnd() * N, ang = (rnd() - .5) * .35, cs = Math.cos(ang), sn = Math.sin(ang);
      var size = 3 + rnd() * 6, at = 0, words = 2 + Math.floor(rnd() * 4), w = .45 + rnd() * .6, al = .3 + rnd() * .5;
      for (var wd = 0; wd < words; wd++) {
        var len = size * (2 + rnd() * 5), pts = [], ph = rnd() * 6;
        for (var t = 0; t <= len; t += size * .3) {
          var yy = Math.sin(t / size * 4.1 + ph) * size * (.3 + rnd() * .35) - (rnd() < .1 ? size * .8 : 0), xx = at + t;
          pts.push([bx + xx * cs - yy * sn, by + xx * sn + yy * cs]);
        }
        draw(pts, w, al);
        at += len + size * 1.3;
      }
    }
    for (k = 0; k < 36; k++) {
      var sx = rnd() * N, sy = rnd() * N, sa = (rnd() - .5) * 1.4, sl = 20 + rnd() * 140, bend = (rnd() - .5) * 8;
      draw([[sx, sy], [sx + Math.cos(sa) * sl * .5, sy + Math.sin(sa) * sl * .5 + bend],
            [sx + Math.cos(sa) * sl, sy + Math.sin(sa) * sl]], .35 + rnd() * .5, .2 + rnd() * .35);
    }
    var ink = cx.getImageData(0, 0, N, N).data;
    for (i = 0; i < N * N; i++) h[i] -= ink[i * 4 + 3] / 255 * .07;
    var lo = Infinity, hi = -Infinity;
    for (i = 0; i < N * N; i++) { if (h[i] < lo) lo = h[i]; if (h[i] > hi) hi = h[i]; }
    // the map: slope left-right (red), slope up-down (green), height (blue)
    var out = new Uint8Array(N * N * 4), K = 4.2 / (hi - lo);
    for (y = 0; y < N; y++) {
      for (x = 0; x < N; x++) {
        var o = y * N + x;
        var nx = (h[y * N + (x - 1 + N) % N] - h[y * N + (x + 1) % N]) * K;
        var ny = (h[((y - 1 + N) % N) * N + x] - h[((y + 1) % N) * N + x]) * K;
        out[o * 4] = Math.round((Math.max(-1, Math.min(1, nx)) * .5 + .5) * 255);
        out[o * 4 + 1] = Math.round((Math.max(-1, Math.min(1, ny)) * .5 + .5) * 255);
        out[o * 4 + 2] = Math.round((h[o] - lo) / (hi - lo) * 255);
        out[o * 4 + 3] = 255;
      }
    }
    return out;
  }

  var VS = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
  var FS = [
    "#ifdef GL_FRAGMENT_PRECISION_HIGH", "precision highp float;", "#else", "precision mediump float;", "#endif",
    "uniform vec2 uSize;uniform float uScale;uniform vec2 uOff;uniform vec3 uSun;uniform sampler2D uMap;uniform float uSeed;",
    "float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}",
    "float vn(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.-2.*f);",
    " return mix(mix(hash(i),hash(i+vec2(1.,0.)),u.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),u.x),u.y);}",
    "void main(){",
    // this pixel in CSS pixels on the canvas (top down), and on the wall
    " vec2 px=vec2(gl_FragCoord.x,uSize.y*uScale-gl_FragCoord.y)/uScale;vec2 w=px+uOff;",
    " vec4 a=texture2D(uMap,w/430.);",
    " vec4 b=texture2D(uMap,mat2(.8,-.6,.6,.8)*w/1170.+vec2(.31,.67));",
    " vec2 sl=(a.rg*2.-1.)*.7+(b.rg*2.-1.)*.4;",
    // broad, gentle waves in the plaster (the wall was smoothed by hand, not a machine)
    " float e=vn(w/240.),ex=vn((w+vec2(3.,0.))/240.),ey=vn((w+vec2(0.,3.))/240.);",
    " sl-=vec2(ex-e,ey-e)*26.;vec3 n=normalize(vec3(sl,1.));",
    " float h=a.b*.6+b.b*.4;",
    // the glaze: big warm patches, darker stains, run-down streaks, worn high spots
    " float big=vn(w/640.)*.55+vn(w/230.+4.7)*.3+vn(w/70.+9.1)*.15;",
    " float stain=smoothstep(.58,.92,vn(w/380.+17.3));",
    " float streak=vn(vec2(w.x/80.,w.y/900.)+3.1);",
    " vec3 g=mix(vec3(.46,.235,.10),vec3(.70,.41,.19),big);",
    " g=mix(g,vec3(.29,.14,.06),stain*.5);",
    " g*=.86+streak*.16+(h-.5)*.34;",
    // the sun, a little above the wall
    " vec3 L=vec3(uSun.xy,230.)-vec3(px,0.);float dist=length(L.xy);vec3 l=normalize(L);",
    " float R=min(420.,max(uSize.x,uSize.y)*.4);float att=1./(1.+dist*dist/(R*R));",   // a smaller sun on a phone
    " float dif=max(dot(n,l),0.);",
    " float pol=smoothstep(.35,.8,vn(w/300.+23.));",
    " float spe=pow(max(dot(n,normalize(l+vec3(0.,0.,1.))),0.),70.)*(.2+pol*.7);",
    // the shade under the rock: soft light from above, so the wall reads everywhere
    " vec3 c=g*(.5+.16*max(dot(n,normalize(vec3(-.25,-.8,1.3))),0.))*vec3(.96,.97,1.02);",
    " c+=g*vec3(1.18,1.,.82)*dif*att*.98*uSun.z;",
    " c+=vec3(1.,.85,.6)*spe*att*1.05*uSun.z;",
    " c+=vec3(.55,.3,.1)*.1*att*uSun.z;",
    " vec2 q=px/uSize-.5;c*=1.-dot(q,q)*.32;",
    // highlights roll off softly, so carved words in the sun stay readable
    " c=1.-exp(-c*1.3);",
    " c+=(hash(gl_FragCoord.xy+uSeed)-.5)/180.;",
    " gl_FragColor=vec4(c,1.);}"
  ].join("\n");

  var glReady = false;
  if (gl) {
    try {
      var sh = function (type, src) {
        var s = gl.createShader(type);
        gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      var prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      gl.useProgram(prog);
      var buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      var loc = gl.getAttribLocation(prog, "p");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      ["uSize", "uScale", "uOff", "uSun", "uMap", "uSeed"].forEach(function (k) { uni[k] = gl.getUniformLocation(prog, k); });
      var N = 512, tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, plasterMap(N));
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.uniform1i(uni.uMap, 0);
      glReady = true;
      cv.addEventListener("webglcontextlost", function (e) { e.preventDefault(); glReady = false; kg.classList.add("kg-nogl"); });
    } catch (err) {
      if (window.console) console.warn("Kurutu gee: the wall falls back to its plain look.", err);
      glReady = false;
    }
  }
  kg.classList.add(glReady ? "kg-gl-on" : "kg-nogl");

  var cw = 0, ch = 0;
  var fit = function () {
    vw = window.innerWidth; vh = window.innerHeight;
    // the plaster doesn't need every pixel of a sharp screen: a little under it keeps phones cool
    scale = Math.min(window.devicePixelRatio || 1, coarse ? 1 : 1.25);
    cw = sky.clientWidth; ch = sky.clientHeight;
    if (glReady) {
      cv.width = Math.max(1, Math.round(cw * scale)); cv.height = Math.max(1, Math.round(ch * scale));
      gl.viewport(0, 0, cv.width, cv.height);
    }
  };
  fit();

  // ---- 2. the carved words. Only the ones on screen (and a little around it) are lit each frame.
  var lit = new Set();
  var watch = "IntersectionObserver" in window ? new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) lit.add(e.target); else lit.delete(e.target); });
    ask();
  }, { rootMargin: "120px 0px" }) : null;
  var cuts = function (box) {
    Array.prototype.forEach.call(box.querySelectorAll(".kg-cut"), function (el) {
      if (el.kgSeen) return;
      el.kgSeen = true;
      if (watch) watch.observe(el); else lit.add(el);
    });
  };
  cuts(kg);
  var lightWords = function () {
    var list = [], boxes = [];
    lit.forEach(function (el) { list.push(el); boxes.push(el.getBoundingClientRect()); });   // read everything first,
    for (var i = 0; i < list.length; i++) {                                                   // then write
      var r = boxes[i], el = list[i];
      if (!r.width) continue;
      var mx = r.left + r.width / 2, my = r.top + r.height / 2, dx = sun.x - mx, dy = sun.y - my, len = Math.hypot(dx, dy) || 1;
      var nx = Math.max(r.left, Math.min(sun.x, r.right)), ny = Math.max(r.top, Math.min(sun.y, r.bottom));
      var near = Math.hypot(sun.x - nx, sun.y - ny);
      var g = sun.s / (1 + near * near / 90000);
      var k = Math.min(1, len / 160);   // right under the sun the lips flatten out
      var lx = (dx / len * k).toFixed(2), ly = (dy / len * k + (1 - k) * -.35).toFixed(2), gg = g.toFixed(2);
      if (el.kgL !== lx + ly + gg) {
        el.kgL = lx + ly + gg;
        el.style.setProperty("--lx", lx);
        el.style.setProperty("--ly", ly);
        el.style.setProperty("--g", gg);
      }
    }
  };

  // ---- the frame: the sun moves, the wall and the words are lit
  var raf = 0, last = now(), onScreen = true, penIn = null;
  var ask = function () { if (!raf) raf = requestAnimationFrame(frame); };
  function frame() {
    raf = 0;
    var t = now(), dt = Math.min(64, t - last), more = false;
    last = t;
    if (d.hidden) return;
    var drifting = idleAim(t);
    var k = 1 - Math.exp(-dt / (drifting ? 420 : 110));
    sun.x += (aim.x - sun.x) * k; sun.y += (aim.y - sun.y) * k;
    if (Math.abs(aim.x - sun.x) + Math.abs(aim.y - sun.y) > .4) more = true;
    // the sun comes out slowly when the page opens
    var rise = calm ? 1 : Math.min(1, (t - born) / 1600);
    var s = rise * rise * (3 - 2 * rise);
    if (Math.abs(s - sun.s) > .001) { sun.s = s; more = true; }
    if (drifting && !calm) more = true;
    if (onScreen) {
      var sr = sky.getBoundingClientRect(), kr = kg.getBoundingClientRect();
      if (glReady) {
        gl.uniform2f(uni.uSize, cw, ch);
        gl.uniform1f(uni.uScale, scale);
        gl.uniform2f(uni.uOff, 0, sr.top - kr.top);
        gl.uniform3f(uni.uSun, sun.x - sr.left, sun.y - sr.top, sun.s);
        gl.uniform1f(uni.uSeed, (t % 1000) / 10);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      } else {
        sky.style.setProperty("--sx", (sun.x - sr.left).toFixed(0) + "px");
        sky.style.setProperty("--sy", (sun.y - sr.top).toFixed(0) + "px");
        sky.style.setProperty("--ss", sun.s.toFixed(2));
      }
    }
    var penOpen = penIn && !penIn.parentNode.hidden;
    lightWords();
    if (more && (onScreen || penOpen)) ask();   // off screen the sun rests (scrolling back wakes it)
  }
  if (watch) {
    new IntersectionObserver(function (es) { onScreen = es[0].isIntersecting; ask(); }).observe(kg);
  }
  window.addEventListener("scroll", ask, { passive: true });
  window.addEventListener("resize", function () { fit(); ask(); });
  d.addEventListener("visibilitychange", function () { last = now(); ask(); });
  ask();

  // ---- 3. a line scratches itself in, word by word, the first time it comes on screen. Its words are split for
  // the scratching only; the line goes back to plain text afterwards (the language menu translates whole sentences).
  var splitWords = function (el) {
    var n = 0, walk = function (node) {
      Array.prototype.slice.call(node.childNodes).forEach(function (c) {
        if (c.nodeType === 3) {
          var frag = d.createDocumentFragment();
          c.nodeValue.split(/(\s+)/).forEach(function (part) {
            if (!part) return;
            if (/^\s+$/.test(part)) { frag.appendChild(d.createTextNode(part)); return; }
            var s = d.createElement("span");
            s.className = "kg-w"; s.style.setProperty("--i", n++); s.textContent = part;
            frag.appendChild(s);
          });
          c.parentNode.replaceChild(frag, c);
        } else if (c.nodeType === 1 && c.tagName !== "BR") {
          walk(c);
        }
      });
    };
    walk(el);
    return n;
  };
  var scratchIn = function (li) {
    var v = li.querySelector(".kg-verse");
    if (!v) { li.classList.remove("kg-wait"); return; }
    var keep = v.innerHTML, n = splitWords(v), step = Math.max(38, Math.min(90, 1500 / Math.max(1, n)));
    li.style.setProperty("--step", step + "ms");
    li.style.setProperty("--n", n);
    li.classList.add("kg-scr");
    li.classList.remove("kg-wait");
    setTimeout(function () { v.innerHTML = keep; li.classList.remove("kg-scr"); }, n * step + 1300);
  };
  if (!calm && "IntersectionObserver" in window) {
    var seeLine = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        seeLine.unobserve(e.target);
        scratchIn(e.target);
      });
    }, { threshold: .35 });
    Array.prototype.forEach.call(kg.querySelectorAll(".kg-line, .kg-yr, .kg-first"), function (el) {
      if (el.getBoundingClientRect().top < vh * .9) return;   // already on screen when the page opened
      el.classList.add("kg-wait");
      seeLine.observe(el);
    });
  }

  // ---- 4. the writing cover
  var pen = d.getElementById("kg-pen");
  if (!pen) return;
  d.body.appendChild(pen);   // out of the wall's own layer, so it covers the header and the chat button too
  penIn = pen.querySelector(".kg-pen-in");
  var ta = pen.querySelector(".kg-ta"), carve = pen.querySelector(".kg-carve"), slab = pen.querySelector(".kg-slab");
  var sig = pen.querySelectorAll(".kg-pen-sign span"), left = pen.querySelector(".kg-left b");
  var msg = pen.querySelector(".kg-pen-msg"), go = pen.querySelector(".kg-go");
  var f = function (n) { return pen.querySelector('[name="' + n + '"]'); };
  var fName = f("name"), fFrom = f("from"), fTour = f("tour"), fWhen = f("when");
  var opener = null, busy = false, PEN = "kurutu-pen";
  var MON = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" "), today = new Date();
  for (var m = 0; m < 18; m++) {   // this month and the 17 before it
    var dm = new Date(today.getFullYear(), today.getMonth() - m, 1);
    fWhen.add(new Option(MON[dm.getMonth()] + " " + dm.getFullYear()));
  }
  cuts(pen);
  var say = function (t) { msg.textContent = t || ""; };
  var tourName = function () { var o = fTour.options[fTour.selectedIndex]; return o && o.value ? o.textContent : ""; };
  var signLine = function () {
    sig[0].textContent = [fName.value.trim() || "Your name", fFrom.value.trim()].filter(Boolean).join(" · ");
    sig[1].textContent = [tourName(), fWhen.value].filter(Boolean).join(" · ");
  };
  var grow = function () { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; };
  ta.addEventListener("input", function () { left.textContent = 240 - ta.value.length; grow(); say(""); });
  [fName, fFrom, fTour, fWhen].forEach(function (el) { el.addEventListener("input", signLine); el.addEventListener("change", signLine); });
  Array.prototype.forEach.call(pen.querySelectorAll(".kg-asks button"), function (b) {
    b.addEventListener("click", function () { ta.placeholder = b.textContent; ta.focus(); });
  });

  var shut = function (fast) {
    if (busy && !fast) return false;   // Back while the letters are being carved: it waits
    pen.classList.remove("on", "kg-away", "kg-carving", "kg-done");
    root.classList.remove("kg-lock");
    setTimeout(function () { if (!pen.classList.contains("on")) pen.hidden = true; }, fast ? 0 : 450);
    if (opener && opener.focus) try { opener.focus({ preventScroll: true }); } catch (e) { /* fine */ }
  };
  var openPen = function (from) {
    if (!pen.hidden && pen.classList.contains("on")) return;
    opener = from || null;
    pen.hidden = false;
    pen.classList.remove("kg-away", "kg-carving", "kg-done");
    ta.style.visibility = ""; carve.textContent = "";
    signLine(); say(""); grow();
    root.classList.add("kg-lock");
    requestAnimationFrame(function () { requestAnimationFrame(function () { pen.classList.add("on"); }); });
    setTimeout(function () { try { ta.focus({ preventScroll: true }); } catch (e) { ta.focus(); } }, 380);
    if (window.SBPath) window.SBPath.open(PEN, shut);
    ask();
  };
  var closePen = function () {
    if (busy) return;
    shut();
    if (window.SBPath) window.SBPath.close(PEN);
  };
  Array.prototype.forEach.call(d.querySelectorAll(".kg-open-pen"), function (b) {
    b.addEventListener("click", function () { openPen(b); });
  });
  pen.querySelector(".kg-x").addEventListener("click", closePen);
  pen.querySelector(".kg-pen-veil").addEventListener("click", closePen);
  pen.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { closePen(); return; }
    if (e.key !== "Tab") return;   // Tab stays inside the cover
    var all = Array.prototype.filter.call(pen.querySelectorAll("button, input, select, textarea, a[href]"),
                                          function (el) { return !el.disabled && el.offsetParent !== null; });
    if (!all.length) return;
    if (e.shiftKey && d.activeElement === all[0]) { e.preventDefault(); all[all.length - 1].focus(); }
    else if (!e.shiftKey && d.activeElement === all[all.length - 1]) { e.preventDefault(); all[0].focus(); }
  });

  // plaster dust while a letter is carved
  var dust = pen.querySelector(".kg-dust"), dx2 = dust.getContext("2d"), bits = [], dustRaf = 0, dLast = 0;
  var dustFit = function () {
    var r = Math.min(window.devicePixelRatio || 1, 2);
    dust.width = window.innerWidth * r; dust.height = window.innerHeight * r;
    dx2.setTransform(r, 0, 0, r, 0, 0);
  };
  var puff = function (x, y, n) {
    for (var i = 0; i < n; i++) {
      var a = -Math.PI / 2 + (Math.random() - .5) * 2.6, v = .03 + Math.random() * .12;
      bits.push({ x: x + (Math.random() - .5) * 8, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
                  life: 0, max: 500 + Math.random() * 700, r: .6 + Math.random() * 1.5, pale: Math.random() < .7 });
    }
    if (!dustRaf) { dLast = now(); dustRaf = requestAnimationFrame(dustFrame); }
  };
  function dustFrame() {
    var t = now(), dt = Math.min(48, t - dLast);
    dLast = t;
    dx2.clearRect(0, 0, dust.width, dust.height);
    bits = bits.filter(function (b) { return (b.life += dt) < b.max; });
    bits.forEach(function (b) {
      b.vy += .00055 * dt; b.vx *= .995;
      b.x += b.vx * dt; b.y += b.vy * dt;
      dx2.globalAlpha = Math.max(0, 1 - b.life / b.max) * .85;
      dx2.fillStyle = b.pale ? "#d9c4a0" : "#a9784a";
      dx2.fillRect(b.x, b.y, b.r, b.r);
    });
    dustRaf = bits.length ? requestAnimationFrame(dustFrame) : 0;
  }

  // the guest's new line, made the way build.py makes a line on the wall
  var esc = function (s) { var e = d.createElement("i"); e.textContent = s; return e.innerHTML; };
  var newLine = function (text) {
    var li = d.createElement("li"), o = fTour.options[fTour.selectedIndex];
    var who = [fName.value.trim(), fFrom.value.trim()].filter(Boolean).map(esc).join(" · ");
    var trip = o && o.value ? '<a href="' + esc(o.getAttribute("data-url") || "#") + '">' + esc(o.textContent) + "</a>" : "";
    li.className = "kg-line kg-new kg-" + (text.length <= 48 ? "s" : text.length <= 110 ? "m" : "l");
    li.style.cssText = "--r:-.8deg;--dy:0px;--dx:0rem";
    li.innerHTML = '<blockquote class="kg-verse kg-cut">' + text.split("\n").map(esc).join("<br>") + "</blockquote>" +
      '<p class="kg-sign kg-cut"><span>' + who + "</span><span>" + [trip, esc(fWhen.value)].filter(Boolean).join(" · ") + "</span></p>" +
      '<p class="kg-mine">' + (sandbox ? "Sandbox: nothing was sent. Only you can see this line, on this computer."
                                       : "Only you can see this line until our team puts it up.") + "</p>";
    var wall = kg.querySelector(".kg-wall .wrap"), first = wall.querySelector(".kg-year"), list;
    var yr = fWhen.value.slice(-4);
    if (first && first.querySelector(".kg-yr").textContent.trim() === yr) {
      list = first.querySelector(".kg-lines");
    } else {
      var box = d.createElement("div");
      box.className = "kg-year";
      box.innerHTML = '<h2 class="kg-yr"><span class="kg-cut">' + esc(yr) + '</span></h2><ol class="kg-lines"></ol>';
      wall.insertBefore(box, wall.firstChild);
      var empty = wall.querySelector(".kg-empty");
      if (empty) empty.remove();
      list = box.querySelector(".kg-lines");
      cuts(box);
    }
    list.insertBefore(li, list.firstChild);
    cuts(li);
    return li;
  };

  go.addEventListener("click", function () {
    if (busy) return;
    var text = ta.value.replace(/[ \t]+\n/g, "\n").replace(/\n{2,}/g, "\n").trim();
    if (text.length < 4) { say("Write a few words first."); slab.classList.remove("kg-no"); void slab.offsetWidth; slab.classList.add("kg-no"); ta.focus(); return; }
    if (!fName.value.trim()) { say("And your first name, so people know who wrote it."); fName.focus(); return; }
    if (!sandbox && !(window.SB && window.SB.kurutu)) {
      // the live wall can't take lines until the team's side of it is built
      say("The wall can’t take new lines just yet. Please send yours to us on WhatsApp.");
      return;
    }
    if (sandbox && window.console) console.info("Sandbox: not sent", { line: text, name: fName.value, from: fFrom.value, tour: fTour.value, when: fWhen.value });
    busy = true;
    say("");
    signLine();
    // the letters, each its own piece, laid exactly over the box the guest wrote in
    carve.textContent = "";
    var chars = [];
    Array.prototype.forEach.call(text, function (c) {
      if (c === "\n") { carve.appendChild(d.createElement("br")); return; }
      var s = d.createElement("span");
      s.className = "kg-ch"; s.textContent = c;
      carve.appendChild(s);
      chars.push(s);
    });
    ta.value = text; grow();
    pen.classList.add("kg-carving");
    ta.style.visibility = "hidden";
    dustFit();
    var per = Math.max(22, Math.min(60, 2600 / Math.max(1, chars.length))), start = now(), shown = 0;
    var finish = function () {
      pen.classList.add("kg-done");
      say("There. Your line is on the wall.");
      setTimeout(function () {
        var li = newLine(text);
        pen.classList.add("kg-away");   // the view pulls back to the wall
        setTimeout(function () {
          busy = false;
          shut(true);
          if (window.SBPath) window.SBPath.close(PEN);
          ta.value = ""; left.textContent = 240; ta.style.visibility = ""; carve.textContent = "";
          setTimeout(function () {
            li.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "center" });
            li.classList.add("kg-glow");
          }, 90);
        }, calm ? 10 : 650);
      }, calm ? 600 : 1300);
    };
    if (calm) { chars.forEach(function (s) { s.classList.add("on"); }); finish(); return; }
    var tick = function () {
      var want = Math.min(chars.length, Math.floor((now() - start) / per) + 1);
      for (; shown < want; shown++) {
        var s = chars[shown];
        s.classList.add("on");
        if (/\S/.test(s.textContent)) {
          var r = s.getBoundingClientRect();
          puff(r.left + r.width * .5, r.top + r.height * .75, 3 + Math.floor(Math.random() * 4));
          aim.x += (r.left - aim.x) * .08;   // the light follows the chisel a little
        }
      }
      if (shown < chars.length) requestAnimationFrame(tick);
      else setTimeout(finish, 350);
    };
    requestAnimationFrame(tick);
  });

  // /kurutu-gee/#write (the link guests get) opens the cover straight away
  var fromLink = function () { if (location.hash === "#write" || /[?&]write\b/.test(location.search)) openPen(null); };
  if (d.readyState === "loading") d.addEventListener("DOMContentLoaded", function () { setTimeout(fromLink, 600); });
  else setTimeout(fromLink, 600);
})();
