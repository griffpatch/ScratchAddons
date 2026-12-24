import assert from "node:assert/strict";
import test from "node:test";
import startScope from "../addons/swap-local-global/userscript.js";

// Right-click a variable or list block. Blockly 13 removed getVars(), so
// Scratch lost both menu options. Give the real menus just the fields Scratch
// still provides and check they use the ID of the item we clicked.
function dataBlock(field, id) {
  return {
    type: field === "LIST" ? "data_addtolist" : "data_setvariableto",
    getFieldValue: (key) => (key === field ? id : null),
    workspace: { getVariableMap: () => ({ getVariableById: (key) => key === id && { isLocal: true } }) },
  };
}

test("A sprite's variable and list can both be converted to For all sprites", async (t) => {
  class Blocks {
    ScratchBlocks = {};
  }
  globalThis.document = { querySelector: () => ({ instance: { stateNode: new Blocks() } }) };
  t.after(() => delete globalThis.document);
  let menu;
  const tab = {
    traps: { getBlockly: async () => ({}), getInternalKey: () => "instance" },
    createBlockContextMenu: (handler) => {
      menu = handler;
    },
  };
  await startScope({ addon: { tab, self: {} }, msg: (key) => key });
  for (const field of ["VARIABLE", "LIST"]) {
    assert.ok(menu([], dataBlock(field, "private")).some((item) => item.text === "to-global"));
  }
});

test("Developer tools offers Swap for the variable or list we clicked", async (t) => {
  globalThis.PointerEvent = class {};
  t.after(() => delete globalThis.PointerEvent);
  const { default: DevTools } = await import("../addons/editor-devtools/DevTools.js");
  const blockly = {
    utils: { userAgent: {} },
    ContextMenuRegistry: { registry: { register() {} }, ScopeType: {} },
  };
  const menus = [];
  const tab = {
    traps: { getBlockly: async () => blockly },
    createBlockContextMenu: (handler) => menus.push(handler),
  };
  const tools = new DevTools({ tab, self: {} }, null, (key) => key);
  await tools.addContextMenus();
  for (const field of ["VARIABLE", "LIST"]) {
    const block = dataBlock(field, field + "-id");
    assert.ok(menus.flatMap((menu) => menu([], block)).some((item) => item.text === "swap"));
    assert.equal(tools.selVarID, field + "-id");
  }
});
