// Whole releases on the real engine, with a stand-in for docker: `npm run demo:release` does them on real containers.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { answer, seat } from "../src/desk.mjs";
import { findEngine } from "../src/engine.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const skip = findEngine() ? false : "needs neuron-engine";
process.env.PATH = `${join(HERE, "fake")}${delimiter}${process.env.PATH}`;
const { outcome, plan, release } = await import("../src/run.mjs");
const { prepare } = await import("../src/release.mjs");

const pair = (port = "4000") => ({
  version: 0, name: "pair",
  machines: {
    web: { image: "web:1", command: ["serve", "3000"], listens: [3000] },
    api: { image: "api:1", command: ["serve", port], listens: [4000] },
  },
  routes: [{ from: "web", to: "api", port: 4000 }],
});

/** A folder with an infra file and a Docker of its own. */
function place(t) {
  const dir = mkdtempSync(join(tmpdir(), "infra-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  process.env.DOCKER_CONFIG = dir; // the one variable of the stand-in that reaches it through the engine
  const file = join(dir, "pair.infra.json"), at = join(dir, "state.json");
  const asked = [];
  return {
    file, asked,
    write: (spec) => writeFileSync(file, JSON.stringify(spec)),
    docker: () => JSON.parse(readFileSync(at, "utf8")),
    set: (s) => writeFileSync(at, JSON.stringify(s)),
    die: () => writeFileSync(join(dir, "die"), ""),
    go: (...says) => release(file, { desk: async (url, item) => {
      asked.push(item.payload);
      const say = says.shift();
      if (typeof say === "function") say();
      await answer(seat(url), { item: item.id, ...(say ? { kind: "choose", option: "apply" } : { kind: "no" }) });
    } }),
  };
}

test("approved, applied and audited; then the same file asks nothing", { skip }, async (t) => {
  const p = place(t);
  p.write(pair());
  assert.equal((await p.go(true)).outcome, "good");
  assert.deepEqual(Object.keys(p.docker()).sort(), ["api-1", "web-1"]);
  assert.equal((await p.go()).outcome, "same");
  assert.equal(p.asked.length, 1);
});

test("no is no, and typed words are not an approval", { skip }, async (t) => {
  const p = place(t);
  p.write(pair());
  assert.equal((await p.go(false)).outcome, "declined");
  // The desk takes no typed words here. A signal that brought some anyway changes nothing.
  const { store, id } = prepare(pair(), dirname(p.file));
  const step = spawnSync("node", [join(HERE, "../bin/change.mjs"), "apply", store, id], { encoding: "utf8", input: '{"v":1,"type":"hello","neuron":"apply"}\n{"type":"signal","re":1,"payload":"yes, apply it"}\n' });
  assert.match(step.stdout, /"type":"(error|quiet)"/);
  assert.throws(() => p.docker(), /ENOENT/);
});

test("an approval does not count once something else has changed", { skip }, async (t) => {
  const p = place(t);
  p.write(pair());
  await p.go(true);
  p.write({ ...pair(), machines: { ...pair().machines, web: { ...pair().machines.web, count: 2 } } });
  const r = await p.go(() => { const s = p.docker(); s["api-1"].up = false; p.set(s); });
  assert.equal(r.outcome, "refused");
  assert.match(r.why, /changed since you were asked/);
  assert.equal(p.docker()["web-2"], undefined);
});

test("a release that fails its audit is undone when the person says so, and only then", { skip }, async (t) => {
  const p = place(t);
  p.write(pair());
  await p.go(true);
  const good = p.docker();
  p.write(pair("4001"));
  const left = await p.go(true, false);
  assert.equal(left.outcome, "bad");
  assert.deepEqual(left.report.broken.map((b) => b.to).sort(), ["api-1:4000", "its own port 4000"]);
  assert.notDeepEqual(p.docker(), good);
  p.write(pair("4002"));
  const back = await p.go(true, true);
  assert.equal(back.outcome, "back");
  assert.equal(back.back.true, true);
  assert.deepEqual(p.docker(), good);
});

test("an apply cut off halfway is unknown, is not tried again, and the next plan starts from what is there", { skip }, async (t) => {
  const p = place(t);
  p.write(pair());
  p.die();
  assert.equal((await p.go(true)).outcome, "unknown");
  assert.deepEqual(Object.keys(p.docker()), ["web-1"]);
  assert.deepEqual((await plan(p.file)).lines, ["make: api-1", "leave alone: web-1"]);
  assert.equal((await p.go(true)).outcome, "good");
});

test("the plan says what restarts because of what it depends on", { skip }, async (t) => {
  const p = place(t);
  p.write(pair());
  await p.go(true);
  p.write({ ...pair(), machines: { ...pair().machines, api: { ...pair().machines.api, image: "api:2" } } });
  assert.deepEqual((await plan(p.file)).lines, ["replace api-1: image api:1 → api:2", "restart: web-1 (they depend on what is replaced)"]);
});

test("a question nobody answers in time is not an approval, and not a failed plan", () => {
  const events = [
    { type: "answer", from: "plan", payload: { type: "json", data: {} } },
    { type: "error", from: "plan", neuron: "approve", code: "timeout", message: "no answer" },
  ];
  assert.deepEqual(outcome(events), { outcome: "declined" });
});

test("no secret's value is in a release", { skip }, async (t) => {
  const p = place(t);
  const s = pair();
  s.machines.api.secrets = { "api-key": "API_KEY_FILE" };
  p.write(s);
  await p.go(true);
  const value = readFileSync(join(dirname(p.file), ".secrets/api-key"), "utf8");
  const kept = spawnSync("grep", ["-rl", value, join(dirname(p.file), ".releases")], { encoding: "utf8" });
  assert.equal(kept.stdout, "");
  assert.ok(readdirSync(join(dirname(p.file), ".releases")).length > 0);
});
