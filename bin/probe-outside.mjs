#!/usr/bin/env node
// probe-outside: calls the published ports from this computer, as a visitor would.
//
//   probe-outside.mjs <machine> <host:port> [<machine> <host:port> ...]
//
// Docker's own proxy accepts on a published port even when nothing behind it does, so a connection proves nothing:
// this waits for an answer to a request.
import net from "node:net";

for await (const _ of process.stdin) { /* nothing to read */ }
const args = process.argv.slice(2);
const pairs = Array.from({ length: args.length / 2 }, (_, i) => [args[i * 2], args[i * 2 + 1]]);
const call = (target) => new Promise((done) => {
  const [host, port] = target.split(":");
  const s = net.connect({ host, port: Number(port) }, () => s.write(`GET / HTTP/1.0\r\nHost: ${host}\r\n\r\n`));
  const end = (ok) => { s.destroy(); done(ok); };
  s.setTimeout(4000, () => end(false));
  s.on("data", () => end(true));
  s.on("error", () => end(false));
  s.on("close", () => done(false));
});
const routes = await Promise.all(pairs.map(async ([machine, target]) => ({ to: `${machine} (${target})`, ok: await call(target) })));
console.log(JSON.stringify({ machine: "internet", up: true, routes }));
