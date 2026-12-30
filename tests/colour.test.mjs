import assert from "node:assert/strict";
import test from "node:test";
import install from "../addons/color-picker/code-editor.js";

// Clicking a Pen swatch used to flash the picker and close it before you could type.
// Simulate Scratch opening it by block (older editor) or by field (Blockly 13).
for (const position of ["showPositionedByBlock", "showPositionedByField"]) {
  test(`Pen keeps one picker open and follows sliders in the ${position === "showPositionedByField" ? "new" : "older"} editor`, async (t) => {
    const modern = position === "showPositionedByField";
    let opens = 0;
    let row;
    const content = {
      classList: new Set(),
      insertBefore: (element) => (row = element),
      querySelector(selector) {
        if (selector === "button.scratchEyedropper") return { parentElement: content };
        return row?.children.find((input) => selector.includes("code-" + input.type));
      },
    };
    globalThis.document = {
      querySelector: content.querySelector,
      createElement() {
        return Object.assign(new globalThis.EventTarget(), {
          children: [],
          appendChild(child) {
            this.children.push(child);
          },
        });
      },
    };
    t.after(() => delete globalThis.document);

    const DropDownDiv = {
      showPositionedByField: () => opens++,
      showPositionedByBlock: () => opens++,
      getContentDiv: () => content,
      getOwner: () => field,
      repositionForWindowResize() {},
    };
    class FieldColourSlider {
      color = "#cc2233";
      showEditor_() {
        DropDownDiv[position](this);
      }
      getValue() {
        return this.color;
      }
      doValueUpdate_(color) {
        this.color = color;
        if (!modern) this.updateDom_();
      }
      updateDom_() {}
      activateEyedropperInternal_() {
        FieldColourSlider.activateEyedropper_((color) => this.doValueUpdate_(color));
      }
    }
    const tab = {
      traps: { getBlockly: () => ({ DropDownDiv, FieldColourSlider }) },
      displayNoneWhileDisabled(element) {
        element.hidden = addon.self.disabled;
      },
      scratchClass: (name, { others }) => others,
    };
    const addon = { tab, self: { disabled: false } };
    await install({ addon, msg: (key) => key });
    const field = new FieldColourSlider();
    let sliderColor;
    if (modern) {
      // Scratch now records Undo on close. An immediate commit adds a second Undo.
      field.setIntermediateValue = field.doValueUpdate_;
      field.updateSliderValues = () => (sliderColor = field.getValue());
    }
    field.showEditor_();
    assert.equal(opens, 1, "opening twice closes the native Pen picker");
    const [swatch, hex] = row.children;
    assert.equal(hex.value, "#cc2233");
    hex.value = "3a7";
    hex.dispatchEvent(new globalThis.Event("change"));
    assert.equal(field.getValue(), "#33aa77");
    if (modern) assert.equal(sliderColor, "#33aa77", "use the native slider preview before committing");
    field.doValueUpdate_("#265023");
    assert.equal(hex.value, "#265023");
    assert.equal(swatch.value, "#265023");

    addon.self.disabled = true;
    row = undefined;
    field.showEditor_();
    assert.equal(opens, 2);
    assert.ok(!row || row.hidden, "leave the native picker alone while disabled");
  });
}
