import assert from "node:assert/strict";
import test from "node:test";

// Simulate the part of Blockly that chooses which block to move. A shadow
// (such as a number input) can hand the drag to its parent.
class BlockDragStrategy {
  constructor(shadow = false) {
    this.parent = {};
    this.block = { isShadow: () => shadow, getParent: () => this.parent };
  }
  startDrag(event) {
    this.single = event.ctrlKey || event.metaKey || event.altKey;
    return this.block.isShadow() ? this.parent : this.block;
  }
  endDrag(event, action) {
    this.action = action;
  }
}

const Blockly = { Gesture: class {}, dragging: { BlockDragStrategy }, Events: { setGroup() {} } };
globalThis.document = { addEventListener() {} };
const { load, setDuplication, setCherryPicking } = await import("../addons/block-duplicate/module.js");
delete globalThis.document;
await load({ tab: { traps: { getBlockly: () => Blockly } } });

const pointer = (altKey = false) => ({ altKey, ctrlKey: false, metaKey: false });

test("Plain and Alt drags return the moving block even after Duplicate is disabled", () => {
  const drag = new BlockDragStrategy();
  setDuplication(true);
  assert.equal(drag.startDrag(pointer()), drag.block);
  assert.equal(drag.startDrag(pointer(true)), drag.block);
  assert.equal(drag.single, false);
  setDuplication(false);
  assert.equal(drag.startDrag(pointer()), drag.block);
});

test("Grab single block changes the modifier but keeps the native drag target", () => {
  const drag = new BlockDragStrategy();
  setCherryPicking(true);
  assert.equal(drag.startDrag(pointer()), drag.block);
  assert.equal(drag.single, true);
  setCherryPicking(false);
  assert.equal(drag.startDrag(pointer()), drag.block);
  assert.equal(drag.single, false);
});

test("Dragging a shadow returns the parent chosen by Blockly", () => {
  const drag = new BlockDragStrategy(true);
  assert.equal(drag.startDrag(pointer()), drag.parent);
});

test("Dropping a block on the trash passes on the delete action", () => {
  const drag = new BlockDragStrategy();
  const deletion = Symbol("delete");
  drag.endDrag(pointer(), deletion);
  assert.equal(drag.action, deletion);
});
