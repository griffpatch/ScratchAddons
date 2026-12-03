import BlockFlasher from "./block-flasher.js";
import { getNavigationHistory } from "./navigation-history.js";
import * as BlockScrolling from "./block-scrolling.js";

/** Reveal a rendered block, its ID, or an { id, targetId } search result. */
export default class BlockNavigation {
  constructor(addon, getTopInset = () => 0) {
    this.addon = addon;
    this.getTopInset = getTopInset;
    this.addon.tab.traps.getBlockly().then((blockly) => {
      this.blockly = blockly;
      BlockScrolling.initializeSmoothScrolling(blockly);
    });
    this.vm = this.addon.tab.traps.vm;
    this.navigationHistory = getNavigationHistory(addon.tab);
  }

  getEditingTarget() {
    return this.vm.runtime.getEditingTarget();
  }

  cancelNavigation() {
    this.navigationRequest?.abort();
    this.navigationRequest = null;
    clearTimeout(this.flashTimer);
    BlockFlasher.clearSelectionEffect(this);
  }

  /** Resolves the occurrence on its sprite before measuring or highlighting it. */
  async scrollBlockIntoView(blockOrId, instant = false, onSpriteSwitch = null) {
    this.cancelNavigation();
    this.navigationHistory.cancelRestore();
    const request = new AbortController();
    this.navigationRequest = request;

    const occurrence = blockOrId?.targetId ? blockOrId : null;
    const didSpriteSwitch = occurrence && occurrence.targetId !== this.getEditingTarget()?.id;
    if (didSpriteSwitch) {
      if (!this.vm.runtime.getTargetById(occurrence.targetId)) return;
      this.navigationHistory.beginJump();
      this.vm.setEditingTarget(occurrence.targetId);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (request.signal.aborted || this.addon.self.disabled) return;
    if (occurrence && occurrence.targetId !== this.getEditingTarget()?.id) return;

    const workspace = this.addon.tab.traps.getWorkspace();
    if (!workspace) return;
    const block = occurrence
      ? workspace.getBlockById(occurrence.id)
      : typeof blockOrId === "string"
        ? workspace.getBlockById(blockOrId)
        : blockOrId;
    if (!block) return;

    if (didSpriteSwitch) onSpriteSwitch?.();
    const scrolled = await this.scrollBlockIntoViewIfNeeded(
      workspace,
      block,
      instant || didSpriteSwitch,
      request.signal,
      didSpriteSwitch
    );
    if (request.signal.aborted || this.addon.self.disabled) return;
    if (scrolled) this.blockly?.hideChaff();

    this.flashTimer = setTimeout(
      () => {
        if (!request.signal.aborted && !this.addon.self.disabled) BlockFlasher.selectionEffect(block, this);
      },
      scrolled ? 50 : 0
    );
  }

  /**
   * Scroll a block into view if it's not fully visible
   * @param {any} workspace - Blockly workspace
   * @param {any} block - The block to scroll to
   * @param {boolean} instant - If true, skip smooth scrolling animation
   * @param {AbortSignal} [signal] - Cancels the scroll when the search is replaced or cleared
   * @returns {Promise<boolean>} - True if scrolling occurred
   */
  async scrollBlockIntoViewIfNeeded(workspace, block, instant = false, signal, switched = false) {
    if (!switched) this.navigationHistory.beginJump();
    const result = await BlockScrolling.scrollBlockIntoViewIfNeeded(
      workspace,
      block,
      32,
      Math.max(48, this.getTopInset(workspace)),
      instant,
      signal
    );
    if (!signal?.aborted) this.navigationHistory.viewportChanged();
    return result.scrolled;
  }
}
