'use strict';
const viewport = $('viewport'),
  board = $('board'),
  cursor = $('cursor'),
  handles = $('handles');
const stroke = surface(1, 1),
  composite = surface(1, 1);
let zoom = 1,
  base = 1,
  dx = 0,
  dy = 0,
  ox = 0,
  oy = 0,
  scale = 1,
  space = false,
  gesture = null,
  renderFrame = 0,
  revisionSerial = 10;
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
  if (!p || space || tool === 'hand' || pinch || !inside(position(p))) return;
  if (alt || ['picker', 'pen'].includes(tool)) {
    board.style.cursor = 'crosshair';
    return;
  }
  board.style.cursor = 'none';
  cursor.hidden = false;
  const d = Math.max(5, settings[tool].size * scale);
  Object.assign(cursor.style, { left: p.x + 'px', top: p.y + 'px', width: d + 'px', height: d + 'px' });
}
function sampleColor(p) {
  const g = ctx(surface(1, 1)),
    x = Math.floor(p.x),
    y = Math.floor(p.y);
  g.drawImage($('bg'), x, y, 1, 1, 0, 0, 1, 1);
  for (const l of project.layers)
    if (l.visible) {
      g.globalAlpha = l.opacity / 100;
      g.drawImage(l.canvas, x, y, 1, 1, 0, 0, 1, 1);
    }
  const data = g.getImageData(0, 0, 1, 1).data;
  if (!data[3]) return toast('Здесь прозрачный фон');
  const hex = '#' + Array.from(data.slice(0, 3), (n) => n.toString(16).padStart(2, '0')).join('');
  setColor(hex);
  toast('Выбран цвет ' + ink);
}
// Keep each stroke separate until committed. A single opacity applies even at crossings.
function beginStroke() {
  const l = layer();
  ctx(stroke).clearRect(0, 0, stroke.width, stroke.height);
  l.canvas.hidden = true;
  l.canvas.after(composite);
  composite.style.opacity = l.opacity / 100;
}
function compose() {
  renderFrame = 0;
  const c = ctx(composite);
  c.clearRect(0, 0, stroke.width, stroke.height);
  c.drawImage(layer().canvas, 0, 0);
  c.save();
  c.globalAlpha = settings[tool].opacity / 100;
  if (tool === 'eraser') c.globalCompositeOperation = 'destination-out';
  c.drawImage(stroke, 0, 0);
  c.restore();
}
function endStroke(accept, area) {
  if (renderFrame) cancelAnimationFrame(renderFrame);
  renderFrame = 0;
  const l = layer();
  if (accept && settings[tool].opacity > 0) {
    compose();
    const margin = Math.ceil(settings[tool].size * 2.6 + 8);
    const x = Math.max(0, Math.floor(area.minX - margin)),
      y = Math.max(0, Math.floor(area.minY - margin));
    const w = Math.min(stroke.width, Math.ceil(area.maxX + margin)) - x;
    const h =
      (tool === 'squeeze' ? stroke.height : Math.min(stroke.height, Math.ceil(area.maxY + margin))) - y;
    if (w > 0 && h > 0) {
      const id = l.id;
      const copy = (c) => {
        const buf = surface(w, h);
        ctx(buf).drawImage(c, x, y, w, h, 0, 0, w, h);
        return buf;
      };
      let backup = copy(l.canvas);
      const paste = (dest, c, sx, sy) => {
        const g = ctx(dest.canvas);
        g.clearRect(x, y, w, h);
        g.drawImage(c, sx, sy, w, h, x, y, w, h);
        dest.revision = ++revisionSerial;
        thumb(dest);
      };
      paste(l, composite, x, y);
      remember(
        () => {
          const dest = project.layers.find((item) => item.id === id);
          const next = copy(dest.canvas);
          paste(dest, backup, 0, 0);
          backup = next;
        },
        w * h * 4,
      );
    }
  }
  composite.remove();
  updateLayerStyle(l);
}
function bounds(p) {
  return { minX: p.x, maxX: p.x, minY: p.y, maxY: p.y };
}
function expand(box, p) {
  box.minX = Math.min(box.minX, p.x);
  box.maxX = Math.max(box.maxX, p.x);
  box.minY = Math.min(box.minY, p.y);
  box.maxY = Math.max(box.maxY, p.y);
}
function queueFrame() {
  if (!renderFrame) renderFrame = requestAnimationFrame(compose);
}
function startPaint(p, e) {
  const type = e.shiftKey ? 'line' : 'paint',
    s = settings[tool];
  beginStroke();
  const engine = GraffitiBrushes.create(ctx(stroke), tool, s, ink);
  engine.start(p.x, p.y, pressure(e));
  gesture = {
    type,
    id: e.pointerId,
    engine,
    last: p,
    from: p,
    area: bounds(p),
    smooth: s.smooth,
    stamp: performance.now(),
  };
  if (type === 'paint' && ['squeeze', 'spray'].includes(tool)) {
    const op = gesture;
    op.timer = setInterval(() => {
      const now = performance.now();
      if (now - op.stamp > 65 && engine.hold(40)) queueFrame();
    }, 40);
  }
  queueFrame();
}
function paintMove(p, e, final = false) {
  const op = gesture;
  if (op.type === 'line') {
    ctx(stroke).clearRect(0, 0, stroke.width, stroke.height);
    op.engine.end();
    op.engine.start(op.from.x, op.from.y, 0.5);
  } else if (op.smooth && !final) {
    const t = clamp(0.27 + Math.hypot(p.x - op.last.x, p.y - op.last.y) * scale * 0.016, 0.27, 0.89);
    p = { x: op.last.x + t * (p.x - op.last.x), y: op.last.y + t * (p.y - op.last.y) };
  }
  expand(op.area, p);
  op.engine.move(p.x, p.y, pressure(e));
  op.last = p;
  op.stamp = performance.now();
  queueFrame();
}
function finishGesture(accept = true) {
  if (!gesture) return;
  const op = gesture;
  gesture = null;
  if (op.type === 'paint' || op.type === 'line') {
    clearInterval(op.timer);
    op.engine.end();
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
function pathPaint(extra = null, closed = false) {
  const c = ctx(stroke),
    s = settings.pen;
  c.clearRect(0, 0, stroke.width, stroke.height);
  if (!nodes.length) return;
  const list = nodes.slice();
  if (closed) list.push(list[0]);
  else if (extra) list.push({ ...extra, hx: 0, hy: 0 });
  const area = bounds(list[0]);
  c.lineJoin = c.lineCap = 'round';
  c.lineWidth = s.size;
  c.strokeStyle = ink;
  c.beginPath();
  c.moveTo(list[0].x, list[0].y);
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1],
      b = list[i],
      u = { x: a.x + a.hx, y: a.y + a.hy },
      v = { x: b.x - b.hx, y: b.y - b.hy };
    c.bezierCurveTo(u.x, u.y, v.x, v.y, b.x, b.y);
    expand(area, u);
    expand(area, v);
    expand(area, b);
  }
  if (closed) c.closePath();
  c.stroke();
  compose();
  return area;
}
function renderPath() {
  hideHandles();
  const bar = $('pathbar');
  bar.hidden = !nodes.length;
  if (!nodes.length) {
    if (composite.isConnected && !gesture) endStroke(false);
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
    area = valid ? pathPaint(null, closed) : null;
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
  if (space || tool === 'hand' || e.button === 1 || !inside(p)) {
    gesture = { type: 'pan', id: e.pointerId, start: localP, dx, dy };
    syncCursor();
    return;
  }
  if (e.altKey || e.button === 2 || tool === 'picker') {
    sampleColor(p);
    return;
  }
  if (!layer().visible || layer().opacity === 0)
    return toast('Включите видимость слоя или выберите другой');
  if (tool === 'pen') pathPoint(p, e);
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
      over = inside(p) && !near ? p : null;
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
    if (Math.hypot(gesture.last.x - p.x, gesture.last.y - p.y) > 0.25) paintMove(p, e, true);
  }
  finishGesture();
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
