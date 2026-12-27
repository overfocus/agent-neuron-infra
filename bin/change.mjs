#!/usr/bin/env node
// change: the steps around a release that are not an audit or a person.
//
//   change.mjs plan  <store> <id>          asks a person, with what Docker would really change
//   change.mjs apply <store> <id>          the only step that changes anything, and only on the words the desk sent
//   change.mjs judge <store> <id> [good]   an audit in: the release is good, or a person is asked about going back
import { apply, changes, mark, nothing, sayChanges } from "../src/release.mjs";
import { serve } from "../src/serve.mjs";

const [step, store, id, good] = process.argv.slice(2);
const words = (to, c) => `apply ${to} over ${c.seen}`;
const ask = (title, notes, to, c, label) => console.log(JSON.stringify({ title, notes, options: [{ id: "apply", label, text: words(to, c) }] }));
const stdin = async () => JSON.parse(await new Response(process.stdin).text());

if (step === "plan") {
  await stdin();
  const c = await changes(store, id);
  if (!nothing(c)) ask(`Release ${id}`, sayChanges(c), id, c, "Apply this");
} else if (step === "apply") {
  // A reply of `error` says "I did nothing", which the engine keeps apart from `unknown`, "it may have happened".
  serve(async (said, _inputs, { signal }) => {
    const c = await changes(store, id);
    if (said !== words(id, c)) throw new Error(String(said).startsWith(`apply ${id} over `) ? "what runs has changed since you were asked, so nothing was applied" : "that was not an approval of this release, so nothing was applied");
    const problem = await apply(store, id, signal);
    return { payload: { release: id, ...(problem ? { problem } : {}) } };
  });
} else if (step === "judge") {
  const report = await stdin();
  const [c, back] = await Promise.all([changes(store, id), good ? changes(store, good) : null]);
  // Every route can answer while Docker still runs something else, so both are asked.
  if (report.true && nothing(c)) mark(store, "good", id);
  else if (good) {
    ask(`Release ${id} did not pass its audit. Go back to ${good}?`, [
      ...report.down.map((d) => `${d.machine}: ${d.why}`),
      ...report.broken.map((b) => `${b.from} cannot reach ${b.to}`),
      ...(nothing(c) ? [] : ["not everything in the release is running"]),
      ...sayChanges(back).map((l) => `going back would ${l}`),
      "what is stored in volumes does not go back",
    ], good, back, `Go back to ${good}`);
  }
} else {
  console.error("change: usage: change.mjs plan | apply | judge <store> <id> [good]");
  process.exit(2);
}
