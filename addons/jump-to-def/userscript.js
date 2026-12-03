import BlockNavigation from "../../libraries/common/cs/block-navigation.js";
export default async function ({ addon, msg, console }) {
  const utils = new BlockNavigation(addon);

  const Blockly = await addon.tab.traps.getBlockly();

  function jumpToBlockDefinition(block) {
    let findProcCode = block.getProcCode();

    let topBlocks = addon.tab.traps.getWorkspace().getTopBlocks();
    for (const root of topBlocks) {
      if (root.type === "procedures_definition") {
        let label = root.getChildren()[0];
        let procCode = label.getProcCode();
        if (procCode && procCode === findProcCode) {
          utils.scrollBlockIntoView(root);
          return;
        }
      }
    }
  }

  Object.defineProperty(Blockly.Gesture.prototype, "jumpToDef", {
    get() {
      return !addon.self.disabled && !Blockly.Gesture.prototype.exploreBlocks;
    },
  });

  const doBlockClickMethodName = Blockly.registry ? "doBlockClick" : "doBlockClick_";
  const originalBlockClick = Blockly.Gesture.prototype[doBlockClickMethodName];
  Blockly.Gesture.prototype[doBlockClickMethodName] = function (...args) {
    const event = Blockly.registry ? this.mostRecentEvent : this.mostRecentEvent_;
    if (this.jumpToDef && event && (event.button === 1 || event.shiftKey)) {
      let block = Blockly.registry ? this.startBlock : this.startBlock_;
      for (; block; block = block.getSurroundParent()) {
        if (block.type === "procedures_call") {
          jumpToBlockDefinition(block);
          return;
        }
      }
    }

    return originalBlockClick.apply(this, args);
  };

  addon.tab.createBlockContextMenu(
    (items, block) => {
      if (!addon.self.disabled && block.type === "procedures_call") {
        // Check if find-bar is active via its Blockly.Gesture property
        if (Blockly.Gesture.prototype.jumpToDef) {
          items.push({
            enabled: true,
            text: msg("to-def"),
            callback: () => jumpToBlockDefinition(block),
          });
        }
      }
      return items;
    },
    { blocks: true, flyout: true }
  );
}
