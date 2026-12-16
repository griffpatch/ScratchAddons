// Node still prints the full test log and sets the exit status. This second
// reporter gives reviewers a short summary, even when an assertion fails.
export default async function* summary(events) {
  const passed = [];
  const failed = [];
  let skipped = 0;
  for await (const { type, data } of events) {
    if (type === "test:fail") {
      const error = data.details.error;
      const reason = error.cause?.message || error.message;
      failed.push(`- **${data.name}** · ${reason.split("\n")[0]}`);
    } else if (type === "test:pass") {
      if (data.skip || data.todo) skipped++;
      else passed.push(`- ${data.name}`);
    }
  }

  yield `## Scratch Addons regression tests\n\n**${passed.length} passed · ${failed.length} failed · ${skipped} skipped**\n\n`;
  if (failed.length) yield `### What failed\n\n${failed.join("\n")}\n\nSee the test log for the full comparison.\n\n`;
  if (passed.length) yield `<details><summary>Show passing tests</summary>\n\n${passed.join("\n")}\n\n</details>\n`;
  if (passed.length + failed.length === 0) throw new Error("No tests ran");
}
