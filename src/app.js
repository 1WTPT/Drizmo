'use strict';
const $ = (id) => document.getElementById(id),
  clamp = (n, a, b) => Math.max(a, Math.min(n, b)),
  escapeHTML = (s) =>
    String(s).replace(
      /[&<>"']/g,
      (k) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[k],
    ),
  dom = (tag, cls = '') => Object.assign(document.createElement(tag), { className: cls }),
  surface = (w, h) => Object.assign(dom('canvas'), { width: w, height: h }),
  // On small devices keep frequently sampled buffers on the CPU. This avoids
  // repeated GPU transfers for patches, brush masks and the layer history.
  ctx = (c) => c.getContext('2d', window.DrizmoMobile?.canvasOptions),
  cleanName = (n) => n.trim().slice(0, 64) || 'Без названия';
const materials = {
  concrete: 'Бетон',
  brick: 'Кирпич',
  steel: 'Металл',
  dark: 'Асфальт',
  paper: 'Бумага',
  white: 'Белый',
  transparent: 'Прозрачный',
};
const brushes = {
  spray: [
    'Баллончик',
    'S',
    { size: 64, opacity: 100, scatter: 52, hardness: 60, mode: 'smooth', stability: 72 },
  ],
  squeeze: ['Сквиззер', 'Q', { size: 36, opacity: 100, drips: 64, ink: 85, mode: 'smooth', stability: 72 }],
  marker: ['Маркер', 'M', { size: 40, opacity: 100, angle: 135, texture: 25, mode: 'smooth', stability: 72 }],
  brush: ['Кисть', 'B', { size: 42, opacity: 100, texture: 46, mode: 'smooth', stability: 72 }],
  pen: ['Перо', 'P', { size: 14, opacity: 100 }],
  fill: ['Заливка', 'G', { tolerance: 8, opacity: 100, allLayers: false }],
  eraser: ['Ластик', 'E', { size: 68, opacity: 100, softness: 0, mode: 'smooth', stability: 72 }],
  picker: ['Пипетка', 'I', {}],
  hand: ['Рука', 'H', {}],
};
const labels = {
  tolerance: 'Допуск цвета',
  size: 'Размер',
  opacity: 'Непрозрачность',
  scatter: 'Распыление',
  hardness: 'Жёсткость',
  drips: 'Подтёки',
  ink: 'Подача краски',
  angle: 'Угол среза',
  texture: 'Текстура',
  softness: 'Мягкость',
  stability: 'Сила',
};
const palette = [
  '#111113',
  '#FFFFFF',
  '#A1A1AB',
  '#FF5259',
  '#FF932E',
  '#FFDB39',
  '#C0FA44',
  '#2ADA91',
  '#47D5F5',
  '#518AFF',
  '#A279FC',
  '#FF64BB',
];
const validColor = (s) => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);
let project,
  ready = false,
  chromeHost = !!window.chrome?.webview,
  ink,
  tool,
  settings,
  recents,
  used,
  previousTool = 'spray';
const layer = () => project.layers.find((l) => l.id === project.active);
function makeLayer(id, name, w = project.width, h = project.height) {
  return { id, name, visible: true, opacity: 100, canvas: surface(w, h), revision: 1 };
}
function freshId() {
  let id = 1;
  while (project.layers.some((l) => l.id === id)) id++;
  return id;
}
const bitmapCache = {};
function loadImage(key) {
  if (window.DrizmoMobile) {
    for (const id of Object.keys(bitmapCache)) if (key !== id) delete bitmapCache[id];
  }
  if (!bitmapCache[key]) {
    let img = new Image();
    img.src = assets[key];
    bitmapCache[key] = img.decode().then(() => img);
  }
  return bitmapCache[key];
}
function drawCover(c, img, dw, dh) {
  const r = Math.max(dw / img.width, dh / img.height),
    w = img.width * r,
    h = img.height * r;
  c.drawImage(img, (dw - w) * 0.5, (dh - h) * 0.5, w, h);
}
let bgReady = Promise.resolve();
function paintMaterial() {
  const key = project.material,
    bg = $('bg'),
    c = ctx(bg),
    { width: w, height: h } = project;
  $('material').innerHTML =
    '<span class="sample">' +
    swatchImage(key) +
    '</span><div>' +
    materials[key] +
    '<small>' +
    w +
    ' × ' +
    h +
    ' px</small></div>' +
    icon('right', 16);
  c.clearRect(0, 0, w, h);
  if (key === 'white') {
    c.fillStyle = '#fff';
    c.fillRect(0, 0, w, h);
  }
  bgReady = assets[key]
    ? loadImage(key).then((img) => {
        if (project.material === key) drawCover(c, img, w, h);
      })
    : Promise.resolve();
}
function swatchImage(key) {
  return assets[key]
    ? '<img alt="" src="' + assets[key] + '">'
    : '<span style="display:block;width:100%;height:100%;' +
        (key === 'white' ? 'background:white' : '') +
        '" class="checkers"></span>';
}
function setPrefs(p = {}) {
  ink = validColor(p.ink) ? p.ink.toUpperCase() : palette[6];
  recents = Array.isArray(p.recents) ? p.recents.filter(validColor).slice(0, 7) : [];
  used = Array.isArray(p.used)
    ? [...new Set(p.used.filter(validColor).map((c) => c.toUpperCase()))].slice(0, 4)
    : [];
  tool = Object.hasOwn(brushes, p.tool) && !['hand', 'picker'].includes(p.tool) ? p.tool : 'spray';
  previousTool = tool;
  settings = {};
  for (const [key, [, , defaults]] of Object.entries(brushes)) {
    settings[key] = { ...defaults };
    for (const k of Object.keys(defaults)) {
      const v = p.settings?.[key]?.[k];
      if (k === 'allLayers') {
        settings[key][k] = v === true;
      } else if (k === 'mode') {
        if (['free', 'smooth', 'line'].includes(v)) settings[key][k] = v;
        else if (p.settings?.[key]?.smooth === false) settings[key][k] = 'free';
      } else if (Number.isFinite(v)) settings[key][k] = clamp(Math.round(v), minFor(k), maxFor(k));
    }
  }
}
function snapshot() {
  return { ...project, prefs: { ink, recents, used, tool, settings } };
}
function draftStatus(msg, bad = false) {
  const node = $('status');
  node.innerHTML = icon(bad ? 'warning' : msg.includes('…') ? 'dots' : 'saved', 18);
  node.classList.toggle('bad', bad);
  node.dataset.tip = msg;
  node.setAttribute('aria-label', msg);
}
let change = 0,
  saved = 0,
  pending,
  dirty = false;
function changed(content = true) {
  if (!ready) return;
  if (content) dirty = true;
  change++;
  clearTimeout(pending);
  draftStatus('Сохраняем черновик…');
  pending = setTimeout(saveIdleDraft, 650);
}
function saveIdleDraft() {
  // A live mask is not part of the project until pointerup. Let the system
  // finish that stroke first. Explicit pause / Back saves are not deferred.
  if (gesture?.paint) pending = setTimeout(saveIdleDraft, 450);
  else saveDraft();
}
async function saveDraft() {
  clearTimeout(pending);
  if (!ready || change === saved) return true;
  const v = change;
  try {
    await DrizmoStore.saveDraft(snapshot());
    saved = Math.max(saved, v);
    if (v === change) draftStatus('Черновик сохранён на этом устройстве');
    return true;
  } catch (e) {
    if (v === change) draftStatus(e.message, true);
    return false;
  }
}
window.drizmoBeforeClose = async () => {
  if (!ready) return true;
  if (pendingFill) await pendingFill;
  finishGesture();
  finishPath(true);
  return (
    (await saveDraft()) || confirm('Не удалось сохранить черновик. Выйти без сохранения последних изменений?')
  );
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden && ready) saveDraft();
});
const past = [],
  future = [];
let historyBytes = 0;
function historyUI() {
  $('undo').disabled = $('mobileUndo').disabled = !past.length;
  $('redo').disabled = !future.length;
}
function remember(swap, bytes = 0) {
  for (const item of future) historyBytes -= item.bytes;
  future.length = 0;
  past.push({ swap, bytes });
  historyBytes += bytes;
  const historyLimit = window.DrizmoMobile?.lowMemory ? 28 : window.DrizmoMobile ? 48 : 144;
  while (past.length > 1 && (past.length > 60 || historyBytes > historyLimit * 1024 * 1024))
    historyBytes -= past.shift().bytes;
  historyUI();
  changed();
}
function recordLayers(bytes = 0) {
  finishWet();
  let before = project.layers.map((l) => ({ ...l })),
    active = project.active;
  remember(() => {
    const arr = project.layers,
      id = project.active;
    project.layers = before;
    project.active = active;
    before = arr;
    active = id;
    renderLayers();
  }, bytes);
}
function travel(back = true) {
  if (!ready || gesture) return;
  if (nodes.length) {
    if (back) {
      nodes.pop();
      renderPath();
    }
    return;
  }
  const src = back ? past : future,
    dest = back ? future : past;
  if (!src.length) return;
  finishWet();
  const entry = src.pop();
  entry.swap();
  dest.push(entry);
  historyUI();
  changed();
}
function changeMaterial(key) {
  if (key === project.material) return;
  let other = project.material;
  remember(() => {
    [project.material, other] = [other, project.material];
    paintMaterial();
  });
  project.material = key;
  paintMaterial();
}
const eye = (l) => (l.visible ? 'Скрыть слой' : 'Показать слой');
let dragged;
function renderLayers() {
  finishWet();
  const list = $('layers'),
    stack = $('stack');
  const scroll = list.scrollTop;
  list.replaceChildren();
  stack.replaceChildren();
  for (const l of project.layers) {
    stack.append(l.canvas);
    updateLayerStyle(l);
    const row = dom(
      'div',
      'layer' + (l.id === project.active ? ' selected' : '') + (!l.visible ? ' faded' : ''),
    );
    row.tabIndex = 0;
    row.dataset.id = l.id;
    row.setAttribute('role', 'group');
    row.innerHTML =
      '<div class="thumb checkers" data-tip="Перетащите, чтобы переместить слой"><canvas width="112" height="80"></canvas></div><span class="layerName"></span><button class="icon" aria-label="Настройки слоя" data-tip="Настройки слоя">' +
      icon('dots', 17) +
      '</button><button class="icon" aria-label="' +
      eye(l) +
      '" data-tip="' +
      eye(l) +
      '">' +
      icon(l.visible ? 'eye' : 'eyeOff', 18) +
      '</button>';
    row.querySelector('.layerName').textContent = l.name;
    const [more, show] = row.querySelectorAll('button');
    more.onclick = (e) => {
      e.stopPropagation();
      finishPath(true);
      layerMenu(more, l);
    };
    show.onclick = (e) => {
      e.stopPropagation();
      finishPath(true);
      recordLayers();
      l.visible = !l.visible;
      renderLayers();
    };
    row.onclick = () => {
      if (l.id !== project.active) {
        finishPath(true);
        project.active = l.id;
        renderLayers();
        changed(false);
      }
    };
    row.onkeydown = (e) => {
      if (e.target === row && e.key === 'Enter') row.click();
    };
    row.ondblclick = () => rename(l);
    row.draggable = true;
    row.ondragstart = (e) => {
      dragged = l.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(l.id));
    };
    row.ondragover = (e) => {
      if (dragged != null) {
        e.preventDefault();
        row.classList.add('over');
      }
    };
    row.ondragleave = row.ondragend = () => row.classList.remove('over');
    row.ondrop = (e) => {
      e.preventDefault();
      row.classList.remove('over');
      if (dragged != null) {
        moveLayer(
          project.layers.find((x) => x.id === dragged),
          project.layers.indexOf(l),
        );
        dragged = null;
      }
    };
    list.prepend(row);
    thumb(l);
  }
  list.scrollTop = scroll;
}
document.addEventListener('dragend', () => (dragged = null));
function updateLayerStyle(l) {
  l.canvas.style.opacity = l.opacity / 100;
  l.canvas.hidden = !l.visible;
}
function thumb(l) {
  // A hidden phone sheet does not need a high-resolution downscale on
  // every stroke. Refresh just the changed thumbnails when it opens.
  if (window.DrizmoMobile && document.body.dataset.sheet !== 'layers') return;
  const c = $('layers').querySelector('[data-id="' + l.id + '"] canvas');
  if (!c || c.drawnRevision === l.revision) return;
  c.drawnRevision = l.revision;
  const r = Math.min(c.width / project.width, c.height / project.height),
    w = project.width * r,
    h = project.height * r;
  const g = ctx(c);
  g.clearRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'medium';
  g.drawImage(l.canvas, (c.width - w) / 2, (c.height - h) / 2, w, h);
}
function moveLayer(l, idx) {
  if (!l || idx === project.layers.indexOf(l) || idx < 0 || idx >= project.layers.length) return;
  finishPath(true);
  recordLayers();
  project.layers.splice(project.layers.indexOf(l), 1);
  project.layers.splice(idx, 0, l);
  renderLayers();
}
function addLayer(source = null, img = null, name = '') {
  if (project.layers.length >= 16) return toast('Достигнут предел в 16 слоёв');
  finishPath(true);
  let number = 1;
  while (project.layers.some((l) => l.name === 'Слой ' + number)) number++;
  const id = freshId(),
    label = source ? source.name.slice(0, 54) + ' · копия' : name || 'Слой ' + number;
  const l = makeLayer(id, label);
  if (source) {
    ctx(l.canvas).drawImage(source.canvas, 0, 0);
    l.opacity = source.opacity;
  }
  if (img) {
    const r = Math.min(project.width / img.width, project.height / img.height),
      w = img.width * r,
      h = img.height * r;
    ctx(l.canvas).drawImage(img, (project.width - w) / 2, (project.height - h) / 2, w, h);
  }
  recordLayers(project.width * project.height * 4);
  project.layers.splice(project.layers.indexOf(source || layer()) + 1, 0, l);
  project.active = id;
  renderLayers();
  $('layers').querySelector('.selected').scrollIntoView({ block: 'nearest' });
}
function mergeDown(l) {
  const i = project.layers.indexOf(l);
  if (i <= 0) return;
  const bottom = project.layers[i - 1],
    m = makeLayer(bottom.id, bottom.name);
  const g = ctx(m.canvas);
  for (const v of [bottom, l]) {
    g.globalAlpha = v.opacity / 100;
    g.drawImage(v.canvas, 0, 0);
  }
  recordLayers(project.width * project.height * 8);
  project.layers.splice(i - 1, 2, m);
  project.active = m.id;
  renderLayers();
}
function clearOrRemove(l, remove) {
  recordLayers(project.width * project.height * 4);
  if (remove && project.layers.length > 1) {
    const i = project.layers.indexOf(l);
    project.layers.splice(i, 1);
    if (project.active === l.id) project.active = project.layers[Math.max(0, i - 1)].id;
  } else {
    l.canvas = surface(project.width, project.height);
    l.revision++;
  }
  renderLayers();
}
function rememberColor(color) {
  if (used[0] === color) return;
  used = [color, ...used.filter((c) => c !== color)].slice(0, 4);
  renderUsedColors();
}
function renderUsedColors() {
  const strip = $('usedColors');
  strip.innerHTML = icon('clock', 17);
  for (let i = 0; i < 4; i++) {
    const color = used[i];
    if (!color) {
      strip.append(dom('span', 'used empty'));
      continue;
    }
    const b = dom('button', 'used');
    b.style.setProperty('--color', color);
    b.dataset.tip = 'Недавний цвет · ' + color;
    b.setAttribute('aria-label', 'Выбрать недавний цвет ' + color);
    b.setAttribute('aria-pressed', color === ink);
    b.onclick = () => setColor(color);
    strip.append(b);
  }
}
function refreshPalette() {
  renderUsedColors();
  const holder = $('colors');
  holder.replaceChildren();
  for (const color of palette) {
    const b = dom('button', 'swatch' + (color === ink ? ' picked' : ''));
    b.style.setProperty('--color', color);
    b.dataset.tip = color;
    b.setAttribute('aria-label', color);
    b.onclick = () => setColor(color);
    holder.append(b);
  }
  holder.append(dom('span', 'divider'));
  const mix = dom('button', 'swatch' + (!palette.includes(ink) ? ' picked' : ''));
  mix.id = 'mix';
  mix.style.setProperty('--custom', ink);
  mix.dataset.tip = 'Выбрать цвет · ' + ink;
  mix.setAttribute('aria-label', 'Выбрать цвет');
  mix.innerHTML = icon('plus', 16);
  mix.onclick = () => colorPopup(mix);
  holder.append(mix);
  window.DrizmoMobile?.paletteReady();
}
function setColor(color, live = false) {
  ink = color.toUpperCase();
  if (!live && !palette.includes(ink)) recents = [ink, ...recents.filter((x) => x !== ink)].slice(0, 7);
  if (['eraser', 'picker', 'hand'].includes(tool)) selectTool(previousTool);
  refreshPalette();
  preview();
  if (nodes.length) renderPath();
  changed(false);
}
const minFor = (k) => (k === 'size' ? 1 : 0),
  maxFor = (k) => (k === 'size' ? 240 : k === 'angle' ? 180 : 100);
function slider(key, val, oninput, done = null) {
  const box = dom('div', 'slider'),
    min = minFor(key),
    max = maxFor(key),
    unit = key === 'size' ? 'px' : key === 'angle' ? '°' : '%';
  box.innerHTML =
    '<label>' +
    labels[key] +
    '<div class="value"><input aria-label="' +
    labels[key] +
    ', число" type="number" min="' +
    min +
    '" max="' +
    max +
    '"><span>' +
    unit +
    '</span></div></label><input type="range" aria-label="' +
    labels[key] +
    '" min="' +
    min +
    '" max="' +
    max +
    '">';
  const [num, range] = box.querySelectorAll('input');
  const update = (value, isNum = false) => {
    val = clamp(Math.round(value), min, max);
    range.value = val;
    if (!isNum) num.value = val;
    num.style.width = Math.max(1, num.value.length) + 0.3 + 'ch';
    range.style.setProperty('--v', (100 * (val - min)) / (max - min) + '%');
  };
  update(val);
  range.oninput = () => {
    update(+range.value);
    oninput(val);
  };
  range.onchange = () => done?.(val);
  num.onfocus = () => num.select();
  num.oninput = () => {
    if (num.value !== '') {
      update(+num.value, true);
      oninput(val);
    }
  };
  num.onblur = () => {
    update(val);
    done?.(val);
  };
  num.onkeydown = (e) => {
    if (e.key === 'Enter') num.blur();
  };
  return box;
}
function preview() {
  if (tool === 'fill') {
    const sample = $('inspector').querySelector('.fillSample');
    if (sample) {
      sample.style.color = ink;
      for (const path of sample.querySelectorAll('[fill="currentColor"]'))
        path.setAttribute('opacity', settings.fill.opacity / 100);
    }
    return;
  }
  const can = $('preview');
  if (!can) return;
  // The phone's collapsed settings sheet has no visible preview. Skip the
  // expensive brush pass while dragging the quick size slider over the canvas.
  if (window.DrizmoMobile && !can.clientWidth) return;
  const h = 180,
    w = window.DrizmoMobile ? Math.round((h * can.clientWidth) / can.clientHeight) : 580,
    density = window.DrizmoMobile ? 2 : 1;
  can.width = w * density;
  can.height = h * density;
  const s = settings[tool],
    c = ctx(can),
    sample = surface(can.width, can.height),
    g = ctx(sample);
  g.scale(density, density);
  const eraser = tool === 'eraser';
  const size = clamp(8 + Math.sqrt(s.size) * 6.4, 10, 108);
  const color = eraser ? '#111215' : ink;
  const paint = GraffitiBrushes.create(tool, { ...s, size, seed: 983 }, color);
  const path = [];
  for (let i = 0; i <= 150; i++) {
    const t = i / 150,
      x = 53 + t * (w - 106);
    const line = s.mode === 'line';
    const wave = line ? (0.5 - t) * 32 : Math.sin((t - 0.5) * Math.PI * 2.1) * 36 + (0.5 - t) * 54;
    const tremor = !s.mode || line ? 0 : 3.5 * Math.sin(18 * Math.PI * t) + 2 * Math.sin(42 * Math.PI * t);
    const y = h * 0.5 + wave + tremor - (tool === 'squeeze' ? 14 : 0);
    const p = line ? 0.5 : 0.09 + 0.56 * Math.sin(Math.PI * t) ** 0.6;
    path.push({ x, y, p, t: 4 * i });
  }
  const drops = paint(g, s.mode === 'smooth' ? DrizmoGuide.trace(path, s.stability, 0.62) : path);
  GraffitiBrushes.paintDrops(g, drops, color);
  const dark =
    parseInt(ink.slice(1, 3), 16) * 0.3 +
      parseInt(ink.slice(3, 5), 16) * 0.58 +
      parseInt(ink.slice(5), 16) * 0.12 <
    60;
  if (eraser || dark) {
    c.fillStyle = eraser ? '#575960' : '#a4a5a9';
    c.fillRect(0, 0, can.width, can.height);
  }
  c.globalAlpha = s.opacity / 100;
  c.drawImage(sample, 0, 0);
}
const caps = [
  ['Тонкая линия', 18, 92, 12],
  ['Стандартная', 64, 60, 52],
  ['Широкий факел', 145, 72, 44],
  ['Туман', 184, 8, 94],
];
function chooseCap(button) {
  showPop(
    button,
    caps.map(([name, size, hardness, scatter]) => [
      settings.spray.size === size &&
      settings.spray.hardness === hardness &&
      settings.spray.scatter === scatter
        ? 'check'
        : 'spray',
      name,
      () => {
        Object.assign(settings.spray, { size, hardness, scatter });
        renderInspector();
        changed(false);
      },
      size + ' px',
    ]),
    'right',
  );
}
function fillInspector(box, s) {
  const sample = dom('div', 'fillSample checkers');
  sample.innerHTML =
    '<svg viewBox="0 0 292 74" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
    '<path d="M-6 19 Q32 49 76 31 T152 29 T227 25 T298 25 V84 H-6Z" fill="currentColor"/>' +
    '<path d="M-6 19 Q32 49 76 31 T152 29 T227 25 T298 25" fill="none" stroke="#101114" stroke-width="5"/>' +
    '<path d="M143 8c0 3-5 6-5 10a5 5 0 0 0 10 0c0-4-5-7-5-10Z" fill="currentColor"/></svg>';
  const controls = dom('div', 'controls');
  for (const key of ['tolerance', 'opacity']) {
    controls.append(
      slider(key, s[key], (value) => {
        s[key] = value;
        preview();
        changed(false);
      }),
    );
  }
  const toggle = dom('button', 'setting');
  toggle.id = 'fillLayers';
  toggle.setAttribute('role', 'switch');
  toggle.innerHTML = '<span>' + icon('layers', 18) + 'Все видимые слои</span><i class="switch"></i>';
  const hint = dom('p');
  hint.className = 'fillHelp';
  function sync() {
    toggle.setAttribute('aria-checked', String(s.allLayers));
    hint.textContent = s.allLayers
      ? 'Границы берутся со всех видимых слоёв. Краска попадёт только на выбранный слой.'
      : 'Нажмите внутри контура на выбранном слое. Увеличьте допуск, чтобы захватить похожие оттенки.';
    window.DrizmoMobile?.refresh();
  }
  toggle.onclick = () => {
    s.allLayers = !s.allLayers;
    sync();
    changed(false);
  };
  box.append(sample, controls, toggle, hint);
  sync();
  preview();
}
function renderInspector() {
  window.DrizmoMobile?.refresh();
  const box = $('inspector'),
    s = settings[tool],
    normal = !['hand', 'picker'].includes(tool);
  box.innerHTML =
    '<div class="heading"><h2>' +
    brushes[tool][0] +
    '</h2>' +
    (normal
      ? '<button class="icon" id="reset" data-tip="Сбросить настройки" aria-label="Сбросить настройки">' +
        icon('reset') +
        '</button>'
      : '') +
    '</div>';
  if (tool === 'spray') {
    const heading = box.querySelector('h2');
    heading.innerHTML =
      '<button id="cap" data-tip="Выбрать насадку">Баллончик' + icon('down', 16) + '</button>';
    $('cap').onclick = () => chooseCap($('cap'));
  }
  if (!normal) {
    const p = dom('p');
    p.textContent =
      tool === 'hand'
        ? window.DrizmoMobile
          ? 'Перемещайте холст одним пальцем. Двумя пальцами можно двигать и масштабировать его с любой кистью.'
          : 'Тяните холст мышью. С любой кистью можно зажать правую кнопку. Колесо меняет масштаб, клавиша 0 возвращает холст в центр.'
        : 'Нажмите на рисунок, чтобы взять цвет. Затем можно сразу рисовать выбранным цветом.';
    const back = dom('button', 'secondary');
    back.textContent = 'Вернуться к рисованию';
    back.onclick = () => {
      selectTool(previousTool);
      if (window.DrizmoMobile) mobileClose();
    };
    box.append(p, back);
    return;
  }
  $('reset').onclick = () => {
    settings[tool] = { ...brushes[tool][2] };
    renderInspector();
    renderPath();
    changed(false);
  };
  if (tool === 'fill') return fillInspector(box, s);
  const c = dom('canvas');
  c.id = 'preview';
  const controls = dom('div', 'controls');
  box.append(c, controls);
  for (const k of Object.keys(s)) {
    if (k === 'mode' || k === 'stability') continue;
    controls.append(
      slider(k, s[k], (v) => {
        s[k] = v;
        preview();
        if (nodes.length) renderPath();
        changed(false);
      }),
    );
  }
  if (Object.hasOwn(s, 'mode')) {
    const guide = dom('div', 'guide');
    const group = dom('div', 'modes');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Ведение штриха');
    const options = [
      ['free', 'От руки', 'Повторять движение руки без коррекции'],
      ['smooth', 'Плавно', 'Сглаживать изгибы и убирать дрожание'],
      ['line', 'Прямая', 'Соединять начало и конец штриха прямой линией'],
    ];
    const strength = slider('stability', s.stability, (value) => {
      s.stability = value;
      preview();
      changed(false);
    });
    strength.classList.add('strength');
    strength.dataset.tip = 'Сила сглаживания · от 75% почти прямые штрихи выравниваются';
    strength.querySelector('input[type="range"]').setAttribute('aria-label', 'Сила сглаживания');
    const tip = dom('div', 'modeHint');
    const update = () => {
      for (const b of group.children) b.setAttribute('aria-pressed', s.mode === b.dataset.mode);
      const smooth = s.mode === 'smooth';
      strength.hidden = !smooth;
      tip.hidden = smooth;
      tip.textContent = window.DrizmoMobile
        ? s.mode === 'line'
          ? 'Тяните от начала линии до конца'
          : 'Без коррекции движения'
        : s.mode === 'line'
          ? 'Ctrl · шаг угла 15°'
          : 'Shift · провести прямую';
      window.DrizmoMobile?.refresh();
    };
    for (const [key, title, help] of options) {
      const b = dom('button');
      b.textContent = title;
      b.dataset.mode = key;
      b.dataset.tip = help;
      b.onclick = () => {
        s.mode = key;
        update();
        preview();
        changed(false);
      };
      group.append(b);
    }
    guide.append(group, strength, tip);
    box.append(guide);
    update();
  }
  if (tool === 'pen') {
    const p = dom('p');
    p.textContent = window.DrizmoMobile
      ? 'Ставьте точки или тяните для изгиба. Перемещайте точки и белые ручки. Нажмите «Готово», чтобы завершить контур.'
      : 'Ставьте точки или тяните для изгиба. Точки и белые ручки можно двигать. Enter завершает контур.';
    box.append(p);
  }
  preview();
}
function selectTool(key) {
  if (gesture) return;
  if (key !== tool && nodes.length) finishPath(true);
  tool = key;
  if (!['picker', 'hand', 'eraser'].includes(tool)) previousTool = tool;
  for (const el of $('rail').querySelectorAll('button')) {
    const active = el.dataset.tool === key;
    el.classList.toggle('active', active);
    el.setAttribute('aria-pressed', active);
  }
  renderInspector();
  syncCursor();
  changed(false);
}
function initRail() {
  for (const [id, [label, hotkey]] of Object.entries(brushes)) {
    if (id === 'pen' || id === 'hand') $('rail').append(dom('hr'));
    const b = dom('button');
    b.dataset.tool = id;
    b.dataset.tip = label + ' · ' + hotkey;
    b.setAttribute('aria-label', label);
    b.innerHTML = icon(id, 24);
    b.onclick = () => selectTool(id);
    $('rail').append(b);
  }
}
async function mount(doc, isDirty = false) {
  ready = false;
  clearTimeout(pending);
  closePop();
  finishGesture(false);
  finishPath(false);
  finishWet();
  past.length = future.length = 0;
  historyBytes = 0;
  historyUI();
  project = doc;
  setPrefs(doc.prefs);
  const { width: w, height: h } = doc;
  for (const canvas of [$('bg'), $('handles'), stroke, composite]) {
    canvas.width = w;
    canvas.height = h;
  }
  $('projectName').textContent = doc.name;
  document.title = doc.name + ' — Drizmo';
  paintMaterial();
  renderLayers();
  refreshPalette();
  selectTool(tool);
  fitBoard();
  await bgReady;
  ready = true;
  dirty = isDirty;
}
async function newDoc(w, h, name, mat, demo = false) {
  if (demo && window.DrizmoMobile && innerWidth < innerHeight) {
    w = 1440;
    h = 1680;
  }
  const first = makeLayer(1, 'Слой 1', w, h),
    layers = [first];
  if (demo) {
    const l = makeLayer(0, 'Пример', w, h),
      img = await loadImage('demo');
    const ww = w * (window.DrizmoMobile ? 0.89 : 0.771),
      hh = (ww * img.height) / img.width;
    ctx(l.canvas).drawImage(img, (w - ww) / 2, (h - hh) / 2, ww, hh);
    layers.unshift(l);
  }
  await mount({
    name,
    width: w,
    height: h,
    material: mat,
    layers,
    active: 1,
    prefs: ready ? snapshot().prefs : {},
  });
  if (!demo) changed(false);
}
