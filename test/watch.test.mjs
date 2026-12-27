// The drift check on the real engine, with the stand-in for docker: `npm run demo:drift` does it on real containers.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { watch } from "../src/watch.mjs";
import { pair, place, skip } from "./fake/place.mjs";

async function released(t) {
  const p = place(t);
  p.write(pair());
  await p.go(true);
  p.asked.length = 0;
  p.stop = (n) => { const s = p.docker(); s[n].up = false; p.set(s); };
  return p;
}

test("silent while nothing differs; a difference is asked about on the second look, and put back", { skip }, async (t) => {
  const p = await released(t);
  const good = p.docker();
  assert.equal((await p.look()).state, "fine");
  p.stop("api-1");
  assert.equal((await p.look()).state, "suspect");
  assert.equal(p.asked.length, 0);
  assert.equal((await p.look(true)).state, "back");
  assert.ok(p.asked[0].notes.includes("api-1: it is not running"));
  assert.ok(p.asked[0].notes.includes("putting it back would start again: api-1"));
  assert.deepEqual(p.docker(), good);
  assert.equal((await p.look()).state, "fine");
});

test("something that mends itself is never asked about", { skip }, async (t) => {
  const p = await released(t);
  const good = p.docker();
  p.stop("api-1");
  assert.equal((await p.look()).state, "suspect");
  p.set(good);
  assert.equal((await p.look()).state, "fine");
  assert.equal(p.asked.length, 0);
});

test("left as it is, it is not asked again until something else differs", { skip }, async (t) => {
  const p = await released(t);
  p.stop("api-1");
  await p.look();
  assert.equal((await p.look(false)).state, "left");
  assert.equal((await p.look()).state, "known");
  p.stop("web-1");
  assert.equal((await p.look()).state, "suspect");
  assert.equal((await p.look(false)).state, "left");
  assert.equal(p.asked.length, 2);
  assert.equal(p.docker()["api-1"].up, false);
});

test("putting it back counts only for what was asked about", { skip }, async (t) => {
  const p = await released(t);
  p.stop("api-1");
  await p.look();
  assert.equal((await p.look(() => p.stop("web-1"))).state, "refused");
  assert.equal(p.docker()["api-1"].up, false);
});

test("a running machine taken off its network is seen, and joined to it again", { skip }, async (t) => {
  const p = await released(t);
  const good = p.docker(), s = p.docker();
  s["api-1"].on = [];
  p.set(s);
  await p.look();
  assert.equal((await p.look(true)).state, "back");
  assert.ok(p.asked[0].notes.includes("putting it back would connect api-1 to infra-pair_web-to-api again"));
  assert.ok(p.asked[0].notes.includes("putting it back would leave alone: web-1"));
  assert.deepEqual(p.docker(), good);
});

test("when Docker is right and a program does not answer, it says so and offers no way back", { skip }, async (t) => {
  const p = await released(t);
  p.deaf(true);
  await p.look();
  assert.equal((await p.look(true)).state, "left");
  assert.equal(p.asked[0].options[0].label, "I have seen it");
  assert.match(p.asked[0].notes.at(-1), /would change nothing/);
});

test("a file edited and not released is no drift, and a release under way is not looked at", { skip }, async (t) => {
  const p = await released(t);
  p.write(pair("4001"));
  assert.equal((await p.look()).state, "fine");
  writeFileSync(join(dirname(p.file), ".releases/releasing"), String(process.pid));
  p.stop("api-1");
  assert.equal((await p.look()).state, "busy");
  writeFileSync(join(dirname(p.file), ".releases/releasing"), "999999");
  assert.equal((await p.look()).state, "suspect");
});

test("with no good release there is nothing to compare with", { skip }, async (t) => {
  const p = place(t);
  p.write(pair());
  mkdirSync(join(dirname(p.file), ".releases"));
  await assert.rejects(p.look(), /run neuron-infra release first/);
});

test("the command: --once looks until it knows, and its exit says whether all is well", { skip }, async (t) => {
  const p = await released(t);
  const run = (...args) => spawnSync("node", [join(import.meta.dirname, "../bin/neuron-infra.mjs"), "watch", p.file, ...args], { encoding: "utf8" });
  const fine = run("--once");
  assert.match(fine.stdout, /^\d\d:\d\d {2}As released: every route answers\.\n$/);
  assert.equal(fine.status, 0);
  const wrong = run("--every", "0");
  assert.match(wrong.stderr, /--every: minutes/);
  assert.equal(wrong.status, 1);
});

test("the loop says a thing once, and looks again soon after a first sight", { skip }, async (t) => {
  const p = await released(t);
  const said = [], slept = [];
  const stop = new Error("enough");
  await assert.rejects(watch(p.file, {
    every: 60_000, again: 10, say: (l) => said.push(l.slice(7)), desk: () => {},
    sleep: async (ms) => { slept.push(ms); if (slept.length === 2) p.stop("api-1"); if (slept.length === 3) throw stop; },
  }), stop);
  assert.deepEqual(slept, [60_000, 60_000, 10]);
  assert.deepEqual(said, ["As released: every route answers."]);
});
