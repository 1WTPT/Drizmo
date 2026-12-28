'use strict';
// Flood connected runs on a four-neighbour grid. Work on a private image
// until the whole edit is ready. A cancellation never leaves partial paint.
let pendingFill = null;
function fillReference(target, allLayers) {
  const { width, height, layers } = project;
  const active = ctx(target.canvas).getImageData(0, 0, width, height);
  const visible = layers.filter((l) => l.visible && l.opacity > 0);
  if (!allLayers || (visible.length === 1 && target.opacity === 100))
    return { active, reference: active.data, above: false };
  // Materials are not paint. Excluding them also prevents a brick or a
  // concrete texture from breaking an empty area into hundreds of islands.
  const merged = surface(width, height);
  const g = merged.getContext('2d', { willReadFrequently: true });
  for (const l of visible) {
    g.globalAlpha = l.opacity / 100;
    g.drawImage(l.canvas, 0, 0);
  }
  const reference = g.getImageData(0, 0, width, height).data;
  merged.width = merged.height = 1;
  return { active, reference, above: visible.at(-1) !== target };
}

async function floodPixels(image, reference, above, seed, ink, opacity, tolerance, checkpoint) {
  const { width: w, height: h, data: out } = image;
  const count = w * h,
    rgba = new Uint32Array(out.buffer, out.byteOffset, count);
  const seedByte = seed * 4;
  const r = reference[seedByte],
    g = reference[seedByte + 1],
    b = reference[seedByte + 2],
    a = reference[seedByte + 3];
  const limit = Math.round((tolerance * 255) / 100);
  const solid = opacity === 100,
    alpha = opacity / 100;
  const R = parseInt(ink.slice(1, 3), 16),
    G = parseInt(ink.slice(3, 5), 16),
    B = parseInt(ink.slice(5, 7), 16);
  const packed = new Uint32Array(new Uint8Array([R, G, B, 255]).buffer)[0];
  const same = out === reference;
  // Repeated taps on an opaque fill must not slowly erode its antialiased
  // outline. At 100% tolerance the user explicitly requests the whole layer.
  if (limit < 255 && rgba[seed] === packed && (same || (r === R && g === G && b === B && a === 255)))
    return null;
  const mask = new Uint8Array(count);
  // Compare premultiplied components. Fully transparent pixels are equal
  // regardless of their hidden RGB values.
  const distance = (i) => {
    const k = i * 4,
      v = reference[k + 3];
    if (a === 0) return v;
    if (a === 255 && v === 255)
      return Math.max(
        Math.abs(reference[k] - r),
        Math.abs(reference[k + 1] - g),
        Math.abs(reference[k + 2] - b),
      );
    return Math.max(
      Math.abs(v - a),
      Math.abs(reference[k] * v - r * a) / 255,
      Math.abs(reference[k + 1] * v - g * a) / 255,
      Math.abs(reference[k + 2] * v - b * a) / 255,
    );
  };
  // 0 = unvisited, 1 = inside, 2 = antialiased boundary. Mark horizontal
  // spans immediately so overlapping neighbours never enqueue them twice.
  const matches = (i) => {
    if (mask[i]) return false;
    if (a === 0 ? reference[i * 4 + 3] <= limit : distance(i) <= limit) return true;
    mask[i] = 2;
    return false;
  };
  const stack = [];
  let left = w,
    right = 0,
    top = count,
    bottom = 0;
  function run(i, row) {
    const end = row + w;
    let lo = i,
      hi = i + 1;
    while (lo > row && matches(lo - 1)) lo--;
    while (hi < end && matches(hi)) hi++;
    mask.fill(1, lo, hi);
    stack.push(lo, hi);
    left = Math.min(left, lo - row);
    right = Math.max(right, hi - row);
    top = Math.min(top, row);
    bottom = Math.max(bottom, row + w);
    return hi;
  }
  function visit(lo, hi, row) {
    for (let j = lo; j < hi; ) {
      if (matches(j)) j = run(j, row);
      else j++;
    }
  }
  run(seed, seed - (seed % w));
  let work = 0;
  while (stack.length) {
    const hi = stack.pop(),
      lo = stack.pop(),
      row = lo - (lo % w);
    if (row) visit(lo - w, hi - w, row - w);
    if (row + w < count) visit(lo + w, hi + w, row + w);
    work += hi - lo + 8;
    if (work >= 32768) {
      work = 0;
      const pause = checkpoint();
      if (pause && !(await pause)) return null;
    }
  }
  left = Math.max(0, left - 1);
  right = Math.min(w, right + 1);
  top = Math.max(0, top - w);
  bottom = Math.min(count, bottom + w);
  // Handle the boundary first so all colour comparisons see the old interior.
  // Only one boundary pixel can receive fringe coverage. It never seeds
  // another run, so a thin contour remains a barrier.
  let changed = false;
  function over(i, amount, under = false) {
    if (amount <= 0) return;
    const k = i * 4,
      before = rgba[i],
      sa = out[k + 3] / 255;
    const old = under ? sa : sa * (1 - amount),
      fill = under ? amount * (1 - sa) : amount;
    const sum = old + fill;
    if (!sum) return;
    out[k] = (out[k] * old + R * fill) / sum;
    out[k + 1] = (out[k + 1] * old + G * fill) / sum;
    out[k + 2] = (out[k + 2] * old + B * fill) / sum;
    out[k + 3] = sum * 255;
    if (before !== rgba[i]) changed = true;
  }
  const box = { x: left, y: top / w, w: right - left, h: (bottom - top) / w };
  const edge = (i, x) => {
    const k = i * 4,
      v = reference[k + 3];
    if (a === 0) {
      // Preserve the existing coloured contour and put the new colour
      // *behind* its partially covered pixels, including subpixel ink.
      if (v < 255) over(i, alpha * (above || same ? 1 : 1 - v / 255), true);
    } else if (limit && a === 255 && v === 255 && same) {
      // A flattened image has no separate alpha for edges. Recover the
      // fraction of the old background from the next, darker/lighter sample.
      const d = distance(i);
      let peak = d;
      function compare(j) {
        if (mask[j] === 1 || reference[j * 4 + 3] !== 255) return;
        const delta = distance(j);
        if (delta <= peak + 4) return;
        // A different hue beside a hard edge is not an intermediate shade.
        const t = d / delta,
          n = j * 4;
        if (
          Math.abs(reference[k] - r - t * (reference[n] - r)) < 4 &&
          Math.abs(reference[k + 1] - g - t * (reference[n + 1] - g)) < 4 &&
          Math.abs(reference[k + 2] - b - t * (reference[n + 2] - b)) < 4
        )
          peak = delta;
      }
      if (x && mask[i - 1] === 1 && x + 1 < w) compare(i + 1);
      if (x + 1 < w && mask[i + 1] === 1 && x) compare(i - 1);
      if (i >= w && mask[i - w] === 1 && i + w < count) compare(i + w);
      if (i + w < count && mask[i + w] === 1 && i >= w) compare(i - w);
      if (peak === d) return;
      const f = alpha * (1 - d / peak),
        before = rgba[i];
      out[k] += f * (R - r);
      out[k + 1] += f * (G - g);
      out[k + 2] += f * (B - b);
      if (before !== rgba[i]) changed = true;
    }
  };
  // indexOf skips long, contiguous runs of solid interior in native code.
  if (a === 0 || (a === 255 && same && limit)) {
    for (let i = mask.indexOf(2, top); i !== -1 && i < bottom; i = mask.indexOf(2, i + 1)) {
      edge(i, i % w);
      if (++work >= 8192) {
        work = 0;
        const pause = checkpoint();
        if (pause && !(await pause)) return null;
      }
    }
  }
  for (let row = top; row < bottom; row += w) {
    const end = row + right;
    for (let i = row + left; i < end; i++) {
      if (mask[i] !== 1) continue;
      // A very faint edge can fall within tolerance. If it borders the
      // outline, preserve its subpixel coverage over the new paint.
      if (
        a === 0 &&
        same &&
        out[i * 4 + 3] &&
        (mask[i - w] === 2 ||
          mask[i + w] === 2 ||
          (i > row && mask[i - 1] === 2) ||
          (i < row + w - 1 && mask[i + 1] === 2))
      ) {
        over(i, alpha, true);
      } else if (solid) {
        if (rgba[i] !== packed) {
          rgba[i] = packed;
          changed = true;
        }
      } else over(i, alpha);
    }
    work += right - left;
    if (work >= 49152) {
      work = 0;
      const pause = checkpoint();
      if (pause && !(await pause)) return null;
    }
  }
  return changed ? box : null;
}

function fillAt(p) {
  if (pendingFill || !ready || !inside(p) || dialog.open) return;
  pendingFill = applyFill(p).finally(() => {
    pendingFill = null;
  });
  return pendingFill;
}
async function applyFill(p) {
  const target = layer(),
    { opacity, tolerance, allLayers } = settings.fill,
    color = ink;
  if (!target.visible || !target.opacity) return toast('Включите видимость слоя или выберите другой');
  if (!opacity) return toast('Увеличьте непрозрачность заливки');
  finishWet();
  const source = project,
    revision = target.revision;
  const seed = Math.floor(p.y) * project.width + Math.floor(p.x);
  let next = performance.now() + 12,
    shown = false;
  const valid = () =>
    source === project &&
    target === layer() &&
    target.revision === revision &&
    (shown ? dialog.open && !!$('cancelFill') : !dialog.open);
  function checkpoint() {
    if (performance.now() < next) return;
    if (!shown) {
      shown = true;
      dialog.classList.add('filling');
      modal(
        'Заливка',
        '<p>Ищем границы области…</p><button class="secondary" id="cancelFill">Отмена</button>',
      );
      $('cancelFill').onclick = () => dialog.close();
    }
    return new Promise((resolve) =>
      setTimeout(() => {
        next = performance.now() + 10;
        resolve(valid());
      }, 0),
    );
  }
  try {
    const { active, reference, above } = fillReference(target, allLayers);
    const box = await floodPixels(active, reference, above, seed, color, opacity, tolerance, checkpoint);
    if (!valid() || !box) return;
    const layout = { w: box.w, h: box.h, parts: [{ ...box, u: 0, v: 0 }] };
    const backup = capturePixels(target.canvas, layout);
    ctx(target.canvas).putImageData(active, 0, 0, box.x, box.y, box.w, box.h);
    target.revision = ++revisionSerial;
    thumb(target);
    rememberColor(color);
    rememberPixels(target.id, layout, backup);
  } catch {
    toast('Не удалось залить область. Попробуйте уменьшить холст.');
  } finally {
    if (shown) {
      if (dialog.open && $('cancelFill')) dialog.close();
      dialog.classList.remove('filling');
    }
  }
}
