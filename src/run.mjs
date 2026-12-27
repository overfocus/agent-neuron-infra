// The commands that touch files, Docker and the engine. What they make comes from build.mjs; nothing is decided here.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { auditOf, composeOf, machines, mapOf } from "./build.mjs";
import { findEngine } from "./engine.mjs";
import { renderSvg } from "./graph.mjs";
import { checkProfile } from "./map.mjs";
import { changes, keep, nothing, prepare, sayChanges, storeOf } from "./release.mjs";
import { whileReleasing } from "./watch.mjs";
import { seat, state } from "./desk.mjs";
import { loadSpec } from "./spec.mjs";

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../bin");
/** The infra file's folder as it really is: the network files name programs relative to it, and a symlink would mislead them. */
const folderOf = (file) => realpathSync(dirname(resolve(file)));
const text = (v) => `${JSON.stringify(v, null, 2)}\n`;

/** Writes `built/` beside the infra file: the map, its drawing, the audit and the compose file. */
export function build(file) {
  const spec = loadSpec(file);
  const dir = join(folderOf(file), "built");
  const bin = relative(dir, BIN);
  const map = mapOf(spec, bin);
  const findings = checkProfile(map);
  if (findings.length) throw new Error(findings.join("\n"));
  mkdirSync(dir, { recursive: true });
  const paths = { compose: join(dir, "compose.json"), map: join(dir, "map.network.json"), audit: join(dir, "audit.network.json"), drawing: join(dir, "map.svg") };
  writeFileSync(paths.compose, text(composeOf(spec, "..", (f) => `../.releases/files/${keep(dirname(dir), f)}`)));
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

/** What a release of this file would change now, as lines; an empty array is nothing. */
export async function plan(file) {
  const { store, id } = prepare(loadSpec(file), folderOf(file));
  const c = await changes(store, id);
  return { id, lines: nothing(c) ? [] : sayChanges(c) };
}

/**
 * One release, from the plan to the audit. `desk(url)` is called each time a question waits for the person.
 * Resolves to { id, outcome, report?, back?, why? }: outcome is one of
 *   same      nothing to change
 *   declined  the person said no, or did not answer in time
 *   refused   nothing was applied, and `why` says why
 *   good      applied, and the audit is true
 *   bad       applied, and it is not; no way back was taken
 *   back      went back; `back` is the audit after that
 *   unknown   an apply was cut off: some of it may have happened
 */
export async function release(file, { desk, trace } = {}) {
  const folder = folderOf(file);
  const spec = loadSpec(file);
  makeSecrets(spec, folder);
  const { id, dir } = prepare(spec, folder);
  return whileReleasing(storeOf(folder), async () => ({ id, ...outcome(await drive(join(dir, "change.network.json"), "release", { release: id }, { desk, trace })) }));
}

/** Runs a network on one signal, calls `desk(url, item)` for each question that waits, and hands back its events. */
export async function drive(network, source, payload, { desk = () => {}, trace } = {}) {
  const engine = findEngine();
  if (!engine) throw new Error("no neuron-engine found (set NEURON_ENGINE, or put it on PATH)");
  const tmp = mkdtempSync(join(tmpdir(), "infra-run-"));
  try {
    writeFileSync(join(tmp, "in.jsonl"), `${JSON.stringify({ at: 0, source, payload })}\n`);
    const out = trace ?? join(tmp, "trace.json");
    const child = spawn(engine, ["run", network, "--inputs", join(tmp, "in.jsonl"), "--trace", out], { stdio: ["ignore", "ignore", "pipe"] });
    let log = "", over = false;
    child.stderr.setEncoding("utf8").on("data", (d) => { log += d; });
    const ended = new Promise((done, fail) => child.on("close", done).on("error", fail)).finally(() => { over = true; });
    const asked = new Set();
    const questions = async () => {
      for (; !over; await new Promise((r) => setTimeout(r, 100))) {
        const url = /^desk: (\S+)$/m.exec(log)?.[1];
        const item = url && (await state(seat(url)))?.items?.find((i) => i.status === "waiting" && !asked.has(i.id));
        if (item) { asked.add(item.id); await desk(url, item); }
      }
    };
    try { await Promise.all([ended, questions()]); } finally { if (!over) child.kill("SIGTERM"); await ended.catch(() => {}); }
    if (!existsSync(out)) throw new Error(`the engine did not run: ${log.trim()}`);
    return JSON.parse(readFileSync(out, "utf8")).events;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Ways to ask a trace what each neuron said. */
export function find(events) {
  // A failure names the neuron that failed in `neuron`, and in `from` the one whose signal it was working on.
  const of = (type, who) => events.find((e) => e.type === type && (e.neuron ?? e.from) === who);
  return {
    of,
    said: (who) => of("answer", who)?.payload.data,
    why: (...who) => who.map((w) => of("error", w) ?? of("unknown", w)).find(Boolean)?.message,
  };
}

/** What a release came to, read off its trace. */
export function outcome(events) {
  const { of, said, why } = find(events);
  const report = said("audit"), back = said("audit-back"), problem = said("apply")?.problem;
  const with_ = { ...(report ? { report } : {}), ...(problem ? { problem } : {}) };
  if (of("unknown", "apply") ?? of("unknown", "go-back")) return { outcome: "unknown", why: why("apply", "go-back"), ...with_ };
  if (of("error", "plan")) throw new Error(why("plan"));
  if (of("error", "apply")) return { outcome: "refused", why: why("apply") };
  if (of("quiet", "plan")) return { outcome: "same" };
  if (!of("answer", "apply")) return { outcome: "declined" };
  if (!report) return { outcome: "bad", why: why("audit") ?? "the audit gave no report", ...with_ };
  if (back) return { outcome: "back", back, ...with_ };
  if (why("judge", "go-back", "audit-back")) return { outcome: "bad", why: why("judge", "go-back", "audit-back"), ...with_ };
  return { outcome: report.true && of("quiet", "judge") ? "good" : "bad", ...with_ };
}
