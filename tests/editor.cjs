const { chromium } = require('playwright-core'),
  path = require('path'),
  url = require('url'),
  assert = require('node:assert/strict'),
  fs = require('fs');
const file = url.pathToFileURL(path.join(__dirname, '../dist/Drizmo.html')).href;
const outDir = path.join(__dirname, '../dist/tests');
fs.mkdirSync(outDir, { recursive: true });
process.chdir(outDir);
(async () => {
  const br = await chromium.launch({
    channel: process.env.TEST_BROWSER || 'msedge',
    headless: true,
    args: ['--disable-background-networking'],
  });
  let p,
    errors = [];
  try {
    const page = (p = await br.newPage({ viewport: { width: 1400, height: 825 }, acceptDownloads: true }));
    p.setDefaultTimeout(12000);
    page.on('pageerror', (e) => {
      console.error('ERR', e);
      errors.push(e);
    });
    page.on('console', (e) => {
      if (e.type() === 'error') console.log(e.text().slice(0, 160));
    });
    page.on('dialog', async (d) => {
      console.error('ALERT', d.message());
      errors.push('unexpected dialog');
      await d.dismiss();
    });
    const ev = (...a) => p.evaluate(...a),
      click = (s) => p.locator(s).first().click(),
      ui = (t) => p.getByText(t, { exact: true }).last().click(),
      key = (k) => p.keyboard.press(k),
      wait = (ms) => p.waitForTimeout(ms);
    await p.goto(file);
    await ev(() => started);
    const rect = await p.locator('#board').boundingBox(),
      xy = (x, y) => [rect.x + rect.width * x, rect.y + rect.height * y];
    const mouse = p.mouse,
      move = (x, y) => mouse.move(...xy(x, y), { steps: 12 });
    const draw = async (a, b, c, d) => {
      await mouse.move(...xy(a, b));
      await mouse.down();
      await move(c, d);
      await mouse.up();
    };
    const alpha = async () =>
      ev(() => {
        const pixels = ctx(layer().canvas).getImageData(0, 0, project.width, project.height).data;
        let count = 0;
        for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) count++;
        return count;
      });
    const len = () => ev(() => project.layers.length);
    const shot = async (n) => {
      await wait(150);
      await p.screenshot({ path: n + '.png' });
    };
    await click('#layers .layer:nth-child(2) button:last-child');
    assert.equal(await ev(() => project.layers[0].visible), false);
    await click('#colors button:nth-child(4)');
    const types = ['spray', 'squeeze', 'marker', 'brush'];
    for (let i = 0; i < types.length; i++) {
      await click('[data-tool="' + types[i] + '"]');
      let start = await alpha();
      await draw(0.1, 0.13 + i * 0.18, 0.85, 0.16 + i * 0.18);
      let end = await alpha();
      assert(end > start + 2000, types[i] + ' creates paint ' + end);
      console.log(types[i], end - start);
      await key('Control+z');
      assert.equal(await alpha(), start);
      await key('Control+y');
      assert.equal(await alpha(), end);
    }
    await click('[data-tool="pen"]');
    await mouse.click(...xy(0.1, 0.82));
    await draw(0.42, 0.89, 0.55, 0.95);
    await mouse.click(...xy(0.87, 0.82));
    await click('#applyPath');
    assert.equal(await ev(() => nodes.length), 0);
    await shot('paint');
    let prev = await alpha();
    await click('[data-tool="eraser"]');
    await draw(0.48, 0.01, 0.48, 0.97);
    assert((await alpha()) < prev);
    await click('[data-tool="picker"]');
    await mouse.click(...xy(0.3, 0.505));
    console.log('picked', await ev(() => ink));
    await click('#newLayer');
    assert.equal(await len(), 3);
    await click('#layers .layer:nth-child(1) button:first-of-type');
    await ui('Переименовать');
    await p.fill('#name', 'Яркий слой');
    await click('#ok');
    assert.equal(await ev(() => layer().name), 'Яркий слой');
    await click('#mix');
    await p.fill('#hex', '#0A8BDD');
    await click('#applyColor');
    assert.equal(await ev(() => ink), '#0A8BDD');
    await click('[data-tool="squeeze"]');
    await mouse.move(...xy(0.45, 0.22));
    await mouse.down();
    await wait(350);
    await mouse.up();
    await click('#material');
    await shot('mats');
    await ui('Кирпич');
    await ev(() => bgReady);
    await click('#layers .layer:nth-child(1) button:first-of-type');
    await shot('layermenu');
    await ui('Дублировать');
    assert.equal(await len(), 4);
    await click('#layers .layer:nth-child(1) button:first-of-type');
    await ui('Объединить с нижним');
    assert.equal(await len(), 3);
    await key('Control+z');
    assert.equal(await len(), 4);
    await key('Control+y');
    await click('#export');
    await click('#noBg');
    const dl = async (act, out) => {
      const [d] = await Promise.all([p.waitForEvent('download'), act()]);
      console.log('Downloaded', d.suggestedFilename());
      await d.saveAs(path.resolve(out));
      assert(fs.statSync(out).size > 900);
    };
    await dl(() => click('#ok'), 'round.png');
    await dl(() => key('Control+s'), 'round.drizmo');
    const projectData = () =>
      ev(() => [
        project.width,
        project.height,
        project.material,
        project.layers.map((l) => [l.id, l.name, l.visible, l.opacity, l.canvas.toDataURL().length]),
      ]);
    let saved = await projectData();
    console.log('project', saved);
    await ev(() => saveDraft());
    await p.reload();
    await ev(() => started);
    const check = async () => {
      let current = await projectData();
      console.log('roundtrip', current);
      assert.equal(current[2], saved[2]);
      assert.equal(current[3][2][1], saved[3][2][1]);
      assert.equal(current[3].length, saved[3].length);
    };
    await check();
    await click('#newProject');
    await ui('Квадрат');
    await ui('Бумага');
    await shot('newdoc');
    await click('#ok');
    await wait(190);
    if (await p.isVisible('#saveFirst')) await click('#ok');
    await wait(350);
    assert.equal(await len(), 1);
    assert.equal(await ev(() => project.width), 1600);
    assert.equal(await ev(() => project.material), 'paper');
    await page.setInputFiles('#openFile', 'round.drizmo');
    await p.waitForFunction(() => project.material === 'brick');
    await check();
    await click('#plus');
    assert.equal(await ev(() => zoom), 1.25);
    await click('#fit');
    await click('#project');
    await shot('projmenu');
    await key('Escape');
    await p.setInputFiles('#addImage', 'round.png');
    await p.waitForFunction(() => project.layers.length === 4);
    assert.equal(await len(), 4);
    await click('#help');
    await shot('guide');
    await key('Escape');
    await p.setViewportSize({ width: 920, height: 600 });
    await wait(200);
    console.log(
      'small view',
      await ev(() => [
        document.querySelector('aside').scrollHeight,
        document.querySelector('aside').clientHeight,
      ]),
    );
    await shot('small');
    assert(
      await ev(
        () =>
          document.querySelector('aside').scrollHeight <= document.querySelector('aside').clientHeight + 1,
      ),
    );
    await click('[data-tool="spray"]');
    await click('#cap');
    await ui('Тонкая линия');
    assert.equal(await ev(() => settings.spray.size), 18);
    await click('[data-tool="pen"]');
    const v = await p.locator('#board').boundingBox();
    const at = (x, y) => [v.x + v.width * x, v.y + v.height * y];
    await mouse.click(...at(0.1, 0.4));
    await mouse.click(...at(0.4, 0.4));
    await mouse.click(...at(0.8, 0.4));
    await mouse.move(...at(0.4, 0.4));
    await mouse.down();
    await mouse.move(...at(0.3, 0.5), { steps: 10 });
    await mouse.up();
    assert(await ev(() => nodes.length === 3 && Math.abs(nodes[1].x / project.width - 0.3) < 0.02));
    await key('Enter');
    assert.equal(await ev(() => nodes.length), 0);
    await ev(async () => {
      const file = await DrizmoStore.exportFile(snapshot());
      let caught = false;
      try {
        await DrizmoStore.importFile(file.slice(0, file.size - 1));
      } catch {
        caught = true;
      }
      if (!caught) throw new Error('Accepted truncated file');
    });
    assert.equal(errors.length, 0);
    console.log('PASS');
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
    await p.screenshot({ path: 'fail.png' });
  } finally {
    await br.close();
  }
})();
