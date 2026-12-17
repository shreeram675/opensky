const WebSocket = require("ws");
const { isDeepStrictEqual } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const { validate, local } = require("./commands");
const { matchLabel, readWords } = require("./pointing");
const { google, router } = require("./gemini-wire");
const { liveModels } = require("./providers");

const jpeg = "data:image/jpeg;base64,";
const frameInterval = 1000;
const wakeWord = /^(?:hey[, ]+)?(?:opensky|open sky)[,:\s-]*/i;
function directive(text) {
  const spoken = text
    .trim()
    .replace(/[.!?]+$/, "")
    .trim();
  const addressed = wakeWord.test(spoken);
  const request = spoken.replace(wakeWord, "").trim();
  if (
    /^(?:stop|cancel|quit)(?:\s+(?:the\s+)?(?:current\s+)?(?:task|request|execution))?$/i.test(
      request,
    )
  )
    return { type: "stop" };
  const queued =
    /^(?:after (?:this|the current)(?: task)?|when (?:you're|you are) done|once (?:you're|you are) done)[,:\s]+(.+)$/i.exec(
      request,
    );
  if (queued) return { type: "queue", task: queued[1].trim() };
  if (addressed && request) return { type: "choice", task: request };
}
function choiceAnswer(text) {
  const value = text
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .trim();
  if (/\b(?:queue|after current|after this task)\b/.test(value)) return "queue";
  if (/\b(?:ignore|discard|keep current|continue current)\b/.test(value))
    return "ignore";
  if (
    /\b(?:switch|run it now|do it now|stop current and|start the new task)\b/.test(
      value,
    )
  )
    return "switch";
}

// Before the socket opens, a transport error says nothing about the API key.
// Match only known codes. The error text can contain a credential or URL.
function openingFailure(code) {
  switch (code) {
    case "ECONNREFUSED":
      return "The Gemini Live connection was refused. Check your network or proxy settings.";
    case "ENETUNREACH":
    case "EHOSTUNREACH":
    case "ENETDOWN":
      return "Could not reach Gemini Live. Check your network or proxy settings.";
    case "CERT_NOT_YET_VALID":
    case "CERT_HAS_EXPIRED":
    case "CERT_REVOKED":
    case "CERT_UNTRUSTED":
    case "CERT_REJECTED":
    case "CERT_SIGNATURE_FAILURE":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_GET_ISSUER_CERT":
    case "UNABLE_TO_GET_ISSUER_CERT_LOCALLY":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "ERR_TLS_CERT_ALTNAME_INVALID":
      return "Could not verify the Gemini Live server certificate. Check your device clock or contact your network administrator.";
    default:
      return "Gemini Live connection failed. Try again.";
  }
}

// One capture at a time. Skip unchanged background frames.
// A tool result must never be paired with a frame taken before the action.
class ScreenStream {
  constructor(frame, send, error) {
    this.frame = frame;
    this.send = send;
    this.error = error;
    this.lastSent = -Infinity;
    this.controller = new AbortController();
  }
  close() {
    clearTimeout(this.timer);
    this.controller.abort();
    this.previous = null;
  }
  async update(inline = false) {
    const { signal } = this.controller;
    while (this.reading) await this.reading;
    if (signal.aborted) return;
    clearTimeout(this.timer);
    this.reading = this.capture(signal, inline);
    try {
      return await this.reading;
    } finally {
      this.reading = null;
      if (!signal.aborted && this.continuous)
        this.timer = setTimeout(
          () => this.update().catch(this.error),
          frameInterval,
        );
    }
  }
  async capture(signal, inline) {
    let frame = await this.frame(this.continuous);
    // Gemini's ordered content and tool responses accept an inline image.
    // This keeps a new observation tied to the exact request that needs it.
    if (inline && !signal.aborted) {
      if (!frame?.startsWith(jpeg))
        throw Error("Missing Gemini Live screen frame.");
      this.previous = frame;
      return frame.slice(jpeg.length);
    }
    if (signal.aborted || !frame || this.previous === frame) return;
    const wait = this.lastSent + frameInterval - performance.now();
    if (wait > 0) {
      // A just-completed action may still have the same view. In that case
      // we already returned above, without holding up the tool response.
      await delay(Math.ceil(wait), null, { signal }).catch(() => {});
      if (signal.aborted) return;
      frame = await this.frame(this.continuous);
    }
    if (signal.aborted || !frame || this.previous === frame) return;
    if (!frame.startsWith(jpeg))
      throw Error("Gemini Live needs a JPEG screen frame.");
    this.send(frame.slice(jpeg.length));
    this.lastSent = performance.now();
    this.previous = frame;
  }
}

class Gemini {
  constructor(key, callbacks, Socket = WebSocket) {
    Object.assign(this, callbacks);
    this.Socket = Socket;
    this.direct = this.provider === "gemini";
    if (!liveModels[this.provider]?.includes(this.model))
      throw Error("Choose a Gemini Live model in Settings.");
    if (
      !key ||
      (!this.direct && !key.startsWith("sk-or-")) ||
      (this.direct && key.startsWith("sk-"))
    )
      throw Error(
        this.direct
          ? "Add a Google Gemini API key in Settings."
          : "Add an OpenRouter API key in Settings.",
      );
    this.wire = (this.direct ? google : router)(
      key,
      this.model,
      this.preferences,
    );
    this.rate = this.wire.rate;
    this.seen = new Set();
    this.queuedTasks = [];
  }
  async voiceReady() {
    await this.connect();
  }
  connect() {
    if (this.closed) return Promise.resolve();
    return (this.connection ??= this.open());
  }
  open(retry = true) {
    return new Promise((resolve, reject) => {
      const { url, headers } = this.wire;
      const ws = (this.ws = new this.Socket(url, {
        headers,
        perMessageDeflate: false,
        handshakeTimeout: 10000,
      }));
      const current = () => !this.closed && ws === this.ws;
      const fail = (message) => {
        if (!current()) return;
        if (this.ready) this.fail(message);
        else {
          reject(Error(message));
          this.disconnect();
        }
      };
      const setup = () => this.send(this.wire.setup(this.handle));
      this.finishConnect = resolve;
      this.timeout = setTimeout(
        () => fail("Gemini Live connection timed out."),
        15000,
      );
      const retryHandshake = () => {
        // No session was established, so no input or action is replayed.
        this.finishConnect = null;
        this.disconnect({ keepDeadline: true });
        const retrying = delay(400).then(() =>
          this.closed || this.connection !== retrying
            ? undefined
            : this.open(false),
        );
        this.connection = retrying;
        resolve(retrying);
      };
      let opened = false;
      ws.on("open", () => {
        opened = true;
        if (current() && this.direct) setup();
      });
      ws.on("error", (error) => {
        if (!current()) return;
        // The socket URL may contain a key. Never display the raw error.
        // ws emits a code-less handshake timeout before the setup timer fires.
        if (
          !opened &&
          (error?.code === "ETIMEDOUT" ||
            error?.message === "Opening handshake has timed out")
        )
          return fail("Gemini Live connection timed out.");
        switch (error?.code) {
          case "ECONNRESET":
            if (retry && !opened) return retryHandshake();
            return fail(
              "Gemini Live connection was reset. Check your network and try again.",
            );
          case "ENOTFOUND":
          case "EAI_AGAIN":
            return fail(
              "Could not resolve the Gemini Live server. Check your network and DNS.",
            );
          default:
            if (!opened) {
              const message = openingFailure(error?.code);
              return fail(this.tr?.(message) ?? message);
            }
            fail(
              "Gemini Live connection failed. Check your network and API key.",
            );
        }
      });
      ws.on("unexpected-response", (_, res) => {
        res.resume();
        if (!current()) return;
        if (retry && res.statusCode === 503) return retryHandshake();
        fail(
          {
            401: "Check your Gemini Live provider key.",
            402: "OpenRouter needs more credits.",
            403: "Check your API key and access to this Live model.",
            429: "Gemini Live rate limit reached. Try again shortly.",
            503: "Gemini Live is temporarily unavailable. Try again shortly.",
          }[res.statusCode] ||
            "Gemini Live refused the connection (" + res.statusCode + ").",
        );
      });
      ws.on("close", (code) =>
        fail(
          code === 1008 || code === 1007
            ? "Check your API key and access to " + this.model + "."
            : "Gemini Live disconnected. Start again to reconnect.",
        ),
      );
      ws.on("message", (data) => {
        if (!current()) return;
        let event;
        try {
          event = this.wire.read(JSON.parse(data));
        } catch {
          return fail("Invalid Gemini Live message.");
        }
        if (event.error)
          return fail(
            "Gemini Live request failed. Check model access and quota.",
          );
        if (event.setup) return setup();
        if (event.ready && !this.ready) {
          clearTimeout(this.timeout);
          this.ready = true;
          this.finishConnect = null;
          this.screen = new ScreenStream(
            this.frame,
            (data) => this.send(this.wire.image(data)),
            (e) => fail(e.message),
          );
          if (this.streaming) this.startVideo();
          resolve();
          return;
        }
        if (this.ready) this.receive(event).catch((e) => fail(e.message));
      });
    });
  }
  send(message) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(message));
  }
  startVideo() {
    const screen = this.screen;
    screen.continuous = true;
    screen.update().catch((e) => {
      if (screen === this.screen) this.fail(e.message);
    });
  }
  audio(bytes) {
    if (this.closed || !this.ready) return;
    const data = Buffer.from(bytes);
    if (data.length !== this.rate / 25) return;
    if (!this.streaming) {
      this.streaming = true;
      this.startVideo();
    }
    // Bound the backlog on a slow uplink. Acting on seconds-old input is unsafe.
    if (this.ws.bufferedAmount > 1024 * 1024)
      return this.fail("Gemini Live upload stalled. Check your connection.");
    this.send(this.wire.audio(data.toString("base64")));
  }
  begin() {
    this.turn?.controller.abort();
    const turn = (this.turn = {
      rounds: 0,
      reply: "",
      controller: new AbortController(),
    });
    this.arm();
    this.prepare?.();
    this.status("Thinking…");
    this.deadline(turn);
    return turn;
  }
  requestTaskChoice(request) {
    if (!this.turn || typeof request !== "string" || !request.trim())
      return false;
    this.openTaskChoice(this.turn, request.trim());
    return true;
  }
  openTaskChoice(turn, request) {
    if (this.turn !== turn || turn.taskChoice) return;
    let resolve;
    const pending = {
      request,
      promise: new Promise((done) => (resolve = done)),
    };
    pending.resolve = resolve;
    turn.taskChoice = pending;
    this.askTaskChoice?.({
      request,
      current: turn.request || turn.heard || "",
    });
  }
  resolveTaskChoice(choice) {
    const pending = this.turn?.taskChoice;
    if (!pending || !["switch", "queue", "ignore"].includes(choice))
      return false;
    pending.resolve(choice);
    this.taskChoiceResolved?.();
    return true;
  }
  async waitForTaskChoice(turn) {
    const pending = turn.taskChoice;
    if (!pending) return;
    const choice = await pending.promise;
    if (this.turn !== turn) return;
    if (turn.taskChoice === pending) turn.taskChoice = null;
    if (choice === "queue") {
      this.queuedTasks.push(pending.request);
      turn.taskFeedback = `The user queued "${pending.request}" for after the current task. Continue only the current task.`;
      this.status("Queued after the current task.");
    } else if (choice === "ignore") {
      turn.taskFeedback =
        "The user chose to ignore the new request. Continue only the current task.";
    } else if (choice === "switch") turn.switchTo = pending.request;
    return choice;
  }
  createSpeechCandidate(turn) {
    if (turn.speechCandidate) return turn.speechCandidate;
    let resolve;
    const candidate = {
      text: "",
      final: false,
      promise: new Promise((done) => (resolve = done)),
      resolve: null,
    };
    candidate.resolve = resolve;
    turn.speechCandidate = candidate;
    return candidate;
  }
  finishSpeechCandidate(turn, candidate) {
    if (turn.speechCandidate !== candidate) return;
    clearTimeout(candidate.timer);
    turn.speechCandidate = null;
    const spoken = candidate.text.trim();
    if (spoken && turn.taskChoice) {
      const choice = choiceAnswer(spoken);
      if (choice) this.resolveTaskChoice(choice);
    } else if (spoken) {
      const command = directive(spoken);
      if (command?.type === "stop") this.stopTask(turn);
      else if (command?.type === "queue") {
        this.queuedTasks.push(command.task);
        turn.taskFeedback = `The user queued "${command.task}" for after the current task. Continue only the current task.`;
        this.status("Queued after the current task.");
      } else if (command?.type === "choice")
        this.openTaskChoice(turn, command.task);
    }
    candidate.resolve();
  }
  async waitForSpeech(turn) {
    const candidate = turn.speechCandidate;
    if (candidate) await candidate.promise;
  }
  stopTask(turn) {
    if (this.turn !== turn) return;
    this.queuedTasks.length = 0;
    turn.stopRequested = true;
    if (turn.taskChoice) this.resolveTaskChoice("ignore");
    turn.controller.abort();
    this.cancel();
    if (!turn.pending) this.finishStopped(turn, [], []);
  }
  finishStopped(turn, calls, results) {
    if (this.turn !== turn) return;
    const stopped = calls.map(
      (call, index) =>
        results[index] || {
          id: call.id,
          name: "desktop",
          response: {
            output: "The user stopped this task. No further actions will run.",
          },
        },
    );
    if (results.length)
      stopped[results.length - 1].response.output +=
        "\nThe user stopped this task. No further actions will run.";
    if (stopped.length)
      for (const message of this.wire.results(stopped, null, true))
        this.send(message);
    turn.pending = null;
    this.turn = null;
    turn.controller.abort();
    clearTimeout(this.timer);
    this.done("Task stopped. Listening…");
    this.renewIfIdle();
  }
  finishSwitch(turn, request, calls = [], results = []) {
    if (this.turn !== turn) return;
    this.queuedTasks.length = 0;
    const stopped = calls.map(
      (call, index) =>
        results[index] || {
          id: call.id,
          name: "desktop",
          response: {
            output:
              "The user chose to stop this task and switch. No further actions will run.",
          },
        },
    );
    if (results.length)
      stopped[results.length - 1].response.output +=
        "\nThe user chose to switch tasks. No further actions will run.";
    if (stopped.length)
      for (const message of this.wire.results(stopped, null, true))
        this.send(message);
    turn.pending = null;
    this.turn = null;
    turn.controller.abort();
    clearTimeout(this.timer);
    this.cancel();
    this.done("Switching to the new task. Listening…");
    this.ask(request).catch((error) => this.fail(error.message));
  }
  completeTurn(turn, message) {
    if (this.turn !== turn) return;
    turn.controller.abort();
    this.turn = null;
    clearTimeout(this.timer);
    const next = this.queuedTasks.shift();
    this.done(next ? "Current task complete. Starting queued task." : message);
    if (next) this.ask(next).catch((error) => this.fail(error.message));
    else this.renewIfIdle();
  }
  // Count only pauses after delivered characters. Reserving time for the
  // whole string would also extend approval waits and stalled actions.
  typingPause(ms) {
    if (this.turn?.pending) this.turn.pacing += ms;
  }
  deadline(turn) {
    clearTimeout(this.timer);
    turn.pacing = 0;
    const expire = () => {
      if (this.turn !== turn) return;
      if (turn.pacing) {
        this.timer = setTimeout(expire, turn.pacing);
        turn.pacing = 0;
        return;
      }
      this.fail("Gemini Live timed out. Start again to retry.");
    };
    this.timer = setTimeout(expire, 30000);
  }
  async ask(text) {
    const turn = this.begin();
    turn.request = text;
    turn.preparing = true;
    await this.connect();
    if (this.turn !== turn) return;
    const data = await this.screen.update(this.direct);
    if (this.turn !== turn) return;
    if (!this.screen.previous?.startsWith(jpeg))
      throw Error("Gemini Live needs a JPEG screen frame.");
    this.expect(turn, text);
    const hint = this.observe && (await this.observe(this.screen.previous));
    if (this.turn !== turn) return;
    turn.observed = true;
    turn.preparing = false;
    for (const message of this.wire.text(
      hint ? hint + "\n" + text : text,
      data,
    ))
      this.send(message);
  }
  // Only constrain the next tool call. A transcript never triggers input by itself.
  expect(turn, raw) {
    if (turn.rounds || typeof raw !== "string") return;
    const text = raw
      .trim()
      .replace(/[.!?]+$/, "")
      .trim();
    const step = local(text, this.language);
    turn.builtin =
      step?.action === "scroll" || /^press space$/i.test(text) ? step : null;
    turn.target = /^(?:point (?:at|to)|highlight) (?:the )?(.{1,120})$/i.exec(
      text,
    )?.[1];
    if (turn.target && this.screen?.previous) {
      turn.reading = this.findLabel(
        this.screen.previous,
        turn.target,
        turn.controller.signal,
        turn,
      );
    }
  }
  // Transcript fragments refine the target on one frame. Read its words once
  // per turn, so the cache ends with the turn.
  findLabel(frame, text, signal, turn = {}) {
    if (turn.ocr?.frame !== frame)
      turn.ocr = { frame, words: this.readWords(frame, signal) };
    return turn.ocr.words.then(
      (r) => r && matchLabel(r.words, text, r.width, r.height),
    );
  }
  readWords(frame, signal) {
    return readWords(frame, signal);
  }
  async receive(e) {
    if (e.resume) this.handle = e.resume.resumable ? e.resume.newHandle : null;
    if (e.renew) {
      this.renew = true;
      return this.renewIfIdle();
    }
    if (e.cost != null) this.cost?.(e.cost);
    if (e.started) this.speaking = true;
    let turn = this.turn;
    if (e.started && turn) this.createSpeechCandidate(turn);
    if (e.speechEnded && turn && !turn.speechCandidate) {
      if (turn.fromSpeech && !turn.initialSpeechEnded)
        turn.initialSpeechEnded = true;
      else this.createSpeechCandidate(turn);
    }
    let capturedSpeech = false;
    if (e.transcript && this.streaming && turn?.speechCandidate) {
      const candidate = turn.speechCandidate;
      candidate.text = this.direct
        ? candidate.text + e.transcript
        : e.transcript;
      candidate.final ||= e.transcriptFinal === true;
      capturedSpeech = true;
      if (candidate.final || (e.speechEnded && candidate.text.trim()))
        this.finishSpeechCandidate(turn, candidate);
    }
    if (e.speechEnded) {
      this.speaking = false;
      turn = this.turn;
      const candidate = turn?.speechCandidate;
      if (candidate) {
        if (candidate.text.trim()) this.finishSpeechCandidate(turn, candidate);
        else
          candidate.timer = setTimeout(
            () => this.finishSpeechCandidate(turn, candidate),
            1200,
          );
      }
    }
    if (
      (e.interrupted ||
        e.cancelled?.some((id) => this.turn?.pending?.has(id))) &&
      !this.turn?.speechCandidate
    ) {
      this.barge();
      return;
    }
    if (e.spoken && this.streaming) {
      this.speaking = false;
      if (!this.turn) {
        const started = this.begin();
        started.fromSpeech = true;
        if (e.speechEnded) started.initialSpeechEnded = true;
      }
    }
    turn = this.turn;
    // Never let a frame, a greeting or a late response initiate desktop input.
    if (!turn || turn.preparing) return;
    if (e.transcript && this.streaming && !capturedSpeech) {
      // Google streams input transcription in fragments; OpenRouter sends it whole.
      turn.heard = this.direct
        ? (turn.heard || "") + e.transcript
        : e.transcript;
      turn.request ||= turn.heard.trim();
      this.expect(turn, turn.heard);
    }
    if (e.delta) {
      turn.reply += e.delta;
      this.status(turn.reply);
      // Audio playback can outlast the transcript by more than a second.
      if (!turn.previewed && !turn.rounds && turn.reply.trim()) {
        turn.previewed = true;
        this.preview?.(turn.reply);
      }
      this.deadline(turn);
    }
    if (e.calls?.length) return this.execute(turn, e.calls);
    if (e.done) {
      // Native NON_BLOCKING tools close the originating model turn before
      // generating a follow-up. The router folds the calls into response.done.
      if (turn.toolTurn) {
        turn.toolTurn = false;
        return;
      }
      if (turn.pending) return;
      if (turn.speechCandidate || turn.taskChoice) {
        await this.waitForSpeech(turn);
        if (this.turn !== turn) return;
        const choice = await this.waitForTaskChoice(turn);
        if (this.turn !== turn) return;
        if (turn.stopRequested) return this.finishStopped(turn, [], []);
        if (choice === "switch" || turn.switchTo)
          return this.finishSwitch(turn, turn.switchTo, [], []);
      }
      if (turn.stopRequested) return this.finishStopped(turn, [], []);
      this.completeTurn(turn, turn.reply.trim() || "Done");
    }
  }
  renewIfIdle() {
    if (!this.renew || this.turn || this.speaking || this.closed) return;
    this.renew = false;
    this.disconnect();
    this.connect().catch((err) => this.fail(err.message));
  }
  rejectBatch(turn, calls) {
    const correctable =
      !turn.batchCorrection && turn.rounds + calls.length * 2 <= 20;
    turn.batchCorrection = true;
    turn.rounds += calls.length;
    const ids = new Set(calls.map((call) => call.id));
    for (const id of ids) this.seen.add(id);
    turn.pending = ids;
    turn.toolTurn = this.direct;
    const output = correctable
      ? "Multiple subtasks were sent together. No actions in this batch were run. Send one desktop call for the next subtask, then inspect its screenshot before continuing."
      : "No actions in this batch were run. Continue with one desktop call at a time, or ask the user to restate the request.";
    const results = calls.map((call) => ({
      id: call.id,
      name: "desktop",
      response: { output },
    }));
    const data =
      correctable && this.direct
        ? this.screen.previous.slice(jpeg.length)
        : null;
    for (const message of this.wire.results(results, data, !correctable))
      this.send(message);
    turn.pending = null;
    if (correctable) {
      this.deadline(turn);
      return;
    }
    this.turn = null;
    turn.controller.abort();
    clearTimeout(this.timer);
    this.done(output);
    this.renewIfIdle();
  }
  rejectShortcut(turn, calls) {
    const correctable =
      !turn.shortcutCorrection && turn.rounds + calls.length * 2 <= 20;
    turn.shortcutCorrection = true;
    turn.rounds += calls.length;
    const ids = new Set(calls.map((call) => call.id));
    for (const id of ids) this.seen.add(id);
    turn.pending = ids;
    turn.toolTurn = this.direct;
    const output = correctable
      ? "Unsupported shortcut. No actions in this batch were run. Correct the shortcut once using a supported key."
      : "Unsupported shortcut. No actions in this batch were run. Please restate your request using a supported shortcut.";
    const results = calls.map((call) => ({
      id: call.id,
      name: "desktop",
      response: { output },
    }));
    const data =
      correctable && this.direct
        ? this.screen.previous.slice(jpeg.length)
        : null;
    for (const message of this.wire.results(results, data, !correctable))
      this.send(message);
    turn.pending = null;
    if (correctable) {
      this.deadline(turn);
      return;
    }
    this.turn = null;
    turn.controller.abort();
    clearTimeout(this.timer);
    this.done(output);
    this.renewIfIdle();
  }
  async execute(turn, calls) {
    if (calls.every((c) => this.seen.has(c.id))) return;
    const single = !!(turn.builtin || turn.target);
    if (single && turn.pending) return;
    if (turn.pending || turn.rounds + calls.length > 20)
      throw Error("Paused. Ask to continue.");
    const ids = new Set();
    const argumentsList = calls.map((c) => {
      if (
        c.name !== "desktop" ||
        typeof c.id !== "string" ||
        !c.id ||
        ids.has(c.id) ||
        this.seen.has(c.id)
      )
        throw Error("Invalid Gemini Live tool call.");
      ids.add(c.id);
      return c.args?.steps;
    });
    if (!this.screen.previous)
      throw Error("Waiting for a screen image. Retry your request.");
    let batches;
    try {
      batches = argumentsList.map(validate);
    } catch (e) {
      if (e.message !== "Unsupported shortcut") throw e;
      this.rejectShortcut(turn, calls);
      return;
    }
    if (single) {
      const first = batches[0][0];
      if (turn.builtin) {
        if (first.action !== turn.builtin.action)
          throw Error("Action did not match the spoken command.");
        batches[0] = validate([turn.builtin]);
      } else if (!["label", "box"].includes(first.action)) {
        throw Error("A pointing request can only draw a marker.");
      } else batches[0] = [first];
    }
    if (calls.length > 1) {
      this.rejectBatch(turn, calls);
      return;
    }
    // Live providers can retry an action with a new call ID before the
    // updated screen arrives. Don't apply an identical input twice.
    const repeat =
      batches.flat().some((s) => s.action !== "wait") &&
      isDeepStrictEqual(turn.previous, batches);
    if (repeat && turn.skipped) {
      this.turn = null;
      clearTimeout(this.timer);
      this.done("Paused a repeated action. Ask to continue.");
      this.renewIfIdle();
      return;
    }
    turn.previous = batches;
    turn.skipped = repeat;
    turn.pending = ids;
    turn.toolTurn = this.direct;
    turn.rounds += calls.length;
    for (const id of ids) this.seen.add(id);
    const results = [];
    turn.activeCalls = calls;
    turn.activeResults = results;
    try {
      if (turn.speechCandidate) {
        await this.waitForSpeech(turn);
        if (this.turn !== turn) return;
      }
      const decision = turn.taskChoice
        ? await this.waitForTaskChoice(turn)
        : undefined;
      if (this.turn !== turn) return;
      if (turn.stopRequested) return this.finishStopped(turn, calls, results);
      if (decision === "switch" || turn.switchTo)
        return this.finishSwitch(turn, turn.switchTo, calls, results);
      // Live audio has no initial text turn. Keep the first lookup local.
      if (!turn.observed && this.observe) {
        await this.observe(this.screen.previous, false);
        if (this.turn !== turn) return;
        if (turn.stopRequested) return this.finishStopped(turn, calls, results);
        turn.observed = true;
      }
      for (const [i, steps] of batches.entries()) {
        const skip = repeat || (i > 0 && single);
        let input = steps;
        if (!skip && turn.target && turn.reading) {
          const point = await turn.reading;
          if (this.turn !== turn) return;
          if (turn.stopRequested)
            return this.finishStopped(turn, calls, results);
          if (point)
            input = validate([
              { action: "label", text: turn.target, ...point },
            ]);
        }
        const output = skip
          ? "This action already ran. The duplicate was skipped. Stop and wait for a new request."
          : await this.act(input);
        if (this.turn !== turn) return;
        results.push({
          id: calls[i].id,
          name: "desktop",
          response: { output: output || "Executed" },
        });
        if (turn.speechCandidate) await this.waitForSpeech(turn);
        if (this.turn !== turn) return;
        const nextDecision = turn.taskChoice
          ? await this.waitForTaskChoice(turn)
          : undefined;
        if (this.turn !== turn) return;
        if (turn.stopRequested) return this.finishStopped(turn, calls, results);
        if (nextDecision === "switch" || turn.switchTo)
          return this.finishSwitch(turn, turn.switchTo, calls, results);
      }
      // The app already knows when an exact one-step request is complete.
      // Acknowledge it without asking the model to act or narrate again.
      if (single) {
        if (turn.taskFeedback) {
          results.at(-1).response.output += "\n" + turn.taskFeedback;
          turn.taskFeedback = "";
        }
        for (const message of this.wire.results(results, null, true))
          this.send(message);
        turn.pending = null;
        turn.activeCalls = null;
        turn.activeResults = null;
        this.completeTurn(
          turn,
          turn.target ? "Marked · " + turn.target : "Done",
        );
        return;
      }
      this.arm();
      const data = await this.screen.update(this.direct);
      if (this.turn !== turn) return;
      if (turn.stopRequested) return this.finishStopped(turn, calls, results);
      const hint = this.observe && (await this.observe(this.screen.previous));
      if (this.turn !== turn) return;
      if (turn.stopRequested) return this.finishStopped(turn, calls, results);
      if (hint) results.at(-1).response.output += "\n" + hint;
      if (turn.taskFeedback) {
        results.at(-1).response.output += "\n" + turn.taskFeedback;
        turn.taskFeedback = "";
      }
      turn.pending = null;
      turn.activeCalls = null;
      turn.activeResults = null;
      this.deadline(turn);
      for (const message of this.wire.results(results, data))
        this.send(message);
    } catch (e) {
      if (this.turn !== turn) return;
      if (turn.stopRequested || e.message === "Cancelled") {
        this.finishStopped(turn, calls, results);
        return;
      }
      if (
        e.message.startsWith("Paused ·") ||
        e.message === "Action cancelled"
      ) {
        const stopped = calls.map(
          (call, index) =>
            results[index] || {
              id: call.id,
              name: "desktop",
              response: { output: e.message },
            },
        );
        for (const message of this.wire.results(stopped, null, true))
          this.send(message);
        turn.controller.abort();
        this.turn = null;
        clearTimeout(this.timer);
        this.cancel();
        this.done(e.message);
        this.renewIfIdle();
        return;
      }
      throw e;
    }
  }
  barge() {
    if (!this.turn) return;
    this.releaseWaiters(this.turn);
    this.turn.controller.abort();
    this.turn = null;
    clearTimeout(this.timer);
    this.cancel();
    this.done("Listening…");
  }
  interrupt() {
    if (this.turn) this.releaseWaiters(this.turn);
    this.turn?.controller.abort();
    this.cancel();
    if (this.turn || this.speaking) {
      this.turn = null;
      this.speaking = false;
      this.handle = null;
      this.disconnect();
      if (this.streaming) this.connect().catch((e) => this.fail(e.message));
    }
  }
  disconnect({ keepDeadline = false } = {}) {
    clearTimeout(this.timeout);
    if (!keepDeadline) clearTimeout(this.timer);
    this.screen?.close();
    this.screen = null;
    this.ready = false;
    this.connection = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.finishConnect?.();
    this.finishConnect = null;
  }
  close() {
    if (this.turn) this.releaseWaiters(this.turn);
    this.turn?.controller.abort();
    this.closed = true;
    this.turn = null;
    this.disconnect();
    this.handle = null;
  }
  releaseWaiters(turn) {
    if (turn.speechCandidate) {
      clearTimeout(turn.speechCandidate.timer);
      turn.speechCandidate.resolve();
      turn.speechCandidate = null;
    }
    if (turn.taskChoice) {
      turn.taskChoice.resolve("ignore");
      turn.taskChoice = null;
      this.taskChoiceResolved?.();
    }
  }
  fail(message) {
    if (this.closed) return;
    this.close();
    this.error(message);
  }
}
module.exports = { Gemini };
