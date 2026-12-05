// The map: an agent-neuron network file read as infrastructure.
//
// Nothing here is an engine. agent-neuron's own check is the linter for the
// file (SPEC 2.7); this module only reads the drawing and applies the
// infrastructure profile's conventions, which the SPEC deliberately does not
// know about.

import { readFileSync } from "node:fs";

export const KIND_FIELDS = ["source", "run", "serve", "http", "human", "network"];

/** The kind field a neuron entry uses (SPEC 2.3). */
export function kindOf(neuron) {
  return KIND_FIELDS.find((k) => k in neuron) ?? "unknown";
}

/**
 * What the map calls this neuron: a machine is a `run` neuron, a host is an
 * `http` neuron (the engine talks to it), everything else (range, registry,
 * secret, volume) is a `source` that produces or attaches.
 */
export function roleOf(neuron) {
  const kind = kindOf(neuron);
  if (kind === "run") return "machine";
  if (kind === "http") return "host";
  if (kind === "source") return "source";
  return "other";
}

/**
 * The group a machine belongs to: `edge-1` is in `edge`. The profile's one
 * naming convention; a machine whose id has no trailing number is ungrouped.
 */
export function groupOf(neuron) {
  if (roleOf(neuron) !== "machine") return null;
  const m = /^(.+)-[0-9]+$/.exec(neuron.id);
  return m ? m[1] : null;
}

/** Groups with at least two machines: those a drawing boxes. */
export function groups(map) {
  const out = new Map();
  for (const n of map.neurons) {
    const g = groupOf(n);
    if (g) out.set(g, [...(out.get(g) ?? []), n]);
  }
  for (const [g, members] of out) if (members.length < 2) out.delete(g);
  return out;
}

export function load(file) {
  const map = JSON.parse(readFileSync(file, "utf8"));
  if (map.version !== 0) {
    throw new Error(`${file}: version ${map.version}, and this tool reads version 0`);
  }
  if (!Array.isArray(map.neurons) || map.neurons.length === 0) {
    throw new Error(`${file}: a map needs at least one neuron`);
  }
  map.links = map.links ?? [];
  return map;
}

// `protocol/port`, or a mapping `protocol/port -> protocol/port` as an ingress
// has. Lower-case letters and digits in the protocol, a port from 1 to 65535
// with no leading zero.
const ROUTE = /^([a-z][a-z0-9]*)\/([1-9][0-9]{0,4})(?: -> ([a-z][a-z0-9]*)\/([1-9][0-9]{0,4}))?$/;

function isRoute(label) {
  const m = ROUTE.exec(label);
  if (!m) return false;
  return [m[2], m[4]].filter(Boolean).every((port) => Number(port) <= 65535);
}

/**
 * The profile's rules, beyond what the engine's check enforces: a link is a
 * route or an attachment, so it carries a label, and a label that looks like a
 * route must be one. Returns findings; an empty array is a map that draws.
 */
export function checkProfile(map) {
  const findings = [];
  const ids = new Set(map.neurons.map((n) => n.id));
  map.links.forEach((link, i) => {
    const where = `links[${i}] ${link.from} -> ${link.to}`;
    if (typeof link.label !== "string" || link.label.length === 0) {
      findings.push(`${where}: every link carries a label (route or attachment); this one has none`);
    } else if (link.label.includes("/") && !isRoute(link.label)) {
      findings.push(`${where}: "${link.label}" is not protocol/port (or protocol/port -> protocol/port)`);
    }
    for (const end of [link.from, link.to]) {
      if (!ids.has(end)) findings.push(`${where}: no neuron has the id "${end}"`);
    }
  });
  for (const n of map.neurons) {
    if (roleOf(n) === "machine" && !groupOf(n)) {
      findings.push(`neuron ${n.id}: a machine's id should be <group>-<n>, so the drawing can box it`);
    }
  }
  return findings;
}
