'use strict';
const pop = $('popup'),
  dialog = $('dialog'),
  tip = $('tip');
let toastTimer, tooltipTimer, popAnchor, popDone;
function toast(msg) {
  clearTimeout(toastTimer);
  $('toast').hidden = false;
  $('toast').textContent = msg;
  toastTimer = setTimeout(() => ($('toast').hidden = true), 3000);
}
function clearTip() {
  clearTimeout(tooltipTimer);
  tip.hidden = true;
}
document.addEventListener('pointerover', (e) => {
  clearTip();
  const el = e.target.closest('[data-tip]');
  if (!el || e.pointerType === 'touch' || gesture || dialog.open) return;
  tooltipTimer = setTimeout(() => {
    if (!el.isConnected || !el.matches(':hover')) return;
    tip.textContent = el.dataset.tip;
    tip.hidden = false;
    const r = el.getBoundingClientRect(),
      isRail = el.closest('#rail') && r.x < 90 && innerWidth > 690;
    const x = isRail ? r.right + 14 : r.x + (r.width - tip.offsetWidth) / 2;
    const y = isRail
      ? r.y + (r.height - tip.offsetHeight) / 2
      : r.bottom + tip.offsetHeight > innerHeight - 15 || el.closest('#bottom')
        ? r.y - tip.offsetHeight - 10
        : r.bottom + 8;
    tip.style.left = clamp(x, 8, innerWidth - tip.offsetWidth - 8) + 'px';
    tip.style.top = y + 'px';
  }, 400);
});
document.addEventListener('pointerout', clearTip);
document.addEventListener(
  'pointerdown',
  (e) => {
    clearTip();
    if (!pop.hidden && !pop.contains(e.target) && !popAnchor?.contains(e.target)) closePop();
  },
  true,
);
function closePop() {
  if (pop.hidden) return;
  pop.hidden = true;
  pop.replaceChildren();
  popAnchor = null;
  const done = popDone;
  popDone = null;
  done?.();
}
function showPop(anchor, items, side = 'left', done = null) {
  if (!pop.hidden && popAnchor === anchor) {
    closePop();
    return;
  }
  closePop();
  popAnchor = anchor;
  popDone = done;
  pop.hidden = false;
  for (const row of items) {
    if (!row) {
      pop.append(dom('hr'));
      continue;
    }
    if (row instanceof HTMLElement) {
      pop.append(row);
      continue;
    }
    const [ic, title, cb, hot, disabled, danger] = row;
    const b = dom('button', 'menuitem' + (danger ? ' danger' : ''));
    b.innerHTML =
      (ic ? icon(ic, 17) : '') +
      '<span>' +
      escapeHTML(title) +
      '</span>' +
      (hot ? '<kbd>' + hot + '</kbd>' : '');
    b.disabled = !!disabled;
    b.onclick = () => {
      closePop();
      cb();
    };
    pop.append(b);
  }
  const r = anchor.getBoundingClientRect(),
    w = pop.offsetWidth,
    h = pop.offsetHeight;
  let x = side === 'right' ? r.right - w : side === 'center' ? r.x + (r.width - w) / 2 : r.left;
  let y = side === 'above' || r.bottom + h + 15 > innerHeight ? r.top - h - 12 : r.bottom + 9;
  if (side === 'layer' && r.left > w + 32) {
    x = r.left - w - 12;
    y = r.top - h / 2;
  }
  pop.style.left = clamp(x, 9, innerWidth - w - 9) + 'px';
  pop.style.top = clamp(y, 9, innerHeight - h - 9) + 'px';
}
window.addEventListener('resize', () => {
  // Resizing for the on-screen keyboard must not dismiss a numeric slider input.
  if (window.DrizmoMobile && ($('pickerBox') || pop.contains(document.activeElement))) {
    pop.style.left = clamp(parseInt(pop.style.left), 9, innerWidth - pop.offsetWidth - 9) + 'px';
    pop.style.top = clamp(parseInt(pop.style.top), 9, innerHeight - pop.offsetHeight - 9) + 'px';
  } else closePop();
});
function modal(title, html, go = null, cb = null) {
  closePop();
  clearTip();
  dialog.innerHTML =
    '<div class="heading"><h2>' +
    title +
    '</h2><button class="icon" id="dismiss" aria-label="Закрыть">' +
    icon('close') +
    '</button></div>' +
    html +
    (go
      ? '<footer><button class="secondary" id="cancel">Отмена</button><button class="primary" id="ok">' +
        go +
        '</button></footer>'
      : '');
  $('dismiss').onclick = () => dialog.close();
  if (go) {
    $('cancel').onclick = () => dialog.close();
    $('ok').onclick = async () => {
      try {
        await cb();
      } catch (e) {
        alert(e.message);
      }
    };
  }
  dialog.onkeydown = (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && go) {
      e.preventDefault();
      $('ok').click();
    }
  };
  if (!dialog.open) dialog.showModal();
}
dialog.addEventListener('click', (e) => {
  if (e.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
});
function layerMenu(b, l) {
  const i = project.layers.indexOf(l),
    orig = l.opacity;
  let touched = false;
  const sl = slider('opacity', l.opacity, (v) => {
    if (!touched) {
      recordLayers();
      touched = true;
    }
    l.opacity = v;
    updateLayerStyle(l);
    changed();
  });
  showPop(
    b,
    [
      sl,
      null,
      ['edit', 'Переименовать', () => rename(l)],
      ['copy', 'Дублировать', () => addLayer(l)],
      ['top', 'Выше', () => moveLayer(l, i + 1), null, i === project.layers.length - 1],
      ['bottom', 'Ниже', () => moveLayer(l, i - 1), null, i === 0],
      [
        'merge',
        'Объединить с нижним',
        () => mergeDown(l),
        null,
        i === 0 || !l.visible || !project.layers[i - 1]?.visible,
      ],
      null,
      ['eraser', 'Очистить слой', () => clearOrRemove(l, false)],
      ['trash', 'Удалить слой', () => clearOrRemove(l, true), null, project.layers.length === 1, true],
    ],
    'layer',
    () => {
      if (orig !== l.opacity) changed();
    },
  );
}
function rename(l) {
  modal(
    l ? 'Название слоя' : 'Название проекта',
    '<input id="name" class="field" aria-label="Название" maxlength="64">',
    'Готово',
    () => {
      const name = cleanName($('name').value);
      if (l) {
        recordLayers();
        l.name = name;
        renderLayers();
      } else {
        project.name = name;
        $('projectName').textContent = name;
        document.title = name + ' — Drizmo';
        changed();
      }
      dialog.close();
    },
  );
  $('name').value = (l || project).name;
  $('name').select();
}
function materialGrid(selected, onPick) {
  const grid = $('tiles');
  grid.replaceChildren();
  for (const [key, name] of Object.entries(materials)) {
    const b = dom('button', selected === key ? 'chosen' : '');
    b.innerHTML =
      '<div class="tileImage">' +
      swatchImage(key) +
      (selected === key ? icon('check', 21) : '') +
      '</div>' +
      name;
    b.onclick = () => onPick(key);
    grid.append(b);
  }
}
function materialsDialog() {
  modal('Поверхность холста', '<div class="tiles" id="tiles"></div>');
  materialGrid(project.material, (key) => {
    changeMaterial(key);
    dialog.close();
    mobileClose();
  });
}
function needConfirm(action) {
  if (!dirty && !nodes.length) return action();
  modal(
    'Сохранить текущий рисунок?',
    '<p>Новый проект заменит местный черновик. Сохраните его со слоями в файл .drizmo, чтобы вернуться к работе позже.</p><button id="saveFirst" class="secondary">' +
      icon('save', 18) +
      'Сохранить проект</button>',
    'Без сохранения',
    () => {
      dialog.close();
      action();
    },
  );
  $('saveFirst').onclick = () => {
    dialog.close();
    saveProject(project.name, action);
  };
}
function newDialog() {
  let mat = project.material;
  modal(
    'Новый холст',
    '<input class="field" id="name" aria-label="Название проекта" maxlength="64" value="Новый скетч"><span class="label">Размер в пикселях</span><div class="group" style="gap:12px"><input id="width" aria-label="Ширина" class="field" type="number" value="1920"> × <input id="height" aria-label="Высота" class="field" type="number" value="1200"></div><div id="presets" class="modes" style="margin-top:10px"></div><p id="error" hidden style="color:#ff9898">Каждая сторона от 240 до 4096 px, всего до 9 млн пикселей.</p><span class="label">Поверхность</span><div class="tiles" id="tiles"></div>',
    'Создать',
    () => {
      const w = +$('width').value,
        h = +$('height').value,
        name = cleanName($('name').value);
      if (![w, h].every((n) => Number.isInteger(n) && n >= 240 && n <= 4096) || w * h > 9000000) {
        $('error').hidden = false;
        return;
      }
      dialog.close();
      needConfirm(() => {
        mobileClose();
        newDoc(w, h, name, mat);
      });
    },
  );
  for (const [label, w, h] of [
    ['Альбом', 1920, 1200],
    ['Квадрат', 1600, 1600],
    ['Портрет', 1200, 1920],
  ]) {
    const el = dom('button');
    el.textContent = label;
    el.onclick = () => {
      $('width').value = w;
      $('height').value = h;
      matchSize();
    };
    el.dataset.w = w;
    el.dataset.h = h;
    $('presets').append(el);
  }
  function matchSize() {
    for (const el of $('presets').children)
      el.classList.toggle('chosen', el.dataset.w === $('width').value && el.dataset.h === $('height').value);
  }
  matchSize();
  $('width').oninput = $('height').oninput = matchSize;
  const choose = (key) => {
    mat = key;
    materialGrid(mat, choose);
  };
  choose(mat);
  if (window.DrizmoMobile && innerWidth < innerHeight) $('presets').lastChild.click();
  if (!window.DrizmoMobile) $('name').select();
}
function colorPopup(b) {
  const box = dom('div');
  box.id = 'pickerBox';
  box.innerHTML =
    '<div id="sv"><span class="pin"></span></div><div id="hue"><span class="pin"></span></div><div class="group"><span id="picked"></span><input aria-label="HEX" class="field" maxlength="7" id="hex"><button id="applyColor" class="primary">' +
    icon('check', 18) +
    '</button></div><div id="recent"></div>';
  let h = 0,
    s = 1,
    v = 1;
  showPop(b, [box], 'above', () => {
    if (!palette.includes(ink)) recents = [ink, ...recents.filter((x) => x !== ink)].slice(0, 7);
    changed(false);
  });
  if (pop.hidden) return;
  function fromHex(col) {
    const [r, g, blue] = col.match(/[a-f\d]{2}/gi).map((x) => parseInt(x, 16) / 255);
    v = Math.max(r, g, blue);
    const d = v - Math.min(r, g, blue);
    s = v ? d / v : 0;
    if (d) h = (((v === r ? (g - blue) / d : v === g ? 2 + (blue - r) / d : 4 + (r - g) / d) + 6) % 6) * 60;
  }
  function paint(update = true) {
    const channel = (n) => {
      const k = (n + h / 60) % 6;
      return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))))
        .toString(16)
        .padStart(2, '0');
    };
    const col = ('#' + channel(5) + channel(3) + channel(1)).toUpperCase();
    if (update) setColor(col, true);
    $('hex').value = col;
    $('picked').style.background = col;
    $('sv').style.setProperty('--h', h);
    Object.assign($('sv').firstChild.style, { top: 100 * (1 - v) + '%', left: s * 100 + '%' });
    $('hue').firstChild.style.left = h / 3.6 + '%';
  }
  for (const id of ['sv', 'hue']) {
    const el = $(id);
    const slide = (e) => {
      const r = el.getBoundingClientRect(),
        x = clamp((e.clientX - r.x) / r.width, 0, 1);
      if (id === 'hue') h = x * 360;
      else {
        s = x;
        v = clamp(1 - (e.clientY - r.y) / r.height, 0, 1);
      }
      paint();
    };
    el.onpointerdown = (e) => {
      el.setPointerCapture(e.pointerId);
      slide(e);
    };
    el.onpointermove = (e) => {
      if (el.hasPointerCapture(e.pointerId)) slide(e);
    };
  }
  if (!recents.length) $('recent').hidden = true;
  for (const col of recents) {
    const btn = dom('button', 'swatch');
    btn.style.setProperty('--color', col);
    btn.onclick = () => {
      fromHex(col);
      paint();
    };
    $('recent').append(btn);
  }
  $('hex').oninput = () => {
    let c = $('hex').value.trim();
    if (c[0] !== '#') c = '#' + c;
    if (validColor(c)) {
      fromHex(c);
      paint();
    }
  };
  $('hex').onkeydown = (e) => {
    if (e.key === 'Enter') closePop();
  };
  $('applyColor').onclick = closePop;
  fromHex(ink);
  paint(false);
}
function exportDialog() {
  finishPath(true);
  modal(
    'Экспорт',
    '<input id="exportName" aria-label="Имя файла" class="field" maxlength="64"><span class="label">Формат</span><div class="modes" id="formats"></div><div id="exportDetails"></div>',
    'Сохранить',
    async () => {
      const name = cleanName($('exportName').value);
      const format = $('formats').querySelector('.chosen').dataset.type;
      const noBg = $('noBg')?.getAttribute('aria-checked') === 'true';
      dialog.close();
      if (format === 'drizmo') return saveProject(name);
      await bgReady;
      const out = surface(project.width, project.height),
        c = ctx(out);
      if (format === 'jpg') {
        c.fillStyle = '#fff';
        c.fillRect(0, 0, out.width, out.height);
      }
      if (!noBg) c.drawImage($('bg'), 0, 0);
      for (const l of project.layers)
        if (l.visible) {
          c.globalAlpha = l.opacity / 100;
          c.drawImage(l.canvas, 0, 0);
        }
      out.toBlob(
        (blob) => {
          if (!blob) return toast('Не удалось создать изображение');
          download(blob, name, format);
        },
        'image/' + (format === 'jpg' ? 'jpeg' : 'png'),
        0.96,
      );
    },
  );
  $('exportName').value = project.name;
  for (const [format, label] of [
    ['png', 'PNG'],
    ['jpg', 'JPG'],
    ['drizmo', 'Проект'],
  ]) {
    let b = dom('button');
    b.dataset.type = format;
    b.textContent = label;
    $('formats').append(b);
    b.onclick = () => {
      for (const el of $('formats').children) el.classList.toggle('chosen', el === b);
      $('exportDetails').innerHTML =
        format === 'drizmo'
          ? '<p>Файл .drizmo сохранит все слои, поверхность и настройки кистей.</p>'
          : '<p>' +
            project.width +
            ' × ' +
            project.height +
            ' px · ' +
            (format === 'jpg' ? 'JPG с фоном' : 'PNG без потери качества') +
            '</p>';
      if (format === 'png') {
        let sw = dom('button', 'setting');
        sw.id = 'noBg';
        sw.setAttribute('role', 'switch');
        sw.setAttribute('aria-checked', project.material === 'transparent');
        sw.innerHTML = 'Прозрачный фон<b class="switch"></b>';
        sw.onclick = () => sw.setAttribute('aria-checked', sw.getAttribute('aria-checked') !== 'true');
        $('exportDetails').append(sw);
      }
    };
  }
  $('formats').firstChild.click();
}
let fileVersion = 0,
  afterSave = null;
function download(blob, name, ext) {
  if (window.DrizmoFiles && window.DrizmoMobile) return DrizmoMobile.exportBlob(blob, name, ext);
  const url = URL.createObjectURL(blob),
    a = dom('a');
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|\x00-\x1F]/g, '_') + '.' + ext;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
  if (!chromeHost) toast('Файл отправлен в загрузки');
}
window.chrome?.webview?.addEventListener('message', (e) => {
  if (e.data?.type !== 'drizmo-download') return;
  const cont = afterSave;
  afterSave = null;
  if (e.data.status === 'saved') {
    if (e.data.name.toLowerCase().endsWith('.drizmo') && fileVersion === change) {
      dirty = false;
      cont?.();
    }
    toast('Сохранено · ' + e.data.name);
  } else if (e.data.status === 'failed') toast('Не удалось сохранить файл');
});
async function saveProject(name = project.name, next = null) {
  finishPath(true);
  try {
    fileVersion = change;
    const file = await DrizmoStore.exportFile(snapshot());
    if (window.DrizmoFiles && window.DrizmoMobile)
      return DrizmoMobile.exportBlob(file, name, 'drizmo', next, fileVersion);
    if (chromeHost) afterSave = next;
    download(file, name, 'drizmo');
    if (!chromeHost && next) {
      modal(
        'Проверьте загрузку',
        '<p>Убедитесь, что файл .drizmo сохранён, прежде чем заменить черновик.</p>',
        'Продолжить',
        () => {
          dialog.close();
          next();
        },
      );
    }
  } catch (e) {
    toast(e.message);
  }
}
async function openAny(file) {
  if (!file) return;
  if (/\.drizmo$/i.test(file.name) || (window.DrizmoFiles && !file.type.startsWith('image/'))) {
    try {
      const doc = await DrizmoStore.importFile(file);
      needConfirm(async () => {
        await mount(doc);
        changed(false);
        toast('Проект открыт');
      });
    } catch (e) {
      toast(e.message);
    }
  } else {
    try {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw Error();
      const img = await createImageBitmap(file);
      addLayer(null, img, file.name.replace(/\.[^.]+$/, '').slice(0, 50));
      img.close();
    } catch {
      toast('Выберите проект .drizmo или изображение PNG, JPG, WebP');
    }
  }
}
function help() {
  if (window.DrizmoMobile) return DrizmoMobile.help();
  modal(
    'Быстрый старт',
    '<p>Рисуйте на верхнем слое. Нажмите на глаз рядом со слоем «Пример», чтобы спрятать граффити. Нажмите на материал в разделе «Холст», чтобы сменить фон.</p><p>Выберите «Плавно», чтобы сгладить изгибы, или «Прямая», чтобы соединить две точки. Удерживайте сквиззер для длинного подтёка. Последние четыре цвета остаются рядом с палитрой.</p><div class="keys">' +
      [
        ['Прямая линия', 'Shift + штрих'],
        ['Шаг угла 15°', 'Ctrl на прямой'],
        ['Заливка области', 'G, затем клик'],
        ['Взять цвет', 'Alt + клик · I'],
        ['Размер кисти', '[ и ]'],
        ['Переместить холст', 'Правая кнопка мыши'],
        ['Масштаб', 'Колесо'],
        ['Вписать холст', '0'],
        ['Отмена и повтор', 'Ctrl Z / Ctrl Y'],
        ['Сохранить проект', 'Ctrl S'],
        ['Открыть проект', 'Ctrl O'],
        ['Экспорт', 'Ctrl Shift S'],
        ['Во весь экран', 'F'],
      ]
        .map(([a, b]) => '<span>' + a + '</span><kbd>' + b + '</kbd>')
        .join('') +
      '</div><p>Локально хранится один черновик. Сохраните проект в файл .drizmo перед началом следующей работы.</p>',
  );
}
function projectMenu() {
  showPop($('project'), [
    ['newFile', 'Новый холст', newDialog, 'Ctrl N'],
    ['folder', 'Открыть проект', () => $('openFile').click(), 'Ctrl O'],
    ['save', 'Сохранить проект', () => saveProject(), 'Ctrl S'],
    ['edit', 'Переименовать', () => rename()],
    null,
    [
      'spray',
      'Открыть пример',
      () =>
        needConfirm(async () => {
          await newDoc(1920, 1200, 'Скетч 01', 'concrete', true);
          changed(false);
        }),
    ],
    ['image', 'Добавить изображение', () => $('addImage').click()],
    ['download', 'Экспорт', exportDialog, 'Ctrl Shift S'],
    null,
    ['help', 'Быстрый старт', help, '?'],
  ]);
}
function mobileClose() {
  document.body.classList.remove('showPanel');
  document.body.removeAttribute('data-sheet');
}
$('mobilePanel').onclick = () => document.body.classList.toggle('showPanel');
$('backdrop').onclick = mobileClose;
$('project').onclick = projectMenu;
$('material').onclick = materialsDialog;
$('help').onclick = help;
$('newProject').onclick = newDialog;
$('export').onclick = exportDialog;
$('zoom').onclick = () =>
  showPop(
    $('zoom'),
    [
      ['fit', 'Вписать холст', fitBoard, '0'],
      null,
      ...[0.5, 1, 1.5, 2, 4, 8].map((n) => [zoom === n ? 'check' : '', n * 100 + '%', () => setZoom(n)]),
    ],
    'center',
  );
$('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    toast('Полноэкранный режим недоступен');
  }
};
document.addEventListener('fullscreenchange', () => {
  $('fullscreen').innerHTML = icon(document.fullscreenElement ? 'exit' : 'full');
});
for (const id of ['openFile', 'addImage'])
  $(id).onchange = (e) => {
    openAny(e.target.files[0]);
    e.target.value = '';
  };
document.addEventListener('dragover', (e) => {
  if (e.dataTransfer.types.includes('Files')) e.preventDefault();
});
document.addEventListener('drop', (e) => {
  if (e.dataTransfer.files.length) {
    e.preventDefault();
    if (!dialog.open && ready) openAny(e.dataTransfer.files[0]);
  }
});
document.addEventListener('paste', (e) => {
  if (!dialog.open && ready && e.clipboardData.files?.[0]) openAny(e.clipboardData.files[0]);
});
document.addEventListener('keydown', (e) => {
  if (!ready || dialog.open) return;
  const code = e.code,
    ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'Escape') {
    if (!pop.hidden) closePop();
    else if (gesture) finishGesture(false);
    else if (nodes.length) finishPath(false);
    else mobileClose();
    return;
  }
  if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
  if (gesture) return;
  if (ctrl) {
    const action = {
      KeyZ: () => travel(!e.shiftKey),
      KeyY: () => travel(false),
      KeyO: () => $('openFile').click(),
      KeyN: newDialog,
      KeyS: e.shiftKey ? exportDialog : () => saveProject(),
      KeyE: exportDialog,
    }[code];
    if (action) {
      e.preventDefault();
      closePop();
      action();
    }
    return;
  }
  if (e.altKey) return;
  if (code === 'Space') {
    space = true;
    e.preventDefault();
    syncCursor();
    return;
  }
  if (code === 'Enter' && nodes.length) {
    e.preventDefault();
    finishPath(true);
    return;
  }
  if (code === 'Backspace' && nodes.length) {
    e.preventDefault();
    travel(true);
    return;
  }
  const key = Object.keys(brushes).find((k) => code === 'Key' + brushes[k][1]);
  if (key) {
    closePop();
    selectTool(key);
    return;
  }
  if (['BracketLeft', 'BracketRight'].includes(code) && settings[tool].size) {
    const s = settings[tool];
    s.size = clamp(s.size + (code === 'BracketLeft' ? -1 : 1) * (s.size < 16 ? 1 : 4), 1, 240);
    renderInspector();
    if (nodes.length) renderPath();
    changed(false);
    return;
  }
  const action = {
    Digit0: fitBoard,
    Equal: $('plus').onclick,
    Minus: $('minus').onclick,
    KeyF: $('fullscreen').onclick,
    Slash: help,
  }[code];
  if (action) action();
});
document.addEventListener('keyup', (e) => {
  if (e.code === 'Space') {
    space = false;
    syncCursor();
  }
});
async function startup() {
  document.body.classList.add('loading');
  initRail();
  for (const button of document.querySelectorAll('button[data-tip]'))
    if (!button.textContent.trim() && !button.getAttribute('aria-label'))
      button.setAttribute('aria-label', button.dataset.tip.split(' · ')[0]);
  let doc = null,
    err;
  try {
    doc = await DrizmoStore.readDraft();
  } catch (e) {
    err = e.message;
  }
  if (doc) {
    await mount(doc, true);
    draftStatus('Черновик сохранён на этом устройстве');
  } else {
    await newDoc(1920, 1200, 'Скетч 01', 'concrete', true);
    draftStatus(err || 'Автосохранение включено', !!err);
  }
  document.body.classList.remove('loading');
}
const started = startup();
window.drizmoOpenFile = async (file) => {
  await started;
  await openAny(file);
};
