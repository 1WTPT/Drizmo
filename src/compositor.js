'use strict';
// stroke is an unmultiplied mask. composite is a temporary view in the exact
// slot of the active layer, under any higher layers. Export reads real pixels.
const stroke = surface(1, 1),
  composite = surface(1, 1);
const detail = surface(1, 1),
  liquid = surface(1, 1);
let painting = null,
  wet = null,
  renderFrame = 0,
  revisionSerial = 10;

function bounds(p) {
  return { minX: p.x, maxX: p.x, minY: p.y, maxY: p.y };
}
function expand(box, p) {
  box.minX = Math.min(box.minX, p.x);
  box.maxX = Math.max(box.maxX, p.x);
  box.minY = Math.min(box.minY, p.y);
  box.maxY = Math.max(box.maxY, p.y);
}
function rectFor(area, margin, drops = []) {
  const box = {
    minX: area.minX - margin,
    maxX: area.maxX + margin,
    minY: area.minY - margin,
    maxY: area.maxY + margin,
  };
  for (const d of drops) {
    const pad = Math.ceil(4 * d.width + Math.abs(d.tilt) * d.length + 5);
    expand(box, { x: d.x - pad, y: d.y - pad });
    expand(box, { x: d.x + pad, y: d.y + d.length + pad });
  }
  const x = clamp(Math.floor(box.minX), 0, stroke.width);
  const y = clamp(Math.floor(box.minY), 0, stroke.height);
  const w = clamp(Math.ceil(box.maxX), x, stroke.width) - x;
  const h = clamp(Math.ceil(box.maxY), y, stroke.height) - y;
  return { x, y, w, h };
}
function copyArea(canvas, { x, y, w, h }) {
  const buf = surface(w, h);
  ctx(buf).drawImage(canvas, x, y, w, h, 0, 0, w, h);
  return buf;
}

// The final pass resolves subpixel edges from 2x or 4x samples. Tile in
// document coordinates to bound memory even on a 4096 px canvas. The gutter
// allows the downsampling filter to reach outside each tile without a seam.
function renderDetail(box, size, paint) {
  const { x, y, w, h } = box;
  if (!w || !h) return [];
  const s = size <= 8 && w * h <= 1800000 ? 4 : 2;
  const tile = 3072 / s - 4;
  const width = (Math.min(w, tile) + 4) * s,
    height = (Math.min(h, tile) + 4) * s;
  if (detail.width < width || detail.height < height) {
    detail.width = Math.ceil(width / 128) * 128;
    detail.height = Math.ceil(height / 128) * 128;
  }
  const dest = ctx(stroke),
    g = ctx(detail);
  dest.save();
  dest.imageSmoothingEnabled = true;
  dest.imageSmoothingQuality = s === 4 ? 'medium' : 'low';
  let drops;
  for (let j = 0; j < h; j += tile) {
    for (let i = 0; i < w; i += tile) {
      const tw = Math.min(w - i, tile),
        th = Math.min(h - j, tile);
      g.save();
      g.beginPath();
      g.rect(0, 0, (tw + 4) * s, (th + 4) * s);
      g.clip();
      g.clearRect(0, 0, (tw + 4) * s, (th + 4) * s);
      g.setTransform(s, 0, 0, s, (2 - x - i) * s, (2 - y - j) * s);
      drops = paint(g);
      g.restore();
      dest.drawImage(detail, 2 * s, 2 * s, tw * s, th * s, x + i, y + j, tw, th);
    }
  }
  dest.restore();
  return drops;
}

function beginStroke() {
  const l = layer();
  if (wet && (wet.layer !== l || tool === 'pen')) finishWet();
  ctx(stroke).clearRect(0, 0, stroke.width, stroke.height);
  painting = { layer: l, drops: [], mask: stroke, x: 0, y: 0 };
  l.canvas.hidden = true;
  l.canvas.after(composite);
  composite.style.opacity = l.opacity / 100;
}
function currentPaint() {
  return {
    ...painting,
    color: ink,
    alpha: settings[tool].opacity / 100,
    erase: tool === 'eraser',
  };
}
function blend(g, mark, now) {
  const { x, y, mask, alpha, erase, color, drops } = mark;
  g.save();
  g.globalAlpha = alpha;
  if (erase) g.globalCompositeOperation = 'destination-out';
  if (drops.length && alpha < 1) {
    // The moving bead and the body must share a single opacity.
    if (liquid.width < mask.width || liquid.height < mask.height) {
      liquid.width = mask.width;
      liquid.height = mask.height;
    }
    const temp = ctx(liquid);
    temp.clearRect(0, 0, mask.width, mask.height);
    temp.drawImage(mask, 0, 0);
    temp.save();
    temp.translate(-x, -y);
    GraffitiBrushes.paintDrops(temp, drops, color, now);
    temp.restore();
    g.drawImage(liquid, 0, 0, mask.width, mask.height, x, y, mask.width, mask.height);
  } else {
    g.drawImage(mask, x, y);
    if (drops.length) GraffitiBrushes.paintDrops(g, drops, color, now);
  }
  g.restore();
}

// The logical layer gets the finished ink at commit. A short-lived preview
// replays only the wet strokes in order on the previous layer image. Drawing
// over running ink, erasing it or saving immediately all have the same result.
function addWet(l, mark, now) {
  let until = 0;
  for (const d of mark.drops) until = Math.max(until, d.born + d.duration);
  if (!wet && until <= now) return;
  if (!wet) {
    const base = surface(stroke.width, stroke.height);
    ctx(base).drawImage(l.canvas, 0, 0);
    wet = { layer: l, base, jobs: [], pixels: 0 };
  }
  wet.jobs.push({ ...mark, until });
  wet.pixels += mark.mask.width * mark.mask.height;
}
function detachPreview(l) {
  composite.remove();
  updateLayerStyle(l);
}
function finishWet() {
  if (!wet) return;
  const l = wet.layer;
  wet = null;
  if (!painting) {
    cancelAnimationFrame(renderFrame);
    renderFrame = 0;
    detachPreview(l);
  }
}
function pruneWet(now) {
  // Flatten settled jobs in order. Cap transient memory for rapid strokes
  // on very large documents, independently of the undo history budget.
  while (wet.jobs.length && (wet.jobs[0].until <= now || wet.pixels > 18000000 || wet.jobs.length > 24)) {
    const mark = wet.jobs.shift();
    wet.pixels -= mark.mask.width * mark.mask.height;
    if (wet.jobs.length) blend(ctx(wet.base), mark, Infinity);
  }
  if (!wet.jobs.length) finishWet();
}
function compose(now = performance.now(), onlyDrops = false) {
  if (!painting && !wet) return;
  const c = ctx(composite);
  c.save();
  if (onlyDrops) {
    // Droplets occupy narrow vertical strips. Limit drawing to those strips
    // when the cursor is still, even on a multi-megapixel canvas.
    c.beginPath();
    const include = (mark) => {
      for (const d of mark.drops) {
        const pad = Math.ceil(4 * d.width + Math.abs(d.tilt) * d.length + 5);
        c.rect(Math.floor(d.x) - pad, Math.floor(d.y) - pad, 2 * pad + 2, Math.ceil(d.length) + 2 * pad + 2);
      }
    };
    if (wet) for (const job of wet.jobs) include(job);
    if (painting) include(painting);
    c.clip();
  }
  if (wet) pruneWet(now);
  if (!painting && !wet) {
    c.restore();
    return;
  }
  c.clearRect(0, 0, stroke.width, stroke.height);
  c.drawImage(wet?.base || painting.layer.canvas, 0, 0);
  if (wet) for (const job of wet.jobs) blend(c, job, now);
  if (painting) blend(c, currentPaint(), now);
  c.restore();
  if (wet || painting?.drops.some((d) => d.born + d.duration > now)) queueFrame();
}
function queueFrame() {
  if (renderFrame) return;
  renderFrame = requestAnimationFrame(() => {
    renderFrame = 0;
    const now = performance.now();
    const moved = gesture?.paint && renderBrush(gesture, now, false);
    if (moved || wet || painting?.drops.length) compose(now, !moved);
  });
}
function rememberPixels(id, box, backup) {
  const { x, y, w, h } = box;
  remember(
    () => {
      const dest = project.layers.find((item) => item.id === id);
      const next = copyArea(dest.canvas, box);
      const g = ctx(dest.canvas);
      g.clearRect(x, y, w, h);
      g.drawImage(backup, x, y);
      backup = next;
      dest.revision = ++revisionSerial;
      thumb(dest);
    },
    w * h * 4,
  );
}
function endStroke(accept, area) {
  cancelAnimationFrame(renderFrame);
  renderFrame = 0;
  const l = painting.layer,
    now = performance.now();
  if (accept && settings[tool].opacity > 0) {
    const box = rectFor(area, Math.ceil(settings[tool].size * 1.8 + 6), painting.drops);
    if (box.w && box.h) {
      const backup = copyArea(l.canvas, box);
      const mark = { ...currentPaint(), x: box.x, y: box.y, mask: copyArea(stroke, box) };
      addWet(l, mark, now);
      blend(ctx(l.canvas), mark, Infinity);
      l.revision = ++revisionSerial;
      thumb(l);
      if (!mark.erase) rememberColor(ink);
      rememberPixels(l.id, box, backup);
    }
  }
  painting = null;
  if (wet) compose(now);
  else detachPreview(l);
}
