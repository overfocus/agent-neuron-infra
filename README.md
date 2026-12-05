# agent-neuron-infra

Infrastructure as a network: one agent-neuron
[network file](https://github.com/overfocus/agent-neuron) names every machine,
group and route of an environment, the engine checks it, a drawing shows it,
and a run probes the routes it declares. The map is the code, the trace is the
audit.

![the workbox map](examples/workbox/workbox.svg)

## The idea

An infrastructure diagram is already a graph: boxes for machines, panels for
groups, arrows for routes, badges for a registry, a secret or a volume. agent-neuron's
network file is also a graph, and its links gained a `label` for exactly this
([decision 0026](https://github.com/overfocus/agent-neuron/blob/main/docs/decisions/0026-what-crosses-a-link.md)):
the text a drawing writes on the arrow.

So one file can be the environment, read three ways:

```
neuron-infra check   the engine's check, then this profile's rules
neuron-infra graph   the drawing, straight from the file
neuron-engine run    the audit: every machine probes what it declares
```

Nothing here provisions anything. A map describes an environment, draws it and
checks whether the description is still true; creating the machines is the
deployment tool's job, and the map is what that tool should agree with.

## What the file looks like

| In the diagram | In the network file | Why it fits |
|---|---|---|
| Environment: production | one network file | the file is the scope |
| Group: edge | machines named `edge-1`, `edge-2` | the drawing boxes a shared prefix; no extra field |
| Machine: edge-1 | a `run` neuron whose command is the probe | a machine is a program the engine starts |
| Host: api.partner.test | an `http` neuron | the engine speaks to it itself |
| Range: internet, scheduler | `source` neurons | a producer outside injects into these |
| Secret, image registry, volume | `source` neurons with links into what they attach to | drawn as dashed attachment arrows |
| Route: tcp 443 | a link with `"label": "tcp/443"` | descriptive, drawn, never dialled by the engine |
| Where the box sits | `at: [x, y, z]` | descriptive, read by the drawing |

```json
{
  "version": 0,
  "name": "workbox",
  "neurons": [
    {"id": "internet", "source": true, "at": [80, 150, 0]},
    {"id": "edge-1", "run": ["node", "../../bin/probe.mjs", "tcp", "127.0.0.1:8080"], "at": [80, 350, 0]}
  ],
  "links": [
    {"from": "internet", "to": "edge-1", "label": "tcp/443"}
  ]
}
```

## Run it

The engine is [agent-neuron](https://github.com/overfocus/agent-neuron)'s Rust
binary. This tool finds it in `NEURON_ENGINE`, then beside this checkout, then
on `PATH`.

```sh
npm test        # the drawing, the profile and the probe, no engine needed
npm run graph   # examples/workbox/workbox.svg
npm run check   # neuron-engine check + the profile (needs the engine)
npm run demo    # stand-in services, then one real engine run of the example
```

The demo starts ten stand-in services on loopback (the ports the example
declares), runs the map, and prints the trace's answers. With everything
listening the audit is green: each machine probes its declared routes and
answers, and the answers follow the arrows, so a broken upstream route stops
that path with an `error` before its downstream machines run.

## What is checked

`neuron-infra check` asks the engine first — the closed schema, every id, every
kind, every option; nothing here reimplements it. Then the profile adds two
rules: every link carries a label (a route or an attachment), and a label that
looks like a route — it contains `/` — must be `protocol/port` or
`protocol/port -> protocol/port`, with a port from 1 to 65535.

## What this deliberately does not do

- **Provision.** No state file, no planning, no diff, no apply.
- **Enforce a route.** A label is descriptive (SPEC 2.5): an engine never
  dials it. The machine's `run` command is the executable claim, and it repeats
  the target — generating those commands from the labels is the next step.
- **Nest groups.** A group is a naming convention here, not a composed
  network; composed neurons exist in the format and are unexplored for maps.
- **Speak TLS to a host.** agent-neuron's engine has no TLS yet (a known gap),
  so the example's outside hosts are `http://` stand-ins; the probe itself can
  dial `tls host:port`.

## Layout

```
bin/neuron-infra.mjs   graph and check
bin/probe.mjs          the program a machine neuron runs
src/map.mjs            read the file, roles, groups, profile rules
src/graph.mjs          the SVG drawing
src/engine.mjs         where neuron-engine is
examples/workbox/      the example map, its inputs, the rehearsal
test/                  node --test
docs/DESIGN.md         the reasoning, the audit's semantics, the next steps
```

MIT. Built by Kevin Ferron, on the agent-neuron specification.
