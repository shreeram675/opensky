const { setTimeout: wait } = require("node:timers/promises");
const { controlMap, hints, hit, pointTarget, findLabel } = require("./map");

const uncertain =
  "No visible change. Inspect the next image. Do not repeat this input or assume it worked.";
const uncertainClick =
  "No visible change near the click. Inspect the new image for effects elsewhere. Do not repeat the click or assume it worked.";
const changed =
  "The screen changed. Check the result in the new image before continuing.";
const safeKey =
  /^(?:tab|shift\+tab|escape|left|right|up|down|home|end|pageup|pagedown|primary\+[lfta=\-1-9]|ctrl\+(?:shift\+)?tab)$/i;

// A model cannot grant itself permission with a "confirmed" flag or a reply.
// Unknown targets get the same review as explicitly sensitive ones.
function canInvokeButton(step, item) {
  // Taskbar buttons are more reliable through UIA than a coordinate click.
  return (
    step.action === "click" &&
    item?.role === "button" &&
    (item.target?.taskbar === true ||
      (Math.abs(step.x - item.x) <= 1 && Math.abs(step.y - item.y) <= 1))
  );
}
function needsReview(step) {
  // A control's name comes from the active app and cannot establish intent.
  if (step.action.includes("click")) return true;
  if (step.action === "press") return !safeKey.test(step.text);
  return ["record", "copy_region", "type"].includes(step.action);
}
const mutates = (s) =>
  s.action.includes("click") ||
  ["type", "press", "scroll", "open"].includes(s.action);
function closesWindow(step, item) {
  if (step.action === "press")
    return /^(?:(?:primary|ctrl)(?:\+shift)?\+w|(?:primary|meta)\+q|alt\+f4)$/i.test(
      step.text,
    );
  return (
    step.action.includes("click") &&
    /\b(?:close|quit|exit|discard)\b/i.test(item?.name || "")
  );
}
function unsavedConfirmation(items) {
  return items.some(
    ({ role, name }) =>
      role === "button" &&
      /(?:don't\s+save|do not save|discard(?:\s+changes)?|close without saving|leave without saving|не сохранять|nicht speichern|ne pas enregistrer|no guardar|保存しない|저장 안 함|不保存|不儲存|放弃|放棄)/iu.test(
        name,
      ),
  );
}
function signature({ action, x, y, dy, text }, item) {
  if (action.includes("click")) {
    if (!item) return { action, x, y };
    return JSON.stringify([action, item.target.window, item.target.control.id]);
  }
  if (action === "scroll") return JSON.stringify([action, dy]);
  return JSON.stringify([action, text]);
}
function repeats(attempt, retry) {
  if (!retry || typeof retry !== "object" || typeof attempt !== "object")
    return attempt === retry;
  return (
    attempt.action === retry.action &&
    Math.abs(attempt.x - retry.x) < 5 &&
    Math.abs(attempt.y - retry.y) < 5
  );
}
const stale = () => {
  throw Error("Paused · The target changed. Ask again.");
};

class Guard {
  constructor({
    access,
    bounds,
    read,
    approve,
    patchMatches,
    windowBounds,
    showLabel,
    delay = wait,
    reviewMode = () => "all",
  }) {
    Object.assign(this, {
      access,
      bounds,
      read,
      approve,
      patchMatches,
      windowBounds,
      showLabel,
      delay,
      reviewMode,
    });
    this.reset();
  }
  asks(step, item) {
    // A numbered selection is chosen locally from a badge, so it always gets
    // the preview and one-time approval promised in SECURITY.md.
    if (item?.number != null) return true;
    const mode = this.reviewMode();
    if (mode === "never") return false;
    if (mode === "clicks") return step.action.includes("click");
    return true;
  }
  reset(keepAccess = false) {
    this.controller?.abort();
    this.controller = new AbortController();
    // A numbered selection spans two commands and needs the original AX references.
    if (!keepAccess) this.access.close();
    this.observation = this.retry = this.cached = this.attempt = null;
    this.unverified = false;
    this.unverifiedClick = false;
  }
  get signal() {
    return this.controller.signal;
  }
  async readMap({ includeTaskbar = false } = {}) {
    const bounds = this.bounds();
    if (!bounds) return { items: [], window: null };
    const snapshot = await this.access.run("snapshot");
    const activeItems = controlMap(snapshot, bounds);
    const taskbar =
      includeTaskbar && typeof this.access.adapter?.taskbar === "function"
        ? await this.access.run("taskbar")
        : null;
    return {
      items: [...controlMap(taskbar, bounds), ...activeItems],
      window: snapshot?.window || null,
    };
  }
  async taskbarMap() {
    const bounds = this.bounds();
    if (!bounds || typeof this.access.adapter?.taskbar !== "function")
      return [];
    const snapshot = await this.access.run("taskbar");
    return controlMap(snapshot, bounds);
  }
  map() {
    return this.readMap().then(({ items }) => items);
  }
  windowRegion(rect) {
    const display = this.bounds();
    if (
      !display ||
      !rect ||
      ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
      rect.width < 1 ||
      rect.height < 1
    )
      return null;
    const left = Math.max(display.x, rect.x);
    const top = Math.max(display.y, rect.y);
    const right = Math.min(display.x + display.width, rect.x + rect.width);
    const bottom = Math.min(display.y + display.height, rect.y + rect.height);
    if (right <= left || bottom <= top) return null;
    return {
      x: ((left - display.x) * 1000) / display.width,
      y: ((top - display.y) * 1000) / display.height,
      width: ((right - left) * 1000) / display.width,
      height: ((bottom - top) * 1000) / display.height,
    };
  }
  // Bind the review to the exact control shown, even when several have
  // the same name. Never replace it with a new snapshot at this position.
  async select(item) {
    const { signal } = this;
    if (!(await this.access.run("matches", item.target))) stale();
    signal.throwIfAborted();
    const frame = await this.read();
    signal.throwIfAborted();
    if (!frame || hit([item], item.x, item.y) !== item) stale();
    this.observation = { frame, map: [item], window: item.target.window };
  }
  async point(text, language) {
    const target = pointTarget(text, language);
    if (!target) return false;
    const { signal } = this;
    const item = findLabel(await this.map(), target);
    if (
      !item ||
      signal.aborted ||
      !(await this.access.run("matches", item.target)) ||
      signal.aborted
    )
      return false;
    this.showLabel({
      action: "label",
      text: target.label,
      x: item.x,
      y: item.y,
    });
    return true;
  }
  // Start a read only for a command, never for idle live video. Without
  // permission to share labels, model inference starts without waiting for it.
  async observe(frame, share = false) {
    if (!frame) {
      this.observation = null;
      this.access.close();
      return "";
    }
    const snapshot = this.readMap({ includeTaskbar: share });
    const current = {
      frame,
      snapshot,
      map: snapshot.then(({ items }) => items),
      window: snapshot.then(({ window }) => window),
    };
    this.observation = current;
    if (!share) return "";
    const { items: controls } = await current.snapshot;
    return this.observation === current ? hints(controls) : "";
  }
  takeFrame() {
    const cached = this.cached;
    this.cached = null;
    return cached && performance.now() - cached.at < 180 ? cached.frame : null;
  }
  async before(step, check, { requireReview = false } = {}) {
    const { signal, observation } = this;
    this.cached = null;
    this.closeRisk = false;
    signal.throwIfAborted();
    const relevantWindow = ["press", "type"].includes(step.action);
    const observedWindow =
      relevantWindow && this.windowBounds && observation?.window
        ? await observation.window
        : null;
    signal.throwIfAborted();
    if (this.unverified && !observation?.map && mutates(step))
      throw Error("Paused · Waiting for a new screen.");
    const click = step.action.includes("click");
    let item =
      click && step.x != null && observation
        ? hit(await (observation.map ??= this.map()), step.x, step.y)
        : null;
    signal.throwIfAborted();
    if (
      click &&
      step.x != null &&
      observation &&
      !item &&
      typeof this.access.adapter?.taskbar === "function"
    ) {
      const taskbarItems = await this.taskbarMap();
      signal.throwIfAborted();
      item = hit(taskbarItems, step.x, step.y);
      if (item) observation.map = taskbarItems;
    }
    this.closeRisk = closesWindow(step, item);
    if (mutates(step)) {
      this.attempt = signature(step, item);
      if (repeats(this.attempt, this.retry))
        throw Error("Paused · That action had no visible effect.");
    }
    const review = needsReview(step, item);
    if (!click && !review) return {};
    await check();
    const frame = observation?.frame ?? (await this.read());
    if (!observation) this.observation = { frame, map: null };
    signal.throwIfAborted();
    if (!frame) stale();
    // A saved sequence can outlive the connection for which someone
    // reduced model prompts. Always review its sensitive steps.
    if (review && (requireReview || this.asks(step, item))) {
      if (!(await this.approve({ step, item, frame, signal })))
        throw Error("Action cancelled");
      signal.throwIfAborted();
      await this.delay(85);
      signal.throwIfAborted();
      await check(true);
    }
    const targetWindow =
      relevantWindow && this.windowBounds ? await this.windowBounds() : null;
    if (observedWindow && targetWindow?.window !== observedWindow) stale();
    // A target must still look as it did in the proposal after confirmation.
    // For keyboard input, compare the active window rather than unrelated
    // desktop pixels such as the taskbar clock.
    {
      const now = await this.read();
      signal.throwIfAborted();
      const currentWindow =
        relevantWindow && this.windowBounds ? await this.windowBounds() : null;
      if (targetWindow?.window && currentWindow?.window !== targetWindow.window)
        stale();
      const region = this.windowRegion(targetWindow?.bounds);
      if (!this.patchMatches(frame, now, step, region)) stale();
    }
    await check();
    if (!item) return { frame };
    if (canInvokeButton(step, item)) {
      // Native activation can await a slow app. Preserve takeover while it runs.
      let paused;
      const poll = setInterval(
        () =>
          Promise.resolve()
            .then(() => check())
            .catch((error) => {
              if (!signal.aborted && !paused) {
                paused = error;
                this.access.close();
              }
            }),
        35,
      );
      let ok;
      try {
        ok = await this.access.run("press", { ...item.target, check });
      } finally {
        clearInterval(poll);
      }
      if (paused) throw paused;
      signal.throwIfAborted();
      // A timed-out activation may have succeeded. Never send a second click.
      if (!ok)
        throw Error(
          "Paused · Couldn’t confirm this button. No second click was sent.",
        );
      return { pressed: true };
    }
    return { frame, target: item.target };
  }
  async recheck({ target, frame }, step) {
    const { signal } = this;
    if (target) {
      if (!(await this.access.run("matches", target))) stale();
      signal.throwIfAborted();
      const hovered = await this.read();
      signal.throwIfAborted();
      if (!hovered) stale();
      // Use the post-hover view as the action baseline so tooltips are not
      // mistaken for progress after the click.
      if (this.observation) this.observation.frame = hovered;
      return;
    }
    const now = await this.read();
    signal.throwIfAborted();
    if (!this.patchMatches(frame, now, step)) stale();
  }
  async after(step, more) {
    if (!mutates(step)) return "";
    const { signal, observation } = this;
    const closeRisk = this.closeRisk;
    this.closeRisk = false;
    if (!observation) return "";
    const next = async () => {
      signal.throwIfAborted();
      const frame = await this.read();
      signal.throwIfAborted();
      if (!frame) throw Error("No current screen. Paused.");
      return frame;
    };
    const local =
      step.action.includes("click") &&
      Number.isFinite(step.x) &&
      Number.isFinite(step.y);
    const unchanged = (frame) =>
      frame === observation.frame ||
      (local && this.patchMatches(observation.frame, frame, step));
    let frame;
    if (closeRisk) {
      const [current, snapshot] = await Promise.all([next(), this.readMap()]);
      frame = current;
      const observedWindow = observation.window
        ? await observation.window
        : null;
      const { items, window } = snapshot;
      signal.throwIfAborted();
      if (observedWindow && window && window !== observedWindow)
        throw Error(
          "Paused · The active window changed after closing. Check before continuing.",
        );
      if (unsavedConfirmation(items))
        throw Error(
          "Paused · Possible unsaved changes. Review the prompt and choose whether to save before continuing.",
        );
    } else frame = await next();
    let same = unchanged(frame);
    if (same) {
      await this.delay(120);
      frame = await next();
      same = unchanged(frame);
    }
    this.unverified = same;
    this.unverifiedClick = same && local;
    this.retry = this.unverified ? this.attempt : null;
    this.cached = { frame, at: performance.now() };
    // Another complete call can arrive in this same model response.
    // Keep its baseline, but never reuse the previous control identities.
    this.observation = {
      frame,
      map: null,
      window: this.windowBounds
        ? this.windowBounds().then((target) => target?.window || null)
        : null,
    };
    return this.unverified
      ? (local ? uncertainClick : uncertain) +
          (more ? " Remaining actions were skipped." : "")
      : changed;
  }
}
module.exports = {
  Guard,
  needsReview,
  mutates,
  closesWindow,
  unsavedConfirmation,
};
