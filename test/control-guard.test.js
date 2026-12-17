const test = require("node:test");
const assert = require("node:assert/strict");
const { validate } = require("../app/commands");
const {
  Guard,
  needsReview,
  closesWindow,
  unsavedConfirmation,
} = require("../app/controls/guard");
const { controlMap, hints, hit, cleanName } = require("../app/controls/map");
const { Access } = require("../app/controls/platform");
const { saveConfig, reviewModes } = require("../app/providers");
const bounds = { x: 0, y: 0, width: 1200, height: 800 };
const click = { action: "click", x: 500, y: 500 };
const button = {
  id: "local-only-id",
  role: "button",
  name: "Search",
  x: 550,
  y: 380,
  width: 100,
  height: 40,
};
const view = (...controls) => ({ window: "private-window", controls });
const noop = async () => {};
function setup({
  snapshot = () => view(button),
  taskbarSnapshot,
  screen = [],
  allow = true,
  press = () => true,
  matches = () => true,
  reviewMode,
  windowBounds,
  patchMatches = (a, b) => a === b,
} = {}) {
  const events = [];
  const guard = new Guard({
    bounds: () => bounds,
    access: new Access(
      {
        snapshot,
        taskbar: taskbarSnapshot,
        press: (arg) => {
          events.push("press");
          return press(arg);
        },
        matches: (arg) => {
          events.push("matches");
          return matches(arg);
        },
      },
      120,
    ),
    read: async () => screen.shift() ?? "before",
    patchMatches,
    windowBounds,
    approve: async (proposal) => {
      events.push("ask");
      return typeof allow === "function" ? allow(proposal) : allow;
    },
    showLabel: (s) => events.push(s),
    delay: noop,
    reviewMode,
  });
  return { guard, events };
}

test("only named, in-bounds controls are eligible and native identities stay private", () => {
  const list = controlMap(
    view(
      button,
      { ...button, role: "input" },
      { ...button, x: -2 },
      { ...button, height: Infinity },
      { ...button, name: "hello@example.net" },
    ),
    bounds,
  );
  assert.equal(list.length, 1);
  assert.equal(hit(list, 500, 500).target.control, button);
  assert.equal(hit([...list, ...list], 500, 500), null);
  assert.match(hints(list), /\["button","Search",500,500,"window"\]/);
  assert.doesNotMatch(hints(list), /private-window|local-only-id|example/);
  for (const s of [
    "user@test.org",
    "secret",
    "sk-private",
    "Bearer abc",
    "otp code",
    "a\nDelete",
    "123 456 789",
    "https://example.org",
    "\u202Etxt",
    "x".repeat(97),
  ])
    assert.equal(cleanName(s), "");
  assert.equal(cleanName("  검색  "), "검색");
});
test("close actions are identified and unsaved-change choices are detected", () => {
  assert(closesWindow({ action: "press", text: "primary+w" }));
  assert(closesWindow({ action: "press", text: "alt+f4" }));
  assert(closesWindow({ action: "click" }, { name: "Close tab" }));
  assert.equal(closesWindow({ action: "press", text: "enter" }), false);
  assert(
    unsavedConfirmation([
      { role: "button", name: "Save" },
      { role: "button", name: "Don't Save" },
      { role: "button", name: "Cancel" },
    ]),
  );
  assert.equal(unsavedConfirmation([{ role: "button", name: "Close" }]), false);
});
test("sharing is explicit, and changing a custom destination revokes it", () => {
  const prefs = {
    provider: "custom",
    model: "vision",
    baseUrl: "https://one.example/v1",
    key: "",
    preferences: "",
  };
  const initial = saveConfig({}, prefs, {}, {});
  assert.equal(initial.shareControls, false);
  const consent = saveConfig(
    initial,
    { ...prefs, shareControls: true },
    {},
    {},
  );
  assert.equal(consent.shareControls, true);
  assert.equal(
    saveConfig(
      consent,
      { ...prefs, baseUrl: "https://two.example/v1", shareControls: true },
      {},
      {},
    ).shareControls,
    false,
  );
  assert.equal(
    saveConfig(
      consent,
      { ...prefs, provider: "chatgpt", model: "vision" },
      {},
      {},
    ).shareControls,
    false,
  );
});
test("local detection starts with no wait for the helper, labels are optional", async () => {
  let release;
  const { guard } = setup({
    snapshot: () => new Promise((resolve) => (release = resolve)),
  });
  assert.equal(await guard.observe("before"), "");
  release(view(button));
  const hint = guard.observe("before", true);
  release(view(button));
  assert.match(await hint, /Search/);
  const stale = guard.observe("before", true);
  guard.reset();
  release(view(button));
  assert.equal(await stale, "");
});
test("taskbar buttons use their exact accessible identity for approved activation", async () => {
  const taskbarSnapshot = () => ({
    ...view(button),
    taskbar: true,
  });
  const { guard, events } = setup({
    snapshot: () => view(),
    taskbarSnapshot,
  });
  await guard.observe("before");
  const target = await guard.before(click, noop);
  assert.deepEqual(target, { pressed: true });
  assert.deepEqual(events, ["ask", "press"]);

  const shared = setup({
    snapshot: () => view(),
    taskbarSnapshot,
  });
  const taskbarHints = await shared.guard.observe("before", true);
  assert.match(taskbarHints, /\["button","Search",500,500,"taskbar"\]/);
});
test("hover descriptions do not invalidate a still-matching accessible target", async () => {
  const { guard } = setup({
    snapshot: () => view(button),
    screen: ["before", "hover description"],
  });
  await guard.observe("before");
  const target = await guard.before({ ...click, x: 520 }, noop);
  assert.ok(target.target);
  await guard.recheck(target, { ...click, x: 520 });
  assert.equal(guard.observation.frame, "hover description");
});
test("exact local pointing rechecks identity and never presses a button", async () => {
  const { guard, events } = setup();
  assert.equal(await guard.point("Point to the search button."), true);
  assert.deepEqual(events, [
    "matches",
    { action: "label", x: 500, y: 500, text: "search button" },
  ]);
  for (const args of [
    { snapshot: () => view(button, button) },
    { matches: () => false },
    { snapshot: () => null },
  ]) {
    const { guard, events } = setup(args);
    assert.equal(await guard.point("Highlight search"), false);
    assert(!events.includes("press"));
  }
});
test("Chinese pointing marks a unique button locally and checks its identity", async () => {
  for (const [language, input, name, label] of [
    ["auto", "指出静音按钮", "静音", "静音按钮"],
    ["zh", "請指出靜音按鈕。", "靜音", "靜音按鈕"],
    ["zh-Hans", "指出搜尋按鈕", "搜尋", "搜尋按鈕"],
    ["zh-Hant", "请指出 Search 按钮！", "Search", "Search按钮"],
  ]) {
    const { guard, events } = setup({
      snapshot: () => view({ ...button, name }),
    });
    assert.equal(await guard.point(input, language), true);
    assert.deepEqual(events, [
      "matches",
      { action: "label", x: 500, y: 500, text: label },
    ]);
  }
});
test("Chinese pointing leaves ambiguous, stale and compound requests alone", async () => {
  const mute = { ...button, name: "静音" };
  for (const args of [
    { snapshot: () => view(mute, { ...mute, id: "other" }) },
    { snapshot: () => view(mute, { ...button, name: "静音按钮" }) },
    { snapshot: () => view({ ...mute, role: "link" }) },
    { snapshot: () => view({ ...mute, name: "取消静音" }) },
    { snapshot: () => view(mute), matches: () => false },
  ]) {
    const { guard, events } = setup(args);
    assert.equal(await guard.point("指出静音按钮"), false);
    assert(events.every((event) => event === "matches"));
  }
  let reads = 0;
  const { guard } = setup({
    snapshot: () => {
      reads++;
      return view(mute);
    },
  });
  for (const input of [
    "指出按钮",
    "指出静音按钮，然后点击",
    "指出静音按钮再指出取消按钮",
    "指出靜音然後點擊退出按鈕",
    "指出" + "名".repeat(95) + "按钮",
    "点击静音按钮",
  ])
    assert.equal(await guard.point(input), false);
  assert.equal(await guard.point("指出静音按钮", "fr"), false);
  assert.equal(reads, 0);
});
test("centered navigation buttons require approval before native activation", async () => {
  const { guard, events } = setup({ screen: ["before", "after"] });
  await guard.observe("before");
  assert.deepEqual(await guard.before(click, noop), { pressed: true });
  assert.deepEqual(events, ["ask", "press"]);
  assert.match(await guard.after(click, false), /screen changed/);
  assert.equal(guard.takeFrame(), "after");
  assert.equal(guard.takeFrame(), null);
  for (const step of [
    click,
    { ...click, x: 509 },
    { ...click, action: "double_click" },
  ]) {
    const { guard, events } = setup({ allow: false });
    await guard.observe("before");
    await assert.rejects(guard.before(step, noop), /cancelled/);
    assert.deepEqual(events, ["ask"]);
  }
});
test("an approval applies once to the original target and cannot come from model text", async () => {
  const { guard, events } = setup({
    snapshot: () => view({ ...button, name: "Send" }),
    allow: false,
  });
  await guard.observe("before");
  await assert.rejects(
    guard.before({ ...click, confirmed: true, text: "approved" }, noop),
    /cancelled/,
  );
  assert.deepEqual(events, ["ask"]);
  for (const name of ["Send", "Buy now", "Delete", "Confirm", "Post", "전송"])
    assert(needsReview(click, { ...button, name, x: 500, y: 500 }));
  for (const step of [
    { action: "press", text: "enter" },
    { action: "press", text: "primary+shift+enter" },
    { action: "type", text: "text" },
    { action: "copy_region" },
    { action: "record" },
    click,
  ])
    assert(needsReview(step));
  assert(!needsReview({ action: "scroll", dy: 100 }));
});
test("action approval level is saved and defaults to every action", () => {
  const prefs = { provider: "chatgpt", model: "vision", preferences: "" };
  assert.equal(saveConfig({}, prefs, {}, {}).reviewMode, "all");
  for (const mode of reviewModes)
    assert.equal(
      saveConfig({}, { ...prefs, reviewMode: mode }, {}, {}).reviewMode,
      mode,
    );
  const clicks = saveConfig({}, { ...prefs, reviewMode: "clicks" }, {}, {});
  for (const value of [undefined, "bogus", 1, null])
    assert.equal(
      saveConfig(clicks, { ...prefs, reviewMode: value }, {}, {}).reviewMode,
      "clicks",
    );
});
test("a new connection or custom API root resets action approval", () => {
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(text),
    decryptString: (secret) => secret.toString(),
  };
  const chatgpt = {
    provider: "chatgpt",
    model: "mock",
    preferences: "",
    reviewMode: "never",
  };
  let saved = saveConfig({}, chatgpt, storage, {});
  assert.equal(saved.reviewMode, "never");
  assert.equal(
    saveConfig(saved, { ...chatgpt, slow: true }, storage, {}).reviewMode,
    "never",
  );
  const custom = {
    provider: "custom",
    baseUrl: "https://gateway.example.com/v1/",
    key: "key",
    model: "vision/model",
    preferences: "",
    reviewMode: "never",
  };
  saved = saveConfig(saved, custom, storage, {});
  assert.equal(saved.reviewMode, "all");
  saved = saveConfig(saved, { ...custom, reviewMode: "never" }, storage, {});
  assert.equal(saved.reviewMode, "never");
  assert.equal(
    saveConfig(saved, { ...custom, slow: true }, storage, {}).reviewMode,
    "never",
  );
  saved = saveConfig(
    saved,
    { ...custom, baseUrl: "https://gateway.example.com/team/v1/" },
    storage,
    {},
  );
  assert.equal(saved.reviewMode, "all");
  saved = saveConfig(saved, { ...chatgpt, reviewMode: "never" }, storage, {});
  assert.equal(saved.reviewMode, "all");
  saved = saveConfig(saved, { ...chatgpt, reviewMode: "never" }, storage, {});
  assert.equal(saved.reviewMode, "never");
  saved = saveConfig(saved, custom, storage, {});
  assert.equal(saved.reviewMode, "all");
});
test("action approval levels ask for the selected subset of actions", async () => {
  const others = [
    { action: "press", text: "enter" },
    { action: "type", text: "text" },
    { action: "copy_region" },
    { action: "record" },
  ];
  for (const [mode, askClicks, askOthers] of [
    ["all", true, true],
    ["clicks", true, false],
    ["never", false, false],
  ]) {
    const first = setup({ reviewMode: () => mode });
    await first.guard.observe("before");
    await first.guard.before(click, noop);
    assert.equal(first.events.includes("ask"), askClicks, mode);
    for (const step of others) {
      const { guard, events } = setup({ reviewMode: () => mode });
      await guard.observe("before");
      await guard.before(step, noop);
      assert.equal(events.includes("ask"), askOthers, mode);
    }
  }
  for (const reviewMode of [undefined, () => "bogus"]) {
    const { guard, events } = setup({ reviewMode });
    await guard.observe("before");
    await guard.before(click, noop);
    assert(events.includes("ask"));
  }
});
test("reducing model prompts never waives sensitive workflow approvals", async () => {
  for (const step of [
    click,
    { action: "press", text: "enter" },
    { action: "type", text: "test" },
    { action: "record", seconds: 1 },
    { action: "copy_region" },
  ]) {
    const { guard, events } = setup({
      reviewMode: () => "never",
      allow: false,
    });
    await guard.observe("before");
    await assert.rejects(
      guard.before(step, noop, { requireReview: true }),
      /cancelled/,
    );
    assert(events.includes("ask"));
    assert(!events.includes("press"));
  }
});

test("if an approved target changes, or a native press fails, never retry with the pointer", async () => {
  for (const options of [
    { screen: ["changed"] },
    { press: () => false },
    {
      press: () => {
        throw Error("unavailable");
      },
    },
  ]) {
    const { guard, events } = setup({
      ...options,
      snapshot: () => view({ ...button, name: "Delete" }),
    });
    await guard.observe("before");
    await assert.rejects(guard.before(click, noop), /Paused/);
    assert.deepEqual(events, options.screen ? ["ask"] : ["ask", "press"]);
  }
});
test("a fresh patch is checked at the raw click even if the app lacks controls", async () => {
  const { guard, events } = setup({
    snapshot: () => null,
    screen: ["before", "moved"],
  });
  await guard.observe("before");
  const result = await guard.before(click, noop);
  await assert.rejects(guard.recheck(result, click), /changed/);
  assert.deepEqual(events, ["ask"]);
});
test("no progress stops a dependent batch and blocks even a slightly shifted repeat of a native press", async () => {
  const { guard, events } = setup();
  await guard.observe("before");
  await guard.before(click, noop);
  assert.match(
    await guard.after(click, true),
    /Remaining actions were skipped/,
  );
  assert(guard.unverified);
  await assert.rejects(
    guard.before({ action: "press", text: "enter" }, noop),
    /Waiting/,
  );
  await guard.observe("before");
  await assert.rejects(
    guard.before({ ...click, x: 501 }, noop),
    /no visible effect/,
  );
  assert.deepEqual(events, ["ask", "press"]);
  guard.reset();
  assert.equal(guard.unverified, false);
});
test("closing actions pause before continuing when a save-discard prompt appears", async () => {
  let snapshots = 0;
  const { guard, events } = setup({
    snapshot: () =>
      view({
        ...button,
        name: ++snapshots === 1 ? "Search" : "Don't Save",
      }),
    screen: ["before", "after"],
  });
  const close = { action: "press", text: "primary+w" };
  await guard.observe("before");
  await guard.before(close, noop);
  await assert.rejects(guard.after(close, true), /Possible unsaved changes/);
  assert.equal(snapshots, 2);
  assert.deepEqual(events, ["ask"]);
});
test("an unverified coordinate click cannot cross a rounding boundary to retry", async () => {
  const { guard, events } = setup({ snapshot: () => view() });
  const first = { ...click, x: 502, y: 502 };
  await guard.observe("before");
  await guard.before(first, noop);
  await guard.after(first, false);
  await guard.observe("before");
  for (const point of [
    { x: 503, y: 502 },
    { x: 502, y: 503 },
    { x: 498, y: 498 },
  ]) {
    await assert.rejects(
      guard.before({ ...click, ...point }, noop),
      /no visible effect/,
    );
  }
  assert.deepEqual(events, ["ask"]);
  await guard.before({ ...first, x: 507 }, noop);
  assert.deepEqual(events, ["ask", "ask"]);
});
test("coordinate retry protection respects the gesture and ends with the command", async () => {
  const { guard, events } = setup({ snapshot: () => view() });
  await guard.observe("before");
  await guard.before(click, noop);
  await guard.after(click, false);
  await guard.observe("before");
  await guard.before({ ...click, action: "right_click" }, noop);
  guard.reset();
  await guard.observe("before");
  await guard.before(click, noop);
  assert.deepEqual(events, ["ask", "ask", "ask"]);
});
test("a late screen update is sampled once without sending more input", async () => {
  const { guard, events } = setup({
    screen: ["before", "before", "after", "after", "next"],
  });
  await guard.observe("before");
  await guard.before(click, noop);
  assert.match(await guard.after(click, false), /screen changed/);
  await guard.before(click, noop);
  assert.match(await guard.after(click, false), /screen changed/);
  assert.deepEqual(events, ["ask", "press", "ask", "press"]);
});
test("unrelated motion cannot confirm a click or unlock dependent input", async () => {
  const { guard } = setup({ screen: ["before", "clock1", "clock2"] });
  await guard.observe("before");
  await guard.before(click, noop);
  const samples = [];
  guard.patchMatches = (baseline, current, step) => {
    assert.equal(baseline, "before");
    assert.equal(step, click);
    samples.push(current);
    return true;
  };
  assert.match(
    await guard.after(click, true),
    /near the click.*Remaining actions were skipped/,
  );
  assert.deepEqual(samples, ["clock1", "clock2"]);
  assert.equal(guard.takeFrame(), "clock2");
  assert.equal(guard.unverifiedClick, true);
  await assert.rejects(
    guard.before({ action: "press", text: "enter" }, noop),
    /Waiting/,
  );
  guard.reset();
  assert.equal(guard.unverifiedClick, false);
});
test("delayed local feedback counts and unrelated actions keep whole-frame checks", async () => {
  const { guard } = setup({ screen: ["clock", "local", "scrolled"] });
  test("keyboard checks use the active window region and ignore unrelated desktop changes", async () => {
    let compared;
    const { guard } = setup({
      screen: ["taskbar-clock-changed"],
      windowBounds: async () => ({
        window: "private-window",
        bounds: { x: 120, y: 80, width: 900, height: 600 },
      }),
      patchMatches: (before, current, step, region) => {
        compared = { before, current, step, region };
        return true;
      },
    });
    await guard.observe("before");
    await guard.before({ action: "type", text: "hello" }, noop);
    assert.deepEqual(compared, {
      before: "before",
      current: "taskbar-clock-changed",
      step: { action: "type", text: "hello" },
      region: { x: 100, y: 100, width: 750, height: 750 },
    });
  });
  test("keyboard actions still pause if the active window changes", async () => {
    const { guard } = setup({
      windowBounds: async () => ({
        window: "different-window",
        bounds: { x: 120, y: 80, width: 900, height: 600 },
      }),
    });
    await guard.observe("before");
    await assert.rejects(
      guard.before({ action: "type", text: "hello" }, noop),
      /target changed/,
    );
  });
  guard.patchMatches = (baseline, current, step) => {
    assert.equal(step, click);
    return current === "clock";
  };
  await guard.observe("before");
  assert.match(await guard.after(click, false), /screen changed/);
  assert.equal(guard.takeFrame(), "local");
  assert.equal(guard.unverified, false);
  assert.match(
    await guard.after({ action: "scroll", dy: 3 }, false),
    /screen changed/,
  );
  assert.equal(guard.takeFrame(), "scrolled");
});
test("cancellation discards pending approval and verification", async () => {
  const { guard, events } = setup({
    snapshot: () => view({ ...button, name: "Pay" }),
    allow: () => {
      guard.reset();
      return true;
    },
  });
  await guard.observe("before");
  await assert.rejects(guard.before(click, noop), { name: "AbortError" });
  assert.deepEqual(events, ["ask"]);
  await guard.observe("before");
  guard.read = () => {
    guard.reset();
    return "after";
  };
  await assert.rejects(guard.after(click, false), { name: "AbortError" });
  assert.equal(guard.takeFrame(), null);
});
test("timeouts cancel a slow native request and discard its late result", async () => {
  const access = new Access(
    {
      snapshot: ({ signal }) =>
        new Promise((resolve) =>
          signal.addEventListener("abort", () => resolve(view(button))),
        ),
    },
    10,
  );
  assert.equal(await access.run("snapshot"), null);
});

test("open aliases resolve to listed programs and still run without review", () => {
  for (const text of ["Safari", "Google Chrome", "Finder", "System Settings"]) {
    const [step] = validate([{ action: "open", text }]);
    assert.equal(needsReview(step), false, text);
  }
});
