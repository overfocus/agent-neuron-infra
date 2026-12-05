#!/usr/bin/env node
// neuron-infra: the map commands.
//
//   neuron-infra graph <map.network.json> [--out <file.svg>] [--stdout]
//   neuron-infra check <map.network.json>
//
// `check` asks the engine (`neuron-engine check`) and then applies the profile:
// every link is a route or an attachment, so every link carries a label.

import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { findEngine } from "../src/engine.mjs";
import { checkProfile, load } from "../src/map.mjs";
import { renderSvg } from "../src/graph.mjs";

const USAGE = `neuron-infra graph <map.network.json> [--out <file.svg>] [--stdout]
neuron-infra check <map.network.json>

  graph   draw the map as SVG, from each neuron's at (or from the links)
  check   the engine's check, then the profile's rules`;

function flag(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function main(argv) {
  const [command, ...rest] = argv;
  const file = rest.find((a) => !a.startsWith("--") && a !== flag(rest, "--out"));
  if (!command || command === "--help" || !file) {
    console.error(USAGE);
    return 2;
  }
  if (command === "graph") {
    const map = load(file);
    const svg = renderSvg(map);
    if (rest.includes("--stdout")) {
      process.stdout.write(svg);
      return 0;
    }
    const out = flag(rest, "--out") ?? file.replace(/\.network\.json$/, "") + ".svg";
    writeFileSync(out, svg);
    console.log(`${out}  (${map.neurons.length} neurons, ${map.links.length} links)`);
    return 0;
  }
  if (command === "check") {
    const engine = findEngine();
    if (!engine) {
      console.error("neuron-infra: no neuron-engine found (set NEURON_ENGINE, put it on PATH, or check out agent-neuron beside this repo)");
      return 2;
    }
    const run = spawnSync(engine, ["check", resolve(file)], { encoding: "utf8" });
    if (run.error) {
      console.error(`neuron-infra: could not run ${engine}: ${run.error.message}`);
      return 2;
    }
    if (run.stdout) process.stdout.write(run.stdout);
    if (run.stderr) process.stderr.write(run.stderr);
    let findings;
    try {
      findings = checkProfile(load(file));
    } catch (err) {
      console.error(`neuron-infra: ${err.message}`);
      return 1;
    }
    for (const finding of findings) console.error(`profile: ${finding}`);
    return run.status === 0 && findings.length === 0 ? 0 : 1;
  }
  console.error(USAGE);
  return 2;
}

process.exit(main(process.argv.slice(2)));
