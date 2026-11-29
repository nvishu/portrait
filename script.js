/* ============================================================
   LIVING ASCII PORTRAIT
   1. Put your photos in the /data folder.
   2. List them below. Every HOLD_TIME the characters break
      apart and reform into the next photo.
   NOTE: open the page through a local server (e.g. VS Code
   "Live Server"), not by double-clicking the file; browsers
   block reading image pixels from file://.
   ============================================================ */
const IMAGES = [
  "data/1.png",
  "data/2.png",
  "data/3.png",
  "data/4.png",
  "data/5.png"
];
/* ---- TIMING (all in milliseconds, 1000 = 1 second) ----
   One photo = BREAK_TIME + FORM_TIME + HOLD_TIME.
   BREAK_TIME : the picture dissolves into drifting dots
   FORM_TIME  : the dots sweep back together into the next picture
   HOLD_TIME  : the finished picture stays perfectly clear (5s)
   Default: 1.4s + 2.8s + 5s = 9.2s per photo.            */
const BREAK_TIME = 1400;
const FORM_TIME  = 2800;
const HOLD_TIME  = 5000;
const MAX_CELLS  = window.innerWidth < 700 ? 11000 : 20000;   // detail: higher = finer but heavier
const RAMP       = ".,:;-~+=xX*#%@";   // dim -> bright characters
/* ============================================================ */

const cv = document.getElementById("stage");
const ctx = cv.getContext("2d");
const btn = document.getElementById("toggle");
const btnLabel = document.getElementById("toggleLabel");
const dotsEl = document.getElementById("dots");
const msg = document.getElementById("msg");
const ring = document.getElementById("ring");
const ui = document.querySelector(".ui");

const GRAY = Array.from({ length: 256 }, (_, i) => `rgb(${i},${i},${i})`);
const mouse = { x: -9999, y: -9999 };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

let W = 0, H = 0, dpr = 1, cell = 8, fontPx = 10;
let images = [];
let cur = 0;
let particles = [];
let phase = "idle";            // "break" | "idle"
let breakStart = 0, formStart = 0, now = performance.now();
let mix = 0, mixTarget = 0;    // 0 = black & white, 1 = original colors

/* ---------- loading ---------- */
function loadImage(src) {
  return new Promise(res => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = src;
  });
}

/* ---------- sizing ---------- */
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  cv.width = W * dpr; cv.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

/* ---------- image -> character targets (the WHOLE picture is used) ---------- */
let pcx = 0, pcy = 0, phd = 1;      // portrait centre + half diagonal, used for the wave timing
function buildTargets(img) {
  const availW = W * 0.96, availH = H - 100;          // keep a little room for the controls
  const s = Math.min(availW / img.naturalWidth, availH / img.naturalHeight);
  const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
  cell = Math.max(3.2, Math.sqrt((dw * dh) / MAX_CELLS));
  fontPx = cell * 1.3;
  const cols = Math.max(8, Math.round(dw / cell));
  const rows = Math.max(8, Math.round(dh / cell));
  const ox = (W - cols * cell) / 2;
  const oy = 36 + (availH - rows * cell) / 2;
  pcx = W / 2; pcy = oy + rows * cell / 2; phd = Math.hypot(cols * cell, rows * cell) / 2;
  const rr = Math.max(90, cell * 15);
  ring.style.width = ring.style.height = rr * 2 + "px";
  ring.style.margin = `${-rr}px 0 0 ${-rr}px`;

  // two-step downscale keeps fine detail instead of aliasing it away
  const mid = document.createElement("canvas");
  mid.width = cols * 3; mid.height = rows * 3;
  const mctx = mid.getContext("2d");
  mctx.imageSmoothingEnabled = true; mctx.imageSmoothingQuality = "high";
  mctx.drawImage(img, 0, 0, mid.width, mid.height);
  const off = document.createElement("canvas");
  off.width = cols; off.height = rows;
  const octx = off.getContext("2d", { willReadFrequently: true });
  octx.imageSmoothingEnabled = true; octx.imageSmoothingQuality = "high";
  octx.drawImage(mid, 0, 0, cols, rows);
  const data = octx.getImageData(0, 0, cols, rows).data;

  const out = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = (y * cols + x) * 4, al = data[i + 3] / 255;
      const r = data[i] * al, g = data[i + 1] * al, b = data[i + 2] * al;
      const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      const v = Math.pow(clamp((lum - 0.02) * 1.04, 0, 1), 0.9);   // gentle: no highlights or shadows are cut
      if (v < 0.035) continue;                                     // only true black is left empty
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
const easeInOut = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const smooth = t => t * t * (3 - 2 * t);
const radial = (x, y) => clamp(Math.hypot(x - pcx, y - pcy) / phd, 0, 1);

// give a particle a curved path a -> z (control point q sits off to the side)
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
  formStart = now;
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    let p = particles[i];
    if (!p) {
      p = particles[i] = { bx: Math.random() * W, by: Math.random() * H, ox: 0, oy: 0, vx: 0, vy: 0, a: 0, ph: Math.random() * 6.28 };
    }
    setPath(p, p.bx, p.by, t.x, t.y);
    // the picture builds outward from its centre, with a little randomness
    p.dl = (radial(t.x, t.y) * 0.34 + Math.random() * 0.1) * FORM_TIME;
    p.du = 0.56 * FORM_TIME;
    p.ci = t.ci; p.ch = RAMP[t.ci];
    p.gray = t.gray; p.r = t.r; p.g = t.g; p.b = t.b;
    p.ta = 1; p.sm = -1;
  }
  for (let i = targets.length; i < particles.length; i++) {      // surplus fades out in place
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
  cur = index;
  updateDots();
  if (!explode) { go(); return; }
  phase = "break"; breakStart = now;
  for (const p of particles) {
    // dots lift off and drift away in a soft, swirling cloud
    const ang = Math.random() * Math.PI * 2, dist = 70 + Math.random() * 230;
    setPath(p, p.bx, p.by, p.bx + Math.cos(ang) * dist, p.by + Math.sin(ang) * dist - 50);
    p.dl = (radial(p.bx, p.by) * 0.3 + Math.random() * 0.14) * BREAK_TIME;   // dissolves outward from the centre
    p.du = 0.56 * BREAK_TIME;
  }
}

/* ---------- frame loop ---------- */
function frame(t) {
  const dt = Math.min(2, (t - (frame.last || t)) / 16.67); frame.last = t; now = t;

  if (phase === "break" && t - breakStart >= BREAK_TIME) {
    for (const p of particles) { p.bx = p.zx; p.by = p.zy; }
    go();
  } else if (phase === "idle" && images.length > 1 && t - formStart >= FORM_TIME + HOLD_TIME) {
    showImage((cur + 1) % images.length, true);
  }

  const prevMix = mix;
  mix += (mixTarget - mix) * Math.min(1, 0.07 * dt);
  if (Math.abs(mixTarget - mix) < 0.003) mix = mixTarget;
  const mixing = mix !== prevMix;

  const R = Math.max(90, cell * 15), R2 = R * R;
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

    const pr = clamp((t - t0 - p.dl) / p.du, 0, 1), e = easeInOut(pr), u = 1 - e;
    p.bx = u * u * p.ax + 2 * u * e * p.qx + e * e * p.zx;
    p.by = u * u * p.ay + 2 * u * e * p.qy + e * e * p.zy;
    const tl = breaking ? 1 - 0.88 * smooth(pr) : 0.12 + 0.88 * smooth(pr);   // fade while travelling

    // cursor / finger scatter, springs back by itself
    const px = p.bx + p.ox, py = p.by + p.oy;
    const dx = px - mouse.x, dy = py - mouse.y, d2 = dx * dx + dy * dy;
    if (d2 < R2 && d2 > 0.01) {
      const d = Math.sqrt(d2), f = 1 - d / R;
      p.vx += (dx / d) * f * f * 7 * dt; p.vy += (dy / d) * f * f * 7 * dt;
    }
    p.vx += -p.ox * 0.06 * dt; p.vy += -p.oy * 0.06 * dt;
    p.vx *= 0.88; p.vy *= 0.88;
    p.ox += p.vx * dt; p.oy += p.vy * dt;

    p.a += (p.ta - p.a) * Math.min(1, 0.06 * dt);
    if (p.ta === 0 && p.a < 0.02) continue;

    if (Math.random() < 0.003) {                        // living shimmer
      p.ch = RAMP[clamp(p.ci + (Math.random() < 0.5 ? -1 : 1), 0, RAMP.length - 1)];
    }
    if (p.sm !== mix || mixing) {
      p.sm = mix;
      p.style = mix === 0 ? GRAY[p.gray]
        : `rgb(${(p.gray + (p.r - p.gray) * mix) | 0},${(p.gray + (p.g - p.gray) * mix) | 0},${(p.gray + (p.b - p.gray) * mix) | 0})`;
    }
    const al = Math.round(p.a * tl * 20) / 20;           // quantised: fewer canvas state changes
    if (al <= 0) continue;
    if (al !== lastAlpha) { ctx.globalAlpha = al; lastAlpha = al; }
    if (p.style !== lastStyle) { ctx.fillStyle = p.style; lastStyle = p.style; }
    const sx = Math.sin(t * 0.0013 + p.ph) * breathe, sy = Math.cos(t * 0.0011 + p.ph) * breathe;   // gentle breathing
    ctx.fillText(p.ch, p.bx + p.ox + sx, p.by + p.oy + sy);
  }
  ctx.globalAlpha = 1;
  if (!breaking && t - formStart >= FORM_TIME && particles.length && particles[particles.length - 1].ta === 0) {
    particles = particles.filter(p => p.ta !== 0 || p.a >= 0.02);
  }
  requestAnimationFrame(frame);
}

/* ---------- UI ---------- */
function buildDots() {
  dotsEl.innerHTML = "";
  if (images.length < 2) return;
  images.forEach((_, i) => {
    const b = document.createElement("button");
    b.className = "dot"; b.type = "button"; b.setAttribute("aria-label", `Portrait ${i + 1}`);
    b.addEventListener("click", () => { if (i !== cur) showImage(i, true); });
    dotsEl.appendChild(b);
  });
}
function updateDots() {
  [...dotsEl.children].forEach((d, i) => {
    d.classList.remove("on", "done"); void d.offsetWidth;
    d.style.setProperty("--dur", (BREAK_TIME + FORM_TIME + HOLD_TIME) + "ms");
    if (i === cur) d.classList.add("on"); else if (i < cur) d.classList.add("done");
  });
}
btn.addEventListener("click", () => {
  mixTarget = mixTarget === 0 ? 1 : 0;
  btn.setAttribute("aria-pressed", mixTarget === 1);
  btnLabel.textContent = mixTarget === 1 ? "Black & white" : "Original colors";
});
function fail(text) { msg.textContent = text; msg.hidden = false; }

/* ---------- pointer / touch ---------- */
let idleT;
function wake() { ui.classList.remove("idle"); clearTimeout(idleT); idleT = setTimeout(() => ui.classList.add("idle"), 2800); }
const setPointer = e => {
  mouse.x = e.clientX; mouse.y = e.clientY;
  ring.style.transform = `translate(${mouse.x}px,${mouse.y}px)`; ring.classList.add("on"); wake();
};
cv.addEventListener("pointermove", setPointer);
cv.addEventListener("pointerdown", e => { setPointer(e); ring.classList.add("press"); });
window.addEventListener("pointerup", () => ring.classList.remove("press"));
window.addEventListener("pointermove", wake);
cv.addEventListener("pointerleave", () => { mouse.x = mouse.y = -9999; ring.classList.remove("on"); });
cv.addEventListener("pointerup", e => { if (e.pointerType !== "mouse") mouse.x = mouse.y = -9999; });
window.addEventListener("keydown", e => {
  wake();
  if (e.key === "f" || e.key === "F") { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.(); }
  if (images.length < 2) return;
  if (e.key === "ArrowRight") showImage((cur + 1) % images.length, true);
  if (e.key === "ArrowLeft") showImage((cur - 1 + images.length) % images.length, true);
});
let rt;
window.addEventListener("resize", () => {
  clearTimeout(rt);
  rt = setTimeout(() => { resize(); if (images[cur] && phase === "idle") { try { applyTargets(buildTargets(images[cur])); } catch (e) {} } }, 150);
});

/* ---------- start ---------- */
(async function init() {
  resize();
  images = (await Promise.all(IMAGES.map(loadImage))).filter(Boolean);
  if (!images.length) { fail("No images found. Add your photos to the data folder and list their file names at the top of script.js."); return; }
  buildDots();
  wake();
  showImage(0, false);
  requestAnimationFrame(frame);
})();
