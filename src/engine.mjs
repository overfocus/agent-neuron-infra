// Where the engine is: the environment, the PATH, or the sibling checkout the
// family works in. agent-neuron's check is the only validator this tool trusts
// for the file itself, so it is asked, never reimplemented.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

export function findEngine() {
  const candidates = [
    process.env.NEURON_ENGINE,
    resolve(HERE, "../../agent-neuron/rust-engine/target/release/neuron-engine"),
    resolve(HERE, "../../agent-neuron/rust-engine/target/debug/neuron-engine"),
    "neuron-engine",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate.includes("/")) {
      if (existsSync(candidate)) return candidate;
      continue;
    }
    const probe = spawnSync(candidate, [], { stdio: "ignore" });
    if (!probe.error) return candidate;
  }
  return null;
}
