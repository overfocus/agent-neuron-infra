import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { auditOf, composeOf, mapOf } from "../src/build.mjs";
import { checkProfile } from "../src/map.mjs";
import { makeSecrets } from "../src/run.mjs";
import { checkSpec } from "../src/spec.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const shop = () => JSON.parse(readFileSync(join(ROOT, "examples/shop/shop.infra.json"), "utf8"));

test("the example has no problems, and its map passes the profile", () => {
  assert.deepEqual(checkSpec(shop()), []);
  assert.deepEqual(checkProfile(mapOf(shop(), "bin")), []);
});

for (const [name, change, says] of [
  ["a route to a port nobody listens on", (s) => { s.routes[0].port = 3001; }, /web does not listen on 3001/],
  ["a route to no machine", (s) => { s.routes[0].to = "cache"; }, /no machine is called "cache"/],
  ["routes in a circle", (s) => { s.routes.push({ from: "postgres", to: "edge", port: 8080 }); }, /is a circle/],
  ["an image with no version", (s) => { s.machines.web.image = "registry.example:5000/web"; }, /name a version/],
  ["an image called latest", (s) => { s.machines.web.image = "web:latest"; }, /name a version/],
  ["a password in the file", (s) => { s.machines.postgres.env = { POSTGRES_PASSWORD: "hunter2" }; }, /use secrets/],
  ["two machines on one volume", (s) => { s.machines.postgres.count = 2; }, /write to one volume/],
  ["two machines on one published port", (s) => { s.machines.edge.count = 2; }, /one machine can hold a port/],
  ["a field it does not know", (s) => { s.machines.web.replicas = 3; }, /unknown field "replicas"/],
]) test(`refused: ${name}`, () => {
  const s = shop();
  change(s);
  assert.ok(checkSpec(s).some((f) => says.test(f)), checkSpec(s).join("\n") || "nothing was found");
});

test("a route is one line in the file, and an arrow, a dial, a network and a start order", () => {
  const s = shop();
  const without = { ...s, routes: s.routes.filter((r) => r.from !== "api") };
  const dials = (x, id) => auditOf(x, "bin").neurons.find((n) => n.id === id).run.at(-1);
  assert.ok(mapOf(s, "bin").links.some((l) => l.from === "api-1" && l.to === "postgres-1" && l.label === "tcp/5432"));
  assert.equal(dials(s, "api-1"), "postgres-1:5432");
  assert.equal(composeOf(s, "..").services["api-1"].depends_on["postgres-1"].condition, "service_healthy");
  assert.ok(!mapOf(without, "bin").links.some((l) => l.to === "postgres-1" && l.from.startsWith("api")));
  assert.equal(dials(without, "api-1"), "127.0.0.1:4000");
  assert.equal(composeOf(without, "..").services["api-1"].depends_on, undefined);
});

test("machines with no route between them share no network", () => {
  const { services } = composeOf(shop(), "..");
  assert.deepEqual(services["edge-1"].networks.filter((n) => services["postgres-1"].networks.includes(n)), []);
});

test("a secret is made once, for your eyes only, and is in nothing built", () => {
  const dir = mkdtempSync(join(tmpdir(), "infra-secret-"));
  try {
    assert.deepEqual(makeSecrets(shop(), dir), ["postgres-password"]);
    const at = join(dir, ".secrets/postgres-password");
    assert.equal(statSync(at).mode & 0o777, 0o600);
    writeFileSync(at, "kept");
    assert.deepEqual(makeSecrets(shop(), dir), []);
    assert.equal(readFileSync(at, "utf8"), "kept");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the report: true only when every machine is up and every route answers", () => {
  const report = (inputs) => JSON.parse(spawnSync("node", [join(ROOT, "bin/report.mjs")], { input: JSON.stringify({ inputs }), encoding: "utf8" }).stdout);
  const web = (ok) => ({ machine: "web-1", up: true, routes: [{ to: "127.0.0.1:3000", ok: true }, { to: "api-1:4000", ok }] });
  assert.deepEqual(report([web(true)]), { true: true, machines: 1, routes: 1, answered: 1, down: [], broken: [] });
  assert.deepEqual(report([web(false)]).broken, [{ from: "web-1", to: "api-1:4000" }]);
  const down = report([{ machine: "web-1", up: false, why: "it is not running", routes: [{ to: "api-1:4000", ok: false }] }]);
  assert.equal(down.true, false);
  assert.deepEqual(down.broken, []);
});
