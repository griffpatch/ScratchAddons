import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import startPasteAddon from "../addons/disable-paste-offset/userscript.js";
import ReduxHandler from "../addon-api/content-script/ReduxHandler.js";

const source = await readFile(new URL("../content-scripts/load-redux.js", import.meta.url), "utf8");

// Scratch keeps track of things like the selected tab and whether a project has loaded
// in a store called Redux. Addons can ask what is happening now or listen for changes.
// These examples use the real Scratch Addons code that passes that information along.
// A small store stands in for Scratch so we can control which starts first.
// We check what reaches the addon. The buttons and shortcuts need a separate browser check.
function setup(t) {
  // Run the page script in its own window and expose its bridge to the addon API.
  const window = {};
  runInNewContext(source, {
    window,
    document: { documentElement: {} },
    SVGElement: class {},
    EventTarget: globalThis.EventTarget,
    CustomEvent: globalThis.CustomEvent,
    immediatelyRunFunctionInMainWorld: (inject) => inject(),
  });
  globalThis.__scratchAddonsRedux = window.__scratchAddonsRedux;
  t.after(() => delete globalThis.__scratchAddonsRedux);

  return (initial, update = (_, action) => action.state) => {
    let state = initial;
    const enhance = window.__REDUX_DEVTOOLS_EXTENSION_COMPOSE__();
    const createStore = enhance(() => ({
      getState: () => state,
      dispatch(action) {
        state = update(state, action);
        return action;
      },
    }));
    return createStore();
  };
}

// In Scratch, enable Costume editor keyboard shortcuts, open a project and switch
// to Costumes. Press B for Brush. If the addon starts too early, it can miss the
// switch to Costumes and pressing B may do nothing.
//
// Here we start listening first. Then Scratch switches from Code to Costumes and an
// addon switches back. We expect one notice per switch, with the old and new tabs.
//
// Fix #9180 lets addons start listening before Scratch has a store. When the store
// starts, it sends changes to those same listeners.
test("an addon that starts early hears each tab change once", { timeout: 3000 }, async (t) => {
  const createStore = setup(t);
  const redux = new ReduxHandler();
  const events = [];
  redux.addEventListener("statechanged", ({ detail }) => events.push(detail));
  const ready = redux.initialize();
  const initial = { tab: "code" };
  const store = createStore(initial);
  await ready;
  assert.equal(redux.state, initial);

  const first = { type: "CHANGE_TAB", state: { tab: "costumes" } };
  const second = { type: "CHANGE_TAB", state: { tab: "code" } };
  assert.equal(store.dispatch(first), first);
  redux.dispatch(second);
  assert.equal(redux.state, second.state);
  assert.equal(events.length, 2, "Expected two tab changes, one for Costumes and one for Code");
  assert.deepEqual(events, [
    { action: first, prev: initial, next: first.state },
    { action: second, prev: first.state, next: second.state },
  ]);
});

// In Scratch, open one of your projects with Thumbnail uploader enabled. The addon
// waits for the project before adding its menu next to Set Thumbnail. If the wait
// fails while Scratch is starting, that menu may never appear.
//
// Here we start the wait before the store exists. We simulate a project loading,
// a tab change and the project becoming ready. We also ask waitForState to check
// only project updates, then make one more update to prove it has stopped checking.
//
// Fix #9180 makes waitForState wait for Scratch's first real state before checking
// the project. Previously it could give up with "Redux is unavailable".
test("a project wait survives startup, ignores tab changes and stops once ready", { timeout: 3000 }, async (t) => {
  const createStore = setup(t);
  const redux = new ReduxHandler();
  const checked = [];
  const loaded = redux.waitForState(
    (state) => {
      checked.push(state.project);
      return state.project === "ready";
    },
    { actions: "LOAD_PROJECT" }
  );
  await setImmediate();
  assert.deepEqual(checked, []);

  const store = createStore({ project: "loading" });
  await setImmediate();
  assert.deepEqual(checked, ["loading"]);
  store.dispatch({ type: "CHANGE_TAB", state: { project: "loading", tab: "code" } });
  store.dispatch({ type: "LOAD_PROJECT", state: { project: "loading" } });
  store.dispatch({ type: "LOAD_PROJECT", state: { project: "ready" } });
  await loaded;
  store.dispatch({ type: "LOAD_PROJECT", state: { project: "later" } });
  assert.deepEqual(checked, ["loading", "loading", "ready"]);
});

// In Scratch, turn on Thumbnail uploader after your project has loaded. You should
// not have to edit the project or change tabs just to make the menu appear.
//
// Here the project is ready before the addon starts. We send no more updates.
// The addon must check the current project once and finish waiting.
//
// This already worked before #9180. The fix keeps it working because Scratch has
// already signalled that its state is available by the time the addon asks.
test("an addon that starts late can use the loaded project straight away", { timeout: 3000 }, async (t) => {
  const createStore = setup(t);
  const initial = { project: "ready" };
  createStore(initial);
  const redux = new ReduxHandler();
  const ready = t.mock.fn((state) => state.project === "ready");
  await redux.waitForState(ready);
  assert.equal(ready.mock.callCount(), 1);
  assert.equal(ready.mock.calls[0].arguments[0], initial);
});

// Scratch normally moves each pasted copy a little further across the costume.
// Model just the counter behind that movement. The real addon must send the
// instruction to reset it through the same Redux connection as Scratch.
async function openCostume(t, enabledLate = false) {
  const createStore = setup(t);
  const clipboard = "scratch-paint/clipboard/";
  const store = createStore(enabledLate ? 2 : 0, (offset, action) => {
    if (action.type === clipboard + "SET") return 1;
    if (action.type === clipboard + "CLEAR_PASTE_OFFSET") return 0;
    if (action.type === clipboard + "INCREMENT_PASTE_OFFSET") return offset + 1;
    return offset;
  });
  const self = Object.assign(new globalThis.EventTarget(), { disabled: false, enabledLate });
  const redux = new ReduxHandler();
  await startPasteAddon({ addon: { self, tab: { redux } } });
  return {
    offset: store.getState,
    copy: () => store.dispatch({ type: clipboard + "SET" }),
    paste: () => store.dispatch({ type: clipboard + "INCREMENT_PASTE_OFFSET" }),
    setDisabled(disabled) {
      self.disabled = disabled;
      self.dispatchEvent(new globalThis.Event(disabled ? "disabled" : "reenabled"));
    },
  };
}

// In Costumes, copy a shape and paste it twice with "Do not shift pasted items"
// enabled. The second copy should still line up with the original.
// We send the two offset increases Scratch makes when pasting. The addon
// cancels each increase so the next paste starts at the same position.
test("pasting twice keeps both copies aligned with the original", { timeout: 3000 }, async (t) => {
  const costume = await openCostume(t);
  costume.copy();
  assert.equal(costume.offset(), 0, "The first paste should line up with the copied shape");
  costume.paste();
  assert.equal(costume.offset(), 0, "The next copy would move away from the original");
  costume.paste();
  assert.equal(costume.offset(), 0, "Repeated pastes should keep the same starting point");
});

// Try turning the addon on after pasting, then off and on again, without
// closing the costume. An old offset could move the next copy unexpectedly.
// We start with two offsets already counted. Enabling clears them. Disabling
// restores Scratch's usual first step and leaves later increases alone.
test("toggling restores normal pasting and clears old offsets", { timeout: 3000 }, async (t) => {
  const costume = await openCostume(t, true);
  assert.equal(costume.offset(), 0, "Turning on the addon should clear the previous offset");
  costume.setDisabled(true);
  assert.equal(costume.offset(), 1, "Turning off the addon should restore Scratch's first step");
  costume.paste();
  assert.equal(costume.offset(), 2, "Scratch should control the offset while the addon is off");
  costume.setDisabled(false);
  assert.equal(costume.offset(), 0, "Re-enabling should align the next paste with the original");
});
