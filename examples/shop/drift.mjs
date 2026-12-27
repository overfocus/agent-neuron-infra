#!/usr/bin/env node
// The drift check on the shop in Docker: things are changed by hand, and scripted answers say what to do about them.
// It works on a copy, called shop-drift, and removes it at the end.
//
//   node examples/shop/drift.mjs [--save <folder>]   also keeps the trace of each look that asked
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { answer, seat } from "../../src/desk.mjs";
import { build, compose, release } from "../../src/run.mjs";
import { look } from "../../src/watch.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const save = process.argv[2] === "--save" ? resolve(process.argv[3]) : null;
if (save) mkdirSync(save, { recursive: true });
const docker = (...args) => { const r = spawnSync("docker", args, { encoding: "utf8" }); if (r.status !== 0) throw new Error(`docker ${args.join(" ")}: ${r.stderr ?? r.error}`); return r.stdout.trim(); };
if (docker("ps", "--all", "--quiet", "--filter", "label=com.docker.compose.project=infra-shop-drift")) { console.error("An infra-shop-drift is already here, and this demo would remove it."); process.exit(1); }

const folder = mkdtempSync(join(tmpdir(), "shop-drift-"));
for (const f of ["Caddyfile", "server.py"]) cpSync(join(here, f), join(folder, f));
const spec = JSON.parse(readFileSync(join(here, "shop.infra.json"), "utf8"));
spec.name = "shop-drift";
spec.machines.edge.publish.on = 18092;
const file = join(folder, "shop.infra.json");
writeFileSync(file, JSON.stringify(spec));
const name = (m) => `infra-shop-drift-${m}-1`;
const since = (m) => docker("inspect", "--format", "{{.State.StartedAt}}", name(m));

/** Looks twice, as the watch does. `say` is the answer if it asks. */
async function twice(title, say, trace) {
  console.log(`\n== ${title}`);
  assert.equal((await look(file)).state, "suspect");
  const r = await look(file, {
    trace: save ? join(save, `${trace}.json`) : undefined,
    desk: async (url, item) => {
      console.log(`${item.payload.title}\n${item.payload.notes.map((n) => `  ${n}`).join("\n")}\n  > ${say ? item.payload.options[0].label : "No"}`);
      await answer(seat(url), { item: item.id, ...(say ? { kind: "choose", option: "apply" } : { kind: "no" }) });
    },
  });
  console.log(`=> ${r.state}`);
  return r;
}

try {
  const first = await release(file, { desk: (url, item) => answer(seat(url), { item: item.id, kind: "choose", option: "apply" }) });
  assert.equal(first.outcome, "good");
  assert.equal((await look(file)).state, "fine");
  console.log("The shop is released, and a look says nothing.");

  docker("stop", "--time", "1", name("api-2"));
  assert.equal((await twice("Somebody stops an API server", true, "stopped")).state, "back");

  docker("network", "disconnect", "infra-shop-drift_web-to-api", name("web-2"));
  const before = since("web-2");
  assert.equal((await twice("Somebody takes a web server off its network", true, "cut-off")).state, "back");
  assert.equal(since("web-2"), before, "it was connected again without a restart");

  docker("rm", "--force", name("web-1"));
  assert.equal((await twice("Somebody removes a web server, and you say to leave it", false, "left")).state, "left");
  assert.equal((await look(file)).state, "known");
  console.log("Looked again: nothing new, so nothing is asked.");
} finally {
  if (compose(build(file).paths, ["--progress", "quiet", "down", "--volumes", "--timeout", "1"]) === 0) rmSync(folder, { recursive: true, force: true });
}
console.log("\nThe shop is removed.");
