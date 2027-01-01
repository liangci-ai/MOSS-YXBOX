// node tests/browser.cjs  (Node 24 + local Chrome/Edge, no npm packages)
// const { run } = require('./browser.cjs');
// await run(async ({ evaluate, click }) => { ... }); // fresh browser and store per run
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { Script } = require('node:vm');
const { gzipSync } = require('node:zlib');
const { setTimeout: delay } = require('node:timers/promises');

const tests = fs.realpathSync(__dirname);
const root = path.dirname(tests);
const page = `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">
<style>body{background:#222;font:14px sans-serif}main{width:1100px;margin:auto}</style>
<main></main>`;

// Only the LiteGraph/ComfyUI boundary is mocked. The extension installs its own
// onNodeCreated, builds the DOM, handles input and serializes the canvas itself.
const appModule = `
const api = window.api = new EventTarget();
api.fetchApi = (url, init) => fetch(url, init);
const graph = { links: {}, getNodeById(id) { return id === 1 ? window.node : null; } };
export const app = window.app = {
  graph, api, nodeOutputs: {}, registerExtension(ext) { this.extension = ext; },
};
class LiteNode {
  id = 1; type = 'MOSS_YXBOX'; graph = graph; pos = [0, 0]; size = [1100, 200];
  properties = {}; inputs = []; outputs = [];
  widgets = Object.entries({
    整体描述: '', 画布尺寸来源: '自定义尺寸', 画布宽: 1536, 画布高: 1536,
    画布比例: '自定义', 比例宽: 1, 比例高: 1, 画布缩放基准: '长边',
    画布缩放长度: 1536, 背景图填充方式: '锁比例', 画布宽高取整倍数: '16', 画布数据: '{}',
  }).map(([name, value]) => ({ name, value, options: {} }));
  constructor() {
    this.addInput('导入原图', 'IMAGE'); this.addInput('布局提示词输入', 'STRING');
    this.addInput('背景图1', 'IMAGE');
  }
  addInput(name, type) { this.inputs.push({ name, type, link: null }); }
  removeInput(index) { this.inputs.splice(index, 1); }
  setDirtyCanvas() {}
  setSize(size) {
    this.size = size;
    document.querySelector('main').style.width = size[0] + 'px';
    this.onResize?.(size);
  }
  addDOMWidget(name, type, element, options) {
    const widget = { name, type, element, options };
    this.widgets.push(widget);
    document.querySelector('main').append(element);
    return widget;
  }
}
window.LiteGraph = { vueNodesMode: false, LGraphNode: LiteNode };
export async function mount() {
  window.originalRect = Element.prototype.getBoundingClientRect;
  window.originalHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight').get;
  await app.extension.beforeRegisterNodeDef(LiteNode, { name: 'MOSS_YXBOX' });
  window.node = new LiteNode();
  window.node.onNodeCreated();
  window.state = window.node.__yxbox;
  if (!window.state?.ready || !window.state?.root?.isConnected) throw Error('setup did not finish');
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}`;

function makeServer() {
  // Explicit allowlist: never turn a request path into a local file path.
  const files = new Map([['/', page], ['/scripts/app.js', appModule]]);
  for (const name of ['moss_yxbox.js', 'yx_palette.js']) {
    files.set('/extensions/MOSS_YXBOX/' + name, fs.readFileSync(path.join(root, 'web', name)));
  }
  const store = new Map();
  return http.createServer(async (req, res) => {
    const url = req.url.split('?')[0];
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:; base-uri 'none'; frame-ancestors 'none'");
    if (req.method === 'GET' && files.has(url)) {
      res.setHeader('Content-Type', (url === '/' ? 'text/html' : 'text/javascript') + '; charset=utf-8');
      return res.end(files.get(url));
    }
    res.setHeader('Content-Type', 'application/json');
    if (url === '/moss_yxbox/version') return res.end('{"version":"test"}');
    if (url === '/moss_yxbox/data/tags_cn.json') return res.end('{"groups":[]}');
    if (url === '/moss_yxbox/data/characters.json.gz') return res.end(gzipSync('{"rows":[]}'));
    if (/^\/moss_yxbox\/store\/\w+$/.test(url)) {
      if (req.method === 'POST') {
        try {
          let body = '';
          for await (const chunk of req.setEncoding('utf8')) body += chunk;
          store.set(url, JSON.parse(body).data);
        } catch { return res.writeHead(400).end(); }
      }
      return res.end(JSON.stringify({ ok: true, data: store.get(url) ?? null }));
    }
    res.writeHead(404).end();
  });
}

function browserPath() {
  const paths = [process.env.CHROME_PATH, ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).flatMap(dir => [path.join(dir, 'Google/Chrome/Application/chrome.exe'), path.join(dir, 'Microsoft/Edge/Application/msedge.exe')]),
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  const exe = paths.find(p => p && fs.existsSync(p));
  if (!exe) throw Error('Set CHROME_PATH to the local Chrome or Edge executable');
  return exe;
}

// CDP over the spawned child's private pipes: no debug port or target discovery.
function protocol(child) {
  const [, , , input, output] = child.stdio;
  const pending = new Map();
  const loaded = Promise.withResolvers();
  const errors = [];
  let id = 0, sessionId, buffer = '';
  function fail(error) { for (const p of pending.values()) p.reject(error); }
  child.on('error', fail);
  child.on('exit', code => fail(Error('Browser exited: ' + code)));
  input.on('error', fail);
  output.on('error', fail);
  output.setEncoding('utf8').on('data', chunk => {
    const messages = (buffer + chunk).split('\0');
    buffer = messages.pop();
    for (const text of messages) {
      const msg = JSON.parse(text);
      const p = pending.get(msg.id);
      if (p) msg.error ? p.reject(Error(msg.error.message)) : p.resolve(msg.result);
      if (msg.method === 'Page.loadEventFired') loaded.resolve();
      if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push(msg.params.args.map(a => a.description ?? a.value).join(' '));
      }
    }
  });
  async function send(method, params = {}) {
    const seq = ++id, p = Promise.withResolvers();
    pending.set(seq, p);
    const timer = setTimeout(() => p.reject(Error('CDP timeout: ' + method)), 15000);
    try {
      input.write(JSON.stringify({ id: seq, method, params, sessionId: method === 'Browser.close' ? undefined : sessionId }) + '\0');
      return await p.promise;
    } finally { clearTimeout(timer); pending.delete(seq); }
  }
  async function open(url) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }));
    await send('Runtime.enable');
    await send('Page.enable');
    const { errorText } = await send('Page.navigate', { url });
    if (errorText) throw Error(errorText);
    await Promise.race([loaded.promise, delay(10000, null, { ref: false }).then(() => { throw Error('Page load timed out'); })]);
  }
  return { send, open, errors };
}

function controls(send) {
  async function evaluate(source) {
    // Accept an expression or a function body with await/return; parse only,
    // never retry a failing operation or execute page code in Node.
    let expression = `(async () => (\n${source}\n))()`;
    try { new Script(expression); } catch { expression = `(async () => {\n${source}\n})()`; }
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }
  const mouse = (type, x, y, buttons) => send('Input.dispatchMouseEvent', {
    type, x, y, buttons, button: buttons || type === 'mouseReleased' ? 'left' : 'none', clickCount: type === 'mouseMoved' ? 0 : 1,
  });
  async function drag(x, y, endX, endY, steps = 8) {
    await mouse('mouseMoved', x, y, 0);
    await mouse('mousePressed', x, y, 1);
    for (let i = 1; i <= steps; i++) await mouse('mouseMoved', x + (endX - x) * i / steps, y + (endY - y) * i / steps, 1);
    await mouse('mouseReleased', endX, endY, 0);
  }
  async function key(key, modifiers = 0) {
    const codes = { Escape: 27, Enter: 13, Tab: 9, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
    const windowsVirtualKeyCode = codes[key] ?? key.toUpperCase().charCodeAt(0);
    const code = /^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : key;
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode, modifiers });
  }
  async function screenshot(file) {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const png = Buffer.from(data, 'base64');
    if (file) {
      const dir = fs.realpathSync(path.dirname(path.resolve(file)));
      assert(dir === root || dir.startsWith(root + path.sep), 'Screenshots must stay inside the plugin');
      fs.writeFileSync(path.join(dir, path.basename(file)), png, { flag: 'wx' });
    }
    return png;
  }
  const nextFrame = () => evaluate('await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  async function resize(width, height) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    // CDP acknowledges the new metrics before the browser fires resize/ResizeObserver.
    await nextFrame();
  }
  async function wheel(x, y, deltaY) {
    await mouse('mouseMoved', x, y, 0);
    await send('Input.dispatchMouseEvent', { type:'mouseWheel', x, y, deltaX:0, deltaY });
    await nextFrame();
  }
  async function rightClick(x, y) {
    await mouse('mouseMoved', x, y, 0);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x, y, button: 'right', buttons: type === 'mousePressed' ? 2 : 0, clickCount: 1 });
    }
  }
  return { evaluate, click: (x, y) => drag(x, y, x, y, 0), rightClick, drag, key, resize, wheel, screenshot };
}

async function run(test) {
  const exe = browserPath(), server = makeServer();
  const profile = fs.mkdtempSync(path.join(tests, '.yx-chrome-'));
  let child, closed, cdp;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    child = spawn(exe, [
      '--headless=new', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
      `--user-data-dir=${profile}`, `--disk-cache-dir=${path.join(profile, 'cache')}`,
      '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
      '--disable-default-apps', '--disable-quic', '--disable-breakpad', '--disable-crash-reporter',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--proxy-server=http://blocked.invalid:1',
      '--proxy-bypass-list=127.0.0.1', 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true,
      env: { ...process.env, TEMP: profile, TMP: profile, TMPDIR: profile } });
    closed = new Promise(resolve => child.once('close', resolve));
    cdp = protocol(child);
    await cdp.open(`http://127.0.0.1:${server.address().port}/`);
    const ui = controls(cdp.send);
    await ui.resize(1440, 1000);
    await ui.evaluate(`
      const { mount } = await import('/scripts/app.js');
      await import('/extensions/MOSS_YXBOX/moss_yxbox.js');
      await mount();
    `);
    const result = await test(ui);
    assert.deepEqual(cdp.errors, [], 'Unexpected browser errors: ' + cdp.errors.join('\n'));
    return result;
  } catch (error) {
    if (cdp?.errors.length) console.error(cdp.errors.join('\n'));
    throw error;
  } finally {
    if (child?.pid && child.exitCode === null) {
      cdp?.send('Browser.close').catch(() => {});
      await Promise.race([closed, delay(4000, null, { ref: false })]);
      if (child.exitCode === null) child.kill();
      await closed;
    }
    server.close();
    server.closeAllConnections();
    assert.equal(fs.realpathSync(profile), profile);
    assert.equal(path.dirname(profile), tests);
    assert.match(path.basename(profile), /^\.yx-chrome-[A-Za-z0-9]{6}$/);
    fs.rmSync(profile, { recursive: true, maxRetries: 10, retryDelay: 100 });
  }
}

module.exports = { run };
if (require.main === module) {
  run(async ({ evaluate, click }) => {
    const [x, y] = await evaluate(`
      const button = [...state.root.querySelectorAll('button')].find(b => b.textContent === '多选');
      const r = button.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    `);
    assert.equal(await evaluate('state.multi'), false);
    await click(x, y);
    assert.equal(await evaluate('state.multi'), true);
    // A layout import must update both the native value and the visible textarea,
    // even if a workflow tab was detached for a frame or a widget was replaced.
    await evaluate(`
      const n = new LiteGraph.LGraphNode(); n.id = 98;
      n.widgets[0].name = '画面描述';
      n.onNodeCreated();
      const s = n.__yxbox, p = s.layoutProbe;
      const frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const caption = 'A long description. '.repeat(100) + 'End.';
      const palette = ['#123456','#ABCDEF'];
      const layout = text => JSON.stringify({summary:{canvas:'single',caption:text,palette},
        items:[{label:'object',caption:'Shelf',bbox:[-128,-64,128,64]}],
        bbox_coord_space:'abs_centralized',bbox_format:'yxyx'});
      const check = (expected, step) => {
        if (p.proseArea.value !== expected || n.widgets[0].value !== expected) throw Error(step + ': caption mismatch');
        const output = JSON.parse(s.compileLayoutText());
        if (output.summary.caption !== expected || output.summary.palette.join() !== palette.join()
            || output.items.length !== 1) throw Error(step + ': export mismatch');
      };
      const origin = {id:97, type:'text', widgets:[{name:'text',value:layout('Socket')}]};
      const getNode = app.graph.getNodeById;
      try {
        await frames();
        s.root.remove(); await frames(); document.querySelector('main').append(s.root);
        const importText = () => {
          s.openImport();
          document.querySelector('.yx-modal textarea').value = layout(caption);
          document.querySelector('.yx-modal .yx-actions .yx-on').click();
        };
        importText(); check(caption, 'legacy manual import');
        p.proseArea.value = '';
        importText(); check(caption, 'same caption');
        n.widgets[0] = {...n.widgets[0], name:'整体描述'};
        app.graph.links[97] = {origin_id:97,origin_slot:0};
        app.graph.getNodeById = id => Number(id) === 97 ? origin : getNode.call(app.graph,id);
        p.inputSlot('布局提示词输入').link = 97;
        s.syncLayoutSocket(); check('Socket', 'replaced widget');
        s.undo(); check(caption, 'undo');
        s.redo(); check('Socket', 'redo');
        origin.widgets[0].value = layout('Automatic');
        const end = performance.now() + 2500;
        while (p.proseArea.value !== 'Automatic' && performance.now() < end) await frames();
        check('Automatic', 'poll after remount');
        p.proseArea.value = 'Edited'; p.proseArea.dispatchEvent(new Event('input'));
        await frames(); check('Edited', 'manual edit');
        origin.widgets[0].value = ''; s.syncLayoutSocket();
        if (p.proseArea.value || n.widgets[0].value || s.compileLayoutText()) throw Error('Caption not cleared');
      } finally {
        app.graph.getNodeById = getNode; delete app.graph.links[97];
        n.onRemoved(); s.root.remove();
      }
    `);
    console.log('PASS: caption display, widget replacement, remount, automatic input, undo/redo and export');
    const lifecycle = await evaluate(`
      const targets = [window, document];
      const records = [];
      const originals = targets.map(target => ({
        target, add: target.addEventListener, remove: target.removeEventListener,
      }));
      for (const {target, add, remove} of originals) {
        target.addEventListener = function(type, listener, options) {
          records.push({target, type, listener, capture: typeof options === 'boolean' ? options : !!options?.capture, removed: false});
          return add.call(this, type, listener, options);
        };
        target.removeEventListener = function(type, listener, options) {
          const capture = typeof options === 'boolean' ? options : !!options?.capture;
          const record = records.find(r => !r.removed && r.target === target && r.type === type && r.listener === listener && r.capture === capture);
          if (record) record.removed = true;
          return remove.call(this, type, listener, options);
        };
      }
      try {
        const second = new LiteGraph.LGraphNode();
        second.onNodeCreated();
        const secondState = second.__yxbox;
        const input = document.createElement('input');
        document.body.appendChild(input);
        let reachedBody = false;
        input.addEventListener('wheel', () => { reachedBody = true; });
        input.dispatchEvent(new WheelEvent('wheel', {bubbles: true, cancelable: true}));
        input.remove();
        const pending = new Set();
        const schedule = window.setTimeout, cancel = window.clearTimeout;
        try {
          window.setTimeout = (...args) => {
            const id = schedule(...args);
            pending.add(id);
            return id;
          };
          window.clearTimeout = id => { pending.delete(id); cancel(id); };
          second.onConnectionsChange(1, 0, true, null, {name:'导入原图'});
          if (!pending.size) throw Error('Expected deferred image import');
          second.onRemoved();
          if (pending.size) throw Error('Pending connection callback after removal');
        } finally {
          window.setTimeout = schedule;
          window.clearTimeout = cancel;
        }
        secondState.root.remove();
        const outstanding = records.filter(r => !r.removed && ['pointerdown', 'pointerup', 'pointercancel', 'keydown', 'wheel'].includes(r.type));
        return {ready: secondState.ready, disposed: secondState.disposed, reachedBody,
          outstanding: outstanding.map(r => r.type), firstAlive: state.root.isConnected && !state.disposed,
          spans: globalThis.__yxSpans?.length};
      } finally {
        for (const {target, add, remove} of originals) {
          target.addEventListener = add;
          target.removeEventListener = remove;
        }
      }
    `);
    assert.deepEqual(lifecycle, {ready: true, disposed: true, reachedBody: true, outstanding: [], firstAlive: true, spans: 1});
    // Control decode order without timing the network. A canvas is also a valid drawImage source.
    const race = await evaluate(`
      const nativeImage = window.Image, nativeFetch = window.fetch, getNode = app.graph.getNodeById;
      const queued = new Map(), upstream = {widgets:[{name:'image', value:'old.png'}]};
      const source = node.inputs.find(slot => slot.name === '导入原图');
      const slotIndex = node.inputs.indexOf(source);
      const tick = () => new Promise(r => setTimeout(r, 0));
      const waitFor = async name => {
        const end = performance.now() + 2500;
        while (!queued.has(name) && performance.now() < end) await tick();
        if (!queued.has(name)) throw Error('Missing decode: ' + name + ' / ' + [...queued.keys()].join(','));
        return queued.get(name);
      };
      const connect = on => {
        source.link = on ? 73 : null;
        node.onConnectionsChange(1, slotIndex, on, null, source);
      };
      try {
        window.Image = function () {
          const image = document.createElement('canvas');
          Object.defineProperty(image, 'src', {set(url) {
            const name = new URL(url, location.href).searchParams.get('filename');
            queued.set(name, async width => {
              image.width = width; image.height = 64;
              image.onload();
              await tick();
            });
          }});
          return image;
        };
        window.fetch = (url, opts) => String(url).includes('/view?')
          ? Promise.resolve(new Response(new Uint8Array([137,80,78,71,13,10,26,10]))) : nativeFetch(url, opts);
        app.graph.links[73] = {origin_id:2, origin_slot:0};
        app.graph.getNodeById = id => Number(id) === 2 ? upstream : getNode.call(app.graph, id);
        connect(true);
        const old = await waitFor('old.png');
        upstream.widgets[0].value = 'new.png';
        const newer = await waitFor('new.png');
        await newer(144);
        const readWidth = () => JSON.parse(state.serialize()).width;
        const fresh = readWidth();
        await old(96);
        const late = readWidth();
        upstream.widgets[0].value = 'interrupted.png';
        const interrupted = await waitFor('interrupted.png');
        connect(false);
        const unlocked = !state.imageImportBusy;
        upstream.widgets[0].value = 'reconnected.png';
        connect(true);
        const reconnected = await waitFor('reconnected.png');
        await interrupted(192);
        const protectedBusy = state.imageImportBusy && readWidth() === fresh;
        await reconnected(224);
        const final = readWidth();
        const output = filename => node.onExecuted({background_images:[[{filename, type:'output', subfolder:''}]]});
        output('first.png'); output('last.png');
        await (await waitFor('last.png'))(240);
        await (await waitFor('first.png'))(128);
        const latest = JSON.parse(state.serialize()).bgs.some(bg => bg.slot === 0 && bg.url?.includes('last.png'));
        output('removed.png');
        const removed = await waitFor('removed.png');
        node.onRemoved();
        const snapshot = state.serialize();
        await removed(320);
        return {fresh, late, unlocked, protectedBusy, final, latest, stable: state.serialize() === snapshot,
          released: !globalThis.__yxGeoProbe && !globalThis.__yxPerfTimer && !globalThis.__yxPerfFrame
            && Element.prototype.getBoundingClientRect === originalRect
            && Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight').get === originalHeight};
      } finally {
        window.Image = nativeImage; window.fetch = nativeFetch;
        app.graph.getNodeById = getNode; delete app.graph.links[73];
      }
    `);
    assert.deepEqual(race, {fresh:144, late:144, unlocked:true, protectedBusy:true, final:224, latest:true, stable:true, released:true});
  }).then(() => console.log('PASS: setup, real click, multi-node cleanup, reversed image loads, reconnect and probe release')).catch(error => { console.error(error); process.exitCode = 1; });
}
