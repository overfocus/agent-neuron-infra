#!/usr/bin/env node
// neuron-infra: the map commands, and the ones that build from an infra file.
//
//   neuron-infra graph <map.network.json> [--out <file.svg>] [--stdout]
//   neuron-infra check <map.network.json>
//   neuron-infra build | plan | release | watch | up | audit | down <name.infra.json>
//
// `check` asks the engine (`neuron-engine check`) and then applies the profile:
// every link is a route or an attachment, so every link carries a label.

import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { findEngine } from "../src/engine.mjs";
import { checkProfile, load } from "../src/map.mjs";
import { renderSvg } from "../src/graph.mjs";
import { audit, build, compose, makeSecrets, plan, release, sayReport } from "../src/run.mjs";
import { watch } from "../src/watch.mjs";

const USAGE = `neuron-infra graph <map.network.json> [--out <file.svg>] [--stdout]
neuron-infra check <map.network.json>
neuron-infra build | plan | release | watch | up | audit | down <name.infra.json>

  graph   draw the map as SVG, from each neuron's at (or from the links)
  check   the engine's check, then the profile's rules
  build   write built/: the map, its drawing, the audit and a Docker Compose file
  plan    what a release would change, asked of Docker; changes nothing
  release plan, ask you at the desk, apply once, audit, and ask about going back if it fails
  watch   look for drift every 5 minutes (--every <minutes>), or --once; asks you when something differs
  up      build, then start the machines without asking, for trying things out
  audit   build, then dial every route from inside each machine
  down    remove the machines; volumes stay, unless --volumes is given`;

function flag(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(argv) {
  const [command, ...rest] = argv;
  const file = rest.find((a) => !a.startsWith("--") && a !== flag(rest, "--out") && a !== flag(rest, "--every"));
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
  if (["build", "plan", "release", "watch", "up", "audit", "down"].includes(command)) {
    try {
      return await infra(command, file, rest);
    } catch (err) {
      console.error(`neuron-infra: ${err.message}`);
      return 1;
    }
  }
  console.error(USAGE);
  return 2;
}

const ENDS = {
  same: () => "Nothing to change.",
  declined: () => "Not approved. Nothing was changed.",
  refused: (r) => `Refused: ${r.why}.`,
  good: (r) => `${sayReport(r.report)}\nRelease ${r.id} is good.`,
  bad: (r) => `${r.report ? sayReport(r.report) : r.why}\nRelease ${r.id} is running and is not good.`,
  back: (r) => `${sayReport(r.report)}\n\nWent back. After that:\n${sayReport(r.back)}`,
  unknown: (r) => `The change was cut off (${r.why}). Some of it may have happened. Run release again: it plans from what is really running.`,
};

const desk = (url, item) => console.log(`${item.payload.title}\n${item.payload.notes.map((n) => `  ${n}`).join("\n")}\nAnswer here: ${url}\n`);

async function infra(command, file, rest) {
  if (command === "watch") {
    const minutes = Number(flag(rest, "--every") ?? 5);
    if (!(minutes >= 0.1 && minutes <= 1440)) throw new Error("--every: minutes, from 0.1 to 1440");
    const once = rest.includes("--once");
    if (!once) console.log(`Looking every ${minutes} minutes. Stop with Ctrl-C.`);
    // The bell, because nobody watches a terminal that is quiet on purpose.
    const r = await watch(file, { every: minutes * 60_000, once, desk: (url, item) => { process.stdout.write("\x07"); desk(url, item); } });
    return ["fine", "known", "back"].includes(r.state) ? 0 : 1;
  }
  if (command === "plan") {
    const { id, lines } = await plan(file);
    console.log(lines.length ? `Release ${id} would:\n${lines.map((l) => `  ${l}`).join("\n")}` : "Nothing to change.");
    return 0;
  }
  if (command === "release") {
    const r = await release(file, { desk });
    console.log((r.problem ? `Docker said: ${r.problem}\n` : "") + ENDS[r.outcome](r));
    return ["same", "good"].includes(r.outcome) ? 0 : 1;
  }
  const { spec, dir, paths } = build(file);
  if (command === "build") {
    for (const p of Object.values(paths)) console.log(relative(process.cwd(), p));
    return 0;
  }
  if (command === "up") {
    for (const name of makeSecrets(spec, dirname(dir))) console.log(`made a value for the secret ${name}, in .secrets/`);
    return compose(paths, ["up", "--detach", "--wait", "--wait-timeout", "90", "--remove-orphans"]);
  }
  if (command === "down") return compose(paths, ["down", "--timeout", "2", ...(rest.includes("--volumes") ? ["--volumes"] : [])]);
  const report = audit(paths);
  console.log(rest.includes("--json") ? JSON.stringify(report) : sayReport(report));
  return report.true ? 0 : 1;
}

process.exitCode = await main(process.argv.slice(2));
