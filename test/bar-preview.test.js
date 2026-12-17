const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

function loadBar(options = {}) {
  const elements = new Map();
  const sent = [];
  let emit;
  function element(id, extra = {}) {
    const classes = new Set();
    return {
      id,
      value: "",
      placeholder: "",
      textContent: "",
      hidden: false,
      children: [],
      style: {},
      offsetHeight: 0,
      scrollHeight: 0,
      clientHeight: 0,
      scrollTop: 0,
      querySelectorAll: () => [],
      classList: {
        toggle(name, on) {
          if (on) classes.add(name);
          else classes.delete(name);
        },
        contains: (name) => classes.has(name),
      },
      setAttribute() {},
      focus() {},
      ...extra,
    };
  }
  const prompt = element("prompt", { placeholder: "Ask Opensky…" });
  elements.set("prompt", prompt);
  for (const id of [
    "answer",
    "go",
    "stop",
    "state",
    "identity",
    "approval",
    "response",
    "taskChoice",
    "taskChoiceTitle",
    "taskChoiceRequest",
    "taskChoiceActions",
    "dismiss",
    "command",
    "settings",
    "back",
  ]) {
    elements.set(
      id,
      element(id, {
        hidden: [
          "identity",
          "approval",
          "response",
          "taskChoice",
          "stop",
          "settings",
        ].includes(id),
      }),
    );
  }
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element(id));
      return elements.get(id);
    },
    querySelector: () => element("main"),
    createElement: (tag) => element(tag, { muted: false }),
    onkeydown: null,
  };
  const stream = {
    getAudioTracks: () => [{ onended: null }],
    getTracks: () => [],
  };
  class AudioContext {
    constructor() {
      this.audioWorklet = { addModule: async () => {} };
      this.destination = {};
    }
    createMediaStreamSource() {
      return { connect: () => ({ connect: () => ({}) }) };
    }
    async resume() {}
    async close() {}
  }
  class AudioWorkletNode {
    constructor() {
      this.port = {};
    }
  }
  const sandbox = {
    document,
    getComputedStyle: () => ({
      marginTop: "0px",
      marginBottom: "0px",
      maxHeight: "1000px",
    }),
    ResizeObserver: class {
      observe() {}
    },
    navigator: {
      mediaDevices: {
        getUserMedia: options.getUserMedia || (async () => stream),
        getDisplayMedia: async () => stream,
      },
    },
    AudioContext,
    AudioWorkletNode,
    sky: {
      send: (name, data) => sent.push([name, data]),
      invoke:
        options.invoke ||
        (async (name) =>
          name === "voice" ? { rate: 24000, capture: false } : {}),
      on: (name, fn) => {
        if (name === "ui") emit = fn;
      },
    },
    prefs: { onboarded: true, wayland: false, provider: "chatgpt" },
    tr: (text) => text,
    displayModel() {},
    openSettings() {},
  };
  const source = fs.readFileSync(
    path.join(__dirname, "..", "app", "bar.js"),
    "utf8",
  );
  vm.runInNewContext(source, sandbox, { filename: "bar.js" });
  return {
    elements,
    sent,
    ui: (name, data) => emit(name, data),
    submit: () => elements.get("command").onsubmit({ preventDefault() {} }),
  };
}

test("a late Whisper refresh cannot reopen a dismissed message or overwrite a new turn", async () => {
  for (const dismiss of [false, true]) {
    const check = Promise.withResolvers();
    const { elements, ui } = loadBar({ invoke: () => check.promise });
    await ui("whisperUnavailable", "Offline");
    const pending = elements.get("whisperCheck").onclick();
    if (dismiss) elements.get("dismiss").onclick();
    else await ui("status", "New reply");
    check.resolve("Still offline");
    await pending;
    assert.equal(
      elements.get("answer").textContent,
      dismiss ? "" : "New reply",
    );
    assert(elements.get("whisperHelp").hidden);
  }
});

test("the approval notice survives voice updates and clears on dismissal or Stop", async () => {
  const { elements, ui, submit } = loadBar();
  const approval = elements.get("approval");
  const response = elements.get("response");
  elements.get("identity").hidden = false;
  await submit();
  await ui("status", "click…");
  assert.equal(response.hidden, false);
  await ui("review", true);
  await ui("status", "Listening…");
  await ui("busy", false);
  assert.equal(approval.hidden, false);
  assert.equal(response.hidden, true);
  assert.equal(elements.get("stop").hidden, false);
  await ui("review", false);
  assert.equal(approval.hidden, true);
  assert.equal(response.hidden, true);
  await ui("status", "Done");
  assert.equal(response.hidden, false);
  await ui("review", true);
  await ui("reset");
  assert.equal(approval.hidden, true);
});

test("the task choice appears in the response area and clears after selection", async () => {
  const { elements, ui } = loadBar();
  await ui("taskChoice", { request: "open calculator" });
  assert.equal(elements.get("taskChoice").hidden, false);
  assert.equal(
    elements.get("taskChoiceRequest").textContent,
    "open calculator",
  );
  assert.equal(elements.get("response").hidden, false);
  await ui("taskChoiceResolved");
  assert.equal(elements.get("taskChoice").hidden, true);
  assert.equal(elements.get("response").hidden, true);
});

test("spoken preview stays out of the input draft and submitting it ends voice", async () => {
  const { elements, sent, ui, submit } = loadBar();
  const input = elements.get("prompt");
  const go = elements.get("go");
  await submit();
  assert.equal(go.title, "End voice");
  await ui("partial", "open discord");
  assert.equal(input.value, "");
  assert.equal(input.placeholder, "open discord");
  assert.equal(go.title, "End voice");
  assert(!go.classList.contains("text"));
  await ui("partial", "open discord please");
  assert.equal(input.value, "");
  assert.equal(input.placeholder, "open discord please");
  await submit();
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], "stop");
});

test("a typed draft survives partial and final previews and submits as typed", async () => {
  const { elements, sent, ui, submit } = loadBar();
  const input = elements.get("prompt");
  await submit();
  input.value = "my draft";
  input.oninput?.();
  await ui("partial", "click save");
  await ui("partial", "click save now");
  assert.equal(input.value, "my draft");
  assert(elements.get("go").classList.contains("text"));
  await submit();
  assert.deepEqual(sent, [["command", "my draft"]]);
  assert.equal(input.placeholder, "Ask Opensky…");
});

test("a second press while voice connects opens no extra microphone", async () => {
  let resolveVoice;
  const connecting = new Promise((resolve) => (resolveVoice = resolve));
  let opened = 0;
  let stopped = 0;
  const { sent, ui, submit } = loadBar({
    invoke: (name) => (name === "voice" ? connecting : Promise.resolve({})),
    getUserMedia: async () => {
      opened++;
      const track = { stop: () => stopped++ };
      return { getAudioTracks: () => [track], getTracks: () => [track] };
    },
  });
  const first = submit();
  const second = submit();
  resolveVoice({ rate: 24000, capture: false });
  await Promise.all([first, second]);
  assert.equal(opened, 1);
  assert.deepEqual(sent, []);
  await ui("reset");
  assert.equal(stopped, 1);
});
