import assert from "node:assert/strict";
import test from "node:test";
import { BlockTypeInfo } from "../addons/middle-click-popup/BlockTypeInfo.js";

test("Ctrl+Space can build search results without reusing palette block IDs", () => {
  // Ctrl+Space used to stop before showing search when Blockly 13 removed the flyout method.
  // Simulate a palette with one block and capture what the addon sends back to the workspace.
  const block = {
    type: "motion_ifonedgebounce",
    getOutputShape: () => null,
    getColour: () => "#4c97ff",
    getColourSecondary: () => "#4280d7",
    getColourTertiary: () => "#3373cc",
  };
  const workspace = { getFlyout: () => ({ getWorkspace: () => ({ getTopBlocks: () => [block] }) }) };
  const Blockly = {
    serialization: {
      blocks: {
        save(source) {
          assert.equal(source, block);
          return { type: source.type, id: "palette" };
        },
        append(state, target) {
          assert.equal(target, workspace);
          return state;
        },
      },
    },
    scratchBlocksUtils: { stripIds: ({ type }) => ({ type }) },
  };

  const [result] = BlockTypeInfo.getBlocks(Blockly, {}, workspace);
  assert.deepEqual(result.createBlock().createWorkspaceForm(), { type: block.type });
});
