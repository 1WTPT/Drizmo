/* Canvas 2D brushes. Paint one stroke onto a fresh transparent surface.
   Overall opacity and the eraser's destination-out blend belong to the layer compositor. */
(() => {
  'use strict';
  const TAU = Math.PI * 2;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const lerp = (a, b, f) => a + (b - a) * f;
  const pressure = (p) => (Number.isFinite(p) && p > 0 ? Math.min(1, p) : 0.5);
  const defaults = { spray: 58, squeeze: 34, marker: 28, brush: 32, eraser: 45, pen: 12 };

  // Reuse a colorized stamp throughout a stroke. No pixel readback on the artwork.
  function radialStamp(color, stops, diameter) {
    const n = clamp(Math.ceil(diameter * 1.15), 32, 320);
    const surface =
      typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(n, n) : document.createElement('canvas');
    surface.width = surface.height = n;
    const c = surface.getContext('2d', { willReadFrequently: true });
    const g = c.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    for (const [r, a] of stops) g.addColorStop(r, 'rgba(0,0,0,' + a + ')');
    c.fillStyle = g;
    c.fillRect(0, 0, n, n);
    c.globalCompositeOperation = 'source-in';
    c.fillStyle = color;
    c.fillRect(0, 0, n, n);
    return surface;
  }

  function create(ctx, type, settings = {}, color = '#141414') {
    const size = clamp(+settings.size || defaults[type] || 12, 1, 240);
    const r = size * 0.5;
    const amount = (key, fallback) =>
      clamp(Number.isFinite(+settings[key]) ? +settings[key] : fallback, 0, 100) / 100;
    const hard = amount('hardness', 60);
    const scatter = amount('scatter', 52);
    const ink = amount('ink', 85);
    const drips = amount('drips', 58);
    const texture = amount('texture', type === 'marker' ? 25 : 45);
    const soft = amount('softness', 0);
    const angle = Number.isFinite(+settings.angle) ? (+settings.angle * Math.PI) / 180 : 0.75 * Math.PI;
    const cs = Math.cos(angle),
      sn = Math.sin(angle);
    // An optional seed lets a live settings preview retain the same grain between redraws.
    let seed = (settings.seed === undefined ? Math.random() * 4294967296 : +settings.seed) >>> 0;
    const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
    const signed = () => 2 * rand() - 1;
    let x,
      y,
      radius,
      active = false,
      lastTime,
      idle,
      travelled,
      nextDrip,
      hanging;
    const fine = size < 4 && (type === 'spray' || type === 'squeeze');
    let stamp;
    const fibers = [];

    if (type === 'spray' && !fine) {
      const core = 0.77 * hard * hard;
      stamp = radialStamp(
        color,
        [
          [0, 1],
          [core, 1],
          [lerp(core, 1, 0.3), 0.82],
          [lerp(core, 1, 0.62), 0.36],
          [lerp(core, 1, 0.86), 0.074],
          [1, 0],
        ],
        size,
      );
    } else if (type === 'eraser' && soft > 0 && size >= 3) {
      stamp = radialStamp(
        color,
        [
          [0, 1],
          [1 - soft, 1],
          [1 - soft * 0.79, 0.55],
          [1 - soft * 0.55, 0.21],
          [1 - soft * 0.28, 0.04],
          [1, 0],
        ],
        size,
      );
    } else if (type === 'squeeze' && !fine) {
      stamp = radialStamp(
        color,
        [
          [0, 1],
          [0.74 + 0.19 * ink, 1],
          [0.93 + 0.05 * ink, 0.8],
          [1, 0],
        ],
        size,
      );
    } else if (type === 'marker' && texture) {
      const count = Math.ceil(size * 0.94);
      for (let i = 0; i < count; i++) {
        fibers.push({
          u: size * ((i + rand()) / count - 0.5),
          v: signed() * r * 0.24,
          w: 0.5 + rand() * 1.4,
          a: 0.36 + 0.64 * rand(),
        });
      }
    } else if (type === 'brush' && texture) {
      const count = Math.ceil(10 + size * 1.6);
      for (let i = 0; i < count; i++) {
        const a = TAU * rand(),
          edge = rand();
        const d = 1 - texture * 0.49 + texture * 0.65 * edge;
        fibers.push({
          u: Math.cos(a) * d,
          v: Math.sin(a) * d,
          offset: signed() * Math.PI,
          w: (0.5 + rand() * 1.85) * (1.32 - edge * 0.77) * Math.min(1, size / 6),
          a: (0.55 + rand() * 0.45) * (1 - edge * 0.42),
        });
      }
    }

    function prepare() {
      ctx.save();
      ctx.fillStyle = ctx.strokeStyle = color;
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineCap = ctx.lineJoin = 'round';
    }
    function dot(cx, cy, rad) {
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, TAU);
      ctx.fill();
    }
    function line(x0, y0, x1, y1, width) {
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }

    // Stray aerosol particles are deposited in an annulus around the denser jet.
    function sprayDust(cx, cy, rad, load) {
      if (scatter <= 0) return;
      const scale = clamp(Math.sqrt(rad / 24), 0.43, 2.1);
      const n = Math.floor(load * scatter * (0.5 + 3.35 * rad) + rand());
      for (let i = 0; i < n; i++) {
        const a = rand() * TAU;
        const t = rand(),
          spread = t * t;
        const d = rad * (0.61 + hard * 0.16 + spread * (0.45 + scatter * 1.0)) + rand();
        const px = cx + Math.cos(a) * d,
          py = cy + Math.sin(a) * d;
        const sz = (0.47 + 1.39 * Math.pow(rand(), 3)) * scale * (rand() < 0.026 ? 1.95 : 1);
        ctx.globalAlpha = (0.24 + 0.67 * rand()) * (1 - 0.53 * spread);
        if (sz < 1.6) ctx.fillRect(px - sz / 2, py - sz / 2, sz, sz);
        else dot(px, py, sz * 0.5);
      }
    }
    function dab(cx, cy, rad, load, first = false) {
      if (fine) {
        // Sampling a radial bitmap just one pixel wide can miss every pixel center.
        ctx.globalAlpha = type === 'spray' ? 0.59 + hard * 0.3 : 0.52 + ink * 0.48;
        dot(cx, cy, Math.max(0.5, rad));
        if (type === 'spray') sprayDust(cx, cy, rad, load);
        return;
      }
      if (type === 'spray') {
        const jitter = rad * scatter * 0.039;
        const dx = cx + signed() * jitter,
          dy = cy + signed() * jitter;
        const a = first ? 0.6 + 0.34 * hard : 0.23 + 0.37 * hard;
        ctx.globalAlpha = 1 - Math.pow(1 - a, load);
        ctx.drawImage(stamp, dx - rad, dy - rad, rad * 2, rad * 2);
        sprayDust(cx, cy, rad, load);
      } else if (type === 'squeeze') {
        const a = first ? 0.56 + 0.44 * ink : 0.15 + 0.77 * ink;
        ctx.globalAlpha = 1 - Math.pow(1 - a, load);
        ctx.drawImage(stamp, cx - rad, cy - rad, rad * 2, rad * 2);
        const n = Math.floor(load * (0.095 * rad + 0.15) * ink + rand());
        for (let i = 0; i < n; i++) {
          const theta = TAU * rand(),
            dist = rad * (0.94 + Math.pow(rand(), 4) * 0.56);
          const sz = Math.min(0.095 * rad + 0.35, 0.33 + rand() * Math.sqrt(rad) * 0.24);
          ctx.globalAlpha = 0.64 + 0.36 * rand();
          dot(cx + Math.cos(theta) * dist, cy + Math.sin(theta) * dist, sz);
        }
      } else {
        ctx.globalAlpha = Math.min(1, load);
        ctx.drawImage(stamp, cx - rad, cy - rad, 2 * rad, 2 * rad);
      }
    }
    function radiusAt(pr) {
      if (type === 'spray') return r * (0.72 + 0.56 * pr);
      if (type === 'squeeze') return r * (0.69 + 0.62 * pr);
      return r;
    }

    // A wet nib accumulates a drop after travelling some distance, or sitting still.
    function interval() {
      return drips === 0
        ? Infinity
        : ((14 + size * 1.64) * (0.5 + 0.96 * rand())) / (drips * (0.5 + 0.58 * ink));
    }
    function drip(cx, cy, rad, held) {
      const width = Math.max(0.52, Math.pow(rad, 0.72) * (0.09 + 0.25 * rand()) * (0.62 + 0.53 * ink));
      const reach = Math.min(260, 10 + 6.4 * Math.pow(rad, 0.91));
      return {
        x: cx + signed() * rad * (held ? 0.48 : 0.76),
        y: cy + rad * 0.51,
        length:
          rad * 0.62 +
          reach *
            (0.36 + 1.02 * drips) *
            (0.46 + 0.68 * ink) *
            (held ? 1.38 : 0.18 + 1.35 * Math.pow(rand(), 1.7)),
        width,
        phase: TAU * rand(),
        tilt: signed() * 0.027,
        progress: 0,
      };
    }
    function grow(d, fraction, tip) {
      const count = Math.max(1, Math.ceil(((fraction - d.progress) * d.length) / 4));
      const left = [],
        right = [];
      let cx, cy;
      for (let i = 0; i <= count; i++) {
        const t = lerp(d.progress, fraction, i / count);
        const run = t * d.length;
        const width = d.width * (1 + 0.085 * Math.cos(run * 0.51 + d.phase) + 1.3 * Math.exp(-t * 14));
        cx = d.x + d.tilt * run + 0.43 * Math.sin(d.phase + run * 0.163) + 0.25 * Math.cos(run * 0.39);
        cy = d.y + run;
        left.push([cx - width, cy]);
        right.push([cx + width, cy]);
      }
      ctx.globalAlpha = 0.78 + 0.22 * ink;
      ctx.beginPath();
      ctx.moveTo(...left[0]);
      for (const pt of left) ctx.lineTo(...pt);
      for (const pt of right.reverse()) ctx.lineTo(...pt);
      ctx.closePath();
      ctx.fill();
      d.progress = fraction;
      if (tip) {
        ctx.beginPath();
        ctx.ellipse(cx, cy, d.width * 1.45, d.width * 1.97, 0, 0, TAU);
        ctx.fill();
      }
    }
    function finishDrip() {
      if (hanging) {
        grow(hanging, hanging.progress, true);
        hanging = null;
      }
    }
    function paintDabs(nx, ny, nr, dist) {
      if (fine) {
        ctx.globalAlpha = type === 'spray' ? 0.59 + hard * 0.3 : 0.52 + ink * 0.48;
        line(x, y, nx, ny, Math.max(1, radius + nr));
      }
      const stride = fine ? 2 : Math.max(0.55, Math.min(radius, nr) * (type === 'spray' ? 0.23 : 0.185));
      const count = Math.ceil(dist / stride);
      const load = dist / (stride * count);
      for (let i = 1; i <= count; i++) {
        const t = i / count,
          cx = lerp(x, nx, t),
          cy = lerp(y, ny, t),
          rad = lerp(radius, nr, t);
        if (!fine) dab(cx, cy, rad, load);
        else if (type === 'spray') sprayDust(cx, cy, rad, load);
        if (type === 'squeeze') {
          nextDrip -= dist / count;
          if (nextDrip <= 0) {
            grow(drip(cx, cy, rad, false), 1, true);
            nextDrip = interval();
          }
        }
      }
    }

    function marker(nx, ny) {
      // Sweep the full flat nib, including the thin side when moving along the long axis.
      const dx = nx - x,
        dy = ny - y;
      const du = dx * cs + dy * sn,
        dv = -dx * sn + dy * cs;
      const w = (du < 0 ? -1 : 1) * r,
        h = (dv < 0 ? -1 : 1) * Math.max(0.51, r * 0.26);
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.globalAlpha = 1 - 0.63 * texture;
      ctx.beginPath();
      ctx.moveTo(-w, h);
      ctx.lineTo(-w, -h);
      ctx.lineTo(w, -h);
      ctx.lineTo(du + w, dv - h);
      ctx.lineTo(du + w, dv + h);
      ctx.lineTo(du - w, dv + h);
      ctx.closePath();
      ctx.fill();
      for (const f of fibers) {
        ctx.globalAlpha = f.a;
        line(f.u, f.v, du + f.u, dv + f.v, f.w);
      }
    }

    function bristleBrush(nx, ny, nr, dist) {
      const body = 1 - texture * 0.43;
      if (dist > 0.001) {
        const u = ((y - ny) / dist) * body,
          v = ((nx - x) / dist) * body;
        ctx.beginPath();
        ctx.moveTo(x + u * radius, y + v * radius);
        ctx.lineTo(nx + u * nr, ny + v * nr);
        ctx.lineTo(nx - u * nr, ny - v * nr);
        ctx.lineTo(x - u * radius, y - v * radius);
        ctx.closePath();
        ctx.fill();
      }
      dot(nx, ny, nr * body);
      const phase = travelled / (3.5 + r * 0.84),
        next = phase + dist / (3.5 + r * 0.84);
      for (const f of fibers) {
        const a = radius * (1 + 0.055 * texture * Math.cos(phase + f.offset));
        const b = nr * (1 + 0.055 * texture * Math.cos(next + f.offset));
        ctx.globalAlpha = f.a;
        const width = Math.max(0.35, f.w * Math.sqrt(nr / r));
        if (dist === 0) dot(x + f.u * a, y + f.v * a, width * 0.5);
        else line(x + f.u * a, y + f.v * a, nx + f.u * b, ny + f.v * b, width);
      }
    }

    function start(cx, cy, pr) {
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
      if (active) end();
      active = true;
      x = cx;
      y = cy;
      const p = pressure(pr);
      idle = travelled = 0;
      radius = radiusAt(p);
      nextDrip = interval() * (0.12 + 0.43 * rand());
      prepare();
      if (type === 'marker') marker(x, y);
      else if (type === 'brush') {
        radius = Math.max(0.5, r * 0.81 * Math.pow(2 * p, 0.74));
        bristleBrush(x, y, radius, 0);
      } else if (stamp || fine) dab(x, y, radius, 1, true);
      else dot(x, y, r);
      ctx.restore();
      lastTime = performance.now();
    }
    function move(nx, ny, pr) {
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) return;
      if (!active) return start(nx, ny, pr);
      const dist = Math.hypot(nx - x, ny - y);
      if (dist < 0.001) return;
      const now = performance.now(),
        dt = now - lastTime;
      const np = pressure(pr);
      let nr = radiusAt(np);
      prepare();
      finishDrip();
      if (type === 'marker') marker(nx, ny);
      else if (type === 'brush') {
        const speed = dist / clamp(dt < 1 ? 8 : dt, 3, 45);
        const target = r * (0.38 + 0.66 / (1 + 0.23 * speed * speed)) * Math.pow(2 * np, 0.74);
        nr = Math.max(0.5, lerp(radius, target, 1 - Math.exp(-dist / (3 + 0.62 * r))));
        bristleBrush(nx, ny, nr, dist);
      } else if (stamp || fine) paintDabs(nx, ny, nr, dist);
      else line(x, y, nx, ny, size);
      ctx.restore();
      x = nx;
      y = ny;
      radius = nr;
      travelled += dist;
      idle = 0;
      lastTime = now;
    }
    function hold(ms = 35) {
      if (!active || (!stamp && !fine) || type === 'eraser' || idle >= 1450) return false;
      const duration = clamp(+ms || 0, 0, 120);
      if (!duration) return false;
      idle += duration;
      prepare();
      if (type === 'spray') {
        const load = (duration / 37) * Math.exp(-idle / 540);
        dab(x, y, radius, load);
      } else {
        if (idle < 380) dab(x, y, radius * (1 + (0.12 * ink * idle) / 380), duration / 45);
        const delay = 345 - 220 * drips;
        if (drips && idle > delay) {
          if (!hanging) hanging = drip(x, y, radius, true);
          const t = clamp((idle - delay) / 1000, 0, 1);
          if (hanging.progress < 1) grow(hanging, Math.pow(t, 0.8), t === 1);
        }
      }
      ctx.restore();
      return true;
    }
    function end() {
      if (!active) return;
      if (hanging) {
        prepare();
        finishDrip();
        ctx.restore();
      }
      active = false;
    }
    return { start, move, hold, end };
  }
  window.GraffitiBrushes = { create };
})();
