import { initializeSmoothScrolling } from "../../libraries/common/cs/block-scrolling.js";
import { getNavigationHistory } from "../../libraries/common/cs/navigation-history.js";
import { attachWorkspaceControls } from "./workspace-controls.js";

export default async function ({ addon, msg }) {
  const Blockly = await addon.tab.traps.getBlockly();
  initializeSmoothScrolling(Blockly);
  const history = getNavigationHistory(addon.tab);
  const host = document.createElement("div");
  host.className = "sa-find-history-host sa-editor-tab-control";
  addon.tab.displayNoneWhileDisabled(host);
  addon.tab.redux.initialize();
  const updateTab = () => {
    host.hidden = addon.tab.redux.state.scratchGui.editorTab.activeTabIndex !== 0;
  };
  addon.tab.redux.addEventListener("statechanged", ({ detail }) => {
    if (detail.action.type === "scratch-gui/navigation/ACTIVATE_TAB") updateTab();
  });
  updateTab();

  let pane;
  let controls;
  // Scratch’s workspace menu invokes Blockly directly. Route those two UI commands
  // through the same replay as the toolbar, leaving other workspaces on their native handlers.
  for (const [id, redo] of [
    ["undoWorkspace", false],
    ["redoWorkspace", true],
  ]) {
    const item = Blockly.ContextMenuRegistry?.registry?.getItem?.(id);
    if (typeof item?.callback !== "function") continue;
    const original = item.callback;
    item.callback = function (scope, ...args) {
      if (controls?.canPreview() && scope.workspace === controls.workspace) return controls.edit(redo);
      return original.call(this, scope, ...args);
    };
  }
  let stopTracking;
  function attach() {
    if (addon.self.disabled || !pane) return;
    controls = attachWorkspaceControls(addon.tab.traps.getWorkspace(), pane, host, history, addon, msg, Blockly);
    if (history.index < 0) history.record();
  }
  addon.self.addEventListener("disabled", () => {
    controls?.detach();
    controls = null;
    stopTracking?.();
  });
  const enable = () => {
    stopTracking = history.trackProject();
    attach();
  };
  addon.self.addEventListener("reenabled", enable);
  if (!addon.self.disabled) enable();

  async function mountToolbar() {
    while (true) {
      await addon.tab.waitForElement("ul[class*=gui_tab-list_]", {
        markAsSeen: true,
        reduxCondition: (state) => !state.scratchGui.mode.isPlayerOnly,
        reduxEvents: [
          "scratch-gui/mode/SET_PLAYER",
          "fontsLoaded/SET_FONTS_LOADED",
          "scratch-gui/locales/SELECT_LOCALE",
        ],
      });
      addon.tab.appendToSharedSpace({ space: "editorTabControls", element: host, order: 5 });
      updateTab();
    }
  }
  mountToolbar();

  while (true) {
    const background = await addon.tab.waitForElement('[class*="gui_blocks-wrapper_"] .blocklyMainBackground', {
      markAsSeen: true,
    });
    if (addon.tab.traps.getWorkspace()?.getParentSvg() !== background.ownerSVGElement) continue;
    controls?.detach();
    pane = background.closest('[class*="gui_blocks-wrapper_"]');
    attach();
  }
}
