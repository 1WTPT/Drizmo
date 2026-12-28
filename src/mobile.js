'use strict';
/** Mobile controls reuse the desktop model, history and .drizmo format. */
(() => {
  // Pointer events already handle all canvas gestures. Stop Chromium from
  // starting a scroll fling that swallows the next tap on a toolbar button.
  viewport.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  // Multi-touch on the board is reserved for gestures. A palm touching the
  // toolbars while the pen is down must not change layers or open a dialog.
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!gesture || e.pointerType !== 'touch' || viewport.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
  document.addEventListener(
    'click',
    (e) => {
      if (!gesture || viewport.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
  const area = $('area');
  const aside = document.querySelector('aside');
  const actionRow = dom('div');
  actionRow.id = 'actions';
  actionRow.innerHTML =
    '<button id="wall" aria-label="Холст"><span class="tile"></span><span id="wallName"></span></button>' +
    '<button id="lineMode" aria-haspopup="true"></button>' +
    '<button id="homeZoom" aria-label="Вписать холст">' +
    icon('fit', 17) +
    '<span></span></button>';
  const quick = dom('div');
  quick.id = 'quick';
  quick.innerHTML =
    '<button id="editTool" aria-label="Параметры инструмента">' +
    icon('tune', 18) +
    '<span></span></button>' +
    '<div id="quickSize"><input type="range" min="1" max="240" aria-label="Размер штриха"><button aria-label="Настройки размера"></button></div>' +
    '<button id="layerToggle" aria-label="Слои">' +
    icon('layers', 22) +
    '<small></small></button>';
  area.append(actionRow, quick);
  const sizeControl = quick.querySelector('input');
  const sizeLabel = $('quickSize').querySelector('button');
  const done = dom('button', 'sheetDone');
  done.innerHTML = icon('check', 18) + 'Готово';
  done.onclick = mobileClose;
  aside.append(done);
  // Keep controls in the visual and keyboard order of the phone layout.
  const group = document.querySelector('header .right');
  group.prepend($('undo'), $('redo'));
  $('export').setAttribute('aria-label', 'Экспорт');
  $('newProject').setAttribute('aria-label', 'Новый холст');
  $('project').setAttribute('aria-label', 'Меню проекта');
  $('openFile').accept = '*/*';
  $('mobileUndo').hidden = $('mobileFit').hidden = true;
  $('homeZoom').onclick = fitBoard;
  $('wall').onclick = materialsDialog;
  const guides = {
    free: ['brush', 'От руки'],
    smooth: ['curve', 'Плавно'],
    line: ['straight', 'Прямая'],
  };
  const toggleMode = $('lineMode');
  function showMode() {
    const mode = settings[tool]?.mode;
    toggleMode.hidden = !mode;
    if (!mode) return;
    const [symbol, name] = guides[mode];
    const snapped = mode === 'line' && window.drizmoSnap;
    toggleMode.innerHTML = icon(symbol, 17) + name + (snapped ? '<small>15°</small>' : icon('down', 14));
    toggleMode.classList.toggle('straight', mode === 'line');
    toggleMode.setAttribute('aria-label', 'Режим штриха · ' + name + (snapped ? ' · шаг угла 15°' : ''));
  }
  toggleMode.onclick = () => {
    if (gesture || !settings[tool]?.mode) return;
    const options = Object.entries(guides).map(([key, [symbol, label]]) => [
      key === settings[tool].mode ? 'check' : symbol,
      label,
      () => document.querySelector('[data-mode="' + key + '"]').click(),
    ]);
    if (settings[tool].mode === 'smooth') {
      options.push(
        null,
        slider('stability', settings[tool].stability, (value) => {
          const input = $('inspector').querySelector('.strength input[type=range]');
          input.value = value;
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }),
      );
    } else if (settings[tool].mode === 'line') {
      options.push(null, [
        window.drizmoSnap ? 'check' : 'tune',
        'Шаг угла 15°',
        () => {
          window.drizmoSnap = !window.drizmoSnap;
          showMode();
          toast(window.drizmoSnap ? 'Шаг угла 15°' : 'Свободный угол');
        },
      ]);
    }
    showPop(toggleMode, options, 'center');
  };
  function paletteReady() {
    // Keep the whole colour wheel reachable without scrolling any palette.
    const mix = $('colors').querySelector('#mix');
    const old = $('bottom').querySelector(':scope > #mix');
    if (old) old.remove();
    $('usedColors').before(mix);
  }
  function sheet(name) {
    if (gesture) return;
    closePop();
    document.body.dataset.sheet = name;
    document.body.classList.add('showPanel');
    aside.scrollTop = 0;
    if (name === 'brush') preview();
    if (name === 'layers') {
      for (const l of project.layers) thumb(l);
      $('layers').querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
    }
  }
  $('layerToggle').onclick = () => sheet('layers');
  $('editTool').onclick = sizeLabel.onclick = () => sheet('brush');
  // Tapping an already selected pen or brush opens its detailed settings.
  $('rail').addEventListener(
    'click',
    (e) => {
      const b = e.target.closest('button[data-tool]');
      if (b?.dataset.tool === tool) sheet('brush');
    },
    true,
  );
  $('backdrop').onclick = mobileClose;
  $('inspector').addEventListener('input', updateSize);
  function updateSize() {
    const fill = tool === 'fill';
    const size = fill ? settings.fill.tolerance : settings?.[tool]?.size;
    $('quickSize').hidden = size == null;
    if (size == null) return;
    sizeControl.min = fill ? 0 : 1;
    sizeControl.max = fill ? 100 : 240;
    sizeControl.setAttribute('aria-label', fill ? 'Допуск цвета' : 'Размер штриха');
    sizeLabel.setAttribute('aria-label', fill ? 'Настройки заливки' : 'Настройки размера');
    sizeControl.value = size;
    sizeControl.style.setProperty('--v', (fill ? size : ((size - 1) / 239) * 100) + '%');
    sizeLabel.textContent = size + (fill ? '%' : ' px');
  }
  sizeControl.oninput = () => {
    const original = $('inspector').querySelector('input[type=range]');
    if (!original || (tool !== 'fill' && !settings[tool]?.size)) return;
    original.value = sizeControl.value;
    original.dispatchEvent(new Event('input', { bubbles: true }));
  };
  function refresh() {
    $('editTool').querySelector('span').textContent = brushes[tool][0];
    showMode();
    updateSize();
  }
  function syncInfo() {
    if (!project) return;
    $('layerToggle').querySelector('small').textContent = project.layers.length;
    $('layerToggle').setAttribute('aria-label', 'Слои · ' + layer().name);
    $('wallName').textContent = materials[project.material];
    const tile = $('wall').querySelector('.tile');
    if (tile.dataset.key !== project.material) {
      tile.dataset.key = project.material;
      tile.innerHTML = swatchImage(project.material);
    }
    $('homeZoom').querySelector('span').textContent = $('zoom').textContent;
  }
  const watch = new MutationObserver(syncInfo);
  for (const id of ['layers', 'material', 'zoom']) watch.observe($(id), { childList: true });
  function metrics() {
    const v = viewport.getBoundingClientRect();
    const rail = $('railSpace').getBoundingClientRect();
    const q = quick.getBoundingClientRect();
    const top = actionRow.getBoundingClientRect().bottom - v.top + 6;
    // Tablet controls can be narrower than half the screen and still sit below the canvas.
    const wide = rail.right <= q.left;
    const left = wide ? rail.right - v.left + 8 : 9;
    const right = wide ? v.right - q.left + 8 : 9;
    const bottom = wide ? 10 : v.bottom - q.top + 9;
    return {
      x: left,
      y: top,
      w: Math.max(50, v.width - left - right),
      h: Math.max(50, v.height - top - bottom),
    };
  }
  function helpMobile() {
    modal(
      'Жесты и инструменты',
      '<div class="touchHelp">' +
        [
          [
            'brush',
            'Один палец или стилус',
            'Рисуйте на выбранном слое. Повторно нажмите инструмент для настройки.',
          ],
          [
            'hand',
            'Два пальца',
            'Перетаскивайте и масштабируйте холст. Нажмите на процент, чтобы вернуть его в центр.',
          ],
          [
            'undo',
            'Отмена и повтор',
            'Короткое касание двумя пальцами отменяет действие, тремя повторяет его.',
          ],
          [
            'squeeze',
            'Подтёки',
            'Задержите сквиззер на месте. Капли продолжат стекать после отпускания. Чтобы отключить их, выберите 0% в настройках.',
          ],
          [
            'curve',
            'Три режима',
            'Кнопка над холстом переключает «От руки», «Плавно» и «Прямая». В «Плавно» меняйте силу, в «Прямой» включайте шаг угла 15°.',
          ],
          [
            'clock',
            'Недавние цвета',
            'Четыре квадрата рядом с палитрой запоминают последние цвета рисунка. Кольцо открывает выбор любого оттенка.',
          ],
          [
            'fill',
            'Заливка',
            'Коснитесь замкнутой области. Ползунок меняет допуск цвета. Если контур на другом слое, включите «Все видимые слои».',
          ],
          ['pen', 'Перо', 'Ставьте точки и тяните за ручки, затем нажмите «Готово».'],
          [
            'layers',
            'Слои',
            'Нажмите на стопку слоёв. Глаз скрывает слой, меню ⋯ меняет порядок и непрозрачность.',
          ],
          [
            'save',
            'Сохранение',
            'Для переноса рисунка выберите «Экспорт» → «Проект». В приложении хранится один черновик.',
          ],
        ]
          .map(
            ([ic, title, copy]) =>
              '<div>' + icon(ic, 21) + '<div><b>' + title + '</b><p>' + copy + '</p></div></div>',
          )
          .join('') +
        '</div>',
    );
  }

  let transfer = null;
  const readChunk = (blob) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.readAsDataURL(blob);
    });
  async function exportBlob(blob, name, ext, next, version = change) {
    if (transfer) return toast('Уже идёт сохранение');
    const filename = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') + '.' + ext;
    transfer = { filename, ext, next, version };
    let staged = false;
    try {
      if (!(staged = DrizmoFiles.start(filename, blob.size))) throw Error();
      if (blob.size > 1024 * 1024) toast('Подготовка файла…');
      const size = 192 * 1024;
      for (let offset = 0; offset < blob.size; offset += size) {
        const data = await readChunk(blob.slice(offset, offset + size));
        if (!DrizmoFiles.append(data)) throw Error();
      }
      if (!DrizmoFiles.choose()) throw Error();
    } catch {
      if (staged) DrizmoFiles.abort();
      savedFile('failed');
    }
  }
  function savedFile(status) {
    const entry = transfer;
    transfer = null;
    if (!entry) return;
    if (status === 'saved') {
      toast('Сохранено · ' + entry.filename);
      if (entry.ext === 'drizmo' && entry.version === change) {
        dirty = false;
        entry.next?.();
      }
    } else toast(status === 'cancelled' ? 'Сохранение отменено' : 'Не удалось сохранить файл');
  }
  function pause() {
    if (!ready) return;
    resetPointers();
    trimBuffers(true);
    saveDraft();
  }
  function back() {
    if (dialog.open) dialog.close();
    else if (!pop.hidden) closePop();
    else if (document.body.classList.contains('showPanel')) mobileClose();
    else if (nodes.length) finishPath(false);
    else if (zoom !== 1 || dx || dy) fitBoard();
    else if (transfer) toast('Дождитесь сохранения файла');
    else if (!ready) return true;
    else {
      resetPointers();
      saveDraft().then(
        (ok) => DrizmoFiles.leave(ok),
        () => DrizmoFiles.leave(false),
      );
      return 2;
    }
    return false;
  }
  // The values exposed by WebView are deliberately coarse and may be
  // unavailable. Restrict additional caches on small or low-core phones.
  const lowMemory = (navigator.deviceMemory || 8) <= 2 || (navigator.hardwareConcurrency || 8) <= 4;
  window.DrizmoMobile = {
    lowMemory,
    canvasOptions: lowMemory ? { willReadFrequently: true } : undefined,
    back,
    pause,
    metrics,
    refresh,
    paletteReady,
    saved: savedFile,
    exportBlob,
    help: helpMobile,
  };
  started
    .then(() => {
      syncInfo();
      refresh();
      fitBoard();
    })
    .catch(() => {
      document.body.classList.remove('loading');
      toast('Обновите Android System WebView и перезапустите Drizmo');
    });
})();
