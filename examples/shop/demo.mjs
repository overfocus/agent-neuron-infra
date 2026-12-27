#!/usr/bin/env node
// Builds the shop in Docker, audits it, breaks it twice, and removes it. Everything it makes is called infra-shop.
// It fails if an audit says anything but what was really broken.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { audit, build, compose, makeSecrets, sayReport } from "../../src/run.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const { spec, paths } = build(join(here, "shop.infra.json"));
const docker = (...args) => spawnSync("docker", args, { encoding: "utf8" });
const mine = ["--filter", "label=com.docker.compose.project=infra-shop", "--quiet"];
const there = [docker("ps", "--all", ...mine), docker("volume", "ls", ...mine)];
if (there.some((r) => r.status !== 0)) { console.error(`Docker did not answer: ${there.find((r) => r.status !== 0).stderr ?? "is it installed?"}`); process.exit(1); }
if (there.some((r) => r.stdout.trim())) { console.error("An infra-shop is already here, and this demo would remove it. Remove it yourself first: neuron-infra down examples/shop/shop.infra.json --volumes"); process.exit(1); }

const look = (title) => { const r = audit(paths); console.log(`\n== ${title}\n${sayReport(r)}`); return r; };
try {
  makeSecrets(spec, here);
  if (compose(paths, ["--progress", "quiet", "up", "--detach", "--wait", "--wait-timeout", "90"])) throw new Error("the machines did not start");
  const up = look("Everything up");
  assert.deepEqual([up.true, up.answered], [true, up.routes]);
  // The file gives the proxy no route to the database, so there must not be one.
  const undeclared = JSON.parse(spawnSync("node", [join(here, "../../bin/probe-inside.mjs"), "infra-shop", "edge-1", "127.0.0.1:8080", "postgres-1:5432"], { input: "", encoding: "utf8" }).stdout);
  assert.deepEqual(undeclared.routes.map((r) => r.ok), [true, false]);
  console.log("edge-1 cannot reach postgres-1: the file gives it no route there.");

  compose(paths, ["--progress", "quiet", "stop", "--timeout", "2", "postgres-1"]);
  const db = look("The database is stopped");
  assert.deepEqual(db.down.map((d) => d.machine), ["postgres-1"]);
  assert.deepEqual(db.broken.map((b) => `${b.from}>${b.to}`).sort(), ["api-1>postgres-1:5432", "api-2>postgres-1:5432"]);

  compose(paths, ["--progress", "quiet", "up", "--detach", "--wait", "--wait-timeout", "90"]);
  // The machine still runs, and every port of it still answers: only the way from web to api is gone.
  docker("network", "disconnect", "infra-shop_web-to-api", "infra-shop-web-2-1");
  const cut = look("web-2 is cut off from the API servers");
  assert.deepEqual(cut.down, []);
  assert.deepEqual(cut.broken.map((b) => `${b.from}>${b.to}`).sort(), ["web-2>api-1:4000", "web-2>api-2:4000"]);
} finally {
  compose(paths, ["--progress", "quiet", "down", "--volumes", "--timeout", "2"]);
}
console.log("\nThe shop is removed.");
