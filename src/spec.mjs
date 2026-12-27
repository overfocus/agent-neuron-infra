// The infra file: what to build, in one place. Everything else (the map, the audit, the compose file) is made from it, so
// a route is written once and the drawing, the probe and the start order cannot disagree.
//
// It is not a network file. agent-neuron's schema is closed on purpose, and an image or a volume is no business of an
// engine; this file has them, and the network files made from it hold only what an engine reads.

import { readFileSync } from "node:fs";

const NAME = /^[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*$/;
const TOP = ["version", "name", "description", "machines", "routes"];
const MACHINE = ["description", "image", "count", "command", "listens", "publish", "env", "secrets", "files", "volumes", "ready"];
const isPort = (p) => Number.isInteger(p) && p >= 1 && p <= 65535;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isWords = (v) => Array.isArray(v) && v.length > 0 && v.every((w) => typeof w === "string");

/** Every problem in the file, as sentences; an empty array is a file that builds. */
export function checkSpec(spec) {
  const out = [];
  if (!isObject(spec)) return ["the file is not a JSON object"];
  const unknown = (o, known, where) => { for (const k of Object.keys(o)) if (!known.includes(k)) out.push(`${where}: unknown field "${k}"`); };
  unknown(spec, TOP, "the file");
  if (spec.version !== 0) out.push(`version ${spec.version}: this tool reads version 0`);
  if (!NAME.test(spec.name ?? "")) out.push(`name "${spec.name}": lower-case words joined by hyphens`);
  if (!isObject(spec.machines) || Object.keys(spec.machines).length === 0) return [...out, "machines: at least one is needed"];
  if (!Array.isArray(spec.routes)) return [...out, "routes: an array is needed (it may be empty)"];

  const published = new Map();
  for (const [group, m] of Object.entries(spec.machines)) {
    const where = `machines.${group}`;
    if (!NAME.test(group) || group === "internet" || group === "report") out.push(`${where}: a name is lower-case words joined by hyphens, and not "internet" or "report"`);
    if (!isObject(m)) { out.push(`${where}: an object is needed`); continue; }
    unknown(m, MACHINE, where);
    // The last part of an image after the last slash holds its tag: a registry's own port comes before one.
    if (typeof m.image !== "string" || !/[:@][^/]+$/.test(m.image) || m.image.endsWith(":latest")) out.push(`${where}.image: name a version (a tag other than latest, or a digest), so the same file builds the same thing twice`);
    if (m.count !== undefined && !(Number.isInteger(m.count) && m.count >= 1 && m.count <= 20)) out.push(`${where}.count: 1 to 20`);
    if (!Array.isArray(m.listens) || m.listens.length === 0 || !m.listens.every(isPort)) out.push(`${where}.listens: the ports it answers on, at least one`);
    for (const k of ["command", "ready"]) if (m[k] !== undefined && !isWords(m[k])) out.push(`${where}.${k}: an array of words`);
    if (m.publish !== undefined) {
      if (!isObject(m.publish) || !isPort(m.publish.port) || !isPort(m.publish.on) || Object.keys(m.publish).length !== 2) out.push(`${where}.publish: {"port": <its port>, "on": <this computer's port>}`);
      else {
        if (!m.listens?.includes?.(m.publish.port)) out.push(`${where}.publish: it does not listen on ${m.publish.port}`);
        if ((m.count ?? 1) > 1) out.push(`${where}.publish: one machine can hold a port of this computer, and this is ${m.count}`);
        if (published.has(m.publish.on)) out.push(`${where}.publish: ${published.get(m.publish.on)} already holds port ${m.publish.on}`);
        published.set(m.publish.on, group);
      }
    }
    for (const k of ["env", "secrets", "files", "volumes"]) {
      if (m[k] !== undefined && !(isObject(m[k]) && Object.values(m[k]).every((v) => typeof v === "string"))) out.push(`${where}.${k}: an object of strings`);
    }
    for (const k of ["secrets", "volumes"]) for (const n of Object.keys(isObject(m[k]) ? m[k] : {})) if (!NAME.test(n)) out.push(`${where}.${k}: "${n}" is not lower-case words joined by hyphens`);
    for (const k of Object.keys(isObject(m.env) ? m.env : {})) if (/PASSWORD|SECRET|TOKEN|_KEY$/.test(k) && !k.endsWith("_FILE")) out.push(`${where}.env.${k}: a secret does not belong in this file; use secrets`);
    if (m.volumes && (m.count ?? 1) > 1) out.push(`${where}.volumes: ${m.count} machines would write to one volume`);
  }
  const seen = new Set();
  spec.routes.forEach((r, i) => {
    const where = `routes[${i}]`;
    if (!isObject(r)) { out.push(`${where}: an object is needed`); return; }
    unknown(r, ["from", "to", "port"], where);
    for (const end of ["from", "to"]) if (!Object.hasOwn(spec.machines, r[end] ?? "")) out.push(`${where}.${end}: no machine is called "${r[end]}"`);
    if (r.from === r.to) out.push(`${where}: a route to itself`);
    const to = Object.hasOwn(spec.machines, r.to ?? "") ? spec.machines[r.to] : null;
    if (to && !to.listens?.includes?.(r.port)) out.push(`${where}: ${r.to} does not listen on ${r.port}`);
    const key = `${r.from}>${r.to}:${r.port}`;
    if (seen.has(key)) out.push(`${where}: the same route twice`);
    seen.add(key);
  });
  if (out.length === 0) {
    const loop = cycle(spec);
    if (loop) out.push(`routes: ${loop.join(" -> ")} is a circle, so there is no order to start them in`);
  }
  return out;
}

/** A circle in the routes, as the names along it, or null. */
function cycle(spec) {
  const done = new Set();
  const walk = (name, path) => {
    if (path.includes(name)) return [...path.slice(path.indexOf(name)), name];
    if (done.has(name)) return null;
    for (const r of spec.routes) if (r.from === name) { const c = walk(r.to, [...path, name]); if (c) return c; }
    done.add(name);
    return null;
  };
  for (const name of Object.keys(spec.machines)) { const c = walk(name, []); if (c) return c; }
  return null;
}

export function loadSpec(file) {
  const spec = JSON.parse(readFileSync(file, "utf8"));
  const findings = checkSpec(spec);
  if (findings.length) throw new Error(findings.map((f) => `${file}: ${f}`).join("\n"));
  return spec;
}
