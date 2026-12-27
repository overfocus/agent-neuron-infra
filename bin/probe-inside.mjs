#!/usr/bin/env node
// probe-inside: dials from inside a machine.
//
//   probe-inside.mjs <project> <machine> <host:port> [...]
//
// It starts a small container that shares the machine's network, so the names, the routes and the refusals are the
// machine's own, whatever its image holds. A route that fails is an answer, not a failed call: the report needs to hear it.
import { spawn } from "node:child_process";

const IMAGE = "alpine:3";
const [project, machine, ...targets] = process.argv.slice(2);
if (!machine || targets.length === 0) {
  console.error("probe-inside: usage: probe-inside.mjs <project> <machine> <host:port> [...]");
  process.exit(2);
}
for await (const _ of process.stdin) { /* the signal says nothing a probe needs */ }

// One line a target, in order. The targets are arguments, never part of the script.
const SCRIPT = 'for t in "$@"; do if nc -z -w 2 "${t%:*}" "${t##*:}" 2>/dev/null; then echo ok; else echo failed; fi; done';
const child = spawn("docker", ["run", "--rm", "--network", `container:${project}-${machine}-1`, IMAGE, "sh", "-c", SCRIPT, "probe", ...targets], { stdio: ["ignore", "pipe", "pipe"] });
let out = "", err = "";
child.stdout.on("data", (d) => { out += d; });
child.stderr.on("data", (d) => { err += d; });
child.on("error", (e) => { err += e.message; });
child.on("close", (code) => {
  const lines = out.trim().split("\n");
  if (code !== 0 || lines.length !== targets.length) {
    const why = /No such container|is not running|cannot join network/i.test(err) ? "it is not running" : (err.trim().split("\n").at(-1) || `the probe exited ${code}`).slice(0, 200);
    return console.log(JSON.stringify({ machine, up: false, why, routes: targets.map((to) => ({ to, ok: false })) }));
  }
  console.log(JSON.stringify({ machine, up: true, routes: targets.map((to, i) => ({ to, ok: lines[i] === "ok" })) }));
});
