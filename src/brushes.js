/* A stroke may be painted in short runs. The optional cursor carries the
   sampling phase, ink distribution and bristle flex between runs. Each run
   starts on the shared endpoint. Opacity is applied once by the compositor. */
(() => {
  'use strict';
  const TAU = Math.PI * 2;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const mix = (a, b, t) => a + (b - a) * t;
  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  function random(seed) {
    return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  }
  // A preview gets a copy of the cursor, so it never consumes randomness
  // that belongs to a later committed dab.
  function sequence(state, key, seed) {
    let value = state[key] ?? seed;
    return () => {
      state[key] = value = (Math.imul(1664525, value) + 1013904223) >>> 0;
      return value / 4294967296;
    };
  }
  function circle(path, x, y, r) {
    path.moveTo(x + r, y);
    path.arc(x, y, r, 0, TAU);
  }
  function polyline(points) {
    const path = new Path2D();
    path.moveTo(points[0].x, points[0].y);
    for (const p of points) path.lineTo(p.x, p.y);
    return path;
  }
  function stroke(g, path, width, alpha = 1) {
    g.globalAlpha = alpha;
    g.lineWidth = width;
    g.stroke(path);
  }

  function roundTip(g, points, path, diameter, alpha = 1) {
    if (points.length > 1) return stroke(g, path, diameter, alpha);
    g.globalAlpha = alpha;
    g.beginPath();
    g.arc(points[0].x, points[0].y, diameter * 0.5, 0, TAU);
    g.fill();
  }

  // A swept disk of varying radius. Use the true common tangents between
  // adjacent disks. All subpaths wind the same way, even on a return stroke.
  function ribbon(points, factor = 1) {
    const path = new Path2D();
    let a;
    for (const b of points) {
      const br = b.r * factor;
      circle(path, b.x, b.y, br);
      if (a) {
        const ar = a.r * factor,
          d = dist(a, b);
        if (d > Math.abs(ar - br) + 0.0001) {
          const u = (b.x - a.x) / d,
            v = (b.y - a.y) / d;
          const s = (ar - br) / d,
            t = Math.sqrt(1 - s * s);
          const ax = u * s + v * t,
            ay = v * s - u * t;
          const bx = u * s - v * t,
            by = v * s + u * t;
          path.moveTo(a.x + ar * ax, a.y + ar * ay);
          path.lineTo(b.x + br * ax, b.y + br * ay);
          path.lineTo(b.x + br * bx, b.y + br * by);
          path.lineTo(a.x + ar * bx, a.y + ar * by);
          path.closePath();
        }
      }
      a = b;
    }
    return path;
  }

  // The marker sweeps a solid chisel. Its grain lives outside the core, so
  // filling an outline cannot create a grid of semi-transparent seams.
  function marker(g, points, r, angle, texture, seed) {
    const u = Math.cos(angle),
      v = Math.sin(angle);
    const h = Math.max(0.5, r * 0.26);
    const corner = Math.min(h * 0.7, 0.22 + r * 0.047);
    const w = Math.max(0.05, r - corner),
      half = h - corner;
    const path = new Path2D();
    const local = points.map((p) => ({ x: p.x * u + p.y * v, y: p.y * u - p.x * v }));
    let a = local[0];
    path.rect(a.x - w, a.y - half, 2 * w, 2 * half);
    for (let i = 1; i < local.length; i++) {
      const b = local[i],
        left = b.x < a.x ? b : a,
        right = left === a ? b : a;
      if (right.y >= left.y) {
        path.moveTo(left.x - w, left.y - half);
        path.lineTo(left.x + w, left.y - half);
        path.lineTo(right.x + w, right.y - half);
        path.lineTo(right.x + w, right.y + half);
        path.lineTo(right.x - w, right.y + half);
        path.lineTo(left.x - w, left.y + half);
      } else {
        path.moveTo(left.x - w, left.y - half);
        path.lineTo(right.x - w, right.y - half);
        path.lineTo(right.x + w, right.y - half);
        path.lineTo(right.x + w, right.y + half);
        path.lineTo(left.x + w, left.y + half);
        path.lineTo(left.x - w, left.y + half);
      }
      path.closePath();
      a = b;
    }
    g.rotate(angle);
    g.fill(path);
    stroke(g, path, corner * 2);
    if (texture <= 0 || r < 2) return;
    const rnd = random(seed),
      strand = polyline(local);
    const n = Math.ceil(2 + texture * Math.min(10, r * 0.48));
    for (const x of [-1, 1]) {
      for (const y of [-1, 1]) {
        for (let i = 0; i < n; i++) {
          const edge = (i + rnd()) / n;
          const reach = texture * Math.min(r * 0.14, 4.5) * edge;
          g.save();
          g.translate(x * (r - 0.32 + reach), y * (h - 0.35 + reach * (rnd() - 0.3)));
          stroke(g, strand, 0.42 + rnd() * 0.87, (0.25 + rnd() * 0.64) * (1 - edge * 0.58));
          g.restore();
        }
      }
    }
  }

  function bristles(g, points, r, texture, seed, state) {
    const rnd = random(seed);
    let previous = state.started ? points[0] : null,
      width = state.width,
      length = state.length || 0;
    const track = [];
    function add(p) {
      const d = previous ? dist(previous, p) : 0;
      const speed = previous ? d / Math.max(p.t - previous.t, 0.25) : 1;
      const target = r * (0.35 + 0.68 / (1 + 0.34 * speed ** 1.35)) * (2 * p.p) ** 0.72;
      width = Math.max(0.48, previous ? mix(width, target, 1 - Math.exp(-d / (4 + 0.56 * r))) : target);
      previous = p;
      length += d;
      track.push({ x: p.x, y: p.y, r: width, phase: length / (5 + r * 0.84) });
    }
    // Sparse mouse events and ruler segments still need intermediate samples
    // for flex and pressure, without changing the speed of the brush.
    add(points[0]);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      const steps = Math.ceil(dist(a, b) / clamp(r * 0.42, 4, 12));
      for (let j = 1; j < steps; j++) {
        const t = j / steps;
        add({ x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), p: mix(a.p, b.p, t), t: mix(a.t, b.t, t) });
      }
      add(b);
    }
    state.width = width;
    state.length = length;
    const grain = texture * Math.min(1, r / 3);
    g.fill(ribbon(track, 1 - grain * 0.33));
    if (!grain) return;
    // Each group of hairs follows the same trajectory with an independent
    // offset and flex. A single path per hair avoids dotted joins.
    const n = Math.ceil((18 + Math.min(88, r * 2.1)) * (0.6 + 0.55 * grain));
    for (let i = 0; i < n; i++) {
      const a = ((i + rnd()) / n) * TAU;
      const edge = rnd() ** 1.8;
      const spread = 1 - grain * 0.38 + edge * grain * 0.55;
      const u = Math.cos(a) * spread,
        v = Math.sin(a) * spread;
      const offset = rnd() * TAU,
        freq = 0.58 + rnd() * 0.82;
      const strand = new Path2D();
      for (const p of track) {
        const flex = Math.cos(p.phase * freq + offset);
        const lift = edge * 0.27 * Math.max(0, Math.sin(p.phase * 1.41 + a + offset)) ** 2;
        const f = p.r * (1 + grain * (0.06 * flex + 0.035 * Math.sin(2.2 * p.phase + a) - lift));
        const bend = grain * p.r * Math.sin(p.phase + offset) * 0.042;
        strand.lineTo(p.x + u * f - v * bend, p.y + v * f + u * bend);
      }
      const size = clamp(Math.sqrt(r / 17), 0.4, 1.9);
      stroke(
        g,
        strand,
        size * (0.62 + rnd() * 2.05) * (1 - 0.59 * edge),
        (0.52 + rnd() * 0.48) * (1 - edge * 0.54),
      );
    }
  }

  // Dab positions are a function of distance, never of the device's event rate.
  function sample(points, pitch, visit, remaining) {
    let a = points[0],
      next = remaining ?? pitch;
    if (remaining == null) visit(a.x, a.y, a.p, a.t, true);
    for (let i = 1; i < points.length; i++) {
      const b = points[i],
        d = dist(a, b);
      for (; next <= d; next += pitch) {
        const k = next / d;
        visit(mix(a.x, b.x, k), mix(a.y, b.y, k), mix(a.p, b.p, k), mix(a.t, b.t, k), false);
      }
      next -= d;
      a = b;
    }
    return next;
  }
  function jet(color, r, hard) {
    const n = clamp(Math.ceil(r * 3.5), 48, 512),
      m = n / 2;
    const stamp = document.createElement('canvas');
    stamp.width = stamp.height = n;
    const g = stamp.getContext('2d', window.DrizmoMobile?.canvasOptions),
      gradient = g.createRadialGradient(m, m, 0, m, m, m);
    const core = 0.83 * hard ** 2;
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      const a = (1 - t * t * (3 - 2 * t)) ** (1.2 + 1.55 * (1 - hard));
      gradient.addColorStop(mix(core, 1, t), 'rgba(0,0,0,' + a + ')');
    }
    g.fillStyle = gradient;
    g.fillRect(0, 0, n, n);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, n, n);
    return stamp;
  }

  // Pre-render several independent bursts into a small atlas. Reuse them on
  // subsequent frames rather than rasterizing thousands of specks on every
  // mouse move. Only the most recent nozzle is cached, bounded to ~4 MP.
  let cachedNozzle;
  function nozzle(color, r, hard, scatter) {
    const key = [color, r, hard, scatter].join('/');
    if (cachedNozzle?.key === key) return cachedNozzle;
    const core = jet(color, r, hard),
      fine = r < 2.5;
    const reach = scatter ? 1.08 + hard * 0.22 + scatter * 1.12 : 1.02;
    const width = 2 * (reach * r + 3);
    const cols = scatter ? (width > 400 ? 3 : 5) : 1;
    const n = Math.min(Math.floor(2048 / cols), Math.ceil(width * 2.1));
    const sheet = document.createElement('canvas');
    sheet.width = sheet.height = n * cols;
    const g = sheet.getContext('2d', window.DrizmoMobile?.canvasOptions),
      dust = random(1485827);
    const scale = clamp(Math.sqrt(r / 22), 0.44, 1.9);
    const flow = 0.17 + hard * 0.41;
    for (let k = 0; k < cols ** 2; k++) {
      g.save();
      g.translate(((k % cols) + 0.5) * n, (Math.floor(k / cols) + 0.5) * n);
      g.scale(n / width, n / width);
      if (!fine) {
        g.globalAlpha = flow;
        g.drawImage(core, -r, -r, r * 2, r * 2);
      }
      g.fillStyle = color;
      const count = Math.floor(scatter * (1.2 + r * 3.1) + dust());
      for (let j = 0; j < count; j++) {
        const a = TAU * dust(),
          f = dust() ** 2.25;
        const d = r * (0.55 + 0.22 * hard + (0.4 + scatter * 1.12) * f);
        const size = scale * (0.23 + 0.64 * dust() ** 3) * (dust() < 0.021 ? 1.96 : 1);
        g.globalAlpha = (0.24 + 0.73 * dust()) * (1 - 0.66 * f);
        g.beginPath();
        g.arc(Math.cos(a) * d, Math.sin(a) * d, size, 0, TAU);
        g.fill();
      }
      g.restore();
    }
    cachedNozzle = { key, sheet, n, cols, width, core, flow };
    return cachedNozzle;
  }
  function aerosol(g, points, r, hard, scatter, stamp, seed, state) {
    const rnd = sequence(state, 'spraySeed', seed);
    const { sheet, n, cols, width, core, flow } = stamp;
    const fine = r < 2.5;
    if (fine)
      roundTip(g, points, polyline(points), Math.max(1, 2 * r * (0.58 + hard * 0.42)), 0.71 + 0.29 * hard);
    let index = state.jetIndex ?? 0;
    function dab(x, y, p, time, first, load = 1) {
      const factor = 0.69 + p * 0.62,
        rad = r * factor;
      if (first && !fine) {
        g.globalAlpha = (0.53 + hard * 0.42 - flow) / (1 - flow);
        g.drawImage(core, x - rad, y - rad, rad * 2, rad * 2);
      }
      const d = width * factor,
        jitter = rad * scatter * 0.038;
      index = (index + 1 + Math.floor(rnd() * (cols ** 2 - 1))) % cols ** 2;
      g.globalAlpha = load;
      g.drawImage(
        sheet,
        (index % cols) * n,
        Math.floor(index / cols) * n,
        n,
        n,
        x - d / 2 + (rnd() - 0.5) * jitter,
        y - d / 2 + (rnd() - 0.5) * jitter,
        d,
        d,
      );
    }
    state.dabGap = sample(points, Math.max(0.85, r * 0.158), dab, state.dabGap);
    for (let i = state.started ? 1 : 0; i < points.length; i++) {
      const p = points[i];
      for (let ms = 0; ms < p.hold; ms += 32) {
        dab(p.x, p.y, p.p, p.t, false, Math.min(1, (p.hold - ms) / 32) * Math.exp(-ms / 680));
      }
    }
    state.jetIndex = index;
  }

  function squeeze(g, points, r, ink, drips, seed, state) {
    const drops = [],
      rnd = sequence(state, 'dropSeed', seed),
      // A pause must keep its original shape as the stroke grows past it.
      heldRandom = sequence(state, 'heldSeed', seed ^ 0x724db3c1),
      speck = sequence(state, 'speckSeed', seed ^ 0xd39a6d4b);
    const radius = (p) => Math.max(0.5, r * (0.67 + p * 0.66) * (0.83 + ink * 0.2));
    const track = points.map((p) => ({ ...p, r: radius(p.p) }));
    // Soaked felt leaves a dense centre, a thin wet rim and a few satellites.
    const core = ribbon(track);
    g.globalAlpha = Math.min(1, 0.5 + ink * 0.65);
    g.fill(core);
    if (r >= 2) {
      stroke(g, core, Math.min(2.2, r * 0.105), 0.12 + ink * 0.24);
      state.speckGap = sample(
        points,
        Math.max(1.1, 0.28 * r),
        (x, y, p) => {
          const rad = radius(p);
          const n = Math.floor(speck() + ink * (0.54 + rad * 0.092));
          for (let j = 0; j < n; j++) {
            const theta = TAU * speck(),
              d = rad * (0.96 + 0.69 * speck() ** 4);
            const sz = Math.min(rad * 0.11, 0.27 + Math.sqrt(rad) * 0.33 * speck() ** 2);
            g.globalAlpha = (0.49 + 0.51 * speck()) * (0.3 + 0.7 * ink);
            g.beginPath();
            g.arc(x + Math.cos(theta) * d, y + Math.sin(theta) * d, sz, 0, TAU);
            g.fill();
          }
        },
        state.speckGap,
      );
    }
    function drop(x, y, rad, time, held) {
      const nextValue = held ? heldRandom : rnd;
      const width = Math.max(0.55, rad ** 0.74 * (0.143 + 0.253 * nextValue()) * (0.72 + 0.45 * ink));
      const reach = Math.min(270, 11 + 6.25 * rad ** 0.94);
      const run =
        reach * (0.37 + drips) * (0.4 + ink * 0.7) * (held ? 1.42 : 0.21 + 1.13 * nextValue() ** 1.62);
      const length = run + 0.57 * rad;
      drops.push({
        x: x + (nextValue() - 0.5) * rad * (held ? 0.65 : 1.32),
        y: y + rad * 0.53,
        width,
        length,
        root: 0.18 * rad + 1.62 * width,
        phase: TAU * nextValue(),
        tilt: (nextValue() - 0.5) * 0.049,
        born: time + (held ? 0 : 25 + nextValue() * 95),
        duration: clamp(470 + Math.sqrt(length) * (84 + 55 * nextValue()), 620, 2900),
        alpha: Math.min(1, 0.56 + 0.54 * ink),
      });
    }
    if (drips) {
      const interval = () => ((14 + r * 3.3) * (0.56 + 0.99 * rnd())) / (drips * (0.56 + 0.55 * ink));
      let next = state.dropGap ?? interval() * (0.12 + 0.34 * rnd());
      for (let i = 1; i < points.length; i++) {
        const a = track[i - 1],
          b = track[i],
          d = dist(a, b);
        for (; next <= d; next += interval()) {
          const t = next / d;
          drop(mix(a.x, b.x, t), mix(a.y, b.y, t), mix(a.r, b.r, t), mix(a.t, b.t, t), false);
        }
        next -= d;
      }
      state.dropGap = next;
    }
    for (let i = state.started ? 1 : 0; i < track.length; i++) {
      const p = track[i];
      if (!p.hold) continue;
      g.beginPath();
      g.arc(p.x, p.y, p.r * (1 + 0.155 * ink * Math.min(1, p.hold / 430)), 0, TAU);
      g.globalAlpha = Math.min(1, 0.56 + ink * 0.6);
      g.fill();
      const delay = 285 - 180 * drips;
      if (drips && p.hold >= delay) drop(p.x, p.y, p.r, p.t + 65 + delay, true);
    }
    return drops;
  }

  // Rebuild the liquid front from its age, never from a count of frames.
  // The meniscus moves with the bead instead of stamping a row of circles.
  function paintDrops(g, drops, color, now = Infinity) {
    g.save();
    g.fillStyle = color;
    for (const d of drops) {
      if (now <= d.born) continue;
      const t = Math.min(1, (now - d.born) / d.duration);
      const run = d.length * (t * t * (3 - 2 * t) * 0.62 + (1 - (1 - t) ** 2.3) * 0.38);
      const w = d.width,
        wave = Math.min(1.75, 0.22 + w * 0.31);
      const x = (s) =>
        d.x + d.tilt * s + wave * (Math.sin(d.phase + s * 0.085) + 0.28 * Math.cos(s * 0.18 + d.phase));
      const width = (s) =>
        w *
        (0.89 - 0.12 * (s / d.length) + 0.046 * Math.sin(d.phase + s * 0.35) + 1.9 * Math.exp(-s / d.root));
      const tipX = x(run),
        tipY = d.y + run;
      const bead = w * (1.63 + 0.24 * Math.sin(Math.PI * t));
      const neck = Math.max(0, run - 2.4 * bead);
      const n = Math.max(1, Math.ceil(neck / 2.6));
      g.globalAlpha = d.alpha;
      g.beginPath();
      for (let i = 0; i <= n; i++) {
        const s = (neck * i) / n;
        g.lineTo(x(s) - width(s), d.y + s);
      }
      g.bezierCurveTo(x(neck) - width(neck), tipY - bead, tipX - bead, tipY - bead, tipX - bead, tipY);
      g.ellipse(tipX, tipY, bead, bead * 1.22, 0, Math.PI, 0, true);
      g.bezierCurveTo(
        tipX + bead,
        tipY - bead,
        x(neck) + width(neck),
        tipY - bead,
        x(neck) + width(neck),
        d.y + neck,
      );
      for (let i = n; i >= 0; i--) {
        const s = (neck * i) / n;
        g.lineTo(x(s) + width(s), d.y + s);
      }
      g.closePath();
      g.fill();
    }
    g.restore();
  }

  // Concentric full paths give a speed-independent feather, including turns
  // and end caps. The alphas integrate to a smooth falloff and a clean centre.
  function round(g, points, r, soft) {
    const path = polyline(points);
    if (!soft || r < 1) {
      roundTip(g, points, path, r * 2);
      return;
    }
    const n = clamp(Math.ceil(r * soft * 1.55), 8, 64);
    let last = 0;
    for (let i = 1; i <= n; i++) {
      const t = i / n,
        alpha = t * t * (3 - 2 * t);
      roundTip(
        g,
        points,
        path,
        Math.max(0.8, r * 2 * (1 - ((i - 0.5) / n) * soft)),
        (alpha - last) / (1 - last),
      );
      last = alpha;
    }
  }

  function create(type, s, color) {
    const r = clamp(s.size, 1, 240) / 2;
    const seed = (s.seed ?? Math.random() * 4294967296) >>> 0;
    const stamp = type === 'spray' ? nozzle(color, r, s.hardness / 100, s.scatter / 100) : null;
    // Replaying the same input (live stabilizer, high-resolution commit,
    // settings preview) must yield identical texture and droplet locations.
    return (g, points, state = {}) => {
      g.save();
      g.globalAlpha = 1;
      g.fillStyle = g.strokeStyle = color;
      g.lineCap = g.lineJoin = 'round';
      let drops = [];
      if (type === 'marker') marker(g, points, r, (s.angle * Math.PI) / 180, s.texture / 100, seed);
      else if (type === 'brush') bristles(g, points, r, s.texture / 100, seed, state);
      else if (type === 'spray') aerosol(g, points, r, s.hardness / 100, s.scatter / 100, stamp, seed, state);
      else if (type === 'squeeze') drops = squeeze(g, points, r, s.ink / 100, s.drips / 100, seed, state);
      else round(g, points, r, (s.softness || 0) / 100);
      state.started = true;
      g.restore();
      return drops;
    };
  }
  window.GraffitiBrushes = { create, paintDrops };
})();
