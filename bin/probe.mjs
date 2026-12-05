#!/usr/bin/env node
// probe: the program a machine neuron runs.
//
//   probe.mjs tcp <host:port> [tcp <host:port> ...]
//   probe.mjs tls <host:port> [tls <host:port> ...]
//
// A level 0 neuron: read one JSON value on stdin, print one on stdout. Each
// declared route is dialled; the answer is a report, and a route that did not
// answer is a failure (a non-zero exit, so the engine records an error and the
// audit stops at the machine that could not reach its next hop).

import net from "node:net";
import tls from "node:tls";

const TIMEOUT = 2500;

function dial(protocol, target) {
  const split = target.lastIndexOf(":");
  if (split <= 0) throw new Error(`"${target}" is not host:port`);
  const host = target.slice(0, split);
  const port = Number(target.slice(split + 1));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`"${target}" has no port`);
  const started = Date.now();
  return new Promise((resolve, reject) => {
    let socket;
    const done = (err) => {
      clearTimeout(timer);
      socket?.destroy();
      const ms = Date.now() - started;
      if (err) reject(new Error(`${protocol}/${target} failed: ${err.message || err.code} (${ms} ms)`));
      else resolve({ route: `${protocol}/${target}`, ok: true, ms });
    };
    const timer = setTimeout(() => done(new Error("timed out")), TIMEOUT);
    if (protocol === "tls") {
      socket = tls.connect({ host, port, servername: host, timeout: TIMEOUT }, () => done());
    } else if (protocol === "tcp") {
      socket = net.connect({ host, port }, () => done());
    } else {
      clearTimeout(timer);
      reject(new Error(`unknown protocol "${protocol}" (tcp or tls)`));
      return;
    }
    socket.on("error", (err) => done(err));
    socket.on("timeout", () => done(new Error("timed out")));
  });
}

async function main() {
  // Read the payload so the engine is never blocked on us; a probe says what
  // its command says, not what the signal carried.
  for await (const _ of process.stdin) {
    // drain
  }
  const args = process.argv.slice(2);
  if (args.length === 0 || args.length % 2 !== 0) {
    console.error("probe: usage: probe.mjs tcp|tls <host:port> [...]");
    return 2;
  }
  const targets = [];
  for (let i = 0; i < args.length; i += 2) targets.push([args[i], args[i + 1]]);
  const routes = [];
  for (const [protocol, target] of targets) {
    try {
      routes.push(await dial(protocol, target));
    } catch (err) {
      console.error(`probe: ${err.message}`);
      return 1;
    }
  }
  console.log(JSON.stringify({ probe: "ok", routes }));
  return 0;
}

process.exit(await main());
