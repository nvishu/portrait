/* ==================================================================
   LIVING ASCII PORTRAIT
   1. Put your photos in the /data folder.
   2. List them in IMAGES below.
   3. Open the page through a local server (e.g. VS Code "Live
      Server"). Double-clicking index.html will NOT work, because
      browsers block reading image pixels from file://.
   ================================================================== */
const IMAGES = [
  "data/1.png",
  "data/2.png",
  "data/3.png",
  "data/4.png",
  "data/5.png"
];

/* ---- TIMING (milliseconds, 1000 = 1 second) ----
   One photo = BREAK_TIME + FORM_TIME + HOLD_TIME                 */
const BREAK_TIME = 1400;   // picture dissolves into drifting dots
const FORM_TIME  = 2800;   // dots sweep together into the next picture
const HOLD_TIME  = 5000;   // finished picture stays perfectly clear

/* ---- LOOK ---- */
const MAX_CELLS = window.innerWidth < 700 ? 11000 : 20000;  // detail: higher = finer but heavier
const RAMP      = ".,:;+*#%@";                              // dim -> bright characters

/* ---- CURSOR / TOUCH REACTION ---- */
const CURSOR_RADIUS   = 0.17;  // reaction radius as a fraction of the screen's short side
const CURSOR_PUSH     = 11;    // how hard dots are pushed away
const CURSOR_SWIRL    = 2.6;   // sideways swirl around the cursor
const CURSOR_DRAG     = 0.24;  // dots get carried along by cursor speed
/* ================================================================== */

const $ = id => document.getElementById(id);
const cv = $("stage"), ctx = cv.getContext("2d");
const ui = $("ui"), ring = $("ring"), hint = $("hint"), msg = $("msg");
const btnColor = $("toggle"), btnColorLabel = $("toggleLabel");
const btnPause = $("pause"), btnFull = $("full");
const dotsEl = $("dots"), countEl = $("count");

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const GRAY = Array.from({ length: 256 }, (_, i) => `rgb(${i},${i},${i})`);
const easeInOut = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const smooth = t => t * t * (3 - 2 * t);

let W = 0, H = 0, dpr = 1, cell = 8, fontPx = 10;
let images = [], cur = 0, particles = [];
let phase = "idle";                  // "break" | "idle"
let clock = 0, breakStart = 0, formStart = 0;   // clock only runs while not paused
let paused = false;
let mix = 0, mixTarget = 0;          // 0 = black & white, 1 = original colors
let pcx = 0, pcy = 0, phd = 1;       // portrait centre + half diagonal
const mouse = { x: -9999, y: -9999, vx: 0, vy: 0 };

const radial = (x, y) => clamp(Math.hypot(x - pcx, y - pcy) / phd, 0, 1);

/* ---------- loading ---------- */
const loadImage = src => new Promise(res => {
  const im = new Image();
  im.onload = () => res(im); im.onerror = () => res(null); im.src = src;
});

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  cv.width = W * dpr; cv.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
const radius = () => clamp(Math.min(W, H) * CURSOR_RADIUS, 90, 200);

/* ---------- picture -> characters (the WHOLE picture is used) ---------- */
function buildTargets(img) {
  const availW = W * 0.96, availH = H - 100;           // leave room for the controls
  const s = Math.min(availW / img.naturalWidth, availH / img.naturalHeight);
  const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
  cell = Math.max(3.2, Math.sqrt((dw * dh) / MAX_CELLS));
  fontPx = cell * 1.25;
  const cols = Math.max(8, Math.round(dw / cell));
  const rows = Math.max(8, Math.round(dh / cell));
  const ox = (W - cols * cell) / 2;
  const oy = 36 + (availH - rows * cell) / 2;
  pcx = W / 2; pcy = oy + rows * cell / 2; phd = Math.hypot(cols * cell, rows * cell) / 2;

  const rr = radius();
  ring.style.width = ring.style.height = rr * 2 + "px";
  ring.style.margin = `${-rr}px 0 0 ${-rr}px`;

  // two-step downscale keeps fine detail instead of aliasing it away
  const mid = document.createElement("canvas");
  mid.width = cols * 3; mid.height = rows * 3;
  const mctx = mid.getContext("2d");
  mctx.imageSmoothingQuality = "high";
  mctx.drawImage(img, 0, 0, mid.width, mid.height);
  const off = document.createElement("canvas");
  off.width = cols; off.height = rows;
  const octx = off.getContext("2d", { willReadFrequently: true });
  octx.imageSmoothingQuality = "high";
  octx.drawImage(mid, 0, 0, cols, rows);
  const data = octx.getImageData(0, 0, cols, rows).data;

  const out = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = (y * cols + x) * 4, al = data[i + 3] / 255;
      const r = data[i] * al, g = data[i + 1] * al, b = data[i + 2] * al;
      const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      const v = Math.pow(clamp((lum - 0.02) * 1.04, 0, 1), 0.9);   // gentle: nothing is cut
      if (v < 0.035) continue;                                     // only true black stays empty
      const k = v / Math.max(lum, 0.03);
      out.push({
        x: ox + (x + 0.5) * cell, y: oy + (y + 0.5) * cell,
        ci: Math.min(RAMP.length - 1, Math.floor(v * RAMP.length)),
        gray: Math.round(v * 255),
        r: Math.min(255, Math.round(r * k)),
        g: Math.min(255, Math.round(g * k)),
        b: Math.min(255, Math.round(b * k))
      });
    }
  }
  return out;
}

/* ---------- particles: curved flight paths on a fixed timeline ---------- */
function setPath(p, ax, ay, zx, zy) {
  const mx = (ax + zx) / 2, my = (ay + zy) / 2, dx = zx - ax, dy = zy - ay;
  const bend = (Math.random() - 0.5) * 0.9;
  p.ax = ax; p.ay = ay; p.zx = zx; p.zy = zy;
  p.qx = mx - dy * bend; p.qy = my + dx * bend;
}

function applyTargets(targets) {
  for (let i = targets.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [targets[i], targets[j]] = [targets[j], targets[i]];
  }
  formStart = clock;
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    let p = particles[i];
    if (!p) {
      p = particles[i] = {
        bx: Math.random() * W, by: Math.random() * H,
        ox: 0, oy: 0, vx: 0, vy: 0, a: 0, hot: 0, ph: Math.random() * 6.28
      };
    }
    setPath(p, p.bx, p.by, t.x, t.y);
    p.dl = (radial(t.x, t.y) * 0.34 + Math.random() * 0.1) * FORM_TIME;   // builds outward from the centre
    p.du = 0.56 * FORM_TIME;
    p.ci = t.ci; p.ch = RAMP[t.ci];
    p.gray = t.gray; p.r = t.r; p.g = t.g; p.b = t.b;
    p.ta = 1; p.sm = -1;
  }
  for (let i = targets.length; i < particles.length; i++) {            // surplus fades out in place
    const p = particles[i];
    p.ta = 0; setPath(p, p.bx, p.by, p.bx, p.by); p.dl = 0; p.du = 1;
  }
}

function go() {
  try { applyTargets(buildTargets(images[cur])); }
  catch (e) { fail("Your browser blocked reading the image pixels. Open this page through a local server (for example VS Code Live Server) instead of double-clicking the file."); }
  phase = "idle";
}

function showImage(index, explode) {
  cur = (index + images.length) % images.length;
  updateDots();
  if (!explode) { go(); return; }
  phase = "break"; breakStart = clock;
  for (const p of particles) {
    const ang = Math.random() * Math.PI * 2, dist = 70 + Math.random() * 230;
    setPath(p, p.bx, p.by, p.bx + Math.cos(ang) * dist, p.by + Math.sin(ang) * dist - 50);
    p.dl = (radial(p.bx, p.by) * 0.3 + Math.random() * 0.14) * BREAK_TIME;   // dissolves outward from the centre
    p.du = 0.56 * BREAK_TIME;
  }
}

/* ---------- frame loop ---------- */
function frame(t) {
  const step = Math.min(100, t - (frame.last || t));
  const dt = Math.min(2, step / 16.67);
  frame.last = t;
  if (!paused) clock += step;

  if (phase === "break" && clock - breakStart >= BREAK_TIME) {
    for (const p of particles) { p.bx = p.zx; p.by = p.zy; }
    go();
  } else if (phase === "idle" && images.length > 1 && !paused && clock - formStart >= FORM_TIME + HOLD_TIME) {
    showImage(cur + 1, true);
  }

  const prevMix = mix;
  mix += (mixTarget - mix) * Math.min(1, 0.07 * dt);
  if (Math.abs(mixTarget - mix) < 0.003) mix = mixTarget;
  const mixing = mix !== prevMix;

  mouse.vx *= 0.85; mouse.vy *= 0.85;                 // cursor speed fades when you stop

  const R = radius(), R2 = R * R;
  const breaking = phase === "break";
  const t0 = breaking ? breakStart : formStart;
  const breathe = cell * 0.16;

  ctx.clearRect(0, 0, W, H);
  ctx.font = `${fontPx}px ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";

  let lastAlpha = 1, lastStyle = "";
  ctx.globalAlpha = 1;
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];

    const pr = clamp((clock - t0 - p.dl) / p.du, 0, 1), e = easeInOut(pr), u = 1 - e;
    p.bx = u * u * p.ax + 2 * u * e * p.qx + e * e * p.zx;
    p.by = u * u * p.ay + 2 * u * e * p.qy + e * e * p.zy;
    const tl = breaking ? 1 - 0.88 * smooth(pr) : 0.12 + 0.88 * smooth(pr);

    /* --- cursor reaction: dots are pushed, swirled and carried, and they change --- */
    let target = 0;
    const dx = p.bx + p.ox - mouse.x, dy = p.by + p.oy - mouse.y, d2 = dx * dx + dy * dy;
    if (d2 < R2 && d2 > 0.01) {
      const d = Math.sqrt(d2), f = 1 - d / R, nx = dx / d, ny = dy / d;
      p.vx += (nx * CURSOR_PUSH * f * f - ny * CURSOR_SWIRL * f + mouse.vx * CURSOR_DRAG * f) * dt;
      p.vy += (ny * CURSOR_PUSH * f * f + nx * CURSOR_SWIRL * f + mouse.vy * CURSOR_DRAG * f) * dt;
      target = Math.min(1, f * 1.7);
    }
    p.vx += -p.ox * 0.045 * dt; p.vy += -p.oy * 0.045 * dt;     // soft spring home
    p.vx *= 0.9; p.vy *= 0.9;
    p.ox += p.vx * dt; p.oy += p.vy * dt;
    p.hot += (target - p.hot) * Math.min(1, 0.22 * dt);

    p.a += (p.ta - p.a) * Math.min(1, 0.06 * dt);
    if (p.ta === 0 && p.a < 0.02) continue;

    let style;
    if (p.hot > 0.05) {
      // dots near the cursor flicker through characters and glow brighter
      if (Math.random() < 0.45) p.ch = RAMP[(Math.random() * RAMP.length) | 0];
      p.wasHot = true;
      const bst = p.hot * 0.8, m = mix;
      const rr = p.gray + (p.r - p.gray) * m, gg = p.gray + (p.g - p.gray) * m, bb = p.gray + (p.b - p.gray) * m;
      style = `rgb(${(rr + (255 - rr) * bst) | 0},${(gg + (255 - gg) * bst) | 0},${(bb + (255 - bb) * bst) | 0})`;
    } else {
      if (p.wasHot) { p.ch = RAMP[p.ci]; p.wasHot = false; }
      else if (Math.random() < 0.003) p.ch = RAMP[clamp(p.ci + (Math.random() < 0.5 ? -1 : 1), 0, RAMP.length - 1)];   // living shimmer
      if (p.sm !== mix || mixing) {
        p.sm = mix;
        p.style = mix === 0 ? GRAY[p.gray]
          : `rgb(${(p.gray + (p.r - p.gray) * mix) | 0},${(p.gray + (p.g - p.gray) * mix) | 0},${(p.gray + (p.b - p.gray) * mix) | 0})`;
      }
      style = p.style;
    }

    const al = Math.round(clamp(p.a * (tl + p.hot * 0.5), 0, 1) * 20) / 20;
    if (al <= 0) continue;
    if (al !== lastAlpha) { ctx.globalAlpha = al; lastAlpha = al; }
    if (style !== lastStyle) { ctx.fillStyle = style; lastStyle = style; }
    const sx = Math.sin(t * 0.0013 + p.ph) * breathe, sy = Math.cos(t * 0.0011 + p.ph) * breathe;   // gentle breathing
    ctx.fillText(p.ch, p.bx + p.ox + sx, p.by + p.oy + sy);
  }
  ctx.globalAlpha = 1;
  if (!breaking && clock - formStart >= FORM_TIME && particles.length && particles[particles.length - 1].ta === 0) {
    particles = particles.filter(p => p.ta !== 0 || p.a >= 0.02);
  }
  requestAnimationFrame(frame);
}

/* ---------- controls ---------- */
function buildDots() {
  dotsEl.innerHTML = "";
  images.forEach((_, i) => {
    const b = document.createElement("button");
    b.className = "dot"; b.type = "button"; b.setAttribute("aria-label", `Portrait ${i + 1}`);
    b.addEventListener("click", () => { if (i !== cur) showImage(i, true); });
    dotsEl.appendChild(b);
  });
}
function updateDots() {
  const pad = n => String(n).padStart(2, "0");
  countEl.textContent = `${pad(cur + 1)} / ${pad(images.length)}`;
  [...dotsEl.children].forEach((d, i) => {
    d.classList.remove("on", "done"); void d.offsetWidth;
    d.style.setProperty("--dur", (BREAK_TIME + FORM_TIME + HOLD_TIME) + "ms");
    if (i === cur) d.classList.add("on"); else if (i < cur) d.classList.add("done");
  });
}
function toggleColor() {
  mixTarget = mixTarget === 0 ? 1 : 0;
  btnColor.setAttribute("aria-pressed", mixTarget === 1);
  btnColorLabel.textContent = mixTarget === 1 ? "Black & white" : "Original colors";
}
function togglePause() {
  paused = !paused;
  btnPause.classList.toggle("is-paused", paused);
  btnPause.setAttribute("aria-label", paused ? "Play slideshow" : "Pause slideshow");
  dotsEl.classList.toggle("paused", paused);
}
function toggleFull() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
}
function fail(text) { msg.textContent = text; msg.hidden = false; }

btnColor.addEventListener("click", toggleColor);
btnPause.addEventListener("click", togglePause);
btnFull.addEventListener("click", toggleFull);

/* controls fade away when idle, return on movement */
let idleT;
function wake() {
  ui.classList.remove("idle"); clearTimeout(idleT);
  idleT = setTimeout(function hide() {
    if (ui.querySelector(":hover")) idleT = setTimeout(hide, 1500);
    else ui.classList.add("idle");
  }, 2800);
}

/* ---------- pointer / touch ---------- */
let lastPX = null, lastPY = null;
function setPointer(e) {
  if (lastPX !== null) {
    mouse.vx = mouse.vx * 0.5 + (e.clientX - lastPX) * 0.5;
    mouse.vy = mouse.vy * 0.5 + (e.clientY - lastPY) * 0.5;
  }
  lastPX = e.clientX; lastPY = e.clientY;
  mouse.x = e.clientX; mouse.y = e.clientY;
  ring.style.transform = `translate(${mouse.x}px,${mouse.y}px)`;
  ring.classList.add("on"); hint.classList.remove("show"); wake();
}
function leavePointer() {
  mouse.x = mouse.y = -9999; lastPX = lastPY = null; ring.classList.remove("on");
}
cv.addEventListener("pointermove", setPointer);
cv.addEventListener("pointerdown", e => { setPointer(e); ring.classList.add("press"); });
cv.addEventListener("pointerleave", leavePointer);
window.addEventListener("pointerup", e => { ring.classList.remove("press"); if (e.pointerType !== "mouse") leavePointer(); });
window.addEventListener("pointercancel", leavePointer);
window.addEventListener("pointermove", wake);

window.addEventListener("keydown", e => {
  wake();
  const k = e.key;
  if (k === "f" || k === "F") toggleFull();
  else if (k === "c" || k === "C") toggleColor();
  else if (k === " " && images.length > 1) { e.preventDefault(); togglePause(); }
  else if (k === "ArrowRight" && images.length > 1) showImage(cur + 1, true);
  else if (k === "ArrowLeft" && images.length > 1) showImage(cur - 1, true);
});

let rt;
window.addEventListener("resize", () => {
  clearTimeout(rt);
  rt = setTimeout(() => {
    resize();
    if (images[cur] && phase === "idle") { try { applyTargets(buildTargets(images[cur])); } catch (e) {} }
  }, 150);
});

/* ---------- start ---------- */
(async function init() {
  resize();
  if (!document.fullscreenEnabled) btnFull.hidden = true;
  images = (await Promise.all(IMAGES.map(loadImage))).filter(Boolean);
  if (!images.length) {
    ui.hidden = true;
    fail("No images found. Add your photos to the data folder and list their file names at the top of script.js.");
    return;
  }
  if (images.length < 2) { btnPause.hidden = true; dotsEl.hidden = true; }
  buildDots();
  wake();
  showImage(0, false);
  requestAnimationFrame(frame);
  setTimeout(() => hint.classList.add("show"), 1800);
  setTimeout(() => hint.classList.remove("show"), 8000);
})();
