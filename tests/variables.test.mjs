import assert from "node:assert/strict";
import test from "node:test";
import startScope from "../addons/swap-local-global/userscript.js";

// Right-click a variable or list block. Without getVars(), the old menus throw.
// Give each block its Scratch variable model and check the actions use that model.
function dataBlock(field, id) {
  const variable = { getId: () => id, name: field, type: field === "LIST" ? "list" : "", isLocal: true };
  return {
    type: field === "LIST" ? "data_addtolist" : "data_setvariableto",
    getFieldValue: (key) => (key === field ? id : null),
    workspace: { getVariableMap: () => ({ getVariableById: (key) => (key === id ? variable : null) }) },
    getVarModels: () => [variable],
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
  const tools = new DevTools(
    { tab, self: {} },
    (key) => key,
    (key) => key
  );
  await tools.addContextMenus();
  globalThis.window = { prompt: () => "Bonus" };
  t.after(() => delete globalThis.window);
  const replace = t.mock.method(tools, "doReplaceVariable", () => {});
  for (const field of ["VARIABLE", "LIST"]) {
    const block = dataBlock(field, field + "-id");
    const swap = menus.flatMap((menu) => menu([], block)).find((item) => item.text === "swap");
    replace.mock.resetCalls();
    swap.callback();
    assert.deepEqual(replace.mock.calls.at(-1).arguments, [field + "-id", "Bonus", field === "LIST" ? "list" : ""]);
  }
});
