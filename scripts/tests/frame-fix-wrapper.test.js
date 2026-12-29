const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const wrapperPath = path.resolve(__dirname, '../frame-fix-wrapper.js');

const FIXTURE = String.raw`
const Module = require('module');
const wrapperPath = process.env.WRAPPER;
const ozone = process.env.OZONE || 'wayland';

class Emitter {
  constructor() { this._handlers = {}; }
  on(event, fn) { (this._handlers[event] = this._handlers[event] || []).push(fn); return this; }
  once(event, fn) { let fired = false; return this.on(event, (...args) => { if (!fired) { fired = true; fn(...args); } }); }
  emit(event, ...args) { for (const fn of this._handlers[event] || []) fn(...args); }
}

class FakeView extends Emitter {
  constructor() {
    super();
    this.bounds = { x: 0, y: 0, width: 800, height: 600 };
    this.radius = null;
    this.children = [];
  }
  getBounds() { return this.bounds; }
  setBounds(bounds) { this.bounds = bounds; this.emit('bounds-changed'); }
  setBorderRadius(radius) { this.radius = radius; }
  addChildView(child) { this.children.push(child); }
  removeChildView(child) { this.children = this.children.filter((c) => c !== child); }
}

let cssSeq = 0;
class FakeWebContentsView extends FakeView {
  constructor() {
    super();
    this.backgroundColor = null;
    const contents = new Emitter();
    contents.userAgent = 'default';
    contents.setUserAgent = (ua) => { contents.userAgent = ua; };
    contents.inserted = new Map();
    contents.insertCSS = async (css) => {
      const key = 'css-' + (++cssSeq);
      contents.inserted.set(key, css);
      return key;
    };
    contents.removeInsertedCSS = async (key) => { contents.inserted.delete(key); };
    contents.isDestroyed = () => false;
    this.webContents = contents;
  }
  setBackgroundColor(color) { this.backgroundColor = color; }
}

class FakeWindow extends Emitter {
  constructor(options) {
    super();
    this.options = options;
    this.background = options.backgroundColor;
    this.destroyed = false;
    this.webContents = { userAgent: 'default', setUserAgent(ua) { this.userAgent = ua; } };
    this.contentView = new FakeView();
    FakeWindow.windows.push(this);
  }
  static fromWebContents() { return null; }
  static getAllWindows() { return FakeWindow.windows; }
  getNativeWindowHandle() { return Buffer.from([1, 0, 0, 0]); }
  setMenuBarVisibility() {}
  getSize() { return [800, 600]; }
  isDestroyed() { return this.destroyed; }
  isMaximized() { return false; }
  isFullScreen() { return false; }
  getBounds() { return { x: 0, y: 0, width: 800, height: 600 }; }
  setBounds() {}
  getContentBounds() { return { x: 0, y: 0, width: 800, height: 600 }; }
  setSize() {}
  setBackgroundColor(color) { this.background = color; }
  loadURL(url) { this.loadedUrl = url; return Promise.resolve(); }
  destroy() { this.destroyed = true; }
}
FakeWindow.windows = [];

const listeners = {};
const app = {
  isReady: () => true,
  whenReady: () => Promise.resolve(),
  on: (event, fn) => { listeners[event] = fn; },
  once: () => {},
  commandLine: { getSwitchValue: (name) => (name === 'ozone-platform' ? ozone : '') },
  getAppMetrics: () => [],
};
const electron = {
  app,
  screen: { getDisplayMatching: () => ({workArea: JSON.parse(process.env.AREA)}) },
  BrowserWindow: FakeWindow,
  WebContentsView: FakeWebContentsView,
  Menu: { setApplicationMenu() {} },
  nativeTheme: { shouldUseDarkColors: true, on() {} },
  ipcMain: { on() {} },
  session: { defaultSession: { registerPreloadScript() {} } },
  webContents: { getAllWebContents: () => [] },
};

const watcher = new Emitter();
watcher.stdout = new (require('node:stream').PassThrough)();
watcher.kill = () => { watcher.stopped = true; };
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'child_process' || request === 'node:child_process') {
    return { ...originalLoad.apply(this, arguments), execFileSync: () => process.env.COMPOSITED, spawn: () => watcher };
  }
  if (request === 'electron' || request === 'electron/main') return electron;
  return originalLoad.apply(this, arguments);
};

require(wrapperPath);
const patched = require('electron');

// A contents created outside the patched constructors (popup/webview/inline view).
const popup = { userAgent: 'default', setUserAgent(ua) { this.userAgent = ua; } };
if (listeners['web-contents-created']) listeners['web-contents-created']({}, popup);

const win = new patched.BrowserWindow({
  titleBarStyle: 'default',
  show: false,
  width: 800,
  height: 600,
  backgroundColor: '#383838',
});
win.setBackgroundColor('#383838');

const fullView = new patched.WebContentsView({});
fullView.setBounds({ x: 0, y: 0, width: 800, height: 600 });
win.contentView.addChildView(fullView);
// Figma sets the theme background after adding; the wrapper keeps the view
// transparent but remembers the request for when it leaves the window.
fullView.setBackgroundColor('#383838');
fullView.webContents.emit('dom-ready');

// Figma's shell strip only touches the top corners of the window.
const shellView = new patched.WebContentsView({});
shellView.setBounds({ x: 0, y: 0, width: 800, height: 38 });
win.contentView.addChildView(shellView);
shellView.setBackgroundColor('#00000000');
shellView.webContents.emit('dom-ready');

const page = new FakeWebContentsView().webContents;
const fullscreen = [];
page.executeJavaScript = async code => {
  if (code.includes('figma-linux-fullscreen')) fullscreen.push(code.includes(', true)'));
};
page.getURL = () => 'file:///shell.html';
FakeWindow.fromWebContents = () => win;
win.isFocused = () => true;
let shows = 0;
win.isVisible = () => false;
win.isMinimized = () => false;
win.show = () => { shows++; win.emit('show'); };
const login = new FakeWebContentsView().webContents;
listeners['web-contents-created']({}, login);
login.getURL = () => 'https://www.figma.com/login-other';
login.emit('did-finish-load');
const beforeLogin = shows;
if (process.env.HIDDEN === '1') win.emit('hide');
login.getURL = () => 'https://www.figma.com/login?locale=en';
login.emit('did-finish-load');
login.emit('did-finish-load');
listeners['web-contents-created']({}, page);
page.emit('dom-ready');
watcher.stdout.write('_NET_WM_STATE(ATOM) = _NET_WM_STATE_FULLSCREEN\n');
setImmediate(() => {
  page.inserted.clear();
  page.emit('dom-ready');
  watcher.stdout.write('_NET_WM_STATE(ATOM) = _NET_WM_STATE_MAXIMIZED_VERT\n');
  win.emit('closed');
});
setTimeout(() => {
  const lastCss = (view) => Array.from(view.webContents.inserted.values()).pop() || null;
  console.log(JSON.stringify({
    fullscreen, stopped: watcher.stopped, shows, beforeLogin,
    reloaded: [...page.inserted.values()].join(""),
    fallback: app.userAgentFallback,
    popupUa: popup.userAgent,
    winUa: win.webContents.userAgent,
    background: win.background,
    transparent: win.options.transparent,
    roundedCorners: win.options.roundedCorners,
    hasShadow: win.options.hasShadow,
    radius: win.contentView.radius,
    insetBounds: win.contentView.getBounds(),
    shadowLoaded: typeof win.loadedUrl === 'string' && win.loadedUrl.startsWith('data:text/html'),
    frame: win.options.frame,
    fullCss: lastCss(fullView),
    shellCss: lastCss(shellView),
    fullBackground: fullView.backgroundColor,
    fullRequestedBackground: fullView.__figmaRequestedBackground,
  }));
  process.exit(0);
}, 80);
`;

function runFixture(ozone, width=1920, height=1080, composited='1', hidden='0') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'figma-wrapper-'));
  const fixture = path.join(dir, 'fixture.js');
  fs.writeFileSync(fixture, FIXTURE);
  try {
    const result = spawnSync(process.execPath, [fixture], {
      env: { ...process.env, WRAPPER: wrapperPath, OZONE: ozone, HIDDEN: hidden, AREA: JSON.stringify({x:0,y:0,width,height}), COMPOSITED: composited },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const line = result.stdout.trim().split('\n').pop();
    return JSON.parse(line);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('Windows User-Agent is applied to every web contents, including popups', () => {
  const out = runFixture('wayland');
  const winUa = /^Mozilla\/5\.0 \(Windows NT 10\.0; Win64; x64\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Chrome\/\S+ Safari\/537\.36$/;
  assert.match(out.fallback, winUa);
  assert.match(out.popupUa, winUa);
  assert.match(out.winUa, winUa);
});

function assertRoundedWindow(out) {
  assert.equal(out.transparent, true);
  assert.equal(out.frame, false);
  assert.equal(out.background, '#00000000');
  assert.equal(out.radius, 12);
  assert.equal(out.hasShadow, true);
  assert.deepEqual(out.insetBounds, { x: 0, y: 0, width: 800, height: 600 });
  assert.equal(out.shadowLoaded, false);
  // Full-window views round all four corners in the page via clip-path, with
  // a transparent view background so the shadow/desktop shows through.
  // html must be pinned to the viewport size first: Figma's shell/app pages
  // can leave html at height 0, and clip-path on a 0-height html hides the
  // whole page (transparent windowed window).
  assert.match(
    out.fullCss,
    /html\{width:100%!important;height:100%!important;overflow:hidden!important;background:linear-gradient\(transparent,transparent\)!important;clip-path:inset\(0 round 12px 12px 12px 12px\)!important\}/
  );
  assert.equal(out.fullBackground, '#00000000');
  assert.equal(out.fullRequestedBackground, '#383838');
  // A top strip only rounds its top corners; the seam below stays square.
  assert.match(out.shellCss, /clip-path:inset\(0 round 12px 12px 0px 0px\)!important/);
}

test('native Wayland uses the full surface for native resize', () => {
  assertRoundedWindow(runFixture('wayland'));
});

test('Composited X11 rounds views without a shadow gutter', () => {
  assertRoundedWindow(runFixture('x11'));
});

test('shell reload restores traffic lights', () => {
  assert.match(runFixture('wayland').reloaded, /__CLOSE_CAPTION_BUTTON__/);
});

test('half and quarter tiles are square, including Wayland with unknown origin', () => {
  for (const backend of ['x11', 'wayland']) {
    for (const [w, h] of [[1600,600], [800,1200], [1600,1200]]) {
      const out = runFixture(backend, w, h);
      assert.equal(out.radius, 0);
      assert.equal(out.fullCss, null);
    }
  }
});

test('uncomposited X11 uses opaque custom chrome', () => {
  const out = runFixture('x11', 1920, 1080, '0');
  assert.equal(out.frame, false);
  assert.equal(!!out.transparent, false);
  assert.equal(out.background, '#383838');
  assert.equal(out.shadowLoaded, false);
  assert.equal(out.fullCss, null);
});

test('only activate the first hidden sign-in once and respect an explicit hide', () => {
  const first = runFixture('wayland');
  assert.equal(first.beforeLogin, 0);
  assert.equal(first.shows, 1);
  assert.equal(runFixture('x11', 1920, 1080, '1', '1').shows, 0);
});

test('WM fullscreen survives a shell reload and clears on maximize', () => {
  const out = runFixture('x11');
  assert.deepEqual(out.fullscreen, [false, true, true, false]);
  assert.equal(out.stopped, true);
});
