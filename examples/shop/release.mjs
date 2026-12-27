#!/usr/bin/env node
// Six releases of the shop in Docker, with the approver's answers scripted. It works on a copy, called shop-release,
// removes it at the end, and fails if anything that ran differs from what was approved.
//
//   node examples/shop/release.mjs [--save <folder>]   also keeps each release's trace
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { answer, seat } from "../../src/desk.mjs";
import { build, compose, release, sayReport } from "../../src/run.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const save = process.argv[2] === "--save" ? resolve(process.argv[3]) : null;
if (save) mkdirSync(save, { recursive: true });
const docker = (...args) => spawnSync("docker", args, { encoding: "utf8" });
const found = docker("ps", "--all", "--quiet", "--filter", "label=com.docker.compose.project=infra-shop-release");
if (found.status !== 0) { console.error("Docker did not answer. Is it running?"); process.exit(1); }
if (found.stdout.trim()) { console.error("An infra-shop-release is already here, and this demo would remove it."); process.exit(1); }

const folder = mkdtempSync(join(tmpdir(), "shop-release-"));
for (const f of ["Caddyfile", "server.py"]) cpSync(join(here, f), join(folder, f));
const file = join(folder, "shop.infra.json");
const spec = JSON.parse(readFileSync(join(here, "shop.infra.json"), "utf8"));
spec.name = "shop-release";
spec.machines.edge.publish.on = 18091;
const write = () => writeFileSync(file, JSON.stringify(spec));
const running = () => docker("ps", "--filter", "label=com.docker.compose.project=infra-shop-release", "--format", '{{.Label "com.docker.compose.service"}} {{.ID}}').stdout.trim().split("\n").sort();
/** Since when each machine runs, so a restart shows. */
const since = () => Object.fromEntries(docker("inspect", "--format", '{{index .Config.Labels "com.docker.compose.service"}}|{{.State.StartedAt}}', ...running().map((l) => l.split(" ")[1])).stdout.trim().split("\n").map((l) => l.split("|")));

/** One release; `says` answers each question in turn: true approves, false says no, a function does something first and then approves. */
async function go(title, ...says) {
  write();
  console.log(`\n== ${title}`);
  const promised = [];
  const r = await release(file, {
    trace: save ? join(save, `${title.toLowerCase().replaceAll(/[^a-z]+/g, "-")}.json`) : undefined,
    desk: async (url, item) => {
      const say = says.shift();
      const before = since(), left = item.payload.notes.map((n) => /leave alone: (.*)$/.exec(n)?.[1]).find(Boolean)?.split(", ") ?? [];
      promised.push(() => { const after = since(); for (const m of left) assert.equal(after[m], before[m], `the plan said it would leave ${m} alone, and it was restarted`); });
      console.log(`${item.payload.title}\n${item.payload.notes.map((n) => `  ${n}`).join("\n")}\n  > ${say ? item.payload.options[0].label : "No"}`);
      if (typeof say === "function") say();
      await answer(seat(url), { item: item.id, ...(say ? { kind: "choose", option: "apply" } : { kind: "no" }) });
    },
  });
  console.log([r.problem && `Docker said: ${r.problem}`, r.why, r.report && sayReport(r.report), r.back && `After going back:\n${sayReport(r.back)}`, `=> ${r.outcome}`].filter(Boolean).join("\n"));
  // A release that went back asked twice, and the second promise covers the time from its own question.
  if (r.outcome !== "refused") promised.at(-1)?.();
  return r;
}

try {
  assert.equal((await go("The first release", true)).outcome, "good");
  const first = running();
  assert.equal((await go("The same file again")).outcome, "same");

  spec.machines.web.count = 3;
  assert.equal((await go("A third web server, not approved", false)).outcome, "declined");
  assert.deepEqual(running(), first);
  assert.equal((await go("A third web server, but something stops while you read", () => docker("stop", "--time", "1", "infra-shop-release-api-2-1"))).outcome, "refused");
  assert.equal(running().length, 5);
  assert.equal((await go("A third web server, approved", true)).outcome, "good");
  const third = running();
  assert.equal(third.length, 7);
  assert.equal(third.find((l) => l.startsWith("postgres-1 ")), first.find((l) => l.startsWith("postgres-1 ")), "the database was not touched");

  spec.machines.api.command[3] = "4001"; // the file still says it listens on 4000
  const bad = await go("A wrong port, approved, then undone", true, true);
  assert.equal(bad.outcome, "back");
  assert.equal(bad.report.true, false);
  assert.equal(bad.back.true, true);
  assert.equal(running().length, 7);
} finally {
  if (compose(build(file).paths, ["--progress", "quiet", "down", "--volumes", "--timeout", "1"]) === 0) rmSync(folder, { recursive: true, force: true });
}
console.log("\nThe shop is removed.");
