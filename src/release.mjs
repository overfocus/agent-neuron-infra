// Releases: what a file built, kept, so it can be compared with what runs and gone back to.
//
//   .releases/files/<hash>-<name>   every mounted file, kept by its content: the same content is the same path, so
//                                   a machine whose file did not change is not restarted
//   .releases/<id>/                 one release: its infra file, compose file, audit and the network that applies it
//   .releases/good                  the last release that ran and passed its audit
//   .releases/current               the last release an apply was started for
//
// What a release would change is asked of Docker, never of these files: Docker marks each container with a hash of
// its settings, and says the hash a compose file would give.
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { auditOf, changeOf, composeOf } from "./build.mjs";

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../bin");
const sha = (v) => createHash("sha256").update(v).digest("hex").slice(0, 12);
const text = (v) => `${JSON.stringify(v, null, 2)}\n`;
const read = (at) => (existsSync(at) ? readFileSync(at, "utf8").trim() : null);

export const storeOf = (folder) => join(folder, ".releases");
export const goodOf = (store) => read(join(store, "good"));
export const composeFile = (store, id) => join(store, id, "compose.json");
export const mark = (store, name, id) => writeFileSync(join(store, name), `${id}\n`);

/** Keeps a copy of a mounted file, and says its name in the store. */
export function keep(folder, file) {
  const body = readFileSync(join(folder, file));
  const name = `${sha(body)}-${basename(file)}`;
  const at = join(storeOf(folder), "files", name);
  if (!existsSync(at)) {
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, body);
  }
  return name;
}

/** Writes the release this file makes, and says its id. The same file and the same mounted files are the same release. */
export function prepare(spec, folder) {
  const store = storeOf(folder);
  const compose = text(composeOf(spec, "../..", (f) => `../files/${keep(folder, f)}`));
  const id = sha(compose + JSON.stringify(spec.routes));
  const dir = join(store, id);
  mkdirSync(dir, { recursive: true });
  const bin = relative(dir, BIN);
  const good = goodOf(store);
  writeFileSync(join(dir, "infra.json"), text(spec));
  writeFileSync(join(dir, "compose.json"), compose);
  writeFileSync(join(dir, "audit.network.json"), text(auditOf(spec, bin, { inside: true })));
  writeFileSync(join(dir, "change.network.json"), text(changeOf(spec, bin, id, good && good !== id ? good : null)));
  return { store, id, dir };
}

const docker = (args) => new Promise((done, fail) => {
  execFile("docker", args, { encoding: "utf8" }, (err, out, said) => {
    if (err) fail(new Error(`docker ${args[0]}: ${said.trim().split("\n").at(-1) || err.message}`));
    else done(out.trim().split("\n").filter(Boolean));
  });
});

const WORDS = { image: "image", command: "command", environment: "settings", volumes: "files or volumes", networks: "routes", ports: "published port", secrets: "secrets", healthcheck: "ready check" };

/**
 * What has to happen for Docker to run this release: machines to make, change, restart, start and remove, and networks to remove.
 * `seen` stands for everything that runs now, so an approval can be tied to it.
 */
export async function changes(store, id) {
  const compose = JSON.parse(readFileSync(composeFile(store, id), "utf8"));
  const project = `label=com.docker.compose.project=${compose.name}`;
  const [hashes, containers, nets] = await Promise.all([
    docker(["compose", "-f", composeFile(store, id), "config", "--hash", "*"]),
    docker(["ps", "--all", "--filter", project, "--format", '{{.Label "com.docker.compose.service"}}|{{.Label "com.docker.compose.config-hash"}}|{{.State}}|{{.Status}}|{{.ID}}|{{.Networks}}']),
    docker(["network", "ls", "--filter", project, "--format", '{{.Label "com.docker.compose.network"}}|{{.Name}}']),
  ]);
  const wanted = new Map(hashes.map((l) => l.trim().split(/\s+/)));
  const now = new Map(containers.map((l) => l.split("|")).map(([name, hash, state, status, container, on]) => [name, { hash, container, on: on.split(",").filter(Boolean).sort(), up: state === "running" && !/unhealthy|starting/.test(status) }]));
  const networks = nets.map((l) => l.split("|"));
  const named = new Set([...Object.keys(compose.networks ?? {}), ...(Object.values(compose.services).some((s) => !s.networks) ? ["default"] : [])]);

  const was = read(join(store, "current"));
  const before = was && existsSync(composeFile(store, was)) ? JSON.parse(readFileSync(composeFile(store, was), "utf8")).services : {};
  const why = (name) => {
    const [a, b] = [before[name], compose.services[name]];
    const differs = a ? Object.keys(WORDS).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])) : [];
    if (differs.length === 0) return "it does not run as the last release left it";
    return differs.map((k) => (k === "image" || k === "command" ? `${WORDS[k]} ${[a[k], b[k]].map((v) => [v ?? "none"].flat().join(" ")).join(" → ")}` : WORDS[k])).join("; ");
  };
  const names = [...wanted.keys()];
  const replaced = names.filter((n) => now.has(n) && now.get(n).hash !== wanted.get(n));
  const still = names.filter((n) => now.get(n)?.hash === wanted.get(n) && now.get(n).up);
  // Docker's hash does not cover this, and Compose does not mend it: a running machine can be taken off a network by hand.
  const placed = names.filter((n) => now.get(n)?.hash === wanted.get(n)).flatMap((n) => {
    const should = (compose.services[n].networks ?? ["default"]).map((k) => `${compose.name}_${k}`), on = now.get(n).on;
    return [...should.filter((k) => !on.includes(k)).map((net) => ({ name: n, net, on: true })), ...on.filter((k) => !should.includes(k)).map((net) => ({ name: n, net, on: false }))];
  });
  // Compose stops whatever depends on a machine it replaces, and starts it again after.
  const shaken = still.filter((n) => Object.keys(compose.services[n].depends_on ?? {}).some((d) => replaced.includes(d)));
  return {
    make: names.filter((n) => !now.has(n)),
    change: replaced.map((name) => ({ name, why: why(name) })),
    start: names.filter((n) => now.has(n) && now.get(n).hash === wanted.get(n) && !now.get(n).up),
    remove: [...now.keys()].filter((n) => !wanted.has(n)),
    networks: networks.filter(([n]) => !named.has(n)).map(([, full]) => full),
    join: placed.filter((p) => p.on),
    leave: placed.filter((p) => !p.on),
    restart: shaken,
    keep: still.filter((n) => !shaken.includes(n) && !placed.some((p) => p.name === n)),
    seen: sha(JSON.stringify([[...now].sort(([a], [b]) => (a < b ? -1 : 1)), networks.map(([, full]) => full).sort()])),
  };
}

export const nothing = (c) => [c.make, c.change, c.start, c.remove, c.networks, c.join, c.leave].every((l) => l.length === 0);

/** The changes as lines a person reads. */
export function sayChanges(c) {
  return [
    ...(c.make.length ? [`make: ${c.make.join(", ")}`] : []),
    ...c.change.map((x) => `replace ${x.name}: ${x.why}`),
    ...(c.restart.length ? [`restart: ${c.restart.join(", ")} (they depend on what is replaced)`] : []),
    ...(c.start.length ? [`start again: ${c.start.join(", ")}`] : []),
    ...(c.remove.length ? [`REMOVE: ${c.remove.join(", ")} (volumes are kept)`] : []),
    ...c.join.map((p) => `connect ${p.name} to ${p.net} again`),
    ...c.leave.map((p) => `take ${p.name} off ${p.net}`),
    ...(c.networks.length ? [`close: ${c.networks.join(", ")}`] : []),
    ...(c.keep.length ? [`leave alone: ${c.keep.join(", ")}`] : []),
  ];
}

/** Makes Docker run this release. Resolves to what compose said when it did not all come up, else null. */
export async function apply(store, id, signal) {
  mark(store, "current", id);
  const said = await new Promise((done, fail) => {
    const child = spawn("docker", ["compose", "-f", composeFile(store, id), "--progress", "quiet", "up", "--detach", "--wait", "--wait-timeout", "90", "--remove-orphans"], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", fail);
    child.on("close", (code) => done(code === 0 ? null : (err.trim().split("\n").at(-1) || `docker compose exited ${code}`).slice(0, 300)));
    signal?.addEventListener("abort", () => child.kill(), { once: true });
  });
  // Compose makes the networks a file names and leaves the ones it no longer does: a route taken away would stay open.
  if (!said) {
    const c = await changes(store, id);
    const { name: project } = JSON.parse(readFileSync(composeFile(store, id), "utf8"));
    for (const p of c.join) await docker(["network", "connect", "--alias", p.name, p.net, `${project}-${p.name}-1`]);
    for (const p of c.leave) await docker(["network", "disconnect", p.net, `${project}-${p.name}-1`]);
    for (const n of c.networks) await docker(["network", "rm", n]);
  }
  return said;
}

/** What the drift check remembers: the difference it saw last (`now`), whether that was the first time, and one that was left. */
export const drift = (store) => JSON.parse(read(join(store, "drift.json")) ?? "{}");
export const remember = (store, what) => writeFileSync(join(store, "drift.json"), text({ ...drift(store), ...what }));

/** What differs from the good release, as lines, and a name for exactly that difference. */
export function differs(c, report) {
  const lines = [
    ...report.down.map((d) => `${d.machine}: ${d.why}`),
    ...report.broken.map((b) => `${b.from} cannot reach ${b.to}`),
  ].sort();
  const mend = nothing(c) ? [] : sayChanges(c);
  return { lines, mend, about: lines.length || mend.length ? sha(JSON.stringify([lines, mend])) : null };
}
