# agent-neuron-infra

An infrastructure map written as an agent-neuron network: machines are
neurons, routes are labelled links, a run is the audit.

## Rules for working here

- **Gate**: `npm test` (no engine, no network) and `npm run check` (needs
  `neuron-engine`; `NEURON_ENGINE`, a sibling `../agent-neuron` checkout, or
  `PATH`). `npm run demo` is the end-to-end rehearsal and must exit 0 with no
  `error` event.
- **Made-up data only** in the example, the tests and the drawing: no real
  hostnames, people or paths. `example.com`, `127.0.0.1` and `*.test` are the
  house stand-ins.
- **The protocol is not changed from here.** The map's one contract addition —
  a link `label` — is agent-neuron's decision 0026. A map that needs a new
  field opens a decision record in agent-neuron first, with the fixtures; this
  repository then reads the field.
- **The engine is the linter.** `neuron-infra check` spawns `neuron-engine
  check`; do not reimplement schema validation in `src/`.
- **No dependencies.** Node's standard library only, and the SVG is hand-written;
  a dependency needs a reason a reader would accept.
- **The drawing is from the file alone.** Nothing reads a deployment, an API or
  a network to draw the map.
