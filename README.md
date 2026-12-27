# Scratch Addons · Blockly 13 regression examples

These are the local checks for [Scratch Addons #9258](https://github.com/ScratchAddons/ScratchAddons/issues/9258). Each fix was tested separately against [f8a49f84](https://github.com/ScratchAddons/ScratchAddons/commit/f8a49f84afed4640408f5925346096a75e2a11c7). The images compare the same Scratch Editor 16.1.0 action before and after each fix.

| Demo | PR commit | Node test | Passing before → after |
| --- | --- | --- | --- |
| [Block dragging](demos/dragging.png) | [aca06ef1](https://github.com/griffpatch/ScratchAddons/commit/aca06ef1cd0dc403719196b6562808c807674776) | [drag.test.mjs](tests/drag.test.mjs) | 0/4 → 4/4 |
| [Pen color picker](demos/colour-picker.png) | [64cd0751](https://github.com/griffpatch/ScratchAddons/commit/64cd0751f56aa5bba6ad7ad7e6734ccb0fa3fcb6) | [colour.test.mjs](tests/colour.test.mjs) | 1/2 → 2/2 |
| [Insert blocks by name](demos/block-search.png) | [43ea29c1](https://github.com/griffpatch/ScratchAddons/commit/43ea29c15f3cb7a98baefdf7dd76e5d675bd2c1f) | [search.test.mjs](tests/search.test.mjs) | 0/1 → 1/1 |
| [Variables and lists](demos/variables.png) | [fa2cae44](https://github.com/griffpatch/ScratchAddons/commit/fa2cae44256ebabaed3c90b50761606b57f7aa58) | [variables.test.mjs](tests/variables.test.mjs) | 0/2 → 2/2 |
| [Arrow key incrementation](demos/arrow-keys.png) | [d4535a90](https://github.com/griffpatch/ScratchAddons/commit/d4535a90116bc0d3b83612d1028cb65ab8c56b82) | [arrow.test.mjs](tests/arrow.test.mjs) | 0/1 → 1/1 |

## Run a test

In a local checkout of the PR you want to check, download the matching file above into a tests folder at the repository root. Run it with Node.js 24. No npm install is needed. For example, for the drag PR run

```sh
node --test tests/drag.test.mjs
```

The same file can be run in a separate checkout of the upstream base to reproduce the failure. This evidence branch contains only the examples. The addon code comes from the checkout being tested.

The Node tests simulate the relevant Blockly calls. The screenshots and hands-on steps cover what happens in the editor. Separate local browser checks used Chrome 158 and Firefox 152 on Windows with Scratch Editor 15.4.0 and 16.1.0. For block search, single-step Undo and shortcut handling while editing text are separate known issues.

Code and tests prepared with help from Codex.
