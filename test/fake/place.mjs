// A folder with an infra file, and a stand-in for docker with a state of its own: what the engine tests share.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { answer, seat } from "../../src/desk.mjs";
import { findEngine } from "../../src/engine.mjs";
import { release } from "../../src/run.mjs";
import { look } from "../../src/watch.mjs";

export const skip = findEngine() ? false : "needs neuron-engine";
process.env.PATH = `${dirname(fileURLToPath(import.meta.url))}${delimiter}${process.env.PATH}`;

export const pair = (port = "4000") => ({
  version: 0, name: "pair",
  machines: {
    web: { image: "web:1", command: ["serve", "3000"], listens: [3000] },
    api: { image: "api:1", command: ["serve", port], listens: [4000] },
  },
  routes: [{ from: "web", to: "api", port: 4000 }],
});

/** A folder with an infra file and a Docker of its own. */
export function place(t) {
  const dir = mkdtempSync(join(tmpdir(), "infra-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  process.env.DOCKER_CONFIG = dir; // the one variable of the stand-in that reaches it through the engine
  const file = join(dir, "pair.infra.json"), at = join(dir, "state.json");
  const asked = [];
  /** Answers each question in turn: true presses the button, false says no, a function does something first and then presses it. */
  const person = (says) => async (url, item) => {
    asked.push(item.payload);
    const say = says.shift();
    if (typeof say === "function") say();
    await answer(seat(url), { item: item.id, ...(say ? { kind: "choose", option: "apply" } : { kind: "no" }) });
  };
  return {
    file, asked,
    write: (spec) => writeFileSync(file, JSON.stringify(spec)),
    docker: () => JSON.parse(readFileSync(at, "utf8")),
    set: (s) => writeFileSync(at, JSON.stringify(s)),
    die: () => writeFileSync(join(dir, "die"), ""),
    deaf: (yes) => (yes ? writeFileSync(join(dir, "deaf"), "") : rmSync(join(dir, "deaf"))),
    go: (...says) => release(file, { desk: person(says) }),
    look: (...says) => look(file, { desk: person(says) }),
  };
}
