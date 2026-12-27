// From the infra file to the three things made from it. Pure: a spec in, objects out; bin/neuron-infra.mjs writes them.

/** `web` with a count of 2 is `web-1` and `web-2`. */
export const members = (spec, group) => Array.from({ length: spec.machines[group].count ?? 1 }, (_, i) => `${group}-${i + 1}`);
export const projectOf = (spec) => `infra-${spec.name}`;

/** Every machine with what its probe dials: its own ports first, then each machine it has a route to. */
export function machines(spec) {
  return Object.entries(spec.machines).flatMap(([group, m]) => members(spec, group).map((id) => ({
    id, group, ...m,
    self: m.listens.map((p) => `127.0.0.1:${p}`),
    routes: spec.routes.filter((r) => r.from === group).flatMap((r) => members(spec, r.to).map((to) => ({ to, port: r.port, target: `${to}:${r.port}` }))),
  })));
}

/** What the docker command line needs from this computer's environment to find its engine. */
const DOCKER_ENV = ["HOME", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG"];
const probe = (spec, bin, m) => ["node", `${bin}/probe-inside.mjs`, projectOf(spec), m.id, ...m.self, ...m.routes.map((r) => r.target)];
const fromOutside = (bin, all) => ["node", `${bin}/probe-outside.mjs`, ...all.filter((m) => m.publish).flatMap((m) => [m.id, `127.0.0.1:${m.publish.on}`])];

/** The map: what a person reads and `graph` draws. Its arrows are the routes and what is attached. */
export function mapOf(spec, bin) {
  const all = machines(spec);
  const attached = new Map();
  for (const m of all) {
    for (const s of Object.keys(m.secrets ?? {})) attached.set(`secret-${s}`, { what: `Secret ${s}; its value is in no file made here.`, to: [...(attached.get(`secret-${s}`)?.to ?? []), m.id], label: "secret" });
    for (const v of Object.keys(m.volumes ?? {})) attached.set(`volume-${v}`, { what: `Volume ${v}; it outlives the machine.`, to: [m.id], label: "mount" });
  }
  const open = all.filter((m) => m.publish);
  return {
    version: 0,
    name: spec.name,
    ...(spec.description ? { description: spec.description } : {}),
    neurons: [
      ...(open.length ? [{ id: "internet", description: "Whatever calls from outside.", source: true }] : []),
      ...[...attached].map(([id, a]) => ({ id, description: a.what, source: true })),
      ...all.map((m) => ({ id: m.id, description: m.description ?? m.image, run: probe(spec, bin, m), env: DOCKER_ENV, timeout: 30000 })),
    ],
    links: [
      ...open.map((m) => ({ from: "internet", to: m.id, label: `tcp/${m.publish.on} -> tcp/${m.publish.port}` })),
      ...[...attached].flatMap(([id, a]) => a.to.map((to) => ({ from: id, to, label: a.label }))),
      ...all.flatMap((m) => m.routes.map((r) => ({ from: m.id, to: r.to, label: `tcp/${r.port}` }))),
    ],
  };
}

/**
 * The audit: every machine is asked at once, and one neuron waits for all of them. It does not follow the map's arrows:
 * a break would hide what is behind it, and a machine would be asked once for every way that leads to it.
 *
 * `inside` makes it one neuron of another network: it is given its start, and its report is its answer.
 */
export function auditOf(spec, bin, { inside = false } = {}) {
  const all = machines(spec);
  const asked = [
    ...(all.some((m) => m.publish) ? [{ id: "internet", description: "Dials the published ports from this computer.", run: fromOutside(bin, all), timeout: 30000 }] : []),
    ...all.map((m) => ({ id: m.id, description: `Dials from inside ${m.id}.`, run: probe(spec, bin, m), env: DOCKER_ENV, timeout: 30000 })),
  ];
  return {
    version: 0,
    name: `${spec.name}-audit`,
    description: "Every machine dials its routes from inside itself, and one report says which answered.",
    ...(inside ? { entry: "audit", exit: "report" } : {}),
    neurons: [
      { id: "audit", description: "Starts an audit.", ...(inside ? { run: ["echo", "{}"] } : { source: true }) },
      ...asked,
      { id: "report", description: "Waits for every machine, and says whether the map is true.", run: ["node", `${bin}/report.mjs`], threshold: asked.length, within: 60000 },
    ],
    links: [
      ...asked.map((n) => ({ from: "audit", to: n.id })),
      ...asked.map((n) => ({ from: n.id, to: "report" })),
    ],
  };
}

/** The neurons a release and a drift check are made of. */
function parts(bin) {
  const step = (name, ...args) => ["node", `${bin}/change.mjs`, name, "..", ...args];
  return {
    step,
    person: (id, description) => ({ id, description, human: true, timeout: 3600000 }),
    applies: (id, to, description) => ({ id, description, serve: step("apply", to), effect: true, env: DOCKER_ENV, timeout: 900000 }),
    audits: (id, to) => ({ id, description: "Dials every route from inside every machine.", network: `../${to}/audit.network.json`, timeout: 120000 }),
    judges: (id, to, ...back) => ({ id, description: back.length ? "Good, or a question about going back." : "Marks the release good if it is.", run: step("judge", to, ...back), env: DOCKER_ENV, timeout: 30000 }),
  };
}

/**
 * One look for drift as a network: Docker and the machines are asked side by side, and a person only when the two
 * say that something differs from the good release. Putting it back is a release's own apply.
 */
export function driftOf(spec, bin, good) {
  const { step, person, applies, audits, judges } = parts(bin);
  return {
    version: 0,
    name: `${spec.name}-drift`,
    description: "Silent while what runs is what was released. When it is not, a person decides, and nothing mends itself.",
    neurons: [
      { id: "timer", description: "Starts a look.", source: true },
      { id: "look", description: "Asks Docker what differs from the good release.", run: step("look", good), env: DOCKER_ENV, timeout: 30000 },
      audits("audit", good),
      { id: "compare", description: "Quiet, or a question about what differs.", run: step("compare", good), threshold: 2, within: 150000, timeout: 30000 },
      person("you", "Something changed that nobody released. Put it back?"),
      applies("put-back", good, "Puts the good release back, once, and only if nothing changed since you were asked."),
      audits("audit-back", good),
      judges("judge-back", good),
    ],
    links: [["timer", "look"], ["timer", "audit"], ["look", "compare"], ["audit", "compare"], ["compare", "you"], ["you", "put-back"], ["put-back", "audit-back"], ["audit-back", "judge-back"]].map(([from, to]) => ({ from, to })),
  };
}

/**
 * A release as a network: the plan, a person, the one step that changes anything, the audit, and a person again when
 * the audit fails and there is a good release to go back to.
 */
export function changeOf(spec, bin, id, good) {
  const { step, person, applies, audits, judges } = parts(bin);
  const chain = [
    { id: "release", description: "Starts a release.", source: true },
    { id: "plan", description: "Asks Docker what this release would change.", run: step("plan", id), env: DOCKER_ENV, timeout: 30000 },
    person("approve", "Apply this change?"),
    applies("apply", id, "Changes what runs, once, and only what was approved."),
    audits("audit", id),
    judges("judge", id, ...(good ? [good] : [])),
    ...(good ? [
      person("undo", "The release does not work. Go back?"),
      applies("go-back", good, "Puts the last good release back."),
      audits("audit-back", good),
      judges("judge-back", good),
    ] : []),
  ];
  return {
    version: 0,
    name: `${spec.name}-release`,
    description: "A change that a person approves, applied once, audited, and undone if they say so.",
    neurons: chain,
    links: chain.slice(1).map((n, i) => ({ from: chain[i].id, to: n.id })),
  };
}

/**
 * The compose file. JSON is YAML, so nothing here writes YAML. `here` is the way from it to the infra file's folder,
 * and `fileAt` says where a mounted file is.
 */
export function composeOf(spec, here, fileAt = (f) => `${here}/${f}`) {
  const volumes = {}, secrets = {}, services = {}, networks = {};
  for (const r of spec.routes) networks[`${r.from}-to-${r.to}`] = {};
  for (const m of machines(spec)) {
    const mounts = [
      ...Object.entries(m.files ?? {}).map(([from, to]) => ({ type: "bind", source: fileAt(from), target: to, read_only: true })),
      ...Object.entries(m.volumes ?? {}).map(([name, to]) => { volumes[name] = {}; return { type: "volume", source: name, target: to }; }),
    ];
    for (const name of Object.keys(m.secrets ?? {})) secrets[name] = { file: `${here}/.secrets/${name}` };
    // One network a route, so a machine finds only what the file gives it a route to, or from: anything else has no name there.
    const on = Object.keys(networks).filter((n) => spec.routes.some((r) => n === `${r.from}-to-${r.to}` && (r.from === m.group || r.to === m.group)));
    const needs = [...new Set(m.routes.map((r) => r.to))];
    services[m.id] = {
      image: m.image,
      init: true, // so a program that ignores the stop signal as a container's first process still stops at once
      ...(m.command ? { command: m.command } : {}),
      environment: { ...m.env, ...Object.fromEntries(Object.entries(m.secrets ?? {}).map(([name, as]) => [as, `/run/secrets/${name}`])), MACHINE: m.id },
      ...(m.secrets ? { secrets: Object.keys(m.secrets) } : {}),
      ...(mounts.length ? { volumes: mounts } : {}),
      ...(on.length ? { networks: on } : {}),
      ...(m.publish ? { ports: [`127.0.0.1:${m.publish.on}:${m.publish.port}`] } : {}),
      ...(m.ready ? { healthcheck: { test: ["CMD", ...m.ready], interval: "1s", timeout: "3s", retries: 60 } } : {}),
      // What a machine has a route to starts first: the other way round from the arrows.
      ...(needs.length ? { depends_on: Object.fromEntries(needs.map((id) => [id, { condition: spec.machines[id.replace(/-\d+$/, "")].ready ? "service_healthy" : "service_started" }])) } : {}),
    };
  }
  return { name: projectOf(spec), services, ...(Object.keys(networks).length ? { networks } : {}), ...(Object.keys(volumes).length ? { volumes } : {}), ...(Object.keys(secrets).length ? { secrets } : {}) };
}
