// Regression checks for long continuous strokes. Exercise the actual bundle,
// including Undo, sparse history, opacity and the Android low-memory path.
// Compare the same input at two delivery rates without timing-dependent limits.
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
      viewport: mobile ? { width: 360, height: 740 } : { width: 1460, height: 900 },
      hasTouch: mobile,
      isMobile: mobile,
    });
    if (mobile)
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'deviceMemory', { value: 2 });
        Object.defineProperty(navigator, 'hardwareConcurrency', { value: 2 });
      });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const file = path.resolve(__dirname, '../dist', mobile ? 'Drizmo-mobile.html' : 'Drizmo.html');
    await page.goto(pathToFileURL(file).href);
    await page.evaluate(async () => {
      await started;
      await newDoc(1280, 960, 'Strokes', 'transparent');
      window.harness = {
        pixels: (source = layer().canvas) =>
          ctx(source).getImageData(0, 0, project.width, project.height).data,
        equal: (a, b) => a.length === b.length && a.every((v, i) => v === b[i]),
        event: (i, p = 0.5) => ({ timeStamp: 1e7 + 8 * i, pointerType: 'pen', pointerId: 9, pressure: p }),
        frame() {
          cancelAnimationFrame(renderFrame);
          renderFrame = 0;
          const now = performance.now();
          if (renderBrush(gesture, now, false)) compose(now);
        },
        start(key, pt, props = {}, p = 0.5) {
          selectTool(key);
          Object.assign(settings[key], { mode: 'smooth', stability: 72, opacity: 58, ...props });
          // Reproducing the same random grain does not depend on frame delivery.
          const savedRandom = Math.random;
          Math.random = () => 0.31824;
          try {
            startPaint(pt, this.event(0, p));
          } finally {
            Math.random = savedRandom;
          }
        },
      };
    });
    if (mobile) assert.equal(await page.evaluate(() => DrizmoMobile.lowMemory), true);
    for (const key of ['marker', 'squeeze', 'brush', 'spray', 'eraser']) {
      const result = await page.evaluate((key) => {
        const { pixels, equal, event, frame } = harness;
        const point = (i) => ({ x: 640 + 450 * Math.sin(i * 0.013), y: 480 + 285 * Math.sin(i * 0.029) });
        const props = key === 'eraser' ? { softness: 75 } : key === 'squeeze' ? { drips: 63, ink: 60 } : {};
        if (key === 'eraser') {
          const c = ctx(layer().canvas);
          c.fillStyle = '#f1f2f4';
          c.fillRect(0, 0, project.width, project.height);
        }
        const initial = pixels();
        let backlog = 0,
          maxTail = 0;
        function trace(interval, accept) {
          harness.start(key, point(0), props);
          for (let i = 1; i <= 680; i++) {
            paintMove(point(i), event(i, 0.5 + 0.27 * Math.sin(i * 0.07)));
            if (i % interval === 0) {
              frame();
              backlog = Math.max(backlog, gesture.raw.length);
              const tip = painting.tip;
              maxTail = Math.max(maxTail, (tip?.w || 0) * (tip?.h || 0));
            }
          }
          finishGesture(accept);
          finishWet();
        }
        trace(83, false);
        const cancelled = equal(initial, pixels()) && !composite.isConnected && !past.length;
        trace(11, true);
        const first = pixels();
        const single = past.length === 1 && !equal(initial, first);
        let peak = 0;
        for (let i = 3; i < first.length; i += 4) peak = Math.max(peak, first[i]);
        travel(true);
        const undo = equal(initial, pixels());
        travel(false);
        const redo = equal(first, pixels());
        travel(true);
        trace(83, true);
        const independent = equal(first, pixels());
        travel(true);
        return { key, backlog, maxTail, peak, cancelled, single, undo, redo, independent };
      }, key);
      console.log(result);
      assert.ok(result.cancelled && result.single && result.undo && result.redo, key + ' history');
      assert.ok(result.backlog <= 265, key + ' has an unbounded live tail');
      assert.ok(result.maxTail < 1280 * 960 * 0.8, key + ' replays the whole canvas');
      assert.ok(result.independent, key + ' varies with input batching');
      if (key !== 'eraser') assert.ok(result.peak <= 149, key + ' opacity compounded at crossings');
    }
    const seams = await page.evaluate(async () => {
      const info = [];
      for (const key of ['eraser', 'squeeze']) {
        await newDoc(1200, 360, 'Joins', 'transparent');
        const g = ctx(layer().canvas);
        if (key === 'eraser') {
          g.fillStyle = '#151515';
          g.fillRect(0, 0, 1200, 360);
        }
        const point = (i) => ({ x: 45 + i * 5, y: 140 });
        harness.start(key, point(0), { size: 80, ink: 0, drips: 0, softness: 100, opacity: 100 });
        for (let i = 1; i <= 220; i++) {
          paintMove(point(i), harness.event(i));
          if (i % 4 === 0) harness.frame();
        }
        finishGesture();
        const row = g.getImageData(140, key === 'eraser' ? 160 : 140, 910, 1).data;
        let low = 255,
          high = 0;
        for (let i = 3; i < row.length; i += 4) {
          low = Math.min(low, row[i]);
          high = Math.max(high, row[i]);
        }
        info.push({ low, high });
      }
      return info;
    });
    console.log('join alpha', seams);
    assert.ok(seams[0].high - seams[0].low <= 3, 'scalloped eraser joins');
    assert.ok(seams[1].high - seams[1].low < 20 && seams[1].high < 160, 'dark squeezer joins');
    const history = await page.evaluate(async (mobile) => {
      await newDoc(1820, 1490, 'Outline', 'white');
      const { event, pixels, equal, frame } = harness;
      if (mobile) trimBuffers(true);
      const vertices = [
        [55, 45],
        [1760, 45],
        [1760, 1435],
        [55, 1435],
        [55, 45],
      ];
      harness.start('marker', { x: 55, y: 45 }, { size: 26, mode: 'free', opacity: 100 });
      for (let j = 1; j < vertices.length; j++) {
        const [ax, ay] = vertices[j - 1],
          [bx, by] = vertices[j];
        for (let k = 1; k <= 90; k++) {
          paintMove({ x: ax + ((bx - ax) * k) / 90, y: ay + ((by - ay) * k) / 90 }, event(j * 100 + k));
          if (k % 19 === 0) frame();
        }
      }
      finishGesture();
      const image = pixels(),
        fraction = historyBytes / image.length;
      if (mobile) trimBuffers(true);
      travel(true);
      const clean = pixels().every((v) => v === 0);
      travel(false);
      return { fraction, clean, redo: equal(image, pixels()) };
    }, mobile);
    console.log('sparse history', history);
    assert.ok(history.fraction < 0.65 && history.clean && history.redo);
    assert.deepEqual(errors, []);
    console.log('PASS');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
