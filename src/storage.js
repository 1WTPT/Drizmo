(() => {
  'use strict';

  // Drizmo v1: 8-byte signature, uint32 LE metadata length, UTF-8 JSON, then
  // consecutive RGBA PNGs in bottom-to-top order. No base64 copies in memory.
  const signature = [68, 82, 73, 90, 77, 79, 1, 0];
  const pngHeader = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82];
  const materials = new Set(['concrete', 'brick', 'steel', 'paper', 'dark', 'white', 'transparent']);
  const cache = new WeakMap();
  const maxHeader = 512 * 1024;
  const maxPixels = 9000000;
  const maxLayers = 16;

  class ProjectError extends Error {}
  function check(condition, message = 'Файл проекта повреждён или имеет неверный формат.') {
    if (!condition) throw new ProjectError(message);
  }
  const dimension = (n) => Number.isInteger(n) && n >= 240 && n <= 4096;
  const validName = (s) => typeof s === 'string' && s.length <= 512;
  const record = (value) => value && typeof value === 'object' && !Array.isArray(value);

  function validate(doc) {
    check(record(doc));
    const { width, height, name, material, active, layers, prefs } = doc;
    check(
      dimension(width) && dimension(height) && width * height <= maxPixels,
      'Размер холста за пределами допустимого диапазона.',
    );
    check(validName(name) && materials.has(material) && record(prefs));
    check(
      Array.isArray(layers) && layers.length > 0 && layers.length <= maxLayers,
      'В проекте должно быть от 1 до 16 слоёв.',
    );
    const ids = new Set();
    for (const layer of layers) {
      check(record(layer) && Number.isSafeInteger(layer.id) && !ids.has(layer.id));
      ids.add(layer.id);
      check(validName(layer.name) && typeof layer.visible === 'boolean');
      check(Number.isFinite(layer.opacity) && layer.opacity >= 0 && layer.opacity <= 100);
    }
    check(ids.has(active));
  }

  function encodeLayer({ canvas, revision }) {
    const cached = cache.get(canvas);
    if (cached && cached.revision === revision) return cached.png;
    const png = new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new ProjectError('Не удалось сохранить изображение слоя.'))),
        'image/png',
      );
    });
    // Share pending encodes as well as completed ones. A failed encode can be retried.
    if (Number.isFinite(revision)) {
      const entry = { revision, png };
      cache.set(canvas, entry);
      png.catch(() => {
        if (cache.get(canvas) === entry) cache.delete(canvas);
      });
    }
    return png;
  }

  async function exportFile(state) {
    try {
      const { width, height, name, material, active, layers } = state;
      const meta = {
        width,
        height,
        name,
        material,
        active,
        prefs: JSON.parse(JSON.stringify(state.prefs || {})),
        layers: layers.map(({ id, name, visible, opacity }) => ({ id, name, visible, opacity })),
      };
      validate(meta);
      check(
        layers.every(({ canvas }) => canvas.width === width && canvas.height === height),
        'Размеры слоёв должны совпадать с размером холста.',
      );
      // toBlob snapshots the pixels at invocation. Start all snapshots before yielding.
      const images = await Promise.all(layers.map(encodeLayer));
      images.forEach((blob, i) => {
        meta.layers[i].bytes = blob.size;
      });
      const json = new TextEncoder().encode(JSON.stringify(meta));
      check(json.length <= maxHeader, 'Слишком много данных в настройках проекта.');
      const header = new Uint8Array(12);
      header.set(signature);
      new DataView(header.buffer).setUint32(8, json.length, true);
      return new Blob([header, json, ...images], { type: 'application/octet-stream' });
    } catch (error) {
      if (error instanceof ProjectError) throw error;
      throw new ProjectError('Не удалось подготовить проект к сохранению.');
    }
  }

  async function decodeLayer(png, width, height) {
    // Check the actual PNG dimensions before allocating memory in the decoder.
    const head = new Uint8Array(await png.slice(0, 29).arrayBuffer());
    check(pngHeader.every((b, i) => b === head[i]));
    const view = new DataView(head.buffer);
    check(view.getUint32(16) === width && view.getUint32(20) === height);
    check(head[24] === 8 && [2, 6].includes(head[25]));
    const bitmap = await createImageBitmap(png);
    try {
      check(bitmap.width === width && bitmap.height === height);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d', window.DrizmoMobile?.canvasOptions).drawImage(bitmap, 0, 0);
      cache.set(canvas, { revision: 1, png: Promise.resolve(png) });
      return canvas;
    } finally {
      bitmap.close();
    }
  }

  async function importFile(file) {
    try {
      const prefix = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      check(
        prefix.length === 12 && signature.every((b, i) => b === prefix[i]),
        'Откройте файл проекта Drizmo с расширением .drizmo.',
      );
      const size = new DataView(prefix.buffer).getUint32(8, true);
      check(size > 0 && size <= maxHeader && 12 + size < file.size);
      const text = new TextDecoder('utf-8', { fatal: true }).decode(
        await file.slice(12, 12 + size).arrayBuffer(),
      );
      const meta = JSON.parse(text, (key, value) => {
        check(key !== '__proto__' && key !== 'prototype' && key !== 'constructor');
        return value;
      });
      validate(meta);
      const { width, height, name, material, active, prefs } = meta;
      let end = 12 + size;
      const images = meta.layers.map(({ bytes }) => {
        check(Number.isSafeInteger(bytes) && bytes >= 45 && bytes <= width * height * 5 + 65536);
        const start = end;
        end += bytes;
        check(end <= file.size);
        return file.slice(start, end, 'image/png');
      });
      check(end === file.size);
      // Decode sequentially to avoid keeping sixteen full-sized ImageBitmaps alive.
      const layers = [];
      for (const [i, image] of images.entries()) {
        const { id, name, visible, opacity } = meta.layers[i];
        const canvas = await decodeLayer(image, width, height);
        layers.push({ id, name, visible, opacity, canvas, revision: 1 });
      }
      return { width, height, name, material, active, prefs, layers };
    } catch (error) {
      if (error instanceof ProjectError) throw error;
      throw new ProjectError('Не удалось прочитать проект. Возможно, файл повреждён.');
    }
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('drizmo-studio', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('drafts');
      open.onerror = () => reject(open.error);
      open.onblocked = () => {
        open.onsuccess = () => open.result.close();
        reject(new ProjectError('Закройте другие окна Drizmo и попробуйте снова.'));
      };
      open.onsuccess = () => resolve(open.result);
    });
  }

  async function accessDraft(blob) {
    let db;
    try {
      db = await openDatabase();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('drafts', blob ? 'readwrite' : 'readonly');
        const store = tx.objectStore('drafts');
        // One atomic replacement. Never delete a working draft before commit.
        const req = blob ? store.put(blob, 'current') : store.get('current');
        tx.oncomplete = () => resolve(blob ? undefined : (req.result ?? null));
        tx.onabort = () => reject(tx.error);
      });
    } catch (error) {
      if (error instanceof ProjectError) throw error;
      if (error?.name === 'QuotaExceededError')
        throw new ProjectError('В браузере не хватает места. Сохраните проект в файл .drizmo.');
      throw new ProjectError('Локальное хранилище недоступно. Используйте файл .drizmo.');
    } finally {
      db?.close();
    }
  }

  // Encode in parallel, but commit and read in invocation order even on failures.
  let queue = Promise.resolve();
  function ordered(operation) {
    const result = queue.then(operation);
    queue = result.catch(() => {});
    return result;
  }

  function saveDraft(state) {
    const ready = exportFile(state).then(
      (blob) => ({ blob }),
      (error) => ({ error }),
    );
    return ordered(async () => {
      const { blob, error } = await ready;
      if (error) throw error;
      await accessDraft(blob);
    });
  }

  async function readDraft() {
    const blob = await ordered(() => accessDraft());
    return blob ? importFile(blob) : null;
  }

  window.DrizmoStore = Object.freeze({ saveDraft, readDraft, exportFile, importFile });
})();
