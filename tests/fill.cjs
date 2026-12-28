// Exercise the actual editor, including pointer capture and the Android tool sheet.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

(async () => {
  const mobile = process.argv.includes('--android');
  const browser = await chromium.launch({
    channel: process.env.TEST_BROWSER || 'chrome',
    headless: true,
    args: ['--disable-gpu', '--disable-background-networking'],
  });
  try {
    const page = await browser.newPage({
      viewport: mobile ? { width: 360, height: 740 } : { width: 1366, height: 768 },
      hasTouch: mobile,
      isMobile: mobile,
    });
    if (mobile)
      await page.addInitScript(() => Object.defineProperty(navigator, 'deviceMemory', { value: 2 }));
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(10000);
    const file = path.resolve(__dirname, '../dist', mobile ? 'Drizmo-mobile.html' : 'Drizmo.html');
    await page.goto(pathToFileURL(file).href);
    await page.evaluate(async () => {
      await started;
      await newDoc(480, 480, 'Fill', 'brick');
      await document.fonts.ready;
      fitBoard();
      selectTool('marker');
      setColor('#FF5259');
      window.pixel = (x, y, l = layer()) => Array.from(ctx(l.canvas).getImageData(x, y, 1, 1).data);
      const g = ctx(layer().canvas);
      g.fillStyle = '#111113';
      g.fillRect(100, 100, 280, 280);
      g.clearRect(110, 110, 260, 260);
      g.fillRect(150, 150, 52, 52);
      g.clearRect(155, 155, 42, 42);
    });
    const button = page.locator('[data-tool=fill]');
    if (mobile) await button.tap();
    else await page.keyboard.press('g');
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    const board = await page.locator('#board').boundingBox();
    const x = Math.round(board.x + board.width / 2),
      y = Math.round(board.y + board.height / 2);
    if (mobile) {
      const session = await page.context().newCDPSession(page);
      const touch = (type, touchPoints) =>
        session.send('Input.dispatchTouchEvent', { type: 'touch' + type, touchPoints });
      await touch('Start', [
        { x: x - 40, y, id: 1 },
        { x: x + 40, y, id: 2 },
      ]);
      await touch('Move', [
        { x: x - 65, y, id: 1 },
        { x: x + 65, y, id: 2 },
      ]);
      await touch('End', []);
      await touch('Start', [{ x, y, id: 3 }]);
      await touch('Cancel', []);
      await page.evaluate(() => fitBoard());
      const quick = page.locator('#quickSize input');
      assert.equal(await quick.getAttribute('aria-label'), 'Допуск цвета');
      await quick.fill('0');
      assert.equal(await page.locator('#quickSize button').textContent(), '0%');
      assert.equal(await page.evaluate(() => settings.fill.tolerance), 0);
      await quick.fill('8');
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down({ button: 'right' });
      await page.mouse.move(x + 24, y - 16);
      await page.mouse.up({ button: 'right' });
      assert.ok(await page.evaluate(() => dx !== 0 && dy !== 0));
      await page.evaluate(() => fitBoard());
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.keyboard.press('Escape');
      await page.mouse.up();
    }
    assert.deepEqual(await page.evaluate(() => [past.length, !!pendingFill, pixel(240, 240)[3]]), [
      0,
      false,
      0,
    ]);
    const tap = async () => {
      if (mobile) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
      await page.waitForFunction(() => !pendingFill);
    };
    await tap();
    const red = [255, 82, 89, 255];
    assert.deepEqual(
      await page.evaluate(() => [
        past.length,
        pixel(240, 240),
        pixel(175, 175)[3],
        pixel(100, 120),
        pixel(42, 42)[3],
        used[0],
      ]),
      [1, red, 0, [17, 17, 19, 255], 0, '#FF5259'],
    );
    await tap();
    assert.equal(await page.evaluate(() => past.length), 1, 'same colour should not consume history');
    await page.locator('#undo').click();
    assert.deepEqual(await page.evaluate(() => [past.length, pixel(240, 240)[3]]), [0, 0]);
    await page.locator('#redo').click();
    assert.deepEqual(await page.evaluate(() => pixel(240, 240)), red);
    console.log('PASS input, islands, unchanged fill, single undo and redo');
    await page.evaluate(async () => {
      await newDoc(480, 480, 'Layers', 'concrete');
      const upper = makeLayer(2, 'Contour');
      project.layers.push(upper);
      const g = ctx(upper.canvas);
      g.strokeStyle = '#151617';
      g.lineWidth = 12;
      g.strokeRect(80, 80, 320, 320);
      const hidden = makeLayer(3, 'Hidden');
      hidden.visible = false;
      ctx(hidden.canvas).fillRect(0, 110, 480, 20);
      project.layers.push(hidden);
      renderLayers();
    });
    if (mobile) await page.locator('#editTool').tap();
    await page.locator('#fillLayers').click();
    assert.equal(await page.locator('#fillLayers').getAttribute('aria-checked'), 'true');
    await page.getByLabel('Непрозрачность, число', { exact: true }).first().fill('50');
    if (mobile) await page.locator('.sheetDone').tap();
    await tap();
    const layers = await page.evaluate(async () => {
      const data = await DrizmoStore.exportFile(snapshot());
      await mount(await DrizmoStore.importFile(data));
      return [
        tool,
        settings.fill,
        pixel(240, 240)[3],
        pixel(240, 100)[3],
        pixel(400, 240)[3],
        pixel(400, 240, project.layers[1]),
        pixel(10, 10)[3],
      ];
    });
    assert.deepEqual(layers, [
      'fill',
      { opacity: 50, tolerance: 8, allLayers: true },
      128,
      128,
      0,
      [21, 22, 23, 255],
      0,
    ]);
    if (mobile) await page.locator('#editTool').tap();
    await page.locator('#reset').click();
    if (mobile) await page.locator('.sheetDone').tap();
    assert.deepEqual(await page.evaluate(() => settings.fill), {
      tolerance: 8,
      opacity: 100,
      allLayers: false,
    });
    console.log('PASS merged boundaries, hidden layers, opacity, settings and .drizmo round trip');
    const edge = await page.evaluate(async () => {
      await newDoc(480, 480, 'Edges', 'transparent');
      setColor('#FF0000');
      const g = ctx(layer().canvas);
      g.fillStyle = 'black';
      g.fillRect(201, 0, 5, 480);
      g.globalAlpha = 0.5;
      g.fillRect(200, 0, 1, 480);
      g.globalAlpha = 1;
      await fillAt({ x: 0, y: 0 });
      const first = [pixel(100, 240), pixel(200, 240), pixel(201, 240), pixel(206, 240)];
      setColor('#0000FF');
      await fillAt({ x: 0, y: 0 });
      const second = pixel(200, 240);
      travel(true);
      travel(true);
      const undone = pixel(200, 240);
      g.clearRect(0, 0, 480, 480);
      g.fillStyle = '#eeeeee';
      g.fillRect(0, 0, 168, 480);
      g.fillStyle = '#e3e3e3';
      g.fillRect(168, 0, 160, 480);
      g.fillStyle = '#348643';
      g.fillRect(328, 0, 152, 480);
      settings.fill.tolerance = 0;
      await fillAt({ x: 0, y: 479 });
      const strict = pixel(169, 479);
      travel(true);
      settings.fill.tolerance = 8;
      await fillAt({ x: 0, y: 479 });
      const similar = pixel(169, 479),
        other = pixel(330, 479);
      const count = past.length;
      layer().visible = false;
      await fillAt({ x: 479, y: 479 });
      layer().visible = true;
      settings.fill.opacity = 0;
      await fillAt({ x: 479, y: 479 });
      return { first, second, undone, strict, similar, other, blocked: past.length === count };
    });
    assert.deepEqual(edge.first, [
      [255, 0, 0, 255],
      [127, 0, 0, 255],
      [0, 0, 0, 255],
      [0, 0, 0, 0],
    ]);
    assert.deepEqual(edge.second, [0, 0, 127, 255]);
    assert.deepEqual(edge.undone, [0, 0, 0, 128]);
    assert.deepEqual(edge.strict, [227, 227, 227, 255]);
    assert.deepEqual(edge.similar, [0, 0, 255, 255]);
    assert.deepEqual(edge.other, [52, 134, 67, 255]);
    assert.ok(edge.blocked);
    console.log('PASS edge coverage, recolouring, tolerance and inactive layers');
    // A very light diagonal edge may differ from the interior by exactly
    // the tolerance after colour compositing. Do not paint it away on retap.
    const diagonal = await page.evaluate(async () => {
      await newDoc(480, 640, 'Retap', 'transparent');
      const g = ctx(layer().canvas);
      g.lineWidth = 8;
      g.strokeStyle = '#111113';
      g.beginPath();
      g.moveTo(140.13, 60);
      g.lineTo(380, 455.2);
      g.lineTo(55, 422.7);
      g.closePath();
      g.stroke();
      settings.fill.opacity = 100;
      setColor('#C0FA44');
      const seed = { x: 150, y: 300 };
      await fillAt(seed);
      const before = g.getImageData(0, 0, 480, 640).data;
      await fillAt(seed);
      const after = g.getImageData(0, 0, 480, 640).data;
      return [past.length, before.every((v, i) => v === after[i]), pixel(150, 300), pixel(2, 2)[3]];
    });
    assert.deepEqual(diagonal, [1, true, [192, 250, 68, 255], 0]);
    // Compare scanline traversal against a simple four-neighbour search.
    await page.evaluate(async () => {
      let state = 326492;
      const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
      for (let k = 0; k < 75; k++) {
        const w = 1 + Math.floor(50 * random()),
          h = 1 + Math.floor(50 * random());
        const img = new ImageData(w, h),
          n = w * h;
        for (let i = 0; i < n; i++) {
          img.data[i * 4] = random() < 0.35 ? 200 : 0;
          img.data[i * 4 + 3] = 255;
        }
        const seed = k % 3 === 0 ? 0 : k % 3 === 1 ? n - 1 : Math.floor(random() * n);
        const seen = new Set([seed]);
        for (const i of seen) {
          for (const j of [i - w, i + w, i % w === 0 ? -1 : i - 1, i % w === w - 1 ? -1 : i + 1]) {
            if (j >= 0 && j < n && img.data[4 * j] === img.data[4 * seed]) seen.add(j);
          }
        }
        await floodPixels(img, img.data, false, seed, '#00FF00', 100, 0, () => {});
        for (let i = 0; i < n; i++)
          if ((img.data[i * 4 + 1] === 255) !== seen.has(i)) throw Error('Connectivity mismatch at ' + i);
      }
    });
    // Trigger cancellation deterministically at the first cooperative yield.
    const stopped = await page.evaluate(async () => {
      await newDoc(1800, 1800, 'Cancel', 'white');
      settings.fill.opacity = 100;
      const previous = used.slice(),
        now = performance.now.bind(performance);
      let t = now();
      const observer = new MutationObserver(() => {
        if (dialog.open && $('cancelFill')) $('cancelFill').click();
      });
      observer.observe(dialog, { childList: true, attributes: true });
      try {
        Object.defineProperty(performance, 'now', { configurable: true, value: () => (t += 25) });
        await fillAt({ x: 900, y: 900 });
        return [
          past.length,
          !!pendingFill,
          dialog.open,
          pixel(900, 900)[3],
          pixel(0, 0)[3],
          String(previous) === String(used),
        ];
      } finally {
        observer.disconnect();
        delete performance.now;
      }
    });
    assert.deepEqual(stopped, [0, false, false, 0, 0, true]);
    assert.deepEqual(errors, []);
    console.log('PASS connected regions and cancellation without partial edits');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
