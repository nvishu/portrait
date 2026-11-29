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
const HOLD_TIME   = 3000;   // ms the finished photo stays clear on screen (3000 = 3s)
const FORM_TIME   = 1800;   // ms the characters need to settle into the face
const MAX_CELLS  = window.innerWidth < 700 ? 9000 : 18000;   // detail: higher = finer but heavier
const RAMP       = ".,:;+*#%@";   // dim -> bright characters
const BREAK_TIME = 700;    // ms characters drift apart before reforming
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
let breakUntil = 0, lastSwitch = 0, now = 0;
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

/* ---------- particles ---------- */
function applyTargets(targets) {
  for (let i = targets.length - 1; i > 0; i--) {       // shuffle: chaotic, organic flight paths
    const j = (Math.random() * (i + 1)) | 0;
    [targets[i], targets[j]] = [targets[j], targets[i]];
  }
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    let p = particles[i];
    if (!p) {
      p = particles[i] = {
        x: Math.random() * W, y: Math.random() * H,
        vx: 0, vy: 0, a: 0, k: 0.011 + Math.random() * 0.02
      };
    }
    p.tx = t.x; p.ty = t.y; p.ci = t.ci; p.ch = RAMP[t.ci];
    p.gray = t.gray; p.r = t.r; p.g = t.g; p.b = t.b;
    p.ta = 1; p.sm = -1;
  }
  for (let i = targets.length; i < particles.length; i++) {
    particles[i].ta = 0;                                // surplus characters fade out
    particles[i].tx = particles[i].x; particles[i].ty = particles[i].y;
  }
}

function showImage(index, explode) {
  cur = index;
  updateDots();
  const go = () => {
    try { applyTargets(buildTargets(images[cur])); }
    catch (e) { fail("Your browser blocked reading the image pixels. Open this page through a local server (for example VS Code Live Server) instead of double-clicking the file."); }
    phase = "idle"; lastSwitch = now;
  };
  if (!explode) { go(); return; }
  phase = "break"; breakUntil = now + BREAK_TIME;
  for (const p of particles) {
    const a = Math.random() * Math.PI * 2;
    const dx = p.x - W / 2, dy = p.y - H / 2, d = Math.hypot(dx, dy) || 1;
    const sp = 1 + Math.random() * 4.5;
    p.vx += Math.cos(a) * sp + (dx / d) * 2;
    p.vy += Math.sin(a) * sp + (dy / d) * 2;
  }
  pendingGo = go;
}
let pendingGo = null;

/* ---------- frame loop ---------- */
function frame(t) {
  const dt = Math.min(2, (t - (frame.last || t)) / 16.67); frame.last = t; now = t;

  if (phase === "break" && t >= breakUntil && pendingGo) { const g = pendingGo; pendingGo = null; g(); }
  else if (phase === "idle" && images.length > 1 && t - lastSwitch > FORM_TIME + HOLD_TIME) showImage((cur + 1) % images.length, true);

  const prevMix = mix;
  mix += (mixTarget - mix) * Math.min(1, 0.07 * dt);
  if (Math.abs(mixTarget - mix) < 0.003) mix = mixTarget;
  const mixing = mix !== prevMix;

  const R = Math.max(90, cell * 15), R2 = R * R;
  const breaking = phase === "break";
  const damp = breaking ? 0.97 : 0.885;

  ctx.clearRect(0, 0, W, H);
  ctx.font = `${fontPx}px ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";

  let alive = 0, lastAlpha = 1, lastStyle = "";
  ctx.globalAlpha = 1;
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];

    if (!breaking) {
      p.vx += (p.tx - p.x) * p.k * dt;
      p.vy += (p.ty - p.y) * p.k * dt;
    } else {                                           // gentle swirl while apart
      p.vx += (Math.random() - 0.5) * 0.3; p.vy += (Math.random() - 0.5) * 0.3;
    }
    const dx = p.x - mouse.x, dy = p.y - mouse.y, d2 = dx * dx + dy * dy;
    if (d2 < R2 && d2 > 0.01) {                        // cursor scatters characters
      const d = Math.sqrt(d2), f = (1 - d / R);
      p.vx += (dx / d) * f * f * 7 * dt;
      p.vy += (dy / d) * f * f * 7 * dt;
    }
    p.vx *= damp; p.vy *= damp;
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.a += (p.ta - p.a) * Math.min(1, 0.08 * dt);
    if (p.ta === 0 && p.a < 0.02) continue;
    alive++;

    if (Math.random() < 0.003) {                       // living shimmer
      const n = clamp(p.ci + (Math.random() < 0.5 ? -1 : 1), 0, RAMP.length - 1);
      p.ch = RAMP[n];
    }
    if (p.sm !== mix || mixing) {
      p.sm = mix;
      p.style = mix === 0 ? GRAY[p.gray]
        : `rgb(${(p.gray + (p.r - p.gray) * mix) | 0},${(p.gray + (p.g - p.gray) * mix) | 0},${(p.gray + (p.b - p.gray) * mix) | 0})`;
    }
    const al = p.a > 0.98 ? 1 : p.a;
    if (al !== lastAlpha) { ctx.globalAlpha = al; lastAlpha = al; }
    if (p.style !== lastStyle) { ctx.fillStyle = p.style; lastStyle = p.style; }
    ctx.fillText(p.ch, p.x, p.y);
  }
  ctx.globalAlpha = 1;
  if (alive < particles.length * 0.7 && phase === "idle") particles = particles.filter(p => p.ta !== 0 || p.a >= 0.02);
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
