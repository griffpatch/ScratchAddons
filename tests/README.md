# Five tests, one GitHub check

Can a change to shared code quietly break an addon? Try this from the repository root with Node.js 24.

```sh
node --test tests/editor.test.mjs
```

There is nothing to install beyond Node. The [tests](editor.test.mjs) run the extension's Redux bridge, its addon API and the **Do not shift pasted items** userscript. A tiny store takes the place of Scratch so we can choose exactly when the editor starts. No Scratch account, network requests or browser are needed.

## What would I see in Scratch?

| Try this | What the test checks |
| --- | --- |
| Open Costumes and press B for Brush with keyboard shortcuts enabled. | An addon that starts before Scratch hears each tab change once. |
| Open a project with Thumbnail uploader enabled. | The addon can wait for the project to finish loading, even if Scratch is still starting. |
| Enable Thumbnail uploader after the project loads. | The addon can use the loaded project without waiting for another edit. |
| Copy a shape and paste twice with Do not shift pasted items enabled. | The addon resets the shift after each paste. |
| Turn the addon on, off and on again while editing a costume. | Scratch gets its usual shift back while the addon is off. Old shifts are cleared on re-enable. |

The first three examples check the messages that addons rely on. The last two check the offset that controls where the next copy goes. Try the gestures in Scratch to check the actual buttons, shortcuts and artwork.

## See a real bug come and go

Before [the Redux startup fix](https://github.com/ScratchAddons/ScratchAddons/pull/9180), an early listener could miss both tab changes and a wait could fail with “Redux is unavailable”. The first demo run substitutes just the two historical Redux files from `a44b2ecf` on the runner. The second runs the same tests with the current files. Compare the two runs in Actions.

The [workflow](../.github/workflows/regression-demo.yml) runs one job on pull requests into `codex/regression-demo-base`. Open the run summary to see failures first and expand the passing tests if needed. Node prints the full details in the log. No workflow comments are posted.

## Add another example

Start with something a Scratcher can do. Explain what they might see, how the test recreates it and what the fix changes or preserves. Check that the test fails for the right reason before the fix and passes afterwards. Add it to the same file to keep one command and one check.
