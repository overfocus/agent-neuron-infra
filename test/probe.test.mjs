import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PROBE = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/probe.mjs");

function probe(args, stdin = "{}") {
  return new Promise((resolveP) => {
    const child = spawn(process.execPath, [PROBE, ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => resolveP({ code, out, err }));
    child.stdin.end(stdin);
  });
}

function listener() {
  return new Promise((resolveP) => {
    const server = net.createServer((socket) => socket.end());
    server.listen(0, "127.0.0.1", () => resolveP(server));
  });
}

test("a probe answers a report for a route that answers", async () => {
  const server = await listener();
  const port = server.address().port;
  const { code, out, err } = await probe(["tcp", `127.0.0.1:${port}`]);
  await new Promise((done) => server.close(done));
  assert.equal(code, 0, err);
  const report = JSON.parse(out);
  assert.equal(report.probe, "ok");
  assert.deepEqual(report.routes.map((r) => [r.route, r.ok]), [[`tcp/127.0.0.1:${port}`, true]]);
});

test("a route that does not answer fails the call", async () => {
  const server = await listener();
  const port = server.address().port;
  await new Promise((done) => server.close(done));
  const { code, err } = await probe(["tcp", `127.0.0.1:${port}`]);
  assert.equal(code, 1);
  assert.match(err, /failed/);
});

test("bad arguments are refused, not guessed", async () => {
  const { code, err } = await probe(["tcp"]);
  assert.equal(code, 2);
  assert.match(err, /usage/);
});
