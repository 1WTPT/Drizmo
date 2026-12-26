// Exercise the shipped bundle, including the preview compositor and pointer input.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({
    channel: process.env.TEST_BROWSER || 'msedge',
    headless: true,
    args: ['--disable-background-networking'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(12000);
    await page.goto(pathToFileURL(path.resolve(__dirname, '../dist/Drizmo.html')).href);
    await page.evaluate(async () => {
      await started;
      await newDoc(520, 384, 'Тест', 'transparent');
    });
    const geometry = await page.evaluate(() => {
      const seq = (y) => Array.from({ length: 241 }, (_, i) => ({ x: 2 * i, y: y(i), p: 0.5, t: i * 5 }));
      const jitter = (i) => (i === 0 || i === 240 ? 0 : Math.sin(i * 2.37) * 3.3 + 2.4 * Math.sin(i * 0.89));
      const curve = (x) => 32 * Math.sin((x * Math.PI) / 240);
      const source = seq((i) => curve(2 * i) + jitter(i));
      const smooth = DrizmoGuide.trace(source, 72, 1);
      const error = (path) => Math.sqrt(path.reduce((v, p) => v + (p.y - curve(p.x)) ** 2, 0) / path.length);
      const line = DrizmoGuide.trace(seq(jitter), 100, 1);
      const loops = seq((i) => 16 * Math.sin((Math.PI * i) / 40));
      loops.forEach((p, i) => {
        p.x = (32 * i) / 80 + 16 * Math.cos((Math.PI * i) / 40);
      });
      const middle = DrizmoGuide.trace(loops, 100, 1).filter((p) => p.t > 400 && p.t < 800);
      const snap = DrizmoGuide.snap({ x: 0, y: 0 }, { x: 100, y: 53 });
      return {
        raw: error(source),
        corrected: error(smooth),
        deviation: Math.max(...line.map((p) => Math.abs(p.y))),
        endpoints: [smooth[0].x, smooth.at(-1).x],
        loopHeight: Math.max(...middle.map((p) => p.y)) - Math.min(...middle.map((p) => p.y)),
        angle: (Math.atan2(snap.y, snap.x) * 180) / Math.PI,
      };
    });
    console.log('Path error in pixels', geometry);
    assert(geometry.corrected < geometry.raw / 2);
    assert.equal(geometry.deviation, 0);
    assert(geometry.loopHeight > 24, 'strong smoothing flattened the central loop');
    assert.deepEqual(geometry.endpoints, [0, 480]);
    assert(Math.abs(geometry.angle - 30) < 0.0001);

    const pigment = await page.evaluate(() => {
      const test = (opacity, texture) => {
        const list = [
          [32, 33],
          [378, 33],
          [378, 150],
          [32, 150],
          [32, 33],
        ];
        for (let i = 0; i < 9; i++) {
          list.push([32 + (i % 2) * 346, 35 + 14 * i], [378 - (i % 2) * 346, 35 + 14 * i]);
        }
        const path = list.map(([x, y], i) => ({ x, y, p: 0.5, t: i * 15 }));
        const marker = GraffitiBrushes.create(
          'marker',
          { ...settings.marker, seed: 1515, texture },
          '#BDF040',
        );
        const box = { x: 0, y: 0, w: 420, h: 195 };
        ctx(stroke).clearRect(0, 0, box.w, box.h);
        renderDetail(box, 40, (g) => marker(g, path));
        const g = ctx(surface(box.w, box.h));
        g.globalAlpha = opacity;
        g.drawImage(stroke, 0, 0);
        const data = g.getImageData(37, 40, 335, 100).data;
        let min = 255,
          max = 0,
          holes = 0;
        for (let i = 3; i < data.length; i += 4) {
          if (data[i] < 255) holes++;
          min = Math.min(min, data[i]);
          max = Math.max(max, data[i]);
        }
        return { min, max, holes };
      };
      return [test(1, 25), test(1, 100), test(0.5, 60)];
    });
    console.log('Marker at default/high texture and half opacity', pigment);
    for (const { holes } of pigment.slice(0, 2)) assert.equal(holes, 0);
    assert.equal(pigment[2].min, pigment[2].max);
    assert(Math.abs(pigment[2].max - 127.5) < 1);

    const tools = await page.evaluate(() => {
      const outcomes = [];
      for (const key of ['marker', 'spray', 'brush', 'squeeze', 'eraser', 'pen']) {
        const draw = (size, segments, tap = false) => {
          const c = surface(480, 150),
            g = ctx(c);
          const input = Array.from({ length: segments + 1 }, (_, i) => ({
            x: tap ? 120 : 28 + (400 * i) / segments,
            y: 57.5,
            t: (450 * i) / segments,
            p: 0.5,
          }));
          const paint = GraffitiBrushes.create(
            key,
            { ...settings[key], drips: 0, size, seed: 505 },
            '#AACCEE',
          );
          const drops = paint(g, tap ? input.slice(0, 1) : input);
          const data = g.getImageData(tap ? 118 : 32, 55, tap ? 5 : 390, 5).data;
          let blank = 0;
          for (let x = 0; x < data.length / 20; x++) {
            let max = 0;
            for (let j = 0; j < 5; j++) max = Math.max(max, data[4 * x + (j * data.length) / 5 + 3]);
            if (!max) blank++;
          }
          return { blank, drops: drops.length, bytes: c.toDataURL() };
        };
        const a = draw(1, 1);
        const b = draw(32, 1);
        const c = draw(32, 200);
        outcomes.push({
          key,
          gaps: a.blank + b.blank + c.blank,
          drops: c.drops,
          tap: draw(1, 1, true).blank < 5,
          same: b.bytes === c.bytes,
        });
      }
      return outcomes;
    });
    console.log('Coverage', tools);
    for (const result of tools) {
      assert.equal(result.gaps, 0, result.key);
      assert.equal(result.drops, 0);
      assert(result.tap, result.key + ' must leave a single 1px dab');
      if (result.key === 'spray') assert(result.same, 'spray density depends on pointer event rate');
    }

    const paused = await page.evaluate(() => {
      const paint = GraffitiBrushes.create('squeeze', { ...settings.squeeze, drips: 100, seed: 526 }, ink);
      const g = ctx(surface(520, 384));
      const a = { x: 25, y: 45, hold: 370, p: 0.5, t: 10 };
      const b = { x: 500, y: 60, p: 0.5, t: 990 };
      const before = paint(g, [a])[0],
        extended = paint(g, [a, b]);
      return { before, after: extended.at(-1), count: extended.length };
    });
    assert(paused.count > 2);
    assert.deepEqual(paused.before, paused.after, 'a held drop moved after resuming the stroke');

    const motion = await page.evaluate(async () => {
      selectTool('squeeze');
      Object.assign(settings.squeeze, { size: 44, opacity: 50, ink: 92, drips: 92 });
      const e = { pointerId: 10, pointerType: 'mouse', timeStamp: performance.now() - 340 };
      startPaint({ x: 225, y: 70 }, e);
      finishGesture();
      const drop = wet.jobs[0].drops[0];
      const depth = (canvas) => {
        const data = ctx(canvas).getImageData(0, 0, 520, 384).data;
        for (let i = data.length - 1; i >= 0; i -= 4) if (data[i] > 38) return Math.floor(i / (520 * 4));
        return -1;
      };
      const final = depth(layer().canvas);
      const frames = [];
      for (const t of [0.03, 0.24, 0.49, 0.72, 0.93]) {
        compose(drop.born + t * drop.duration, true);
        frames.push(depth(composite));
      }
      const max = ctx(composite)
        .getImageData(180, 40, 100, 315)
        .data.reduce((m, v, i) => (i % 4 === 3 ? Math.max(m, v) : m), 0);
      const saved = await DrizmoStore.importFile(await DrizmoStore.exportFile(snapshot()));
      const loaded = depth(saved.layers[0].canvas);
      // Keep drawing while the first stroke is running, including erasing over it.
      selectTool('eraser');
      settings.eraser.size = 80;
      startPaint({ x: drop.x, y: final - 12 }, { ...e, timeStamp: performance.now() });
      finishGesture();
      const erased = depth(layer().canvas);
      travel(true);
      const restored = depth(layer().canvas);
      travel(true);
      const cleared = depth(layer().canvas);
      travel(false);
      const redone = depth(layer().canvas);
      return {
        frames,
        final,
        max,
        loaded,
        erased,
        restored,
        cleared,
        redone,
        idle: !wet && !composite.isConnected,
      };
    });
    console.log('Drip depth, export and undo', motion);
    assert(motion.frames.every((y, i, list) => !i || y > list[i - 1]));
    assert(motion.final >= motion.frames.at(-1));
    assert(motion.max <= 129 && motion.max >= 126);
    assert(motion.erased < motion.final);
    assert.equal(motion.loaded, motion.final);
    assert.equal(motion.restored, motion.final);
    assert.equal(motion.redone, motion.final);
    assert.equal(motion.cleared, -1);
    assert(motion.idle);

    // Real UI events. An unused swatch, a pan and a cancelled gesture do not
    // disturb the four most recent distinct drawing colours.
    await page.evaluate(async () => {
      await newDoc(520, 384, 'UI', 'transparent');
      used = [];
      selectTool('marker');
      refreshPalette();
    });
    const click = (selector) => page.locator(selector).click();
    const board = await page.locator('#board').boundingBox();
    const xy = (x, y) => [board.x + x * board.width, board.y + y * board.height];
    const mouse = page.mouse;
    await click('[data-mode="line"]');
    await mouse.move(...xy(0.15, 0.2));
    await mouse.down();
    await mouse.move(...xy(0.5, 0.7), { steps: 3 });
    await mouse.move(...xy(0.85, 0.2), { steps: 3 });
    await mouse.up();
    assert.deepEqual(
      await page.evaluate(() => {
        const g = ctx(layer().canvas);
        return [g.getImageData(260, 77, 1, 1).data[3], g.getImageData(260, 260, 1, 1).data[3]];
      }),
      [255, 0],
    );
    const colors = ['#FF5259', '#47D5F5', '#FF932E', '#FFFFFF', '#0CB7B9', '#FF932E'];
    for (let i = 0; i < colors.length; i++) {
      await page.evaluate((value) => setColor(value), colors[i]);
      await mouse.click(...xy(0.15 + i * 0.12, 0.55));
    }
    const expected = ['#FF932E', '#0CB7B9', '#FFFFFF', '#47D5F5'];
    await click('#colors .swatch:first-child');
    await mouse.move(...xy(0.1, 0.7));
    await mouse.down();
    await mouse.move(...xy(0.2, 0.8));
    await page.keyboard.press('Escape');
    await mouse.up();
    assert.deepEqual(await page.evaluate(() => used), expected);
    await click('#usedColors button:nth-of-type(2)');
    assert.equal(await page.evaluate(() => ink), expected[1]);
    const before = await page.evaluate(() => [ink, past.length, layer().revision]);
    await mouse.move(...xy(0.4, 0.2));
    await mouse.down({ button: 'right' });
    await mouse.move(...xy(0.48, 0.28), { steps: 6 });
    await mouse.up({ button: 'right' });
    assert.deepEqual(await page.evaluate(() => [ink, past.length, layer().revision]), before);
    assert(await page.evaluate(() => dx > 10 && dy > 10 && !gesture));
    await page.keyboard.press('0');
    await page.keyboard.down('Alt');
    await mouse.click(...xy(0.5, 0.2));
    await page.keyboard.up('Alt');
    assert.equal(await page.evaluate(() => ink), '#C0FA44');
    assert.deepEqual(await page.evaluate(() => used), expected);
    await page.evaluate(async () => {
      const doc = await DrizmoStore.importFile(await DrizmoStore.exportFile(snapshot()));
      await mount(doc);
    });
    assert.equal(await page.locator('#usedColors button').count(), 4);
    assert.deepEqual(await page.evaluate(() => used), expected);
    assert.equal(await page.evaluate(() => settings.marker.mode), 'line');
    await page.evaluate(() => {
      setPrefs({ settings: { marker: { smooth: false }, spray: { smooth: true } } });
    });
    assert.deepEqual(await page.evaluate(() => [settings.marker.mode, settings.spray.mode]), [
      'free',
      'smooth',
    ]);
    assert.deepEqual(errors, []);
    console.log('PASS');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
