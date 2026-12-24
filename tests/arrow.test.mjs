import assert from "node:assert/strict";
import test from "node:test";
import start from "../addons/editor-number-arrow-keys/userscript.js";

// Click the 10 in "move 10 steps" and press Up. Blockly 13 stops the key
// at the input, so a listener waiting for it to bubble never changes the 10.
// Model both editors. Listening on the way down must change the value just once.
test("Up and Down change a block number even when Scratch stops the key at the input", async (t) => {
  const listeners = [];
  const body = {
    addEventListener(type, handler, options) {
      if (type === "keydown") listeners.push({ handler, capture: options === true || options?.capture });
    },
  };
  globalThis.document = { body };
  t.after(() => delete globalThis.document);
  const settings = { regular: "one" };
  const addon = { self: { disabled: false }, settings: { get: (key) => settings[key] } };
  await start({ addon });

  for (const stopsAtInput of [false, true]) {
    const events = [];
    const target = {
      className: "blocklyHtmlInput",
      classList: { contains: (name) => name === "blocklyHtmlInput" },
      value: "10",
      dispatchEvent: (event) => events.push(event.type),
    };
    function press(key) {
      for (const { handler, capture } of listeners) {
        if (capture || !stopsAtInput) handler({ key, target, preventDefault() {} });
      }
    }
    settings.regular = "one";
    addon.self.disabled = false;
    press("ArrowUp");
    assert.equal(target.value, "11");
    press("ArrowDown");
    assert.equal(target.value, "10");
    // A step of zero must leave a partly typed decimal alone and send no edit.
    settings.regular = "none";
    target.value = "10.000";
    press("ArrowUp");
    assert.equal(target.value, "10.000");
    settings.regular = "one";
    addon.self.disabled = true;
    press("ArrowUp");
    assert.equal(target.value, "10.000");
    assert.deepEqual(events, ["input", "input"]);
  }
});
