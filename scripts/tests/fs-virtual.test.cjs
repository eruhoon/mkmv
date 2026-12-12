const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const {
  detectGameDirectory,
  resolveCaseInsensitive,
  resolveGamePath,
  getCaseInsensitiveChild,
  setupVirtualFs
} = require('../../template/modules/fs-virtual.js');

test('detectGameDirectory prioritizes game folder and supports legacy www folder', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkmv-test-'));

  // 1. Default fallback when neither exists should be 'game'
  assert.equal(detectGameDirectory(tmpDir), path.join(tmpDir, 'game'));

  // 2. Legacy www folder detected when index.html is in www
  const wwwDir = path.join(tmpDir, 'www');
  fs.mkdirSync(wwwDir);
  fs.writeFileSync(path.join(wwwDir, 'index.html'), '<html></html>');
  assert.equal(detectGameDirectory(tmpDir), wwwDir);

  // 3. Game folder prioritized when both game and www exist
  const gameDir = path.join(tmpDir, 'game');
  fs.mkdirSync(gameDir);
  fs.writeFileSync(path.join(gameDir, 'index.html'), '<html></html>');
  assert.equal(detectGameDirectory(tmpDir), gameDir);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('resolveCaseInsensitive strips www prefix for game directory compatibility', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkmv-test-vfs-'));
  const imgDir = path.join(tmpDir, 'img');
  fs.mkdirSync(imgDir);
  fs.writeFileSync(path.join(imgDir, 'hero.png'), 'image-bytes');

  // Plugin requests www/img/hero.png when cwd/baseDir is game folder
  const resolved = resolveCaseInsensitive('www/img/hero.png', tmpDir);
  assert.equal(resolved, path.join(imgDir, 'hero.png'));

  // Also test /www/img/hero.png
  const resolvedSlash = resolveCaseInsensitive('/www/img/hero.png', tmpDir);
  assert.equal(resolvedSlash, path.join(imgDir, 'hero.png'));

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('getCaseInsensitiveChild finds file regardless of casing', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkmv-test-case-'));
  const targetFile = path.join(tmpDir, 'TestFile.PNG');
  fs.writeFileSync(targetFile, 'data');

  const match = getCaseInsensitiveChild(tmpDir, 'testfile.png');
  assert.equal(match, 'TestFile.PNG');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('resolveGamePath handles file:// URLs and encoded characters', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkmv-test-url-'));
  const targetFile = path.join(tmpDir, '한글파일.txt');
  fs.writeFileSync(targetFile, 'content');

  const resolved = resolveGamePath('file://' + encodeURIComponent(targetFile), tmpDir);
  assert.ok(resolved);
  assert.equal(path.basename(resolved), '한글파일.txt');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('setupVirtualFs enables atomic save on writeFileSync for save files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkmv-test-save-'));
  setupVirtualFs({ gameDir: tmpDir });

  const saveFile = path.join(tmpDir, 'file1.rpgsave');
  fs.writeFileSync(saveFile, 'save-data-1', 'utf8');

  assert.equal(fs.existsSync(saveFile), true);
  assert.equal(fs.readFileSync(saveFile, 'utf8'), 'save-data-1');

  // Updating save file should create a backup in .bak
  fs.writeFileSync(saveFile, 'save-data-2', 'utf8');
  assert.equal(fs.readFileSync(saveFile, 'utf8'), 'save-data-2');

  const bakFile = path.join(tmpDir, '.bak', 'file1.rpgsave.bak');
  assert.equal(fs.existsSync(bakFile), true);
  assert.equal(fs.readFileSync(bakFile, 'utf8'), 'save-data-1');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('setupVirtualFs with isMZ redirects save writes and migrates legacy saves', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkmv-test-mz-root-'));
  const gameDir = path.join(rootDir, 'game');
  const legacySaveDir = path.join(gameDir, 'save');
  const rootSaveDir = path.join(rootDir, 'save');

  fs.mkdirSync(legacySaveDir, { recursive: true });

  // 1. Create a legacy save file in game/save/
  const legacyFile = path.join(legacySaveDir, 'file0.rmmzsave');
  fs.writeFileSync(legacyFile, 'legacy-autosave-data', 'utf8');

  // 2. Initialize virtual fs with isMZ = true
  setupVirtualFs({ gameDir, gameRootDir: rootDir, isMZ: true });

  // 3. Verify legacy file was migrated to root save/
  const migratedFile = path.join(rootSaveDir, 'file0.rmmzsave');
  assert.equal(fs.existsSync(migratedFile), true, 'legacy file should be migrated to root save/');
  assert.equal(fs.readFileSync(migratedFile, 'utf8'), 'legacy-autosave-data');

  // 4. Verify writing to game/save/ redirects to root save/
  const newSaveTarget = path.join(legacySaveDir, 'file1.rmmzsave');
  fs.writeFileSync(newSaveTarget, 'new-slot1-data', 'utf8');

  const rootSlot1 = path.join(rootSaveDir, 'file1.rmmzsave');
  assert.equal(fs.existsSync(rootSlot1), true, 'new save should be redirected to root save/');
  assert.equal(fs.readFileSync(rootSlot1, 'utf8'), 'new-slot1-data');

  // 5. Verify resolveCaseInsensitive / reading game/save/ resolves from root save/
  assert.equal(fs.existsSync(newSaveTarget), true, 'should resolve existence via root save fallback');
  assert.equal(fs.readFileSync(newSaveTarget, 'utf8'), 'new-slot1-data');

  // 6. Verify fs.readdirSync merges root save and legacy save
  const readdirList = fs.readdirSync(legacySaveDir);
  assert.equal(readdirList.includes('file0.rmmzsave'), true, 'readdir should include migrated file');
  assert.equal(readdirList.includes('file1.rmmzsave'), true, 'readdir should include new save');

  // 7. Verify StorageManager hooks & bidirectional load/exists
  global.window = {};
  const { setupMzSaveManager } = require(path.join(__dirname, '..', '..', 'template', 'modules', 'fs-virtual.js'));
  setupMzSaveManager({ gameRootDir: rootDir, gameDir });

  // Simulate window.StorageManager being loaded after setupMzSaveManager
  global.window.StorageManager = {
    filePath: function(saveName) { return this.fileDirectoryPath() + saveName + '.rmmzsave'; },
    fileDirectoryPath: function() { return path.join(gameDir, 'save/'); },
    fsReadFile: function(p) { return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null; },
    fsWriteFile: function(p, d) { fs.writeFileSync(p, d); },
    fsUnlink: function(p) { if (fs.existsSync(p)) fs.unlinkSync(p); }
  };

  assert.equal(global.window.StorageManager._mkmvSaveHooked, true, 'StorageManager should be hooked via setter');
  assert.equal(global.window.StorageManager.localFileExists('file1'), true, 'localFileExists should find file1');
  assert.equal(global.window.StorageManager.localFileExists('file0'), true, 'localFileExists should find file0');

  delete global.window;
  fs.rmSync(rootDir, { recursive: true, force: true });
});

test('setupMzSaveManager prioritizes .bak recovery and never overwrites user saves with legacy files', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkmv-test-mz-safe-'));
  const gameDir = path.join(rootDir, 'game');
  const legacySaveDir = path.join(gameDir, 'save');
  const rootSaveDir = path.join(rootDir, 'save');
  const bakDir = path.join(rootSaveDir, '.bak');

  fs.mkdirSync(legacySaveDir, { recursive: true });
  fs.mkdirSync(bakDir, { recursive: true });

  // Bundled legacy save in game/save/ (larger size and newer mtime)
  const legacyGlobal = path.join(legacySaveDir, 'global.rmmzsave');
  const legacySlot = path.join(legacySaveDir, 'file0.rmmzsave');
  fs.writeFileSync(legacyGlobal, 'bundled-legacy-global-with-extra-padding-bytes', 'utf8');
  fs.writeFileSync(legacySlot, 'bundled-legacy-slot0', 'utf8');

  // User's .bak global save exists while root save/global.rmmzsave is missing
  fs.writeFileSync(path.join(bakDir, 'global.rmmzsave.bak'), 'user-bak-global', 'utf8');
  // User's own file0.rmmzsave already exists in root save/ (older mtime or smaller size)
  fs.writeFileSync(path.join(rootSaveDir, 'file0.rmmzsave'), 'user-slot0', 'utf8');

  setupVirtualFs({ gameDir, gameRootDir: rootDir, isMZ: true });

  // 1. global.rmmzsave must be restored from .bak/, NOT overwritten by bundled game/save/
  assert.equal(fs.readFileSync(path.join(rootSaveDir, 'global.rmmzsave'), 'utf8'), 'user-bak-global');
  // 2. Existing user file0.rmmzsave must NOT be overwritten by game/save/file0.rmmzsave
  assert.equal(fs.readFileSync(path.join(rootSaveDir, 'file0.rmmzsave'), 'utf8'), 'user-slot0');
  // 3. Migration marker is written; subsequent boots won't re-import deleted files
  const { origExistsSync, origWriteFileSync } = require(path.join(__dirname, '..', '..', 'template', 'modules', 'vfs', 'path-resolver.js'));
  assert.equal(fs.existsSync(path.join(rootSaveDir, '.mkmv-migrated')), true);
  fs.unlinkSync(path.join(rootSaveDir, 'file0.rmmzsave'));
  origWriteFileSync.call(fs, legacySlot, 'bundled-legacy-slot0-readded', 'utf8');

  setupVirtualFs({ gameDir, gameRootDir: rootDir, isMZ: true });
  assert.equal(origExistsSync.call(fs, path.join(rootSaveDir, 'file0.rmmzsave')), false);

  fs.rmSync(rootDir, { recursive: true, force: true });
});

test('setupVirtualFs in MV mode does not redirect to root save', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkmv-test-mv-root-'));
  const gameDir = path.join(rootDir, 'www');
  const wwwSaveDir = path.join(gameDir, 'save');
  const rootSaveDir = path.join(rootDir, 'save');

  fs.mkdirSync(wwwSaveDir, { recursive: true });

  // MV mode: isMZ = false
  setupVirtualFs({ gameDir, gameRootDir: rootDir, isMZ: false });

  const mvSaveFile = path.join(wwwSaveDir, 'file1.rpgsave');
  fs.writeFileSync(mvSaveFile, 'mv-save-data', 'utf8');

  assert.equal(fs.existsSync(mvSaveFile), true);
  assert.equal(fs.existsSync(path.join(rootSaveDir, 'file1.rpgsave')), false, 'MV save should remain in www/save');

  fs.rmSync(rootDir, { recursive: true, force: true });
});

test('setupUniversalXhrRecovery supports synchronous XHR for unicode assets', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkmv-test-xhr-'));
  const testFile = path.join(rootDir, '테스트_데이터.json');
  fs.writeFileSync(testFile, '{"key": "유니코드값"}', 'utf8');

  class MockXHR {
    constructor() {
      this.readyState = 0;
      this.status = 0;
      this.statusText = '';
      this.responseText = '';
      this.response = '';
    }
    open(method, url, async) {}
    send(body) {}
    dispatchEvent(event) {}
  }

  const origEvent = global.Event;
  const origProgressEvent = global.ProgressEvent;
  global.XMLHttpRequest = MockXHR;
  global.Event = class { constructor(type) { this.type = type; } };
  global.ProgressEvent = class { constructor(type) { this.type = type; } };

  const { setupUniversalXhrRecovery } = require(path.join(__dirname, '..', '..', 'template', 'modules', 'fs-virtual.js'));
  setupUniversalXhrRecovery(rootDir);

  const xhr = new global.XMLHttpRequest();
  // 동기 XHR (async = false)
  xhr.open('GET', '테스트_데이터.json', false);
  xhr.send(null);

  // send() 즉시 동기적으로 결과가 채워져 있어야 함
  assert.equal(xhr.readyState, 4);
  assert.equal(xhr.status, 200);
  assert.equal(xhr.responseText, '{"key": "유니코드값"}');

  delete global.XMLHttpRequest;
  if (origEvent === undefined) delete global.Event;
  else global.Event = origEvent;
  if (origProgressEvent === undefined) delete global.ProgressEvent;
  else global.ProgressEvent = origProgressEvent;
  fs.rmSync(rootDir, { recursive: true, force: true });
});


test('setupVirtualFs invalidates path cache on write/unlink and recovers Unicode fetch', async () => {
  const { resolveCaseInsensitive, setupUniversalXhrRecovery } = require('../../template/modules/fs-virtual.js');
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkmv-vfs-cache-'));
  const gameDir = path.join(rootDir, 'game');
  fs.mkdirSync(gameDir, { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'index.html'), '<html></html>');
  fs.writeFileSync(path.join(gameDir, '유니코드.txt'), 'hello-fetch', 'utf8');

  const origWindow = global.window;
  const origXhr = global.XMLHttpRequest;

  try {
    global.XMLHttpRequest = class { open() {} send() {} };
    global.window = {
      fetch: async () => { throw new Error('network fetch should be bypassed'); }
    };

    setupVirtualFs({ gameDir, gameRootDir: rootDir, isMZ: false });
    setupUniversalXhrRecovery(gameDir);

    // 1. Write new file via patched fs and verify resolveCaseInsensitive + existsSync after cache invalidation
    const targetFile = path.join(gameDir, 'DynamicNew.txt');
    fs.writeFileSync(targetFile, 'abc', 'utf8');
    assert.equal(fs.existsSync(path.join(gameDir, 'dynamicnew.txt')), true);
    assert.equal(resolveCaseInsensitive('www/dynamicnew.txt', gameDir).toLowerCase(), targetFile.toLowerCase());

    fs.unlinkSync(targetFile);
    assert.equal(fs.existsSync(path.join(gameDir, 'dynamicnew.txt')), false);

    // 2. Unicode fetch recovery
    const res = await global.window.fetch('유니코드.txt');
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'hello-fetch');
  } finally {
    global.window = origWindow;
    if (origXhr === undefined) delete global.XMLHttpRequest;
    else global.XMLHttpRequest = origXhr;
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});


test('setupUniversalXhrRecovery supports asynchronous XHR via non-blocking fs.promises', async () => {
  const { setupUniversalXhrRecovery } = require('../../template/modules/fs-virtual.js');
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkmv-test-async-xhr-'));
  fs.writeFileSync(path.join(rootDir, '비동기_유니코드.json'), '{"async": true}', 'utf8');

  const origXhr = global.XMLHttpRequest;
  const origEvent = global.Event;
  const origProgress = global.ProgressEvent;

  try {
    class MockAsyncXHR {
      constructor() {
        this.readyState = 0;
        this.status = 0;
        this.responseText = '';
        this.response = null;
        this.onload = null;
      }
      open() {}
      send() {}
      dispatchEvent() {}
    }

    global.XMLHttpRequest = MockAsyncXHR;
    global.Event = class {};
    global.ProgressEvent = class {};

    setupUniversalXhrRecovery(rootDir);

    const xhr = new global.XMLHttpRequest();
    await new Promise((resolve) => {
      xhr.onload = resolve;
      xhr.open('GET', '비동기_유니코드.json', true);
      xhr.send(null);
    });

    assert.equal(xhr.readyState, 4);
    assert.equal(xhr.status, 200);
    assert.equal(xhr.responseText, '{"async": true}');
  } finally {
    if (origXhr === undefined) delete global.XMLHttpRequest;
    else global.XMLHttpRequest = origXhr;
    if (origEvent === undefined) delete global.Event;
    else global.Event = origEvent;
    if (origProgress === undefined) delete global.ProgressEvent;
    else global.ProgressEvent = origProgress;
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});
