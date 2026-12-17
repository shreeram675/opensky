// Only restore a window we parked ourselves. User-initiated hides take priority.
class Visibility {
  constructor(win, workArea) {
    this.win = win;
    this.workArea = workArea;
  }
  avoid(point) {
    if (
      this.win.isDestroyed() ||
      !this.win.isVisible() ||
      !point ||
      ![point.x, point.y].every(Number.isFinite)
    )
      return false;
    const bounds = this.win.getBounds();
    if (
      point.x < bounds.x ||
      point.y < bounds.y ||
      point.x >= bounds.x + bounds.width ||
      point.y >= bounds.y + bounds.height
    )
      return false;
    const area = this.workArea?.(point);
    if (
      !area ||
      ![area.x, area.y, area.width, area.height].every(Number.isFinite) ||
      area.width < bounds.width ||
      area.height < bounds.height
    )
      return false;
    const horizontal =
      area.width - bounds.width >= 16 ? 8 : (area.width - bounds.width) / 2;
    const vertical =
      area.height - bounds.height >= 16 ? 8 : (area.height - bounds.height) / 2;
    const positions = [
      { x: area.x + horizontal, y: area.y + vertical },
      {
        x: area.x + area.width - bounds.width - horizontal,
        y: area.y + vertical,
      },
      {
        x: area.x + horizontal,
        y: area.y + area.height - bounds.height - vertical,
      },
      {
        x: area.x + area.width - bounds.width - horizontal,
        y: area.y + area.height - bounds.height - vertical,
      },
    ].filter(
      ({ x, y }) =>
        point.x < x ||
        point.y < y ||
        point.x >= x + bounds.width ||
        point.y >= y + bounds.height,
    );
    if (!positions.length) return false;
    positions.sort(
      (a, b) =>
        (a.x - bounds.x) ** 2 +
        (a.y - bounds.y) ** 2 -
        ((b.x - bounds.x) ** 2 + (b.y - bounds.y) ** 2),
    );
    this.win.setBounds({ ...bounds, ...positions[0] });
    return true;
  }
  // Automatic listening can hand focus back before the first paint on Windows.
  showOnReady(activate, listening, platform = process.platform) {
    if (platform !== "win32" || !listening) return activate();
    if (!this.parked && !this.win.isDestroyed() && !this.win.isVisible())
      this.win.showInactive();
  }
  park(point) {
    if (this.win.isDestroyed() || !this.win.isVisible() || this.win.isFocused())
      return false;
    if (point) {
      const b = this.win.getBounds();
      if (
        point.x < b.x ||
        point.y < b.y ||
        point.x >= b.x + b.width ||
        point.y >= b.y + b.height
      )
        return false;
    }
    this.parked = true;
    this.win.hide();
    return true;
  }
  // Temporarily reveal a bar we hid for capture. Hide it again before
  // rechecking the target, unless the user has taken focus.
  review(visible) {
    if (!this.parked || this.win.isDestroyed()) return;
    if (visible) this.win.showInactive();
    else if (!this.win.isFocused()) this.win.hide();
  }
  restore() {
    if (!this.parked) return;
    this.parked = false;
    if (!this.win.isDestroyed() && !this.win.isVisible())
      this.win.showInactive();
  }
}

function watchActiveWindow(win, onActive, intervalMs = 200) {
  const timer = setInterval(() => {
    if (win.isDestroyed()) {
      clearInterval(timer);
      return;
    }
    if (!win.isFocused()) onActive();
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

module.exports = { Visibility, watchActiveWindow };
