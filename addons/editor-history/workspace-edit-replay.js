import { animateScrollTo, scrollPosFromOffset } from "../../libraries/common/cs/block-scrolling.js";
import { flashDeparture, glideMove, movingParts, travelBounds } from "./replay-motion.js";
import { prepareReplayOutline } from "./replay-outline.js";
import { reserveReplayViewport } from "./replay-viewport.js";
import { blockEditPreview, nextEditGroup, viewForEdit, viewForOutline } from "./undo-preview.js";

// A wider field can bump a neighbouring script in the same undo group. Only the control was edited.
function visualEdits(events, group) {
  const edits = group.filter((event) => event.type !== events.BLOCK_MOVE || !event.reason?.includes("bump"));
  return edits.length && edits.every((event) => event.type === events.BLOCK_CHANGE && event.element === "field")
    ? edits
    : group;
}

/** Select existing shapes that are about to change value or disappear during native replay. */
function blocksBeforeEdit(workspace, Blockly, group, redo) {
  const fieldsOnly = group.every((event) => {
    if (event.type !== Blockly.Events.BLOCK_CHANGE || event.element !== "field") return false;
    const field = workspace.getBlockById(event.blockId)?.getField(event.name);
    return field instanceof Blockly.FieldTextInput || field instanceof Blockly.FieldDropdown;
  });
  const removal = redo ? Blockly.Events.BLOCK_DELETE : Blockly.Events.BLOCK_CREATE;
  const ids = fieldsOnly
    ? group.map((event) => event.blockId)
    : group
        .filter((event) => event.type === removal && !event.wasShadow)
        .flatMap((event) => event.ids ?? [event.blockId]);
  return Array.from(new Set(ids), (id) => workspace.getBlockById(id)).filter(Boolean);
}

// Install once per Blockly instance. Other addons can wrap the same method in either load order.
const patchedBlocks = new WeakSet();
const replaying = new WeakSet();

function replayWithoutBumping(Blockly, workspace, redo) {
  const prototype = Blockly.BlockSvg.prototype;
  if (!patchedBlocks.has(prototype)) {
    const original = prototype.bumpNeighbours;
    prototype.bumpNeighbours = function (...args) {
      if (!replaying.has(this.workspace)) return original.apply(this, args);
    };
    patchedBlocks.add(prototype);
  }

  replaying.add(workspace);
  try {
    workspace.undo(redo);
    Blockly.renderManagement.triggerQueuedRenders(workspace);
  } finally {
    replaying.delete(workspace);
  }
}

/** The preview delays a single native command. Blockly still owns both edit stacks. */
export class WorkspaceEditReplay {
  static supported(workspace, Blockly) {
    const metrics = workspace.getMetricsManager?.();
    return (
      typeof Blockly.BlockSvg?.prototype.bumpNeighbours === "function" &&
      typeof Blockly.renderManagement?.triggerQueuedRenders === "function" &&
      typeof Blockly.getFocusManager === "function" &&
      typeof workspace.getUndoStack === "function" &&
      typeof workspace.getRedoStack === "function" &&
      typeof metrics?.getScrollMetrics === "function" &&
      typeof metrics.getViewMetrics === "function"
    );
  }

  constructor(workspace, Blockly, vm, host, history, refresh, settings) {
    Object.assign(this, { workspace, Blockly, vm, host, history, refresh, settings });
  }

  cancel() {
    this.correction?.abort();
    this.correction = null;
    this.pending?.request.abort();
    this.pending = null;
    this.viewport?.finish();
  }

  reset() {
    this.workspace.getCanvas()?.querySelector(":scope > .sa-find-replay-outline")?.remove();
    this.cancel();
    this.viewport?.release();
    this.viewport = null;
  }

  applyEdit(redo, group, preview, alreadyShown = false) {
    const { workspace, Blockly } = this;
    const before = workspace.getMetrics();
    // Blockly focuses the nearest remaining block on disposal, which can scroll across the entire sprite.
    const focus = Blockly.getFocusManager();
    const element = focus.getFocusedNode()?.getFocusableElement();
    const removal = redo ? Blockly.Events.BLOCK_DELETE : Blockly.Events.BLOCK_CREATE;
    if (
      element &&
      group.some(
        (event) => event.type === removal && workspace.getBlockById(event.blockId)?.getSvgRoot().contains(element)
      )
    ) {
      focus.focusNode(workspace);
    }
    const showOutline =
      (this.flash || this.frame) && prepareReplayOutline(workspace, Blockly.Events, group, redo, alreadyShown);
    // Flush the replay's queued layout before a later spacing move can invalidate Redo.
    replayWithoutBumping(Blockly, workspace, redo);
    // Native focus or changing scroll limits can move the camera during replay. Restore
    // the last painted frame synchronously before deciding whether the real outline needs a pan.
    const after = workspace.getMetrics();
    if (Math.abs(after.viewLeft - before.viewLeft) > 0.5 || Math.abs(after.viewTop - before.viewTop) > 0.5) {
      const { sx, sy } = scrollPosFromOffset({ left: before.viewLeft, top: before.viewTop }, after);
      workspace.scrollbar.set(sx, sy);
    }
    // Restored blocks and edited fields take their final size during the native render.
    if (!showOutline) return;
    const block = this.frame && preview?.id && !preview.movedBlock && workspace.getBlockById(preview.id);
    const preferred = block ? viewForEdit(workspace, { ...preview, point: block.getRelativeToSurfaceXY() }) : undefined;
    showOutline((rect) => {
      if (!this.frame) return;
      const view = viewForOutline(workspace, rect, preferred, preview?.to);
      if (!view) return;
      this.viewport?.release();
      this.viewport = reserveReplayViewport(workspace, view);
      const { sx, sy } = scrollPosFromOffset(view, workspace.getMetrics());
      const correction = (this.correction = new AbortController());
      const interrupt = () => correction.abort();
      const options = { passive: true, capture: true, signal: correction.signal };
      document.addEventListener("pointerdown", interrupt, options);
      document.addEventListener("wheel", interrupt, options);
      document.addEventListener("keydown", interrupt, options);
      return animateScrollTo(workspace, sx, sy, correction.signal).then(() => {
        const show = !correction.signal.aborted;
        correction.abort();
        if (this.correction === correction) {
          this.viewport?.finish();
          this.correction = null;
        }
        return show;
      });
    }, this.flash);
  }

  async run(redo, repeat = false) {
    // A second deliberate command finishes the first, then reads the updated native stack.
    this.pending?.finish(true);
    const { workspace, Blockly, vm, history, host, settings } = this;
    this.frame = settings.get("frame-edits");
    this.flash = settings.get("flash-edits");
    const animateMoves = settings.get("animate-moves");
    // Complete any ordinary edit's render before taking responsibility for the replay.
    Blockly.renderManagement.triggerQueuedRenders(workspace);
    const stack = () => (redo ? workspace.getRedoStack() : workspace.getUndoStack());
    const depth = stack().length;
    if (!depth) return;
    const head = stack().at(-1);
    history.cancelRestore();
    history.record();
    this.reset();
    const group = visualEdits(Blockly.Events, nextEditGroup(stack(), redo));
    if (!this.frame && !this.flash && !animateMoves) {
      this.applyEdit(redo, group);
      this.refresh();
      return;
    }
    const before = blocksBeforeEdit(workspace, Blockly, group, redo);
    const preview =
      blockEditPreview(workspace, Blockly.Events, group, redo) ??
      (before.length
        ? {
            id: before[0].id,
            ids: before.map((block) => block.id),
            point: before[0].getRelativeToSurfaceXY(),
          }
        : undefined);
    const parts = preview?.moving || preview?.movedBlock ? movingParts(preview) : null;
    if (parts) Object.assign(preview, travelBounds(workspace, parts));
    const view = workspace.getMetrics();
    const destination = this.frame && viewForEdit(workspace, preview);
    const departure = this.frame && viewForEdit(workspace, preview, true);
    if (this.frame)
      this.viewport = reserveReplayViewport(workspace, destination ?? { left: view.viewLeft, top: view.viewTop });
    const showDeparture =
      ((parts?.size && (this.flash || animateMoves)) || (before.length && this.flash)) &&
      !repeat &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!destination && !showDeparture) {
      try {
        this.applyEdit(redo, group, preview);
      } finally {
        this.viewport?.finish();
      }
      this.refresh();
      return;
    }

    const landing = destination || { left: view.viewLeft, top: view.viewTop };
    const target = vm.editingTarget;
    const request = new AbortController();
    let alreadyShown = false;
    const finish = (immediate = false) => {
      if (request.signal.aborted) return;
      const current =
        vm.editingTarget === target &&
        host.parentElement?.offsetWidth &&
        !host.hidden &&
        stack().length === depth &&
        stack().at(-1) === head;
      // A second command can arrive midway through the pan. Land the first edit before applying it.
      if (current && immediate && this.frame) {
        const { sx, sy } = scrollPosFromOffset(landing, workspace.getMetrics());
        workspace.scrollbar.set(sx, sy);
      }
      this.cancel();
      if (!current) return;
      this.applyEdit(redo, group, preview, alreadyShown);
      history.viewportChanged();
      this.refresh();
    };
    this.pending = { request, finish };
    const interrupt = (event) => {
      if (!host.contains(event.target)) this.cancel();
    };
    const options = { capture: true, passive: true, signal: request.signal };
    document.addEventListener("pointerdown", interrupt, options);
    document.addEventListener("wheel", interrupt, options);
    // Code shortcuts are handled on the workspace before bubbling to the document.
    document.addEventListener(
      "keydown",
      (event) => {
        // Pressing Ctrl again is the beginning of a second Undo, not an interruption.
        if (!["Control", "Meta", "Shift", "Alt"].includes(event.key)) interrupt(event);
      },
      { signal: request.signal }
    );
    try {
      if (repeat) {
        finish(true);
        return;
      }
      const panTo = (position) => {
        if (!position) return;
        const { sx, sy } = scrollPosFromOffset(position, workspace.getMetrics());
        return animateScrollTo(workspace, sx, sy, request.signal);
      };
      if (showDeparture && parts) {
        const start = departure || { left: view.viewLeft, top: view.viewTop };
        const sharedView = Math.hypot(start.left - landing.left, start.top - landing.top) < 1;
        await panTo(sharedView ? destination : departure);
        if (request.signal.aborted) return;
        if (this.flash) await flashDeparture(workspace, parts.keys(), request.signal);
        if (request.signal.aborted) return;
        if (sharedView && animateMoves) {
          alreadyShown = await glideMove(workspace, parts, request.signal);
          finish();
          return;
        }
      }
      if (this.frame) await panTo(landing);
      if (showDeparture && before.length && !request.signal.aborted) {
        alreadyShown = await flashDeparture(workspace, before, request.signal, group);
      }
      finish();
    } finally {
      if (this.pending?.request === request) this.cancel();
    }
  }
}
