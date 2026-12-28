'use strict';
const viewport = $('viewport'),
  board = $('board'),
  cursor = $('cursor'),
  handles = $('handles');
let zoom = 1,
  base = 1,
  dx = 0,
  dy = 0,
  ox = 0,
  oy = 0,
  scale = 1,
  space = false,
  gesture = null;
const points = new Map();
let nodes = [],
  over = null,
  touches = null,
  pinch = null,
  pinchFrame = 0,
  stylusId = null;
function metrics() {
  if (window.DrizmoMobile) return DrizmoMobile.metrics();
  const r = viewport.getBoundingClientRect(),
    left = $('railSpace').offsetWidth > r.width * 0.55 ? 12 : $('railSpace').offsetWidth;
  const gap = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--gap'));
  const bottom = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--bottom'));
  const top = left === 12 ? 49 : gap + 5;
  return { x: left, y: top, w: r.width - left - gap - 5, h: r.height - bottom - top };
}
function layout() {
  if (!project) return;
  const a = metrics();
  base = Math.min(a.w / project.width, a.h / project.height);
  scale = Math.max(0.01, base * zoom);
  const w = project.width * scale,
    h = project.height * scale;
  dx = clamp(dx, -(w + a.w) / 2 + 48, (w + a.w) / 2 - 48);
  dy = clamp(dy, -(h + a.h) / 2 + 48, (h + a.h) / 2 - 48);
  ox = Math.round(a.x + (a.w - w) / 2 + dx);
  oy = Math.round(a.y + (a.h - h) / 2 + dy);
  Object.assign(board.style, { left: ox + 'px', top: oy + 'px', width: w + 'px', height: h + 'px' });
  $('zoom').textContent = Math.round(zoom * 100) + '%';
  if (nodes.length) renderPath();
}
function fitBoard() {
  dx = dy = 0;
  zoom = 1;
  layout();
}
function setZoom(value, anchor) {
  const next = clamp(value, 0.2, 12),
    a = metrics(),
    r = next / zoom;
  const x = anchor ? anchor.x - a.x - a.w / 2 : 0,
    y = anchor ? anchor.y - a.y - a.h / 2 : 0;
  dx = x - (x - dx) * r;
  dy = y - (y - dy) * r;
  zoom = next;
  layout();
}
new ResizeObserver(layout).observe(viewport);
const local = (e, r = viewport.getBoundingClientRect()) => ({
  x: e.clientX - r.left,
  y: e.clientY - r.top,
});
function position(p) {
  return { x: (p.x - ox) / scale, y: (p.y - oy) / scale };
}
const inside = (p) => p.x >= 0 && p.y >= 0 && p.x < project.width && p.y < project.height;
const pressure = (e, last = 0.5) => (e.pointerType === 'pen' ? e.pressure || last : 0.5);
function syncCursor(p, alt = false) {
  cursor.hidden = true;
  board.style.cursor = '';
  viewport.style.cursor =
    gesture?.type === 'pan' ? 'grabbing' : space || tool === 'hand' ? 'grab' : 'default';
  if (!p || gesture?.type === 'pan' || space || tool === 'hand' || pinch || !inside(position(p))) return;
  if (alt || ['picker', 'pen', 'fill'].includes(tool)) {
    board.style.cursor = 'crosshair';
    return;
  }
  board.style.cursor = 'none';
  cursor.hidden = false;
  const d = Math.max(5, settings[tool].size * scale);
  const chisel = tool === 'marker' && d >= 7;
  Object.assign(cursor.style, {
    left: p.x + 'px',
    top: p.y + 'px',
    width: d + 'px',
    height: (chisel ? Math.max(2, d * 0.26) : d) + 'px',
    borderRadius: chisel ? '12%' : '50%',
    rotate: chisel ? settings.marker.angle + 'deg' : '0deg',
    transform: 'none',
    translate: '-50% -50%',
  });
}
function sampleColor(p) {
  const g = ctx(surface(1, 1)),
    x = Math.floor(p.x),
    y = Math.floor(p.y);
  g.drawImage($('bg'), x, y, 1, 1, 0, 0, 1, 1);
  for (const l of project.layers)
    if (l.visible) {
      g.globalAlpha = l.opacity / 100;
      if (wet?.layer === l && !painting) {
        g.drawImage(composite, Math.floor(x * previewScale), Math.floor(y * previewScale), 1, 1, 0, 0, 1, 1);
      } else g.drawImage(l.canvas, x, y, 1, 1, 0, 0, 1, 1);
    }
  const data = g.getImageData(0, 0, 1, 1).data;
  if (!data[3]) return toast('Здесь прозрачный фон');
  const hex = '#' + Array.from(data.slice(0, 3), (n) => n.toString(16).padStart(2, '0')).join('');
  setColor(hex);
  toast('Выбран цвет ' + ink);
}
function startPaint(p, e) {
  const s = settings[tool],
    now = e.timeStamp || performance.now();
  const a = { ...p, p: pressure(e), t: now, s: 0 };
  const level = s.mode === 'smooth' ? s.stability : 0;
  const span = Math.max(36, Math.min(164, 56 / Math.max(0.25, scale)));
  beginStroke();
  gesture = {
    type: s.mode === 'line' || e.shiftKey ? 'line' : 'paint',
    id: e.pointerId,
    paint: GraffitiBrushes.create(tool, { ...s }, ink),
    from: a,
    last: a,
    raw: [a],
    area: bounds(a),
    level,
    guard: DrizmoGuide.reach(level, scale),
    start: 0,
    batch: Math.max(span, Math.min(s.size * 1.24, 160)),
    margin: brushMargin(tool, s.size),
    size: s.size,
    cursor: {},
    keepCoverage:
      (tool === 'eraser' && s.softness > 0) ||
      (tool === 'squeeze' && s.ink < 77) ||
      (tool === 'marker' && s.size <= 2),
    drops: [],
    anchor: null,
    scale,
    idle: tool === 'spray' || tool === 'squeeze',
    dirty: true,
  };
  queueFrame();
}
function paintMove(p, e, final = false) {
  const op = gesture;
  const time = Math.max(op.last.t, e.timeStamp || performance.now());
  // Keep the release pressure of a pen from jumping back to mouse pressure.
  p = { ...p, p: final ? op.last.p : pressure(e, op.last.p), t: time };
  if (op.type === 'line' && (e.ctrlKey || window.drizmoSnap)) p = DrizmoGuide.snap(op.from, p);
  const delta = Math.hypot(p.x - op.last.x, p.y - op.last.y);
  if (delta < 0.025) return;
  if (op.type === 'paint') {
    p.s = op.last.s + delta;
    if (op.idle) {
      op.last.hold = dwell(time - op.last.t);
      if (op.last.hold) op.paused = true;
    }
    op.raw.push(p);
  }
  op.last = p;
  op.dirty = true;
  queueFrame();
}
function dwell(ms) {
  return ms > 85 ? clamp(ms - 65, 0, tool === 'squeeze' ? 430 : 1550) : 0;
}
// An arc-length cursor separates the immutable part of the mask from the
// still-editable tip. Selection of each run depends on input samples only,
// never on how many frames Chromium had time to display.
function pendingPath(op, stop, end, straight) {
  const raw = op.raw;
  if (op.type === 'line') {
    const a = op.from,
      b = op.last;
    if (a === b) return [a];
    // The ruler has a constant width at any pointer speed.
    return [
      { ...a, p: 0.5 },
      { ...b, p: 0.5, t: tool === 'brush' ? a.t + Math.hypot(b.x - a.x, b.y - a.y) : b.t },
    ];
  }
  if (!op.level) return raw.slice(op.start, end + 1);
  // For a straight, uniform nib the chord has exactly the same coverage as
  // every projected point. Keep all time/pressure samples on variable tools.
  if (
    straight &&
    (tool === 'marker' || tool === 'eraser') &&
    stop === end &&
    DrizmoGuide.isStraight(raw, op.level, op.scale)
  ) {
    return [raw[0], raw[end]];
  }
  const trace = [];
  let from = 0;
  // Preserve explicit pauses as anchors, even at maximum stabilization.
  for (let i = 1; i <= stop; i++) {
    if (!raw[i].hold && i !== stop) continue;
    const part = DrizmoGuide.trace(raw.slice(from, i + 1), op.level, op.scale, straight);
    for (let j = from ? 1 : 0; j < part.length; j++) trace.push(part[j]);
    from = i;
  }
  if (!trace.length) return [raw[0]];
  const first = raw[op.start].s,
    last = raw[end].s;
  let i = 0;
  while (i < trace.length - 1 && trace[i].s < first) i++;
  const at = (s) => {
    const b = trace[i];
    if (!i || s === b.s) return b;
    const a = trace[i - 1],
      f = (s - a.s) / (b.s - a.s);
    return {
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      p: a.p + (b.p - a.p) * f,
      t: a.t + (b.t - a.t) * f,
      s,
    };
  };
  const start = at(first);
  const anchor = op.anchor || start;
  const path = [anchor];
  // A shifted resampling grid may move a knot by a fraction of a pixel.
  // Pin the join and ease that displacement out over a short distance.
  const fade = Math.min(last - first, 9 / Math.max(0.25, op.scale));
  for (; i < trace.length && trace[i].s < last; i++) {
    const q = trace[i];
    if (q.s <= first) continue;
    const f = 1 - (q.s - first) / fade;
    if (f > 0 && op.anchor && !q.hold) {
      path.push({ ...q, x: q.x + (anchor.x - start.x) * f, y: q.y + (anchor.y - start.y) * f });
    } else path.push(q);
  }
  if (last > first) path.push(at(last));
  return path;
}

function nextRun(op) {
  const raw = op.raw,
    start = op.start;
  if (raw.length - start < 3) return null;
  // Keep both travel and point count bounded, including slow hatching with
  // a high-rate tablet and very long, sparse touch events.
  let cut = start + 1;
  while (cut < raw.length && cut - start < 64 && raw[cut].s - raw[start].s < op.batch) cut++;
  if (cut >= raw.length - 1) return null;
  let stop = cut + 1;
  while (stop < raw.length && stop - cut < 100 && raw[stop].s - raw[cut].s < op.guard) stop++;
  if (stop >= raw.length) return null;
  // As long as the entire path fits the straightening corridor, its two
  // endpoints can still change. Do not lock in a partially angled segment.
  if (
    !op.anchor &&
    op.level >= 75 &&
    raw.length <= 1500 &&
    !op.paused &&
    DrizmoGuide.isStraight(raw, op.level, op.scale)
  )
    return null;
  return { cut, stop };
}

function commitRun(op, path, final = false) {
  const box = strokeRegion(path, op.margin);
  trackInk(box);
  for (const p of path) expand(op.area, p);
  let next;
  // Every tile uses exactly the same initial random state and pressure.
  const replay = (g) => {
    next = { ...op.cursor };
    return op.paint(g, path, next);
  };
  const useCoverage = op.keepCoverage && (!final || op.coverage);
  const drops = renderDetail(box, op.size, replay, !!useCoverage);
  if (useCoverage) joinCoverage(op, box, true);
  if (next) op.cursor = next;
  if (drops.length) op.drops.push(...drops);
  invalidate(box);
}
function settleRuns(op) {
  let run;
  while ((run = nextRun(op))) {
    const { cut, stop } = run;
    const path = pendingPath(op, stop, cut, false);
    commitRun(op, path);
    op.anchor = path.at(-1);
    // Retain enough history on the left for the same filter response at
    // the start of the next run. The anchor itself is shared exactly.
    let keep = cut;
    while (keep && cut - keep < 100 && op.raw[cut].s - op.raw[keep].s < op.guard) keep--;
    op.raw.splice(0, keep);
    op.start = cut - keep;
  }
}

function renderBrush(op, now, final) {
  if (op.idle) {
    const ms = dwell(now - op.last.t);
    if (ms < (tool === 'squeeze' ? 430 : 1550) && !final) queueFrame();
    if (ms !== (op.last.hold || 0)) {
      op.last.hold = ms;
      op.dirty = true;
    }
  }
  if (!final && !op.dirty) return false;
  op.dirty = false;
  if (painting.tip) invalidate(painting.tip.region);
  painting.tip = null;
  if (op.type === 'paint') settleRuns(op);
  const last = op.raw.length - 1;
  const path = pendingPath(op, last, last, !op.anchor);
  if (final) commitRun(op, path, true);
  // Retire old liquid into this stroke's mask. This caps animation work at
  // the currently flowing drops even after minutes of uninterrupted painting.
  const live = [],
    dried = [];
  for (const d of op.drops) {
    if (now >= d.born + d.duration) {
      dried.push(d);
      const strip = rectFor(bounds(d), 0, [d]);
      trackInk(strip);
      invalidate(strip);
      expandDrop(op.area, d);
    } else live.push(d);
  }
  if (dried.length) GraffitiBrushes.paintDrops(ctx(stroke), dried, painting.color);
  op.drops = live;
  if (final) {
    painting.drops = live;
    return true;
  }
  const box = strokeRegion(path, op.margin);
  let drops = [];
  if (box.w && box.h) {
    const mask = op.coverage ? coverageMask : tipMask;
    const g = scratch(mask, box.w, box.h);
    g.save();
    g.translate(-box.x, -box.y);
    drops = op.paint(g, path, { ...op.cursor });
    g.restore();
    if (op.coverage) joinCoverage(op, box, false);
    painting.tip = { mask, ...box, region: strokeRegion(path, op.margin, drops) };
    invalidate(painting.tip.region);
  }
  painting.drops = drops.length ? live.concat(drops) : live;
  return true;
}
function finishGesture(accept = true) {
  if (!gesture) return;
  const op = gesture;
  gesture = null;
  if (op.paint) {
    if (accept) renderBrush(op, performance.now(), true);
    endStroke(accept, op.area);
  }
  if (op.type === 'node') {
    if (!accept) {
      if (op.old) Object.assign(op.node, op.old);
      else nodes.pop();
    } else if (op.mode === 'anchor' && !op.moved) {
      if (nodes.length > 2 && op.node === nodes[0]) return finishPath(true, true);
      if (nodes.length > 1 && op.node === nodes.at(-1)) return finishPath(true);
    }
    renderPath();
  }
  syncCursor();
}
function hideHandles() {
  ctx(handles).clearRect(0, 0, handles.width, handles.height);
}
function pathPaint(extra = null, closed = false, final = false) {
  const c = ctx(stroke),
    s = settings.pen;
  c.clearRect(0, 0, stroke.width, stroke.height);
  if (!nodes.length) return;
  const list = nodes.slice();
  if (closed) list.push(list[0]);
  else if (extra) list.push({ ...extra, hx: 0, hy: 0 });
  const area = bounds(list[0]);
  const path = new Path2D();
  path.moveTo(list[0].x, list[0].y);
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1],
      b = list[i],
      u = { x: a.x + a.hx, y: a.y + a.hy },
      v = { x: b.x - b.hx, y: b.y - b.hy };
    path.bezierCurveTo(u.x, u.y, v.x, v.y, b.x, b.y);
    expand(area, u);
    expand(area, v);
    expand(area, b);
  }
  if (closed) path.closePath();
  const paint = (g) => {
    g.save();
    g.lineJoin = g.lineCap = 'round';
    g.lineWidth = s.size;
    g.strokeStyle = ink;
    g.stroke(path);
    g.restore();
  };
  if (final) renderDetail(rectFor(area, s.size + 4), s.size, paint);
  else {
    paint(c);
    compose();
  }
  return area;
}
function renderPath() {
  hideHandles();
  const bar = $('pathbar');
  bar.hidden = !nodes.length;
  if (!nodes.length) {
    if (painting && !gesture) endStroke(false);
    return;
  }
  $('applyPath').disabled = nodes.length < 2;
  pathPaint(over);
  const c = ctx(handles),
    r = 4.4 / scale;
  c.lineWidth = 1.4 / scale;
  for (const n of nodes) {
    if (n.hx || n.hy) {
      c.strokeStyle = '#1d76ff';
      c.beginPath();
      c.moveTo(n.x - n.hx, n.y - n.hy);
      c.lineTo(n.x + n.hx, n.y + n.hy);
      c.stroke();
      for (const m of [-1, 1]) {
        c.beginPath();
        c.arc(n.x + n.hx * m, n.y + n.hy * m, r * 0.8, 0, 2 * Math.PI);
        c.fillStyle = 'white';
        c.fill();
        c.stroke();
      }
    }
    c.fillStyle = '#bdfc45';
    c.strokeStyle = '#101215';
    c.fillRect(n.x - r, n.y - r, r * 2, r * 2);
    c.strokeRect(n.x - r, n.y - r, r * 2, r * 2);
  }
}
function finishPath(accept, closed = false) {
  if (!nodes.length) return;
  if (gesture?.type === 'node') gesture = null;
  const valid = accept && nodes.length > 1,
    area = valid ? pathPaint(null, closed, true) : null;
  endStroke(valid, area);
  nodes = [];
  over = null;
  hideHandles();
  $('pathbar').hidden = true;
}
function pathPoint(p, e) {
  over = null;
  const hitRadius = e.pointerType === 'touch' ? 14 : 8;
  const hit = (x, y) => Math.hypot(x - p.x, y - p.y) * scale < hitRadius;
  for (const node of nodes) {
    if (hit(node.x, node.y)) {
      gesture = {
        type: 'node',
        id: e.pointerId,
        node,
        start: p,
        old: { ...node },
        mode: 'anchor',
        moved: false,
      };
      renderPath();
      return;
    }
    for (const side of [1, -1])
      if ((node.hx || node.hy) && hit(node.x + node.hx * side, node.y + node.hy * side)) {
        gesture = { type: 'node', id: e.pointerId, node, old: { ...node }, mode: 'handle', side };
        renderPath();
        return;
      }
  }
  if (!nodes.length) beginStroke();
  const n = { x: p.x, y: p.y, hx: 0, hy: 0 };
  nodes.push(n);
  gesture = { type: 'node', node: n, id: e.pointerId };
  renderPath();
}
$('pathbar').innerHTML =
  '<button id="backPoint" class="icon" data-tip="Убрать точку">' +
  icon('undo') +
  '</button><button id="noPath" class="icon" data-tip="Отменить контур · Esc">' +
  icon('close') +
  '</button><button id="applyPath" class="primary">' +
  icon('check', 17) +
  'Готово</button>';
$('backPoint').onclick = () => travel(true);
$('noPath').onclick = () => finishPath(false);
$('applyPath').onclick = () => finishPath(true);
function pair() {
  const [a, b] = points.values();
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(12, Math.hypot(a.x - b.x, a.y - b.y)) };
}
// Keep the *original* point under the fingers. Repeatedly scaling a rounded
// board offset causes drift, especially when alternating between zoom limits.
function startPinch() {
  const initial = pair(),
    a = metrics();
  pinch = {
    anchor: position(initial),
    centerX: a.x + a.w / 2,
    centerY: a.y + a.h / 2,
    distance: initial.d,
    zoom,
  };
}
function applyPinch() {
  pinchFrame = 0;
  if (!pinch || points.size !== 2) return;
  const next = pair();
  zoom = clamp((pinch.zoom * next.d) / pinch.distance, 0.2, 12);
  const s = Math.max(0.01, base * zoom);
  dx = next.x - pinch.centerX - (pinch.anchor.x - project.width / 2) * s;
  dy = next.y - pinch.centerY - (pinch.anchor.y - project.height / 2) * s;
  layout();
}
function stopPinch(flush) {
  if (pinchFrame) {
    cancelAnimationFrame(pinchFrame);
    pinchFrame = 0;
    if (flush) applyPinch();
  }
  pinch = null;
}
function touchDown(e, m) {
  if (!touches) touches = { start: e.timeStamp, count: 0, tap: true };
  if (points.size !== touches.count) touches.tap = false;
  touches.count++;
  stopPinch(true);
  points.set(e.pointerId, { x: m.x, y: m.y, origin: m });
  if (touches.count === 1) return;
  // Our first stroke is still on the preview surface, never in the undo stack.
  finishGesture(false);
  if (points.size === 2) startPinch();
}
function updateTouch(e, m) {
  const point = points.get(e.pointerId);
  point.x = m.x;
  point.y = m.y;
  if (Math.hypot(m.x - point.origin.x, m.y - point.origin.y) > 7) touches.tap = false;
  if (pinch && !touches.tap && !pinchFrame) pinchFrame = requestAnimationFrame(applyPinch);
}
function touchEnd(e, accept) {
  if (!accept) touches.tap = false;
  else updateTouch(e, local(e));
  stopPinch(accept);
  points.delete(e.pointerId);
  if (points.size === 2) startPinch();
  // Ignore any remaining finger after a pinch. A fresh touch starts a new stroke.
  if (points.size) return;
  const { count, start, tap } = touches;
  touches = null;
  if (tap && e.timeStamp - start <= 325 && (count === 2 || count === 3)) travel(count === 2);
}
function resetPointers() {
  stopPinch(false);
  points.clear();
  touches = null;
  stylusId = null;
  space = false;
  over = null;
  finishGesture(false);
  syncCursor();
}
viewport.onpointerdown = (e) => {
  if (!ready || pendingFill || e.button > 2) return;
  e.preventDefault();
  const touch = e.pointerType === 'touch';
  if (stylusId !== null) return;
  // A stylus takes precedence even if the palm made contact first.
  if (e.pointerType === 'pen' && touches) resetPointers();
  if (touches ? !touch : gesture) return;
  if (e.pointerType === 'pen') stylusId = e.pointerId;
  document.activeElement?.blur();
  closePop();
  const localP = local(e),
    p = position(localP);
  viewport.setPointerCapture(e.pointerId);
  if (touch) {
    touchDown(e, localP);
    if (touches.count > 1) return;
  }
  if (space || tool === 'hand' || e.button === 1 || e.button === 2 || !inside(p)) {
    gesture = { type: 'pan', id: e.pointerId, start: localP, dx, dy };
    syncCursor();
    return;
  }
  if (e.altKey || tool === 'picker') {
    if (touch) gesture = { type: 'pick', id: e.pointerId };
    else sampleColor(p);
    return;
  }
  if (!layer().visible || layer().opacity === 0) return toast('Включите видимость слоя или выберите другой');
  // Commit a tap on release, after pinch and cancellation can take priority.
  if (tool === 'fill') {
    gesture = { type: 'fill', id: e.pointerId, start: p };
    return;
  }
  // Resolve a tap on release so a second finger never inserts a path point.
  if (tool === 'pen' && touch) gesture = { type: 'pendingNode', id: e.pointerId, start: p };
  else if (tool === 'pen') pathPoint(e.ctrlKey && nodes.length ? DrizmoGuide.snap(nodes.at(-1), p) : p, e);
  else startPaint(p, e);
};
viewport.onpointermove = (e) => {
  if (!ready) return;
  const touch = e.pointerType === 'touch';
  if (touch ? !points.has(e.pointerId) : touches || (stylusId !== null && e.pointerId !== stylusId)) return;
  const rect = viewport.getBoundingClientRect(),
    m = local(e, rect);
  if (touch) {
    updateTouch(e, m);
    if (touches.count > 1 || !gesture) return;
  }
  if (gesture && gesture.id !== e.pointerId) return;
  if (!touch) syncCursor(m, e.altKey);
  const p = position(m);
  if (!gesture) {
    if (nodes.length) {
      const near = nodes.some((n) =>
        [0, -1, 1].some((d) => Math.hypot(p.x - n.x - n.hx * d, p.y - n.y - n.hy * d) * scale < 8),
      );
      over = inside(p) && !near ? (e.ctrlKey ? DrizmoGuide.snap(nodes.at(-1), p) : p) : null;
      if (near) board.style.cursor = 'pointer';
      renderPath();
    }
    return;
  }
  if (gesture.type === 'pick' || gesture.type === 'fill') return;
  if (gesture.type === 'pendingNode') {
    if (Math.hypot(p.x - gesture.start.x, p.y - gesture.start.y) * scale < 3) return;
    pathPoint(gesture.start, e);
  }
  if (gesture.type === 'pan') {
    if (touch && touches.tap) return;
    dx = gesture.dx + m.x - gesture.start.x;
    dy = gesture.dy + m.y - gesture.start.y;
    layout();
  } else if (gesture.type === 'node') {
    const n = gesture.node;
    if (gesture.mode === 'anchor') {
      const dx = p.x - gesture.start.x,
        dy = p.y - gesture.start.y;
      if (!gesture.moved && Math.hypot(dx, dy) * scale < 2) return;
      gesture.moved = true;
      n.x = gesture.old.x + dx;
      n.y = gesture.old.y + dy;
    } else {
      n.hx = (p.x - n.x) * (gesture.side || 1);
      n.hy = (p.y - n.y) * (gesture.side || 1);
    }
    renderPath();
  } else {
    const events = gesture.type === 'paint' && e.getCoalescedEvents?.();
    if (events?.length) for (const t of events) paintMove(position(local(t, rect)), t);
    else paintMove(p, e);
  }
};
function pointerEnd(e) {
  if (e.type === 'lostpointercapture' && e.target !== viewport) return;
  const accept = e.type === 'pointerup';
  if (e.pointerId === stylusId) stylusId = null;
  if (points.has(e.pointerId)) touchEnd(e, accept);
  if (gesture?.id !== e.pointerId) return;
  if (gesture.type === 'fill') {
    const p = gesture.start;
    finishGesture(false);
    if (e.type === 'pointerup' && inside(position(local(e)))) fillAt(p);
    return;
  }
  if (accept && gesture.type === 'pick') {
    const p = position(local(e));
    finishGesture();
    if (inside(p)) sampleColor(p);
    return;
  }
  if (accept && gesture.type === 'pendingNode') pathPoint(gesture.start, e);
  if (accept && ['paint', 'line'].includes(gesture.type)) {
    const p = position(local(e));
    if (Math.hypot(gesture.last.x - p.x, gesture.last.y - p.y) > 0.025) paintMove(p, e, true);
  }
  finishGesture(accept);
  if (accept && e.pointerType !== 'touch') syncCursor(local(e), e.altKey);
}
viewport.onpointerup = viewport.onpointercancel = viewport.onlostpointercapture = pointerEnd;
viewport.onpointerleave = () => {
  syncCursor();
  if (over && nodes.length) {
    over = null;
    renderPath();
  }
};
viewport.oncontextmenu = (e) => e.preventDefault();
viewport.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (!ready || gesture || touches) return;
    setZoom(zoom * Math.exp(-clamp(e.deltaY * (e.deltaMode === 1 ? 16 : 1), -220, 220) * 0.0017), local(e));
    syncCursor(local(e));
  },
  { passive: false },
);
window.addEventListener('blur', resetPointers);
$('plus').onclick = () => setZoom(zoom * 1.25);
$('minus').onclick = () => setZoom(zoom / 1.25);
$('fit').onclick = $('mobileFit').onclick = fitBoard;
$('undo').onclick = $('mobileUndo').onclick = () => travel(true);
$('redo').onclick = () => travel(false);
$('newLayer').onclick = () => addLayer();
