import { showSpriteTransition } from "./sprite-transition.js";
import { attachSpriteHistory } from "./sprite-history.js";
import { WorkspaceEditReplay } from "./workspace-edit-replay.js";

export function attachWorkspaceControls(workspace, pane, host, history, addon, msg, Blockly) {
  const el = document.createElement("div");
  el.className = "sa-find-workspace-controls";
  const more = document.createElement("button");
  more.type = "button";
  more.className = "sa-find-history-toggle";
  more.textContent = "⋯";
  more.setAttribute("aria-label", msg("history-controls"));
  more.setAttribute("aria-controls", "sa-find-history-actions");
  const actions = document.createElement("div");
  actions.className = "sa-find-history-actions";
  actions.id = "sa-find-history-actions";
  el.append(more, actions);
  const expanded = () => more.getAttribute("aria-expanded") === "true";
  const close = () => more.setAttribute("aria-expanded", "false");
  close();
  more.addEventListener("click", () => more.setAttribute("aria-expanded", String(!expanded())));
  const outside = (event) => {
    if (expanded() && !el.contains(event.target)) close();
  };
  el.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && expanded()) {
      event.stopPropagation();
      more.focus();
      close();
    }
  });
  el.addEventListener("focusout", (event) => {
    if (!el.contains(event.relatedTarget)) close();
  });
  document.addEventListener("pointerdown", outside, true);
  function group(label) {
    const group = document.createElement("div");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", label);
    actions.append(group);
    return group;
  }
  function action(group, label, path, run) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", label);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("aria-hidden", "true");
    const line = document.createElementNS(svg.namespaceURI, "path");
    line.setAttribute("d", path);
    svg.append(line);
    button.append(svg);
    group.append(button);
    button.addEventListener("click", () => {
      if (expanded()) {
        more.focus();
        close();
      }
      run();
      refresh();
    });
    return button;
  }
  const views = group(msg("view-history"));
  views.className = "sa-history-view-buttons";
  let transition;
  const hideTransition = () => {
    transition?.remove();
    transition = null;
  };
  function travel(direction) {
    history.travel(direction, (from, to) => {
      if (!addon.settings.get("sprite-transition")) return;
      // A compact menu closes on activation. Anchor to its toggle, or to the canvas
      // corner when the user has hidden the view buttons and travels by keyboard.
      const anchor = more.offsetWidth ? el : views.offsetWidth ? views : pane;
      transition = showSpriteTransition(anchor, from, to, direction);
      transition.onanimationend = (event) => {
        if (event.target === transition) hideTransition();
      };
    });
  }
  const back = action(views, msg("back-view"), "M9 4l-6 6 6 6M4 10h13", () => travel(-1));
  const forward = action(views, msg("forward-view"), "M11 4l6 6-6 6M16 10H3", () => travel(1));
  const edits = group(msg("edit-history"));
  const vm = addon.tab.traps.vm;
  const hasStacks = typeof workspace.getUndoStack === "function" && typeof workspace.getRedoStack === "function";
  const detachSpriteHistory = hasStacks && attachSpriteHistory(addon, workspace, Blockly.Events);
  const replay = WorkspaceEditReplay.supported(workspace, Blockly)
    ? new WorkspaceEditReplay(workspace, Blockly, vm, host, history, refresh, addon.settings)
    : null;
  const canPreview = () =>
    Boolean(replay) && ["frame-edits", "flash-edits", "animate-moves"].some((key) => addon.settings.get(key));
  function edit(redo, repeat) {
    // Disabling the last clicked button would otherwise leave keyboard focus on the page body.
    if (el.contains(document.activeElement)) Blockly.getFocusManager?.()?.focusNode(workspace);
    history.dispatchEvent(new Event("beforecommand"));
    if (canPreview()) replay.run(redo, repeat);
    else workspace.undo(redo);
  }

  function shortcut(event) {
    if (host.hidden || !pane.offsetWidth || event.altKey || event.isComposing || !(event.ctrlKey || event.metaKey))
      return;
    if (
      Blockly.browserEvents.isTargetInput(event) ||
      event.target.closest?.('input, textarea, select, [contenteditable=true], [role="search"], [role="dialog"]')
    )
      return;
    if (workspace.isDragging() || workspace.isReadOnly() || Blockly.getFocusManager?.()?.ephemeralFocusTaken()) return;
    const key = event.key.toLowerCase();
    if (!event.shiftKey && (key === "arrowleft" || key === "arrowright")) {
      event.preventDefault();
      event.stopPropagation();
      travel(key === "arrowleft" ? -1 : 1);
      return;
    }
    if (!canPreview() || (!pane.contains(event.target) && !host.contains(event.target))) return;
    if (key !== "z" && (key !== "y" || event.shiftKey)) return;
    event.preventDefault();
    event.stopPropagation();
    edit(key === "y" || event.shiftKey, event.repeat);
  }
  const undo = action(edits, Blockly.Msg.UNDO, "M8 3L3 8l5 5M4 8h7a5 5 0 0 1 0 10", () => edit(false));
  const redo = action(edits, Blockly.Msg.REDO, "M12 3l5 5-5 5M16 8H9a5 5 0 0 0 0 10", () => edit(true));

  function refresh() {
    back.disabled = history.busy || history.destination(-1) < 0;
    forward.disabled = history.busy || history.destination(1) < 0;
    undo.disabled = hasStacks && !workspace.getUndoStack().length;
    redo.disabled = hasStacks && !workspace.getRedoStack().length;
  }
  function workspaceChanged(event) {
    if (event.type === Blockly.Events.VIEWPORT_CHANGE || event.type === Blockly.Events.FINISHED_LOADING) {
      history.viewportChanged();
    } else if (event.recordUndo && !event.isUiEvent && event.blockId) {
      history.record();
    }
    refresh();
  }
  // A fresh project has no previous view until the first gesture or finder jump.
  const seedHistory = () => {
    if (history.index < 0) history.record();
  };
  pane.addEventListener("pointerdown", seedHistory, true);
  pane.addEventListener("wheel", seedHistory, { capture: true, passive: true });
  // Scratch reloads the script canvas and silently clears both stacks on workspaceUpdate.
  let refreshFrame;
  const workspaceReloaded = () => {
    hideTransition();
    replay?.reset();
    cancelAnimationFrame(refreshFrame);
    refreshFrame = requestAnimationFrame(() => {
      // Switching sprites can leave the scroll coordinates identical, so Blockly may emit no viewport change.
      if (history.index < 0) history.record();
      else history.viewportChanged();
      refresh();
    });
  };
  // Release replay scroll bounds before Scratch measures the incoming sprite.
  vm.prependListener("workspaceUpdate", workspaceReloaded);
  document.addEventListener("keydown", shortcut, true);
  host.addEventListener("pointerenter", refresh);
  host.addEventListener("focusin", refresh);
  workspace.addChangeListener(workspaceChanged);
  history.addEventListener("beforecommand", hideTransition);
  history.addEventListener("change", refresh);
  function updateButtons() {
    hideTransition();
    views.hidden = !addon.settings.get("view-buttons");
    edits.hidden = !addon.settings.get("edit-buttons");
    el.hidden = views.hidden && edits.hidden;
    close();
  }
  updateButtons();
  addon.settings.addEventListener("change", updateButtons);
  host.append(el);
  refresh();
  function detach() {
    if (detachSpriteHistory) detachSpriteHistory();
    replay?.reset();
    vm.removeListener("workspaceUpdate", workspaceReloaded);
    cancelAnimationFrame(refreshFrame);
    document.removeEventListener("keydown", shortcut, true);
    host.removeEventListener("pointerenter", refresh);
    host.removeEventListener("focusin", refresh);
    pane.removeEventListener("pointerdown", seedHistory, true);
    pane.removeEventListener("wheel", seedHistory, true);
    workspace.removeChangeListener(workspaceChanged);
    hideTransition();
    history.removeEventListener("beforecommand", hideTransition);
    history.removeEventListener("change", refresh);
    document.removeEventListener("pointerdown", outside, true);
    addon.settings.removeEventListener("change", updateButtons);
    el.remove();
  }
  return { workspace, canPreview, edit, detach };
}
