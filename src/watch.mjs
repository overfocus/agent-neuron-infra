// The drift check: does what runs still match the last good release, and does every route answer?
//
// One look is one run of the network `driftOf` makes. It asks a person only about a difference it has seen twice, a
// moment apart, so a machine that is just restarting is nobody's business; and once somebody has said to leave a
// difference, it says nothing more until the difference is another one. `.releases/drift.json` remembers both.
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { driftOf } from "./build.mjs";
import { drive, find } from "./run.mjs";
import { drift, goodOf, remember, storeOf } from "./release.mjs";

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../bin");

/**
 * One look. Resolves to { state, ... }: state is one of
 *   fine      what runs is the last good release, and every route answers
 *   suspect   something differs, seen for the first time: look again soon
 *   known     it differs as it did when somebody said to leave it
 *   left      the person said, now, to leave it (or did not answer in time: then it is asked again)
 *   back      put back; `back` is the audit after that
 *   refused   something changed while the person read, so nothing was done
 *   bad       putting it back did not work
 *   unknown   putting it back was cut off
 *   blind     it could not look; `why` says why
 *   busy      a release is under way
 */
export async function look(file, { desk, trace } = {}) {
  const store = storeOf(realpathSync(dirname(resolve(file))));
  const good = goodOf(store);
  if (!good) throw new Error("there is no good release to compare with yet: run neuron-infra release first");
  if (releasing(store)) return { state: "busy" };
  const dir = join(store, good);
  const spec = JSON.parse(readFileSync(join(dir, "infra.json"), "utf8"));
  const network = join(dir, "drift.network.json");
  writeFileSync(network, `${JSON.stringify(driftOf(spec, relative(dir, BIN), good), null, 2)}\n`);
  return { good, ...read(await drive(network, "timer", { good }, { desk, trace }), store) };
}

/** What one look came to, read off its trace. */
export function read(events, store) {
  const { of, said, why } = find(events);
  if (of("unknown", "put-back")) return { state: "unknown", why: why("put-back") };
  if (of("error", "put-back")) return { state: "refused", why: why("put-back") };
  const back = said("audit-back"), problem = said("put-back")?.problem;
  if (of("answer", "put-back")) return { state: back?.true && of("quiet", "judge-back") ? "back" : "bad", ...(back ? { back } : { why: why("audit-back") ?? "the audit gave no report" }), ...(problem ? { problem } : {}) };
  const j = said("compare");
  if (!j && !of("quiet", "compare")) return { state: "blind", why: why("look", "audit", "compare") ?? "the audit gave no report" };
  if (j) {
    // No, or the button for a difference nothing can be done about. No answer in time is not a decision.
    if (of("error", "you")) return { state: "left", asked: true };
    remember(store, { left: j.about });
    return { state: "left" };
  }
  const { suspect, left, now } = drift(store);
  return { state: !now ? "fine" : now === left ? "known" : suspect ? "suspect" : "fine" };
}

/** A release marks itself, so that a check does not take its work for drift. A mark whose program is gone is nothing. */
export function releasing(store) {
  const at = join(store, "releasing");
  if (!existsSync(at)) return false;
  try { process.kill(Number(readFileSync(at, "utf8")), 0); return true; } catch { return false; }
}
export async function whileReleasing(store, work) {
  mkdirSync(store, { recursive: true });
  const at = join(store, "releasing");
  writeFileSync(at, String(process.pid));
  try { return await work(); } finally { rmSync(at, { force: true }); }
}

const SAYS = {
  fine: () => "As released: every route answers.",
  suspect: () => null,
  known: () => "Still as you left it.",
  left: (r) => (r.asked ? "Nobody answered. It will ask again." : "Left as it is. It will ask again only if something else changes. To keep it for good, write it in the file and release."),
  back: (r) => `Put back. ${r.back.answered} of ${r.back.routes} routes answer.`,
  refused: (r) => `${r.why}.`,
  bad: (r) => `Putting it back did not work${r.problem ? ` (Docker said: ${r.problem})` : ""}. ${r.back ? `${r.back.answered} of ${r.back.routes} routes answer.` : r.why}`,
  unknown: (r) => `Putting it back was cut off (${r.why}). The next look starts from what is really running.`,
  blind: (r) => `Could not look: ${r.why}`,
  busy: () => "A release is under way. Waiting for it.",
};

/** Looks until stopped, or with `once` until it knows. Says something only when it differs from what it said last. */
export async function watch(file, { every, again = 10_000, once = false, desk, say = console.log, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  for (let last = ""; ;) {
    const r = await look(file, { desk }).catch((err) => { if (/no good release|no neuron-engine/.test(err.message)) throw err; return { state: "blind", why: err.message }; });
    const line = SAYS[r.state](r);
    if (line && line !== last) { say(`${new Date().toTimeString().slice(0, 5)}  ${line}`); last = line; }
    if (once && r.state !== "suspect") return r;
    await sleep(r.state === "suspect" || r.state === "refused" ? again : every);
  }
}
