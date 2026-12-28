// Run against the exact mobile page included in the Android package.
const assert = require('node:assert/strict');
const path = require('node:path');
const url = require('node:url');
const { chromium } = require('playwright-core');
const file = path.join(__dirname, '../dist/Drizmo-mobile.html');
(async () => {
  const browser = await chromium.launch({ headless: true, channel: process.env.TEST_BROWSER || 'chrome' });
  try {
    const page = await browser.newPage({
      isMobile: true,
      hasTouch: true,
      viewport: { width: 412, height: 914 },
      deviceScaleFactor: 2.625,
    });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on('pageerror', (e) => {
      console.log('pageerror', e);
      errors.push(String(e));
    });
    const ev = (...args) => page.evaluate(...args);
    await page.goto(url.pathToFileURL(process.argv[2] || file).href);
    await ev(() => started);
    const session = await page.context().newCDPSession(page);
    await ev(async () => {
      await newDoc(860, 1000, 'Touch tests', 'white');
      selectTool('marker');
      window.events = [];
      for (const kind of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'])
        document.addEventListener(kind, (e) =>
          events.push([
            e.type,
            e.pointerType,
            e.pointerId,
            e.target.id,
            gesture?.type,
            points.size,
            !!pinch,
            !!touches,
            touches?.tap,
            Math.round(e.clientX),
            Math.round(e.clientY),
          ]),
        );
    });
    const boardRect = await page.locator('#board').boundingBox();
    const px = (x, y, id = 1) => ({
      x: Math.round(boardRect.x + x * boardRect.width),
      y: Math.round(boardRect.y + y * boardRect.height),
      id,
    });
    const a = px(0.28, 0.27),
      b = px(0.59, 0.28, 2),
      c = px(0.7, 0.6, 3),
      d = px(0.65, 0.66);
    const t = (type, ...touchPoints) =>
      session.send('Input.dispatchTouchEvent', { type: 'touch' + type, touchPoints });
    const down = (...ps) => t('Start', ...ps),
      move = (...ps) => t('Move', ...ps),
      up = () => t('End'),
      cancel = () => t('Cancel');
    const pen = (type, p, force = 0.4) =>
      session.send('Input.dispatchMouseEvent', {
        type,
        pointerType: 'pen',
        button: 'left',
        buttons: type === 'mouseReleased' ? 0 : 1,
        x: p.x,
        y: p.y,
        force,
      });
    const state = () =>
      ev(() => ({
        gesture: gesture?.type,
        points: points.size,
        touch: !!touches,
        pinch: !!pinch,
        nodes: nodes.length,
        past: past.length,
        future: future.length,
        tool,
        ink,
        zoom,
        ox,
        oy,
        scale,
        stylusId,
        isLive: composite.isConnected,
      }));
    const alpha = () =>
      ev(() => {
        const data = ctx(layer().canvas).getImageData(0, 0, project.width, project.height).data;
        let sum = 0;
        for (let i = 3; i < data.length; i += 4) sum += data[i];
        return sum;
      });
    const chord = async (...ps) => {
      await down(...ps);
      await up();
    };
    const assertState = async (partial) => {
      const s = await state();
      for (const [k, v] of Object.entries(partial))
        if (s[k] !== v) {
          console.log('Expected', partial, 'got', s, await ev(() => events.slice(-20)));
          assert.equal(s[k], v, k);
        }
    };
    console.log({ boardRect, a, b, c, d });
    await down(a);
    await move(d);
    await up();
    await assertState({ past: 1, points: 0, gesture: undefined, isLive: false });
    const painted = await alpha();
    assert.ok(painted > 100000);
    console.log('pass: 1 finger paint', painted);
    await chord(a, b);
    await assertState({ past: 0, future: 1, points: 0, touch: false });
    assert.equal(await alpha(), 0);
    console.log('pass: 2 finger undo');
    await chord(a, b, c);
    await assertState({ past: 1, future: 0, points: 0, touch: false });
    assert.equal(await alpha(), painted);
    console.log('pass: 3 finger redo');
    await down(a, b);
    await page.waitForTimeout(370);
    await up();
    await assertState({ past: 1, future: 0, points: 0, touch: false });
    await down(a);
    await move(d);
    await cancel();
    assert.equal(await alpha(), painted);
    await down(a, b);
    await cancel();
    await assertState({ past: 1, future: 0, points: 0, touch: false });
    console.log('pass: long press / pointercancel');
    const s0 = await state();
    const mid = (A, B) => ({ x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 });
    const world = (p) => ev((p) => position(local({ clientX: p.x, clientY: p.y })), p);
    const anchor = await world(mid(a, b));
    await down(a, b);
    const a1 = { ...a, x: a.x - 28, y: a.y + 50 },
      b1 = { ...b, x: b.x + 59, y: b.y + 50 };
    await move(a1, b1);
    await up();
    const s1 = await state();
    const worldEnd = await world(mid(a1, b1));
    console.log('pinch data', s0.zoom, s1.zoom, anchor, worldEnd);
    assert.ok(s1.zoom > 1.5);
    assert.ok(Math.hypot(anchor.x - worldEnd.x, anchor.y - worldEnd.y) * s1.scale < 1.5);
    await assertState({ past: 1, future: 0, gesture: undefined, isLive: false });
    assert.equal(await alpha(), painted);
    console.log('pass: pinch anchor and pan');
    await ev(() => {
      fitBoard();
      selectTool('pen');
    });
    await chord(a);
    await chord(b);
    await assertState({ past: 1, nodes: 2, isLive: true });
    await down(a, b);
    await move(a1, b1);
    await up();
    await assertState({ past: 1, nodes: 2, isLive: true });
    await ev(() => fitBoard());
    await down(a);
    await move(d);
    await cancel();
    assert.equal(await ev(() => nodes[0].hx), 0);
    await assertState({ past: 1, nodes: 2, isLive: true });
    await chord(a, b);
    await assertState({ past: 1, nodes: 1, isLive: true });
    await chord(a, b);
    await assertState({ past: 1, nodes: 0, isLive: false });
    assert.equal(await alpha(), painted);
    console.log('pass: path, pinch, canceled anchor drag, path undo');
    await ev(() => selectTool('picker'));
    const priorInk = await ev(() => ink);
    await chord(a, b);
    await assertState({ past: 0, future: 1, tool: 'picker', ink: priorInk });
    await chord(c);
    await assertState({ ink: '#FFFFFF', tool: 'pen' });
    console.log('pass: picker remains inactive on gesture, single tap samples');
    await ev(() => selectTool('brush'));
    const tap = (sel) => page.locator(sel).first().tap();
    await tap('#lineMode');
    await page.getByText('Прямая', { exact: true }).filter({ visible: true }).first().tap();
    assert.equal(await ev(() => settings.brush.mode), 'line');
    await down(a);
    await assertState({ gesture: 'line' });
    await move(d);
    await move({ ...b, id: 1 });
    await up();
    const pixelAt = (p) =>
      ev((p) => {
        const { x, y } = position(local({ clientX: p.x, clientY: p.y }));
        return ctx(layer().canvas).getImageData(x, y, 1, 1).data[3];
      }, p);
    assert.equal(await pixelAt(d), 0);
    assert.ok((await pixelAt(mid(a, b))) > 0);
    console.log('pass: straight line');
    await tap('#lineMode');
    await page.getByText('Плавно', { exact: true }).filter({ visible: true }).first().tap();
    await down(a);
    await pen('mousePressed', d, 0.19);
    await assertState({ gesture: 'paint', points: 0, touch: false });
    await move({ ...a, x: a.x + 70 });
    await up();
    await down(a, b);
    await assertState({ gesture: 'paint', points: 0, touch: false });
    await pen('mouseMoved', c, 0.82);
    await up();
    await assertState({ gesture: 'paint', points: 0, touch: false });
    const actualPressure = await ev(() => gesture.last.p);
    console.log('pressure', actualPressure);
    assert.ok(Math.abs(actualPressure - 0.82) < 0.01);
    await pen('mouseReleased', c, 0);
    await assertState({ past: 2, points: 0, gesture: undefined, stylusId: null });
    console.log('pass: stylus pressure, palm before and after stylus down');
    await down(a);
    await move(d);
    await ev(() => resetPointers());
    await up();
    await down(a, b);
    await ev(() => resetPointers());
    await up();
    await assertState({
      past: 2,
      points: 0,
      touch: false,
      gesture: undefined,
      stylusId: null,
      isLive: false,
    });
    console.log('pass: lifecycle cancellation');
    await down(a);
    await move(d);
    await ev(() => viewport.releasePointerCapture(gesture.id));
    await move(a);
    await up();
    await assertState({
      past: 2,
      points: 0,
      touch: false,
      gesture: undefined,
      stylusId: null,
      isLive: false,
    });
    console.log('pass: lost capture rolls back');
    await down(a, b);
    await move({ ...a, x: a.x + 3 }, { ...b, x: b.x + 3 });
    await up();
    await assertState({ past: 1, future: 1, zoom: 1, points: 0, touch: false });
    await chord(a, b, c, { ...d, id: 4 });
    await assertState({ past: 1, future: 1, zoom: 1, points: 0, touch: false });
    await down(a);
    await move(d);
    await down({ ...d, id: 1 }, b);
    await up();
    await assertState({ past: 1, future: 1, points: 0, touch: false });
    console.log('pass: small jitter, 4-finger rejection and late second finger');
    await ev(() => {
      fitBoard();
      selectTool('pen');
    });
    await chord(a);
    await down(b);
    await move({ ...b, x: b.x + 31, y: b.y + 24 });
    await up();
    await chord(c);
    const before = await ev(() => nodes);
    assert.ok(before.length === 3 && Math.abs(before[1].hx) > 1);
    await down(b);
    await move({ ...b, x: b.x + 20, y: b.y + 18 });
    await down({ ...b, x: b.x + 20, y: b.y + 18 }, a);
    await up();
    assert.deepEqual(await ev(() => nodes), before);
    await chord(a);
    await assertState({ past: 2, nodes: 0, gesture: undefined, isLive: false });
    console.log('pass: path handles, anchor rollback on pinch, closed path');
    await ev(() => {
      fitBoard();
      selectTool('spray');
    });
    const beforeSpray = await alpha();
    await down(a);
    await page.waitForTimeout(180);
    await down(a, b);
    await move(a1, b1);
    await up();
    await page.waitForTimeout(150);
    assert.equal(await alpha(), beforeSpray);
    await assertState({ past: 2, points: 0, touch: false, gesture: undefined, isLive: false });
    console.log('pass: held spray discarded cleanly on pinch');
    await ev(() => {
      fitBoard();
      selectTool('hand');
    });
    const beforePan = await state();
    await down(a);
    await move(d);
    await up();
    const afterPan = await state();
    assert.equal(afterPan.zoom, beforePan.zoom);
    assert.ok(afterPan.ox - beforePan.ox > 100);
    assert.equal(await alpha(), beforeSpray);
    console.log('pass: hand panning');
    for (let i = 0; i < 3; i++) {
      if (i) {
        await down(a);
        await move(d);
        await up();
      }
      await tap('#homeZoom');
      await assertState({ ox: beforePan.ox, oy: beforePan.oy, zoom: 1 });
    }
    await tap('[data-tool=marker]');
    const menuItem = (title) => page.locator('#popup .menuitem').getByText(title, { exact: true }).tap();
    await tap('#lineMode');
    await menuItem('Прямая');
    await tap('#lineMode');
    await menuItem('Шаг угла 15°');
    assert.equal(await ev(() => window.drizmoSnap), true);
    await down(a);
    await assertState({ gesture: 'line', tool: 'marker' });
    await move({ ...d, y: d.y - 38 });
    const angle = await ev(
      () => (Math.atan2(gesture.last.y - gesture.from.y, gesture.last.x - gesture.from.x) * 180) / Math.PI,
    );
    assert.ok(Math.abs(angle / 15 - Math.round(angle / 15)) < 1e-4);
    await up();
    await tap('#lineMode');
    await menuItem('Плавно');
    await tap('#lineMode');
    await page.locator('#popup input[type=range]').fill('91');
    assert.equal(await ev(() => settings.marker.stability), 91);
    await ev(() => DrizmoMobile.back());
    await page.locator('#quickSize input').fill('85');
    await tap('[data-tool=marker]');
    assert.equal(await ev(() => document.body.dataset.sheet), 'brush');
    assert.equal(await page.locator('#inspector input[type=range]').first().inputValue(), '85');
    assert.equal(await ev(() => $('preview').width > 580), true);
    await tap('.sheetDone');
    await tap('#layerToggle');
    await tap('#newLayer');
    await tap('.sheetDone');
    assert.equal(await ev(() => project.layers.length), 2);
    await tap('#colors [aria-label="#FF5259"]');
    await down(a);
    await move(d);
    await up();
    assert.equal(await ev(() => used[0]), '#FF5259');
    const alphaOnNewLayer = await alpha();
    assert.ok(alphaOnNewLayer > 0);
    console.log('pass: size, layer panel, recent color, 15-degree snap and smoothing');
    for (const [width, height] of [
      [320, 548],
      [573, 379],
      [720, 325],
      [800, 1024],
      [1366, 980],
      [412, 914],
    ]) {
      await page.setViewportSize({ width, height });
      await ev(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      const issues = await ev(() => {
        const r = (id) => $(id).getBoundingClientRect(),
          errors = [];
        const board = r('board'),
          rail = r('railSpace'),
          quick = r('quick'),
          side = rail.right <= quick.left;
        if (board.width < 145 || board.height < 145 || board.top < r('actions').bottom - 1)
          errors.push('board size');
        if (
          (side && (board.left < rail.right - 1 || board.right > quick.left + 1)) ||
          (!side && board.bottom > quick.top + 1)
        )
          errors.push('board overlaps controls');
        for (const id of ['editTool', 'wall', 'lineMode', 'homeZoom', 'layerToggle', 'mix', 'usedColors']) {
          const box = r(id);
          const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          if (!$(id).contains(top)) errors.push(id);
        }
        return errors;
      });
      assert.deepEqual(issues, [], 'controls on ' + width + 'x' + height);
    }
    assert.equal(await alpha(), alphaOnNewLayer);
    await ev(() => saveDraft());
    await page.reload();
    await ev(() => started);
    assert.equal(await alpha(), alphaOnNewLayer);
    assert.deepEqual(
      await ev(() => [tool, settings.marker.size, settings.marker.stability, used[0], project.layers.length]),
      ['marker', 85, 91, '#FF5259', 2],
    );
    console.log('pass: screen rotation, large tablet, layer pixels and draft recovery');
    // Exercise the asynchronous system file chooser protocol. A cancelled,
    // failed or stale export must never discard a newer edit.
    const exports = await ev(async () => {
      let name,
        bytes,
        chunks,
        next = 0,
        aborted = 0;
      const flags = [];
      window.DrizmoFiles = {
        start(title, n) {
          name = title;
          bytes = n;
          chunks = [];
          return true;
        },
        append(chunk) {
          chunks.push(chunk);
          return true;
        },
        choose() {
          return true;
        },
        abort() {
          aborted++;
        },
      };
      const save = () => saveProject('Тест/1', () => next++);
      const result = (status) => {
        DrizmoMobile.saved(status);
        flags.push([dirty, next]);
      };
      changed();
      await save();
      const file = new Blob(chunks.map((text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))));
      const read = await DrizmoStore.importFile(file);
      const info = [name, bytes === file.size, read.layers.length, read.prefs.settings.marker.size];
      result('cancelled');
      await save();
      changed();
      result('saved');
      await save();
      result('saved');
      changed();
      DrizmoFiles.append = () => false;
      await save();
      flags.push([dirty, next]);
      delete window.DrizmoFiles;
      return { info, flags, aborted };
    });
    assert.deepEqual(exports.info, ['Тест_1.drizmo', true, 2, 85]);
    assert.deepEqual(exports.flags, [
      [true, 0],
      [true, 0],
      [false, 1],
      [true, 1],
    ]);
    assert.equal(exports.aborted, 1);
    console.log('pass: Android export, cancelled file picker and pending changes');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
