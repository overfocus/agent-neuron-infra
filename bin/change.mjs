#!/usr/bin/env node
// change: the steps around a release that are not an audit or a person.
//
//   change.mjs plan  <store> <id>          asks a person, with what Docker would really change
//   change.mjs apply <store> <id>          the only step that changes anything, and only on the words the desk sent
//   change.mjs look  <store> <good>        what differs from the good release, for `compare`
//   change.mjs compare <store> <good>      that and an audit in: quiet, or a person is asked
//   change.mjs judge <store> <id> [good]   an audit in: the release is good, or a person is asked about going back
import { apply, changes, differs, drift, mark, nothing, remember, sayChanges } from "../src/release.mjs";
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
    if (said === "seen") return null;
    const c = await changes(store, id);
    if (said !== words(id, c)) throw new Error(String(said).startsWith(`apply ${id} over `) ? "what runs has changed since you were asked, so nothing was applied" : "that was not an approval of this release, so nothing was applied");
    const problem = await apply(store, id, signal);
    return { payload: { release: id, ...(problem ? { problem } : {}) } };
  });
} else if (step === "look") {
  await stdin();
  console.log(JSON.stringify({ look: await changes(store, id) }));
} else if (step === "compare") {
  const { inputs } = await stdin();
  const c = inputs.find((i) => i.look).look, report = inputs.find((i) => i.routes !== undefined);
  const { lines, mend, about } = differs(c, report);
  const was = drift(store);
  // Seen for the first time, or left on purpose: say nothing.
  const first = about !== was.now;
  remember(store, { now: about, suspect: about !== null && first, ...(about === null ? { left: null } : {}) });
  if (about !== null && !first && about !== was.left) {
    const notes = [...lines, ...mend.map((l) => `putting it back would ${l}`), ...(mend.length ? [] : ["Docker runs exactly what was released, so putting it back would change nothing: look at the program itself"])];
    const options = mend.length ? [{ id: "apply", label: "Put it back", text: words(id, c) }] : [{ id: "apply", label: "I have seen it", text: "seen" }];
    console.log(JSON.stringify({ title: `Something differs from release ${id}, and nobody released it`, notes, options, about }));
  }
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
  console.error("change: usage: change.mjs plan | apply | look | compare | judge <store> <id> [good]");
  process.exit(2);
}
