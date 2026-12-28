'use strict';
// stroke is an unmultiplied mask. composite is a temporary view in the exact
// slot of the active layer, under any higher layers. Export reads real pixels.
const stroke = surface(1, 1),
  composite = surface(1, 1);
const detail = surface(1, 1),
  tipMask = surface(1, 1),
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
  for (const d of drops) expandDrop(box, d);
  const x = clamp(Math.floor(box.minX), 0, stroke.width);
  const y = clamp(Math.floor(box.minY), 0, stroke.height);
  const w = clamp(Math.ceil(box.maxX), x, stroke.width) - x;
  const h = clamp(Math.ceil(box.maxY), y, stroke.height) - y;
  return { x, y, w, h };
}
function brushMargin(key, size) {
  const factor =
    key === 'spray' ? 1.72 : key === 'squeeze' || key === 'brush' ? 1.25 : key === 'marker' ? 0.72 : 0.5;
  return Math.ceil(size * factor + 6);
}
function expandDrop(box, d) {
  const pad = Math.ceil(4 * d.width + Math.abs(d.tilt) * d.length + 5);
  expand(box, { x: d.x - pad, y: d.y - pad });
  expand(box, { x: d.x + pad, y: d.y + d.length + pad });
}
function strokeRegion(points, margin, drops = []) {
  const area = bounds(points[0]);
  for (const p of points) expand(area, p);
  return rectFor(area, margin, drops);
}
function union(a, b) {
  if (!a || !a.w || !a.h) return b;
  if (!b || !b.w || !b.h) return a;
  const x = Math.min(a.x, b.x),
    y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
function invalidate(box) {
  painting.damage = union(painting.damage, box);
}
// Reuse small, rounded-up buffers without resizing them for every pixel.
function scratch(canvas, w, h) {
  if (canvas.width < w || canvas.height < h) {
    canvas.width = Math.ceil(w / 64) * 64;
    canvas.height = Math.ceil(h / 64) * 64;
  }
  const g = ctx(canvas);
  g.clearRect(0, 0, w, h);
  return g;
}
function blit(g, mark, box) {
  const { mask, x, y } = mark;
  const left = Math.max(x, box.x),
    top = Math.max(y, box.y);
  const w = Math.min(x + (mark.w ?? mask.width), box.x + box.w) - left,
    h = Math.min(y + (mark.h ?? mask.height), box.y + box.h) - top;
  if (w <= 0 || h <= 0) return;
  g.drawImage(mask, left - x, top - y, w, h, left, top, w, h);
}
function copyArea(canvas, { x, y, w, h }) {
  const buf = surface(w, h);
  ctx(buf).drawImage(canvas, x, y, w, h, 0, 0, w, h);
  return buf;
}

// The final pass resolves subpixel edges from 2x or 4x samples. Tile in
// document coordinates to bound memory even on a 4096 px canvas. The gutter
// allows the downsampling filter to reach outside each tile without a seam.
function renderDetail(box, size, paint, local = false) {
  const { x, y, w, h } = box;
  if (!w || !h) return [];
  const s = size <= 8 && w * h <= 1800000 ? 4 : 2;
  const tile = (window.DrizmoMobile?.lowMemory ? 1536 : window.DrizmoMobile ? 2048 : 3072) / s - 4;
  const width = (Math.min(w, tile) + 4) * s,
    height = (Math.min(h, tile) + 4) * s;
  if (detail.width < width || detail.height < height) {
    detail.width = Math.ceil(width / 128) * 128;
    detail.height = Math.ceil(height / 128) * 128;
  }
  const dest = local ? scratch(coverageMask, w, h) : ctx(stroke),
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
      dest.drawImage(detail, 2 * s, 2 * s, tw * s, th * s, local ? i : x + i, local ? j : y + j, tw, th);
    }
  }
  dest.restore();
  return drops;
}

// Adjacent round caps of a translucent tip must meet without a darker dot.
// Store just the peak mask alpha per pixel. A run contributes only the extra
// coverage needed by source-over. The layer and the undo snapshot stay intact.
// Opaque tools and short strokes use the normal GPU path without readback.
const coverageMask = surface(1, 1);
coverageMask.getContext('2d', { willReadFrequently: true });
function joinCoverage(op, box, final) {
  const { x, y, w, h } = box;
  if (!w || !h) return;
  const g = ctx(coverageMask),
    stride = stroke.width;
  if (!op.coverage) op.coverage = new Uint8Array(stride * stroke.height);
  const alpha = op.coverage;
  const patch = g.getImageData(0, 0, w, h);
  const data = patch.data;
  let changed = false;
  for (let row = 0, k = 3; row < h; row++) {
    let offset = (y + row) * stride + x;
    for (let col = 0; col < w; col++, k += 4, offset++) {
      const next = data[k];
      if (!next) continue;
      const before = alpha[offset];
      if (before) {
        data[k] = next > before ? (255 * (next - before)) / (255 - before) : 0;
        changed = true;
      }
      if (final && next > before) alpha[offset] = next;
    }
  }
  if (changed) g.putImageData(patch, 0, 0);
  if (final) ctx(stroke).drawImage(coverageMask, 0, 0, w, h, x, y, w, h);
}

let trimTimer,
  previewScale = 1;
// A zoomed-out layer may be several times larger than the phone display.
// Keep original pixels in the mask and layer. Scale just the onscreen copy.
function previewRegion(box) {
  if (!box || previewScale === 1) return box;
  const x = Math.floor(box.x / 2) * 2,
    y = Math.floor(box.y / 2) * 2;
  return {
    x,
    y,
    w: Math.min(project.width, Math.ceil((box.x + box.w) / 2) * 2) - x,
    h: Math.min(project.height, Math.ceil((box.y + box.h) / 2) * 2) - y,
  };
}
function trimBuffers(background = false) {
  if (painting || wet || !window.DrizmoMobile) return;
  const buffers = [tipMask, liquid, detail, coverageMask];
  if (background || DrizmoMobile.lowMemory) buffers.push(stroke, composite);
  for (const c of buffers) {
    if (background || c.width * c.height > 400000) {
      c.width = c.height = 1;
    }
  }
}
function beginStroke() {
  clearTimeout(trimTimer);
  const l = layer();
  const factor =
    window.DrizmoMobile?.lowMemory &&
    scale * devicePixelRatio <= 0.5 &&
    project.width % 2 === 0 &&
    project.height % 2 === 0
      ? 0.5
      : 1;
  if (wet && (wet.layer !== l || tool === 'pen' || factor !== previewScale)) finishWet();
  previewScale = factor;
  if (stroke.width !== project.width || stroke.height !== project.height) {
    stroke.width = project.width;
    stroke.height = project.height;
  }
  if (composite.width !== project.width * factor || composite.height !== project.height * factor) {
    composite.width = project.width * factor;
    composite.height = project.height * factor;
  }
  ctx(stroke).clearRect(0, 0, stroke.width, stroke.height);
  painting = {
    layer: l,
    color: ink,
    size: settings[tool].size,
    alpha: settings[tool].opacity / 100,
    erase: tool === 'eraser',
    drops: [],
    mask: stroke,
    x: 0,
    y: 0,
  };
  if (!wet) {
    // Prime the preview only once. It stays attached between wet strokes.
    const g = ctx(composite);
    g.setTransform(previewScale, 0, 0, previewScale, 0, 0);
    g.globalCompositeOperation = 'copy';
    g.drawImage(l.canvas, 0, 0);
    g.globalCompositeOperation = 'source-over';
  }
  l.canvas.hidden = true;
  l.canvas.after(composite);
  composite.style.opacity = l.opacity / 100;
}
function currentPaint() {
  // Pen nodes are explicitly editable until Apply. Freehand settings stay
  // fixed for the duration of a stroke, even with a second touch on the dock.
  if (tool === 'pen') {
    painting.color = ink;
    painting.alpha = settings.pen.opacity / 100;
    painting.size = settings.pen.size;
  }
  return painting;
}
function blend(g, mark, now, box) {
  const { alpha, erase, color, drops, tip } = mark;
  const { x, y, w, h } = box;
  const draw = (dest) => {
    blit(dest, mark, box);
    if (tip) blit(dest, tip, box);
    if (drops.length) GraffitiBrushes.paintDrops(dest, drops, color, now);
  };
  g.save();
  g.globalAlpha = alpha;
  if (erase) g.globalCompositeOperation = 'destination-out';
  if (alpha < 1 && (drops.length || tip)) {
    // Apply opacity after joining the settled ink, live tip and moving beads.
    // Repeated passes over the same pixel still belong to one stroke.
    const temp = scratch(liquid, w, h);
    temp.save();
    temp.translate(-x, -y);
    draw(temp);
    temp.restore();
    g.drawImage(liquid, 0, 0, w, h, x, y, w, h);
  } else draw(g);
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
  if (window.DrizmoMobile) {
    clearTimeout(trimTimer);
    trimTimer = setTimeout(trimBuffers, DrizmoMobile.lowMemory ? 1800 : 7000);
  }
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
  while (
    wet.jobs.length &&
    (wet.jobs[0].until <= now ||
      (wet.jobs.length > 1 &&
        wet.pixels > (window.DrizmoMobile?.lowMemory ? 3200000 : window.DrizmoMobile ? 6000000 : 18000000)) ||
      wet.jobs.length > 24)
  ) {
    const mark = wet.jobs.shift();
    wet.pixels -= mark.mask.width * mark.mask.height;
    if (wet.jobs.length)
      blend(ctx(wet.base), mark, Infinity, { x: mark.x, y: mark.y, w: mark.mask.width, h: mark.mask.height });
  }
  if (!wet.jobs.length) finishWet();
}
function compose(now = performance.now(), onlyDrops = false) {
  if (!painting && !wet) return;
  const c = ctx(composite);
  const damage = previewRegion(painting?.damage);
  if (painting) painting.damage = null;
  // A new hand movement affects only the previous tip, new segments and
  // moving drops. Other parts of the visible composite are already correct.
  let region = damage;
  const bands = [];
  if (damage || onlyDrops) {
    const include = (mark) => {
      for (const d of mark.drops) {
        const box = previewRegion(rectFor(bounds(d), 0, [d]));
        if (box.w && box.h) {
          bands.push(box);
          region = union(region, box);
        }
      }
    };
    if (wet) for (const job of wet.jobs) include(job);
    if (painting) include(painting);
  } else region = { x: 0, y: 0, w: stroke.width, h: stroke.height };
  if (wet) pruneWet(now);
  if (!painting && !wet) return;
  if (region?.w && region?.h) {
    const { x, y, w, h } = region;
    c.save();
    if (bands.length && w * h > 100000) {
      c.beginPath();
      if (damage) c.rect(damage.x, damage.y, damage.w, damage.h);
      for (const b of bands) c.rect(b.x, b.y, b.w, b.h);
      c.clip();
    }
    c.clearRect(x, y, w, h);
    c.drawImage(wet?.base || painting.layer.canvas, x, y, w, h, x, y, w, h);
    if (wet) for (const job of wet.jobs) blend(c, job, now, region);
    if (painting) blend(c, currentPaint(), now, region);
    c.restore();
  }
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
// A looping stroke may surround megabytes of untouched canvas. Pack just
// the affected tiles into one bitmap for Undo, provided the saving is worth
// the extra copies. This is still a single atomic action in both directions.
const historyTile = 128;
function trackInk(box) {
  if (!box.w || !box.h) return;
  const columns = Math.ceil(stroke.width / historyTile);
  const tiles = (painting.tiles ??= new Uint8Array(columns * Math.ceil(stroke.height / historyTile)));
  const left = Math.floor(box.x / historyTile),
    right = Math.ceil((box.x + box.w) / historyTile);
  const bottom = Math.ceil((box.y + box.h) / historyTile);
  for (let j = Math.floor(box.y / historyTile); j < bottom; j++) {
    tiles.fill(1, j * columns + left, j * columns + right);
  }
}
function undoLayout(box) {
  const single = { w: box.w, h: box.h, parts: [{ ...box, u: 0, v: 0 }] };
  const tiles = painting.tiles;
  if (!tiles || box.w * box.h < 360000) return single;
  for (const drop of painting.drops) trackInk(rectFor(bounds(drop), 0, [drop]));
  let count = 0;
  for (const included of tiles) count += included;
  if (!count) return single;
  const stride = Math.ceil(stroke.width / historyTile);
  const cols = Math.ceil(Math.sqrt(count));
  const width = cols * historyTile,
    height = Math.ceil(count / cols) * historyTile;
  if (width * height > box.w * box.h * 0.7) return single;
  const parts = [];
  let n = 0;
  for (let j = 0; j < tiles.length; j++) {
    if (!tiles[j]) continue;
    const x = (j % stride) * historyTile,
      y = Math.floor(j / stride) * historyTile;
    const w = Math.min(historyTile, stroke.width - x),
      h = Math.min(historyTile, stroke.height - y);
    const u = (n % cols) * historyTile,
      v = Math.floor(n / cols) * historyTile;
    const last = parts.at(-1);
    if (last && last.x + last.w === x && last.y === y && last.u + last.w === u && last.v === v) last.w += w;
    else parts.push({ x, y, w, h, u, v });
    n++;
  }
  return { w: width, h: height, parts };
}
function capturePixels(source, layout) {
  const buf = surface(layout.w, layout.h),
    g = ctx(buf);
  for (const { x, y, w, h, u, v } of layout.parts) g.drawImage(source, x, y, w, h, u, v, w, h);
  return buf;
}
function rememberPixels(id, layout, backup) {
  remember(
    () => {
      const dest = project.layers.find((item) => item.id === id);
      const next = capturePixels(dest.canvas, layout);
      const g = ctx(dest.canvas);
      for (const { x, y, w, h, u, v } of layout.parts) {
        g.clearRect(x, y, w, h);
        g.drawImage(backup, u, v, w, h, x, y, w, h);
      }
      backup = next;
      dest.revision = ++revisionSerial;
      thumb(dest);
    },
    layout.w * layout.h * 4,
  );
}
function endStroke(accept, area) {
  cancelAnimationFrame(renderFrame);
  renderFrame = 0;
  const l = painting.layer,
    now = performance.now();
  if (accept && currentPaint().alpha > 0) {
    const box = rectFor(area, brushMargin(tool, painting.size), painting.drops);
    if (box.w && box.h) {
      const layout = undoLayout(box);
      const backup = capturePixels(l.canvas, layout);
      const mark = { ...painting };
      if (wet || mark.drops.length) {
        mark.x = box.x;
        mark.y = box.y;
        mark.mask = copyArea(stroke, box);
        addWet(l, mark, now);
      }
      blend(ctx(l.canvas), mark, Infinity, box);
      l.revision = ++revisionSerial;
      thumb(l);
      if (!mark.erase) rememberColor(mark.color);
      rememberPixels(l.id, layout, backup);
    }
  }
  painting = null;
  if (wet) compose(now);
  else detachPreview(l);
}
