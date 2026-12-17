// Distances use the logical screen coordinates reported by the desktop.
const limits = { sensitive: 5, standard: 10, controller: 16 };
function pointerMode(value, platform = process.platform) {
  if (typeof value === "string" && Object.hasOwn(limits, value)) return value;
  return platform === "win32" ? "standard" : "sensitive";
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// While executing, always measure from the intended position. An accepted
// offset must never let the next step drift farther from its target.
function movedDuringAction(mode, expected, current) {
  return distance(expected, current) > limits[pointerMode(mode)];
}

// Start fresh for each model wait. Only Controller follows gradual drift.
// Compare before following, and cap both the per-sample and total allowance
// so a long event-loop stall or a series of small moves can't hide a takeover.
function watchMovement(mode) {
  const limit = Math.max(6, limits[pointerMode(mode)]);
  let origin, anchor, previous;
  return (point, now = performance.now()) => {
    if (!origin) {
      origin = anchor = point;
      previous = now;
      return false;
    }
    const offset = distance(anchor, point);
    if (offset > limit) return true;
    if (mode === "controller") {
      if (distance(origin, point) > 64) return true;
      // Allow up to 25 logical pixels per second of slow stick drift.
      const allowance = Math.min(150, Math.max(0, now - previous)) / 40;
      previous = now;
      const fraction = offset ? Math.min(1, allowance / offset) : 0;
      anchor = {
        x: anchor.x + (point.x - anchor.x) * fraction,
        y: anchor.y + (point.y - anchor.y) * fraction,
      };
    }
    return false;
  };
}

// Windows clicks wherever the cursor is. Retry a tolerated miss once, then
// accept any remaining offset already allowed by the action check.
function alignWindowsPointer(target, current, screen, move, mode) {
  const atTarget = (p) => p.x === target.x && p.y === target.y;
  if (atTarget(current)) return;
  const physical = screen.dipToScreenPoint(target);
  move(physical);
  const observed = screen.getCursorScreenPoint();
  if (atTarget(observed)) return;
  if (mode && !movedDuringAction(mode, target, observed)) {
    move(physical);
  }
}

function* windowsKeys(held) {
  for (let vk = 8; vk < 223; vk++) {
    // VK_GAMEPAD_A through VK_GAMEPAD_RIGHT_THUMBSTICK_LEFT are controller
    // states. A separately mapped keyboard key still counts as typing.
    if (vk >= 0xc3 && vk <= 0xda) continue;
    if (held(vk) < 0) yield vk;
  }
}
function windowsTyping(held) {
  return !windowsKeys(held).next().done;
}

// Notepad can repeat the last VK_PACKET character in a burst. Give the
// receiving window time to process each code point, including surrogate pairs.
async function typeWindowsText(text, driver, check, delay) {
  const target = driver.active();
  for (const character of text) {
    await check();
    if (!target || driver.active() !== target)
      throw Error("Paused · The target changed. Ask again.");
    await driver.type(character);
    await delay(15);
  }
}

// Windows fires on key down. Only keys held at the first sample may
// remain down, and each loses its exception as soon as it's released.
async function waitForRelease(
  held,
  allowed,
  {
    signal,
    interrupted,
    delay = require("node:timers/promises").setTimeout,
    now = () => performance.now(),
  },
) {
  let remaining = new Set(allowed);
  const deadline = now() + 600;
  for (;;) {
    signal.throwIfAborted();
    const down = [...windowsKeys(held)];
    if (
      now() >= deadline ||
      interrupted() ||
      [1, 2, 4, 5, 6].some((button) => held(button) < 0) ||
      down.some((key) => !remaining.has(key))
    )
      throw Error("Paused · You took control");
    if (!down.length) return;
    remaining = new Set(down);
    await delay(12);
  }
}

function waitForApprovalRelease(held, options) {
  // Ctrl+Shift+Enter including the left and right modifier variants.
  return waitForRelease(held, [13, 16, 17, 0xa0, 0xa1, 0xa2, 0xa3], options);
}

function waitForEnterRelease(held, options) {
  return waitForRelease(held, [13], options);
}

module.exports = {
  pointerMode,
  movedDuringAction,
  watchMovement,
  alignWindowsPointer,
  windowsTyping,
  typeWindowsText,
  waitForApprovalRelease,
  waitForEnterRelease,
};
