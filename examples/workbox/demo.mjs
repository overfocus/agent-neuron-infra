#!/usr/bin/env node
// A local rehearsal of the map's audit: stand-in services on the ports the
// example declares, then one engine run. Nothing here is deployment: it is the
// smallest thing that makes the trace say the map is true.

import { spawn } from "node:child_process";
import http from "node:http";
import net from "node:net";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findEngine } from "../../src/engine.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const NETWORK = resolve(HERE, "workbox.network.json");
const INPUTS = resolve(HERE, "inputs.jsonl");
const TRACE = resolve(HERE, "trace.json");
const PORTS = [8080, 8081, 3000, 3001, 4282, 4283, 15432, 16379];
const HTTP_PORTS = [18080, 18081];

function listen(port) {
  return new Promise((resolveP, reject) => {
    const server = net.createServer((socket) => {
      socket.on("error", () => {});
      socket.end("workbox stand-in\n");
    });
    server.once("error", (err) => reject(new Error(`port ${port}: ${err.code ?? err.message}`)));
    server.listen(port, "127.0.0.1", () => resolveP(server));
  });
}

// The engine calls an `http` neuron with POST, so the stand-in accepts POST and
// answers the way a small API would.
function listenHttp(port) {
  return new Promise((resolveP, reject) => {
    const server = http.createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, path: req.url }));
      });
    });
    server.once("error", (err) => reject(new Error(`port ${port}: ${err.code ?? err.message}`)));
    server.listen(port, "127.0.0.1", () => resolveP(server));
  });
}

const servers = [];
try {
  for (const port of PORTS) servers.push(await listen(port));
  for (const port of HTTP_PORTS) servers.push(await listenHttp(port));
  console.log(`demo: ${servers.length} stand-in services on ${[...PORTS, ...HTTP_PORTS].join(", ")}`);

  const engine = findEngine();
  if (!engine) {
    console.error("demo: no neuron-engine found (set NEURON_ENGINE, put it on PATH, or check out agent-neuron beside this repo)");
    process.exit(2);
  }
  // Spawned, not spawnSync: the stand-in servers are in THIS process, so a
  // synchronous engine run would block the event loop that answers them.
  const status = await new Promise((resolveP, reject) => {
    const child = spawn(engine, ["run", NETWORK, "--inputs", INPUTS, "--trace", TRACE], {
      stdio: ["ignore", "inherit", "inherit"],
    });
    child.on("error", reject);
    child.on("close", (code) => resolveP(code));
  });
  if (!existsSync(TRACE)) {
    throw new Error("the engine wrote no trace; the run did not start (the message above says why)");
  }

  const trace = JSON.parse(readFileSync(TRACE, "utf8"));
  const counts = {};
  for (const event of trace.events) counts[event.type] = (counts[event.type] ?? 0) + 1;
  console.log(`\ntrace: ${TRACE}`);
  console.log(`events: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", ")}`);
  for (const event of trace.events) {
    if (event.type === "error") console.log(`  error at ${event.neuron}: ${event.message}`);
    if (event.type === "answer") {
      const report = JSON.stringify(event.payload?.data ?? event.payload);
      console.log(`  ${event.from} answered ${report.length > 110 ? `${report.slice(0, 107)}...` : report}`);
    }
  }
  console.log(`\nengine run: ${status === 0 ? "finished" : `exited ${status}`}`);
  process.exitCode = status ?? 1;
} catch (err) {
  console.error(`demo: ${err.message}`);
  process.exitCode = 1;
} finally {
  await Promise.all(servers.map((s) => new Promise((done) => s.close(done))));
}
