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
  "data/1.jpg",
  "data/2.jpg",
  "data/3.jpg",
  "data/4.jpg",
  "data/5.jpg"
];
/* ---- TIMING (all in milliseconds, 1000 = 1 second) ----
   One photo = BREAK_TIME + FORM_TIME + HOLD_TIME.
   BREAK_TIME : characters drift apart
   FORM_TIME  : characters slowly gather into the new face
   HOLD_TIME  : the finished face stays perfectly clear
   Default: 0.8s + 2.5s + 3s = 6.3s per photo.            */
const BREAK_TIME = 800;
const FORM_TIME  = 2500;
const HOLD_TIME  = 3000;
const MAX_CELLS  = window.innerWidth < 700 ? 9000 : 18000;   // detail: higher = finer but heavier
const RAMP       = ".,:;+*#%@";   // dim -> bright characters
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

/* ---------- image -> character targets ---------- */
function buildTargets(img) {
  const maxW = W * 0.98, maxH = H * 0.94;   // edges are feathered away, so go big
  const s = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight);
  const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
  cell = Math.max(3.2, Math.sqrt((dw * dh) / MAX_CELLS));
  fontPx = cell * 1.3;
  const cols = Math.max(8, Math.floor(dw / cell));
  const rows = Math.max(8, Math.floor(dh / cell));
  const ox = (W - cols * cell) / 2;
  const oy = (H - rows * cell) / 2;
  const rr = Math.max(90, cell * 15);
  ring.style.width = ring.style.height = rr * 2 + "px";
  ring.style.margin = `${-rr}px 0 0 ${-rr}px`;

  const off = document.createElement("canvas");
  off.width = cols; off.height = rows;
  const octx = off.getContext("2d", { willReadFrequently: true });
  octx.drawImage(img, 0, 0, cols, rows);
  const data = octx.getImageData(0, 0, cols, rows).data;

  const out = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = (y * cols + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      // feather: fade to pure black toward the photo edges so no rectangle ever shows
      const nx = (x + 0.5) / cols * 2 - 1, ny = (y + 0.5) / rows * 2 - 1;
      const ed = Math.pow(Math.pow(Math.abs(nx), 3) + Math.pow(Math.abs(ny), 3), 1 / 3);
      const m = clamp((1 - ed) / 0.38, 0, 1), mask = m * m * (3 - 2 * m);
      const v = Math.pow(clamp((lum - 0.07) * 1.3, 0, 1), 0.85) * mask;
      if (v < 0.06) continue;                       // keep the background black
      const k = v / Math.max(lum, 0.03);            // brighten color to match shaded value
      const ci = Math.min(RAMP.length - 1, Math.floor(v * RAMP.length));
      out.push({
        x: ox + (x + 0.5) * cell, y: oy + (y + 0.5) * cell,
        ci, gray: Math.round(v * 255),
        r: Math.min(255, Math.round(r * k)),
        g: Math.min(255, Math.round(g * k)),
        b: Math.min(255, Math.round(b * k))
      });
    }
  }
  return out;
}

/* ---------- particles (fixed timeline, not physics) ---------- */
const easeOut = t => 1 - Math.pow(1 - t, 3);
const easeInOut = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

function applyTargets(targets) {
  for (let i = targets.length - 1; i > 0; i--) {       // shuffle: organic flight paths
    const j = (Math.random() * (i + 1)) | 0;
    [targets[i], targets[j]] = [targets[j], targets[i]];
  }
  formStart = now;
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    let p = particles[i];
    if (!p) {
      const x = Math.random() * W, y = Math.random() * H;
      p = particles[i] = { bx: x, by: y, ox: 0, oy: 0, vx: 0, vy: 0, a: 0 };
    }
    p.fx = p.bx; p.fy = p.by;
    p.tx = t.x; p.ty = t.y;
    p.dl = Math.random() * 0.4 * FORM_TIME;            // staggered start
    p.du = 0.6 * FORM_TIME;                            // every particle is home by FORM_TIME
    p.sx = (Math.random() - 0.5) * 140; p.sy = (Math.random() - 0.5) * 140;  // swirl size
    p.ci = t.ci; p.ch = RAMP[t.ci];
    p.gray = t.gray; p.r = t.r; p.g = t.g; p.b = t.b;
    p.ta = 1; p.sm = -1;
  }
  for (let i = targets.length; i < particles.length; i++) {   // surplus fades out in place
    const p = particles[i];
    p.ta = 0; p.fx = p.tx = p.bx; p.fy = p.ty = p.by; p.dl = 0; p.du = 1;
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
    const ang = Math.random() * Math.PI * 2, dist = 40 + Math.random() * 160;
    p.fx = p.bx; p.fy = p.by;
    p.bsx = p.bx + Math.cos(ang) * dist; p.bsy = p.by + Math.sin(ang) * dist;
  }
}

/* ---------- frame loop ---------- */
function frame(t) {
  const dt = Math.min(2, (t - (frame.last || t)) / 16.67); frame.last = t; now = t;

  if (phase === "break" && t - breakStart >= BREAK_TIME) {
    for (const p of particles) { p.bx = p.bsx; p.by = p.bsy; }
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
  const be = breaking ? easeOut(clamp((t - breakStart) / BREAK_TIME, 0, 1)) : 0;
  const formed = !breaking && t - formStart >= FORM_TIME;

  ctx.clearRect(0, 0, W, H);
  ctx.font = `${fontPx}px ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";

  let lastAlpha = 1, lastStyle = "";
  ctx.globalAlpha = 1;
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];

    if (breaking) {                                     // drift apart
      p.bx = p.fx + (p.bsx - p.fx) * be; p.by = p.fy + (p.bsy - p.fy) * be;
    } else if (formed) {                                // finished: rest exactly on target
      p.bx = p.tx; p.by = p.ty;
    } else {                                            // slowly gather with a gentle curve
      const pr = clamp((t - formStart - p.dl) / p.du, 0, 1), e = easeInOut(pr), sw = Math.sin(Math.PI * pr);
      p.bx = p.fx + (p.tx - p.fx) * e + sw * p.sx;
      p.by = p.fy + (p.ty - p.fy) * e + sw * p.sy;
    }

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
    const al = p.a > 0.98 ? 1 : p.a;
    if (al !== lastAlpha) { ctx.globalAlpha = al; lastAlpha = al; }
    if (p.style !== lastStyle) { ctx.fillStyle = p.style; lastStyle = p.style; }
    ctx.fillText(p.ch, p.bx + p.ox, p.by + p.oy);
  }
  ctx.globalAlpha = 1;
  if (formed && particles.length && particles[particles.length - 1].ta === 0) particles = particles.filter(p => p.ta !== 0 || p.a >= 0.02);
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
