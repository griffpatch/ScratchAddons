import { animateScrollTo, scrollPosFromOffset } from "./block-scrolling.js";

// The debugger and Jump to definition can also take the user away from the current view.
const histories = new WeakMap();
const dwellMs = 2000;
export function getNavigationHistory(tab) {
  const vm = tab.traps.vm;
  if (!histories.has(vm)) histories.set(vm, new NavigationHistory(tab));
  return histories.get(vm);
}

function near(a, b, pixels) {
  return a?.targetId === b.targetId && a.scale === b.scale && Math.hypot(a.left - b.left, a.top - b.top) <= pixels;
}

class NavigationHistory extends EventTarget {
  constructor(tab) {
    super();
    this.tab = tab;
    this.enabled = false;
    this.clearHistory();
  }

  // Only Editor History records visits. Other addons can report jumps even when it is off.
  trackProject() {
    this.enabled = true;
    const runtime = this.tab.traps.vm.runtime;
    const loaded = () => this.clearHistory();
    const removed = (target) => {
      if (!target.isOriginal) return;
      // Scratch announces removal before runtime.getTargetById stops finding the sprite.
      this.index -= this.entries.slice(0, this.index + 1).filter((view) => view.targetId === target.id).length;
      this.entries = this.entries.filter((view) => view.targetId !== target.id);
      if (this.pending?.targetId === target.id) this.clearPending();
      this.changed();
    };
    runtime.on("PROJECT_LOADED", loaded);
    runtime.on("targetWasRemoved", removed);
    return () => {
      runtime.removeListener("PROJECT_LOADED", loaded);
      runtime.removeListener("targetWasRemoved", removed);
      this.enabled = false;
      this.clearHistory();
    };
  }

  clearHistory() {
    this.entries = [];
    this.index = -1;
    this.cancelRestore();
    this.clearPending();
    this.changed();
  }

  get busy() {
    return Boolean(this.restore);
  }

  cancelRestore() {
    if (!this.restore) return;
    this.restore.abort();
    this.restore = null;
    this.changed();
  }

  changed() {
    this.dispatchEvent(new Event("change"));
  }

  capture() {
    if (!this.enabled) return;
    const targetId = this.tab.traps.vm.editingTarget?.id;
    const workspace = this.tab.traps.getWorkspace();
    const metrics = workspace?.getMetrics();
    if (targetId && metrics?.viewWidth && metrics.viewHeight) {
      return { targetId, left: metrics.viewLeft, top: metrics.viewTop, scale: workspace.scale };
    }
  }

  clearPending() {
    clearTimeout(this.timer);
    this.pending = null;
  }

  // Only settled stops enter the list. Back can still revisit the origin
  // immediately and keep the current, short-lived view available to Forward.
  record(view = this.capture()) {
    if (this.busy || !view) return;
    this.clearPending();
    if (near(this.entries[this.index], view, 64)) {
      this.entries[this.index] = view;
    } else {
      this.entries.splice(++this.index, Infinity, view);
      if (this.entries.length > 100) {
        this.entries.shift();
        this.index--;
      }
    }
    this.changed();
  }

  viewportChanged() {
    if (this.busy) return;
    const view = this.capture();
    if (!view) return;
    const hadPending = Boolean(this.pending);
    this.pending = near(this.entries[this.index], view, 64) ? null : view;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.tab.traps.vm.editingTarget?.id === view.targetId) this.record(view);
    }, dwellMs);
    if (hadPending !== Boolean(this.pending)) this.changed();
  }

  beginJump() {
    clearTimeout(this.timer);
    const view = this.capture();
    if (view && (this.index < 0 || near(this.entries[this.index], view, 64))) this.record(view);
  }

  destination(direction) {
    if (this.pending) return direction < 0 ? this.index : -1;
    const runtime = this.tab.traps.vm.runtime;
    for (let i = this.index + direction; i >= 0 && i < this.entries.length; i += direction) {
      if (runtime.getTargetById(this.entries[i].targetId)) return i;
    }
    return -1;
  }

  async travel(direction, onSpriteChange) {
    if (this.busy) return;
    this.dispatchEvent(new Event("beforecommand"));
    if (direction < 0 || !this.pending) this.record();
    const index = this.destination(direction);
    if (index < 0) return;
    this.clearPending();
    const view = this.entries[index];
    const vm = this.tab.traps.vm;
    const request = new AbortController();
    this.restore = request;
    const stop = () => request.abort();
    const checkTarget = () => {
      if (vm.editingTarget?.id !== view.targetId) stop();
    };
    this.changed();
    try {
      const from = vm.editingTarget;
      if (from.id !== view.targetId) {
        vm.setEditingTarget(view.targetId);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (request.signal.aborted || vm.editingTarget?.id !== view.targetId) return;
      if (from !== vm.editingTarget) onSpriteChange?.(from, vm.editingTarget);
      const workspace = this.tab.traps.getWorkspace();
      if (!workspace) return;
      if (workspace.scale !== view.scale) workspace.setScale(view.scale);
      const { sx, sy } = scrollPosFromOffset(view, workspace.getMetrics());
      const svg = workspace.getParentSvg();
      svg.addEventListener("pointerdown", stop, { capture: true, signal: request.signal });
      svg.addEventListener("wheel", stop, { passive: true, signal: request.signal });
      vm.on("workspaceUpdate", checkTarget);
      this.index = this.entries.indexOf(view);
      // Ignore intermediate animation frames when collecting two-second history stops.
      await animateScrollTo(workspace, sx, sy, request.signal);
    } finally {
      vm.removeListener("workspaceUpdate", checkTarget);
      request.abort();
      if (this.restore === request) {
        this.restore = null;
        this.changed();
      }
    }
  }
}
