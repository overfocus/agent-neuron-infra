// The commands that touch files, Docker and the engine. What they make comes from build.mjs; nothing is decided here.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { auditOf, composeOf, machines, mapOf } from "./build.mjs";
import { findEngine } from "./engine.mjs";
import { renderSvg } from "./graph.mjs";
import { checkProfile } from "./map.mjs";
import { loadSpec } from "./spec.mjs";

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../bin");
const text = (v) => `${JSON.stringify(v, null, 2)}\n`;

/** Writes `built/` beside the infra file: the map, its drawing, the audit and the compose file. */
export function build(file) {
  const spec = loadSpec(file);
  const dir = join(dirname(resolve(file)), "built");
  const bin = relative(dir, BIN);
  const map = mapOf(spec, bin);
  const findings = checkProfile(map);
  if (findings.length) throw new Error(findings.join("\n"));
  mkdirSync(dir, { recursive: true });
  const paths = { compose: join(dir, "compose.json"), map: join(dir, "map.network.json"), audit: join(dir, "audit.network.json"), drawing: join(dir, "map.svg") };
  writeFileSync(paths.compose, text(composeOf(spec, "..")));
  writeFileSync(paths.map, text(map));
  writeFileSync(paths.audit, text(auditOf(spec, bin)));
  writeFileSync(paths.drawing, renderSvg(map));
  return { spec, dir, paths };
}

/** A secret with no value yet gets a random one, in a file only you can read. An existing one is never touched. */
export function makeSecrets(spec, folder) {
  const made = [];
  for (const name of new Set(machines(spec).flatMap((m) => Object.keys(m.secrets ?? {})))) {
    const at = join(folder, ".secrets", name);
    if (existsSync(at)) continue;
    mkdirSync(dirname(at), { recursive: true, mode: 0o700 });
    writeFileSync(at, randomBytes(24).toString("hex"), { mode: 0o600 });
    made.push(name);
  }
  return made;
}

export function compose(paths, args) {
  const r = spawnSync("docker", ["compose", "-f", paths.compose, ...args], { stdio: ["ignore", "inherit", "inherit"] });
  if (r.error) throw new Error(`docker: ${r.error.message}`);
  return r.status ?? 1;
}

/** Runs the audit network on the engine and hands back its report. */
export function audit(paths) {
  const engine = findEngine();
  if (!engine) throw new Error("no neuron-engine found (set NEURON_ENGINE, or put it on PATH)");
  const tmp = mkdtempSync(join(tmpdir(), "infra-audit-"));
  try {
    writeFileSync(join(tmp, "in.jsonl"), `${JSON.stringify({ at: 0, source: "audit", payload: {} })}\n`);
    const r = spawnSync(engine, ["run", paths.audit, "--inputs", join(tmp, "in.jsonl"), "--trace", join(tmp, "trace.json")], { encoding: "utf8" });
    if (!existsSync(join(tmp, "trace.json"))) throw new Error(`the engine did not run: ${(r.stderr || r.error?.message || "").trim()}`);
    const { events } = JSON.parse(readFileSync(join(tmp, "trace.json"), "utf8"));
    const report = events.find((e) => e.type === "answer" && e.from === "report");
    if (report) return report.payload.data;
    const errors = events.filter((e) => e.type === "error").map((e) => `${e.neuron}: ${e.message}`);
    throw new Error(`the audit gave no report${errors.length ? `:\n${errors.join("\n")}` : ""}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export function sayReport(r) {
  const lines = [`${r.answered} of ${r.routes} routes answered, tried from ${r.machines} places`];
  for (const d of r.down) lines.push(`  ${d.machine}: ${d.why}`);
  for (const b of r.broken) lines.push(`  ${b.from} cannot reach ${b.to}`);
  lines.push(r.true ? "The map is true." : "The map is not true.");
  return lines.join("\n");
}
