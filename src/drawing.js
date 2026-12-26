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
let nodes = [],
  over = null,
  points = new Map(),
  pinch = null;
function metrics() {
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
const local = (e) => {
  const r = viewport.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};
function position(p) {
  return { x: (p.x - ox) / scale, y: (p.y - oy) / scale };
}
const inside = (p) => p.x >= 0 && p.y >= 0 && p.x < project.width && p.y < project.height;
const pressure = (e) => (e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5);
function syncCursor(p, alt = false) {
  cursor.hidden = true;
  board.style.cursor = '';
  viewport.style.cursor =
    gesture?.type === 'pan' ? 'grabbing' : space || tool === 'hand' ? 'grab' : 'default';
  if (!p || gesture?.type === 'pan' || space || tool === 'hand' || pinch || !inside(position(p))) return;
  if (alt || ['picker', 'pen'].includes(tool)) {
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
      g.drawImage(wet?.layer === l && !painting ? composite : l.canvas, x, y, 1, 1, 0, 0, 1, 1);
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
  const a = { ...p, p: pressure(e), t: now };
  beginStroke();
  gesture = {
    type: s.mode === 'line' || e.shiftKey ? 'line' : 'paint',
    id: e.pointerId,
    paint: GraffitiBrushes.create(tool, { ...s }, ink),
    from: a,
    last: a,
    raw: [a],
    area: bounds(a),
    level: s.mode === 'smooth' ? s.stability : 0,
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
  p = { ...p, p: final ? op.last.p : pressure(e), t: time };
  if (op.type === 'line' && e.ctrlKey) p = DrizmoGuide.snap(op.from, p);
  if (Math.hypot(p.x - op.last.x, p.y - op.last.y) < 0.025) return;
  if (op.type === 'paint') {
    if (op.idle) op.last.hold = dwell(time - op.last.t);
    op.raw.push(p);
  }
  op.last = p;
  op.dirty = true;
  queueFrame();
}
function dwell(ms) {
  return ms > 85 ? clamp(ms - 65, 0, tool === 'squeeze' ? 430 : 1550) : 0;
}
function brushPath(op) {
  if (op.type === 'line') {
    const a = op.from,
      b = op.last;
    // Width is constant in ruler mode, regardless of how fast the mouse
    // travelled while positioning the end of the segment.
    if (a === b) return [a];
    const duration = Math.hypot(b.x - a.x, b.y - a.y);
    return [
      { ...a, p: 0.5 },
      { ...b, p: 0.5, t: tool === 'brush' ? a.t + duration : b.t },
    ];
  }
  if (!op.level) return op.raw;
  // A pause is an explicit anchor. Preserve its dwell and ink load even
  // when the adjacent portions of the path are strongly stabilized.
  const path = [];
  let start = 0;
  for (let i = 1; i < op.raw.length; i++) {
    if (!op.raw[i].hold && i !== op.raw.length - 1) continue;
    const part = DrizmoGuide.trace(op.raw.slice(start, i + 1), op.level, op.scale);
    for (let j = start ? 1 : 0; j < part.length; j++) path.push(part[j]);
    start = i;
  }
  return path.length ? path : op.raw;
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
  const path = brushPath(op);
  const c = ctx(stroke);
  if (op.box) c.clearRect(op.box.x, op.box.y, op.box.w, op.box.h);
  op.area = bounds(path[0]);
  for (const p of path) expand(op.area, p);
  const size = settings[tool].size;
  op.box = rectFor(op.area, Math.ceil(size * 1.8 + 6));
  const paint = (g) => op.paint(g, path);
  painting.drops = final ? renderDetail(op.box, size, paint) : paint(c);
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
  const hit = (x, y) => Math.hypot(x - p.x, y - p.y) * scale < 8;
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
  const [a, b] = [...points.values()];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
}
viewport.onpointerdown = (e) => {
  if (!ready || e.button > 2) return;
  e.preventDefault();
  document.activeElement?.blur();
  closePop();
  const localP = local(e),
    p = position(localP);
  viewport.setPointerCapture(e.pointerId);
  if (e.pointerType === 'touch') {
    points.set(e.pointerId, localP);
    if (points.size >= 2) {
      finishGesture(false);
      pinch = pair();
      return;
    }
  }
  if (gesture || pinch) return;
  if (space || tool === 'hand' || e.button === 1 || e.button === 2 || !inside(p)) {
    gesture = { type: 'pan', id: e.pointerId, start: localP, dx, dy };
    syncCursor();
    return;
  }
  if (e.altKey || tool === 'picker') {
    sampleColor(p);
    return;
  }
  if (!layer().visible || layer().opacity === 0) return toast('Включите видимость слоя или выберите другой');
  if (tool === 'pen') pathPoint(e.ctrlKey && nodes.length ? DrizmoGuide.snap(nodes.at(-1), p) : p, e);
  else startPaint(p, e);
};
viewport.onpointermove = (e) => {
  if (!ready) return;
  const m = local(e);
  if (points.has(e.pointerId)) points.set(e.pointerId, m);
  if (pinch && points.size >= 2) {
    const next = pair();
    setZoom((zoom * next.d) / pinch.d, pinch);
    dx += next.x - pinch.x;
    dy += next.y - pinch.y;
    layout();
    pinch = next;
    return;
  }
  if (gesture && gesture.id !== e.pointerId) return;
  if (e.pointerType !== 'touch') syncCursor(m, e.altKey);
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
  if (gesture.type === 'pan') {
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
    const events = e.getCoalescedEvents?.();
    if (events?.length > 1) for (const t of events) paintMove(position(local(t)), t);
    else paintMove(p, e);
  }
};
function pointerEnd(e) {
  points.delete(e.pointerId);
  if (points.size < 2) pinch = null;
  if (gesture?.id !== e.pointerId) return;
  if (e.type === 'pointerup' && ['paint', 'line'].includes(gesture.type)) {
    const p = position(local(e));
    if (Math.hypot(gesture.last.x - p.x, gesture.last.y - p.y) > 0.025) paintMove(p, e, true);
  }
  finishGesture(e.type !== 'pointercancel');
  if (e.pointerType !== 'touch') syncCursor(local(e), e.altKey);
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
    if (!ready || gesture) return;
    setZoom(zoom * Math.exp(-clamp(e.deltaY * (e.deltaMode === 1 ? 16 : 1), -220, 220) * 0.0017), local(e));
    syncCursor(local(e));
  },
  { passive: false },
);
window.addEventListener('blur', () => {
  space = false;
  finishGesture();
  points.clear();
  pinch = null;
  syncCursor();
});
$('plus').onclick = () => setZoom(zoom * 1.25);
$('minus').onclick = () => setZoom(zoom / 1.25);
$('fit').onclick = $('mobileFit').onclick = fitBoard;
$('undo').onclick = $('mobileUndo').onclick = () => travel(true);
$('redo').onclick = () => travel(false);
$('newLayer').onclick = () => addLayer();
