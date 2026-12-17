const test = require("node:test");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const { Visibility, watchActiveWindow } = require("../app/visibility");

function fakeWindow() {
  let destroyed = false;
  let visible = true;
  let focused = false;
  let bounds = { x: 0, y: 0, width: 480, height: 94 };
  const assertAlive = () => {
    if (destroyed) throw new TypeError("Object has been destroyed");
  };
  return {
    isDestroyed: () => destroyed,
    isVisible: () => {
      assertAlive();
      return visible;
    },
    isFocused: () => {
      assertAlive();
      return focused;
    },
    getBounds: () => {
      assertAlive();
      return bounds;
    },
    setBounds: (value) => {
      assertAlive();
      bounds = value;
    },
    hide: () => {
      assertAlive();
      visible = false;
    },
    showInactive: () => {
      assertAlive();
      visible = true;
    },
    setFocused: (value) => {
      focused = value;
    },
    destroy: () => {
      destroyed = true;
    },
  };
}

test("the visible control bar moves out of the way of a pointer target", () => {
  const win = fakeWindow();
  const visibility = new Visibility(win, () => ({
    x: 0,
    y: 0,
    width: 1200,
    height: 800,
  }));
  assert(visibility.avoid({ x: 20, y: 20 }));
  assert(win.isVisible());
  const bounds = win.getBounds();
  assert(bounds.x > 0);
  assert(bounds.y >= 0);
  assert(
    20 < bounds.x ||
      20 >= bounds.x + bounds.width ||
      20 < bounds.y ||
      20 >= bounds.y + bounds.height,
  );
});

test("Windows first paint after voice startup keeps the target focused", () => {
  const win = fakeWindow();
  const visibility = new Visibility(win);
  win.hide();
  visibility.showOnReady(assert.fail, true, "win32");
  assert.ok(win.isVisible());
  assert.ok(!win.isFocused());
  assert.ok(visibility.park());
  visibility.restore();
  win.setFocused(true);
  assert.equal(visibility.park(), false);
});

test("first paint never reveals a Windows bar already parked for capture", () => {
  const win = fakeWindow();
  const visibility = new Visibility(win);
  assert.ok(visibility.park());
  visibility.showOnReady(assert.fail, true, "win32");
  assert.ok(!win.isVisible());
  visibility.restore();
  assert.ok(win.isVisible());
});

test("ordinary Windows launches and other platforms still activate the bar", () => {
  for (const [platform, listening] of [
    ["win32", false],
    ["darwin", true],
    ["linux", true],
  ]) {
    const win = fakeWindow();
    const visibility = new Visibility(win);
    visibility.showOnReady(() => win.setFocused(true), listening, platform);
    assert.ok(win.isFocused());
  }
});

test("review reveals only a parked bar and preserves focus takeover", () => {
  const win = fakeWindow();
  const visibility = new Visibility(win);
  win.hide();
  visibility.review(true);
  assert.equal(win.isVisible(), false);
  win.showInactive();
  visibility.review(false);
  assert.equal(win.isVisible(), true);
  assert(visibility.park());
  visibility.review(true);
  assert(win.isVisible());
  assert(!win.isFocused());
  visibility.review(false);
  assert(!win.isVisible());
  visibility.review(true);
  win.setFocused(true);
  visibility.review(false);
  assert(win.isVisible());
  assert(win.isFocused());
  win.destroy();
  assert.doesNotThrow(() => visibility.review(false));
});

test("Visibility.park ignores a destroyed window instead of throwing", () => {
  const win = fakeWindow();
  const visibility = new Visibility(win);
  assert.equal(visibility.park(), true);
  visibility.restore();
  win.destroy();
  assert.equal(visibility.park(), false);
  assert.doesNotThrow(() => visibility.restore());
});

test("watchActiveWindow polls unfocused live windows and stops safely on destroy or stop()", async () => {
  const win = fakeWindow();
  let reads = 0;
  const stop = watchActiveWindow(
    win,
    () => {
      reads++;
    },
    10,
  );
  await delay(35);
  assert.ok(reads >= 1);

  win.setFocused(true);
  const whileFocused = reads;
  await delay(30);
  assert.equal(reads, whileFocused);

  win.setFocused(false);
  win.destroy();
  await delay(30);
  assert.equal(reads, whileFocused);
  stop();
});

test("watchActiveWindow cleanup stops polling immediately", async () => {
  const win = fakeWindow();
  let reads = 0;
  const stop = watchActiveWindow(
    win,
    () => {
      reads++;
    },
    10,
  );
  stop();
  await delay(30);
  assert.equal(reads, 0);
});
