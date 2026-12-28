/* Coordinates are in canvas pixels. Filter distances are in screen pixels so
   zooming in lets the artist make smaller turns. Pressure and time travel with
   the path, independent of how many pointer events arrived in one frame. */
(() => {
  'use strict';
  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const mix = (a, b, t) => a + (b - a) * t;
  const at = (a, b, t) => ({
    x: mix(a.x, b.x, t),
    y: mix(a.y, b.y, t),
    p: mix(a.p, b.p, t),
    t: mix(a.t, b.t, t),
    s: a.s == null ? undefined : mix(a.s, b.s, t),
  });

  function snap(a, b) {
    const angle = Math.PI / 12;
    const theta = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / angle) * angle;
    const r = dist(a, b);
    return { ...b, x: a.x + r * Math.cos(theta), y: a.y + r * Math.sin(theta) };
  }

  // Use a chord only if every sample is inside its corridor, with no substantial
  // reversal. A loop and the return stroke of a letter must stay intact.
  function straight(points, tolerance) {
    const a = points[0],
      b = points.at(-1),
      length = dist(a, b);
    if (length < tolerance * 5) return false;
    const u = (b.x - a.x) / length,
      v = (b.y - a.y) / length;
    let furthest = 0;
    for (const pt of points) {
      const x = pt.x - a.x,
        y = pt.y - a.y,
        along = u * x + v * y;
      if (Math.abs(x * v - y * u) > tolerance || along < furthest - tolerance * 1.4) return false;
      furthest = Math.max(furthest, along);
    }
    return true;
  }

  // Only a short tail of the input can change when a new point is added.
  // Resample by distance, ignoring tiny back-and-forth movements of the tip.
  function resample(points, step) {
    const knots = [points[0]];
    let a = points[0],
      remaining = step;
    for (let i = 1; i < points.length; i++) {
      const b = points[i],
        length = dist(a, b);
      if (length < step * 0.48 && i < points.length - 1) continue;
      for (; remaining < length; remaining += step) knots.push(at(a, b, remaining / length));
      remaining -= length;
      a = b;
    }
    if (knots.length > 1 && dist(knots.at(-1), a) < step * 0.45) knots.pop();
    knots.push(a);
    return knots;
  }

  // Reflection at each end pins the first and last pixel. A symmetric
  // window also avoids the trailing segment of a one-way low-pass filter.
  function kernel(sigma, quadratic) {
    const span = Math.ceil(sigma * 3.1);
    const w = [1];
    let m0 = 1,
      m2 = 0,
      m4 = 0;
    for (let j = 1; j <= span; j++) {
      w[j] = Math.exp(-0.5 * (j / sigma) ** 2);
      m0 += 2 * w[j];
      m2 += 2 * w[j] * j ** 2;
      m4 += 2 * w[j] * j ** 4;
    }
    // The local quadratic fit has zero second moment. Broad arcs retain
    // their curvature even at high stabilization settings.
    for (let j = 0; j <= span; j++) {
      w[j] *= quadratic ? (m4 - m2 * j * j) / (m0 * m4 - m2 * m2) : 1 / m0;
    }
    return w;
  }
  function convolve(knots, i, w) {
    const n = knots.length - 1,
      q = knots[i];
    let x = q.x * w[0],
      y = q.y * w[0],
      p = q.p * w[0];
    for (let j = 1; j < w.length; j++) {
      const a = knots[Math.abs(i - j)],
        b = knots[n - Math.abs(n - i - j)];
      x += w[j] * ((i < j ? 2 * knots[0].x - a.x : a.x) + (i + j > n ? 2 * knots[n].x - b.x : b.x));
      y += w[j] * ((i < j ? 2 * knots[0].y - a.y : a.y) + (i + j > n ? 2 * knots[n].y - b.y : b.y));
      p += w[j] * (a.p + b.p);
    }
    return { x, y, p, t: q.t, s: q.s };
  }
  function filter(knots, strength) {
    const n = knots.length - 1;
    if (n < 3) return knots;
    const w = kernel(Math.min(n / 3.1, 0.72 + 1.04 * strength), false);
    const blend = Math.min(1, 4 * strength);
    return knots.map((q, i) => {
      if (!i || i === n) return q;
      const pt = convolve(knots, i, w);
      return {
        x: mix(q.x, pt.x, blend),
        y: mix(q.y, pt.y, blend),
        p: mix(q.p, pt.p, blend * 0.52),
        t: q.t,
        s: q.s,
      };
    });
  }

  // Remeasure distance on the cleaned stroke so jitter does not consume the
  // filter's reach. Select a shorter window at loops and sharp reversals.
  function refit(points, strength, step) {
    if (strength < 0.3 || points.length < 6) return points;
    const knots = resample(points, step);
    const n = knots.length - 1;
    if (n < 6) return points;
    const max = Math.min(1.4 + (17.7 * strength ** 4) / (1 + 1.6 * Math.max(0, strength - 0.86)), n / 6);
    const fits = [];
    for (let sigma = max; sigma >= 0.9; sigma *= 0.69) {
      fits.push({ span: Math.max(2, Math.round(sigma * 2.05)), w: kernel(sigma, true) });
    }
    return knots.map((q, i) => {
      if (!i || i === n) return q;
      let start = 0;
      // A very wide window can span a whole small loop and miss its turn.
      for (let j = fits.length - 1; j > 0; j--) {
        const reach = fits[j].span;
        if (reach < 4 || i < reach || i + reach > n) continue;
        const a = knots[i - reach],
          b = knots[i + reach];
        if (dist(a, b) < 0.41 * (dist(a, q) + dist(q, b))) {
          start = j;
          break;
        }
      }
      for (let j = start; j < fits.length; j++) {
        const { span, w } = fits[j];
        const a = Math.max(0, i - span),
          b = Math.min(n, i + span);
        // Estimate the direction change on each arm, not the accumulated
        // noise along it. A shaky but broad curve still gets the full fit.
        const l = knots[(a + i) >> 1],
          r = knots[(i + b) >> 1];
        const reach = dist(knots[a], l) + dist(l, q) + dist(q, r) + dist(r, knots[b]);
        const ratio = dist(knots[a], knots[b]) / Math.max(reach, (b - a) * step * 0.78);
        if (ratio < 0.53) continue;
        const pt = convolve(knots, i, w);
        if (ratio >= 0.76) return { ...pt, p: q.p };
        const local = j + 1 < fits.length ? convolve(knots, i, fits[j + 1].w) : q;
        const k = (ratio - 0.53) / 0.23;
        return { ...q, x: mix(local.x, pt.x, k), y: mix(local.y, pt.y, k) };
      }
      return q;
    });
  }

  // Flatten cubic Hermite spans only where their curvature needs extra samples.
  function interpolate(knots) {
    const result = [knots[0]];
    for (let i = 1; i < knots.length; i++) {
      const a = knots[i - 2] || knots[0],
        b = knots[i - 1],
        c = knots[i],
        d = knots[i + 1] || c;
      const dx = c.x - b.x,
        dy = c.y - b.y;
      const u = Math.hypot(dx, dy) / (dist(a, b) + Math.hypot(dx, dy) || 1);
      const v = Math.hypot(dx, dy) / (dist(c, d) + Math.hypot(dx, dy) || 1);
      const ax = (c.x - a.x) * u - dx,
        ay = (c.y - a.y) * u - dy;
      const bx = dx - (d.x - b.x) * v,
        by = dy - (d.y - b.y) * v;
      const count = Math.min(12, Math.ceil(Math.sqrt(2 * (Math.hypot(ax, ay) + Math.hypot(bx, by)))));
      for (let j = 1; j < count; j++) {
        const t = j / count,
          q = at(b, c, t);
        q.x += t * (1 - t) * mix(ax, bx, t);
        q.y += t * (1 - t) * mix(ay, by, t);
        result.push(q);
      }
      result.push(c);
    }
    return result;
  }

  const unitAt = (scale) => 1 / Math.max(0.25, Math.min(scale, 3));

  // Leave the part that can still change under the two smoothing kernels
  // editable. Distances are in document space, independent of frame rate.
  function reach(level, scale) {
    if (!level) return 0;
    const k = level / 100;
    const step = Math.max(0.68, (0.92 + 2.5 * k * k) * unitAt(scale));
    const first = Math.ceil(3.1 * (0.72 + 1.04 * k));
    const second = k < 0.3 ? 0 : Math.ceil(3.1 * (1.4 + (17.7 * k ** 4) / (1 + 1.6 * Math.max(0, k - 0.86))));
    return (first + second + 4) * step;
  }
  function isStraight(points, level, scale) {
    return level >= 75 && straight(points, (2 + (level - 75) * 0.42) * unitAt(scale));
  }

  function trace(points, level, scale = 1, allowStraight = true) {
    if (points.length < 3 || level <= 0) return points;
    const k = level / 100,
      unit = unitAt(scale);
    if (allowStraight && isStraight(points, level, scale)) {
      // Project pressure samples onto the chord instead of discarding the tilt
      // in pressure from a stylus at the beginning or end of a stroke.
      const a = points[0],
        b = points.at(-1),
        r = dist(a, b);
      let t = 0;
      return points.map((p) => {
        t = Math.min(1, Math.max(t, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (r * r)));
        return { ...p, x: mix(a.x, b.x, t), y: mix(a.y, b.y, t) };
      });
    }
    const step = Math.max(0.68, (0.92 + 2.5 * k * k) * unit);
    return interpolate(refit(filter(resample(points, step), k), k, step));
  }
  window.DrizmoGuide = { trace, snap, reach, isStraight };
})();
