function includeView(bounds, view, scale = 1) {
  const left = Math.min(bounds.left, view.left * scale);
  const top = Math.min(bounds.top, view.top * scale);
  return {
    left,
    top,
    width: Math.max(bounds.left + bounds.width, (view.left + view.width) * scale) - left,
    height: Math.max(bounds.top + bounds.height, (view.top + view.height) * scale) - top,
  };
}

/** A restored or removed outermost script changes Blockly's scroll limits during Undo.
 * Keep the preview reachable through replay, then release it when the user pans back onto the normal canvas.
 */
export function reserveReplayViewport(workspace, destination) {
  const manager = workspace.getMetricsManager();
  const original = manager.getScrollMetrics;
  const ownMethod = Object.hasOwn(manager, "getScrollMetrics");
  const start = manager.getViewMetrics(true);
  // Keep the reservation in workspace units. Blockly requests bounds in either pixels or workspace units.
  let reserved = includeView(start, {
    ...start,
    left: destination.left / workspace.scale,
    top: destination.top / workspace.scale,
  });
  let replaying = true;
  let released = false;

  function release() {
    released = true;
    if (manager.getScrollMetrics !== measure) return;
    if (ownMethod) manager.getScrollMetrics = original;
    else delete manager.getScrollMetrics;
  }

  function measure(inWorkspaceUnits, ...args) {
    const bounds = original.call(this, inWorkspaceUnits, ...args);
    if (released) return bounds;
    const scale = inWorkspaceUnits ? 1 : workspace.scale;
    if (!replaying) {
      const view = manager.getViewMetrics(inWorkspaceUnits);
      const moved = Math.abs(view.left - reserved.left * scale) > 1 || Math.abs(view.top - reserved.top * scale) > 1;
      if (
        moved &&
        view.left >= bounds.left &&
        view.top >= bounds.top &&
        view.left + view.width <= bounds.left + bounds.width &&
        view.top + view.height <= bounds.top + bounds.height
      ) {
        release();
        return bounds;
      }
    }
    return includeView(bounds, reserved, scale);
  }

  manager.getScrollMetrics = measure;
  workspace.resizeContents();
  return {
    release,
    finish() {
      if (!replaying) return;
      reserved = manager.getViewMetrics(true);
      replaying = false;
    },
  };
}
