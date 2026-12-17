const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { spawnSync } = require("node:child_process");
const { createAdapter } = require("../app/controls/windows");

const window = "a".repeat(64);
const control = {
  id: "b".repeat(64),
  role: "button",
  name: "Save '日本語' $(example)",
  x: -279.5,
  y: 50,
  width: 101,
  height: 37,
};
const target = { window, control };
const snapshot = { window, controls: [control] };

// No UI Automation calls. The test drives both sides of the helper handshake.
function bridge() {
  const child = new EventEmitter();
  child.exitCode = null;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.lines = [];
  child.stdin.on("data", (chunk) => child.lines.push(chunk.toString().trim()));
  child.kill = () => {
    child.killed = true;
  };
  child.close = (code = 0) => {
    child.exitCode = code;
    child.emit("close", code);
  };
  child.send = (value) => {
    const bytes = Buffer.from(JSON.stringify(value) + "\r\n");
    const split = Math.max(1, bytes.indexOf("日") + 1);
    child.stdout.write(bytes.subarray(0, split));
    child.stdout.write(bytes.subarray(split));
  };
  child.adapter = createAdapter((file, args, options) => {
    child.command = { file, args, options };
    return child;
  });
  return child;
}

test("Windows returns only visible control metadata and filters sensitive labels", async () => {
  const child = bridge();
  const result = child.adapter.snapshot();
  const { file, args, options } = child.command;
  assert.match(file, /\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i);
  assert.equal(options.windowsHide, true);
  assert.equal(options.shell, false);
  assert.ok(args.includes("-NoProfile"));
  assert.ok(args.includes("-NonInteractive"));
  assert.ok(!args.at(-1).includes("Add-Type -AssemblyName"));
  assert.match(options.env.PSModulePath, /WindowsPowerShell\\v1\.0\\Modules$/i);
  assert.equal(options.env.OPENAI_API_KEY, undefined);
  assert.equal(options.env.OPENSKY_CUSTOM_API_KEY, undefined);
  assert.ok(!args.join(" ").includes(control.name));
  assert.deepEqual(child.lines, [JSON.stringify({ self: process.pid })]);
  child.send({
    window,
    title: "Window title",
    controls: [
      { ...control, value: "private", help: "unneeded" },
      { ...control, role: "edit" },
      { ...control, name: "Password" },
      { ...control, name: "token: 123456" },
      { ...control, name: "person@example.com" },
      { ...control, name: "A".repeat(80) },
      { ...control, width: 0 },
      { ...control, x: "0" },
      { ...control, id: "" },
    ],
  });
  child.close();
  assert.deepEqual(await result, snapshot);
});

test("Windows can read active-window bounds without enumerating controls", async () => {
  const child = bridge();
  const result = child.adapter.bounds();
  assert.deepEqual(child.lines.map(JSON.parse), [
    { self: process.pid, bounds: true },
  ]);
  child.send({ window, x: 10, y: 20, width: 800, height: 600 });
  child.close();
  assert.deepEqual(await result, {
    window,
    bounds: { x: 10, y: 20, width: 800, height: 600 },
  });
});

test("Windows reads and rechecks taskbar controls only against the taskbar root", async () => {
  const child = bridge();
  const result = child.adapter.taskbar();
  assert.deepEqual(child.lines.map(JSON.parse), [
    { self: process.pid, taskbar: true },
  ]);
  child.send({
    ...snapshot,
    taskbar: true,
    controls: [{ ...control, taskbar: true }],
  });
  child.close();
  assert.deepEqual(await result, {
    window,
    controls: [{ ...control, taskbar: true }],
    taskbar: true,
  });

  const check = bridge();
  const matched = check.adapter.matches({
    window,
    control: { ...control, taskbar: true },
  });
  assert.deepEqual(check.lines.map(JSON.parse), [
    { self: process.pid, window, x: -229, y: 68, press: false, taskbar: true },
  ]);
  check.send({
    ...snapshot,
    taskbar: true,
    controls: [{ ...control, taskbar: true }],
  });
  check.close();
  assert.equal(await matched, true);

  const press = bridge();
  const invoked = press.adapter.press({
    window,
    control: { ...control, taskbar: true },
  });
  assert.deepEqual(press.lines.map(JSON.parse), [
    { self: process.pid, window, x: -229, y: 68, press: true, taskbar: true },
  ]);
  press.send({
    ...snapshot,
    taskbar: true,
    controls: [{ ...control, taskbar: true }],
  });
  await new Promise(setImmediate);
  assert.deepEqual(press.lines.slice(1), ["invoke"]);
  press.send(true);
  press.close();
  assert.equal(await invoked, true);
});

test("Windows compares the entire control before acknowledging a press", async () => {
  for (const method of ["matches", "press"]) {
    const child = bridge();
    const result = child.adapter[method]({
      ...target,
      check: async () => true,
    });
    assert.deepEqual(child.lines.map(JSON.parse), [
      {
        self: process.pid,
        window,
        x: -229,
        y: 68,
        press: method === "press",
      },
    ]);
    assert.ok(!child.command.args.join(" ").includes(control.name));
    child.send(snapshot);
    if (method === "press") {
      assert.equal(child.lines.length, 1);
      await new Promise(setImmediate);
      assert.deepEqual(child.lines.slice(1), ["invoke"]);
      child.send(true);
    } else assert.equal(child.lines.length, 1);
    child.close();
    assert.equal(await result, true);
  }
});

test("Windows rejects stale, missing and ambiguous hits before invoking", async () => {
  for (const response of [
    { ...snapshot, window: "f".repeat(64) },
    { window, controls: [] },
    { window, controls: [control, control] },
    ...[
      { id: "c".repeat(64) },
      { role: "link" },
      { name: "Save" },
      { x: 0 },
      { y: 0 },
      { width: 2 },
      { height: 2 },
    ].map((change) => ({ window, controls: [{ ...control, ...change }] })),
  ]) {
    const child = bridge();
    const result = child.adapter.press(target);
    child.send(response);
    child.close();
    assert.equal(await result, false);
    assert.equal(child.lines.length, 1);
  }
});

test("Windows never presses non-buttons or retries an uncertain invocation", async () => {
  for (const role of [
    "link",
    "tab",
    "menuitem",
    "radio",
    "switch",
    "checkbox",
    "edit",
  ]) {
    const child = bridge();
    assert.equal(
      await child.adapter.press({ window, control: { ...control, role } }),
      false,
    );
    assert.equal(child.command, undefined);
  }
  for (const [reply, code] of [
    [false, 0],
    ["true", 0],
    [true, 1],
    [undefined, 0],
  ]) {
    const child = bridge();
    const result = child.adapter.press(target);
    child.send(snapshot);
    if (reply !== undefined) child.send(reply);
    child.close(code);
    assert.equal(await result, false);
    assert.deepEqual(child.lines.slice(1), ["invoke"]);
  }
});

test("Windows suppresses malformed, oversized and duplicate snapshots", async () => {
  for (const payload of [
    "no JSON",
    "x".repeat(98_305),
    JSON.stringify({ window, controls: [control, control] }),
    JSON.stringify({ window, controls: Array(97).fill(null) }),
  ]) {
    const child = bridge();
    const result = child.adapter.snapshot();
    child.stdout.write(payload + "\n");
    child.close();
    assert.equal(await result, null);
  }
});

test("Windows kills a cancelled probe and ignores late data", async () => {
  const child = bridge();
  const controller = new AbortController();
  const result = child.adapter.press({ ...target, signal: controller.signal });
  controller.abort();
  child.send(snapshot);
  assert.equal(await result, false);
  assert.equal(child.killed, true);
  assert.equal(child.lines.length, 1);
  const fresh = bridge();
  assert.equal(
    await fresh.adapter.snapshot({ signal: controller.signal }),
    null,
  );
  assert.equal(fresh.command, undefined);
});

test("Windows bounds unresponsive helpers", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const child = bridge();
  const result = child.adapter.matches(target);
  t.mock.timers.tick(1999);
  assert.equal(child.killed, true);
  assert.equal(await result, false);
});

// Send a real newline-delimited request. Stop just before the first desktop
// call so the test exercises the compiler and both directions of the pipe
// even on a runner with no active foreground window.
test(
  "Windows compiles the fixed UIA script offline",
  { skip: process.platform !== "win32" },
  async () => {
    const child = bridge();
    const pending = child.adapter.snapshot();
    child.close(1);
    await pending;
    const { file, args, options } = child.command;
    const line = child.lines[0];
    const source = args.at(-1);
    const firstDesktopCall =
      "$view = [ActiveWindow]::new($request.self, $request.taskbar -eq $true)";
    assert.ok(source.includes(firstDesktopCall));
    const probe = source
      .replace(
        "$wpf =",
        "[Console]::Error.WriteLine('loading assemblies')\n$wpf =",
      )
      .replace(
        "Import-Module -Name",
        "[Console]::Error.WriteLine('loading utility module')\nImport-Module -Name",
      )
      .replace(
        "Add-Type -ReferencedAssemblies",
        "[Console]::Error.WriteLine('compiling')\nAdd-Type -ReferencedAssemblies",
      )
      .replace(
        "$line = [Console]::ReadLine()",
        "[Console]::Error.WriteLine('reading input')\n$line = [Console]::ReadLine()",
      )
      .replace(
        firstDesktopCall,
        `$writer.WriteLine([ActiveWindow].Name + ':' + $request.self)
exit 0`,
      );
    const result = spawnSync(file, [...args.slice(0, -1), probe], {
      ...options,
      stdio: "pipe",
      input: line + "\n",
      encoding: "utf8",
      timeout: 15_000,
    });
    assert.equal(
      result.status,
      0,
      [result.error?.code, result.stderr, result.stdout]
        .filter(Boolean)
        .join("\n"),
    );
    assert.equal(result.stdout.trim(), "ActiveWindow:" + process.pid);
  },
);

test("Windows checks for takeover after startup and before invocation", async () => {
  const child = bridge();
  let checks = 0;
  const result = child.adapter.press({
    ...target,
    async check() {
      checks++;
      throw Error("User moved the pointer");
    },
  });
  assert.equal(checks, 0);
  child.send(snapshot);
  assert.equal(await result, false);
  assert.equal(checks, 1);
  assert.equal(child.lines.length, 1);
});

test("Windows cannot proceed after cancellation during an async check", async () => {
  const child = bridge();
  const controller = new AbortController();
  const { promise, resolve } = Promise.withResolvers();
  const result = child.adapter.press({
    ...target,
    signal: controller.signal,
    check: () => promise,
  });
  child.send(snapshot);
  assert.equal(child.lines.length, 1);
  controller.abort();
  resolve(true);
  assert.equal(await result, false);
  assert.equal(child.lines.length, 1);
});
