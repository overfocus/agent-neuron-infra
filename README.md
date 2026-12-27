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

A map written by hand provisions nothing: it describes an environment, draws it
and checks whether the description is still true.

## Build from it

An infra file goes further. It says what each machine is made of, and each route
once, and everything else is made from it:

```json
{
  "version": 0,
  "name": "shop",
  "machines": {
    "web": { "image": "python:3.12-alpine", "count": 2, "listens": [3000] },
    "api": { "image": "python:3.12-alpine", "count": 2, "listens": [4000] }
  },
  "routes": [{ "from": "web", "to": "api", "port": 4000 }]
}
```

```
neuron-infra build  shop.infra.json   writes built/: the map, its drawing, the audit, a Docker Compose file
neuron-infra up     shop.infra.json   starts the machines, what others need first
neuron-infra audit  shop.infra.json   dials every route from inside each machine; exit 0 only if all answer
neuron-infra down   shop.infra.json   removes the machines; volumes stay, unless --volumes
```

`npm run demo:shop` does all of it on your own computer, with Docker: it starts
six machines, audits them, stops the database, cuts one web server off, and
removes everything.

- **A route is written once.** One line is the arrow on the map, the audit's
  dial, the network the two share, and the order they start in.
- **What the file does not say is closed.** Each route has a network of its own,
  so a machine cannot find one it has no route to. It can still reach the internet.
- **The audit asks from inside.** A small container joins each machine's network
  and dials from there, so it sees what the machine sees. Every machine is asked,
  so one break does not hide another. It proves a port accepts, not that the
  program behind it is right.
- **Secrets are in no built file.** `up` makes a random value for each, in
  `.secrets/`, which git ignores.
- **Docker on one computer only.** No cloud yet: `docs/DESIGN.md` says what comes next.

## Change it, with a yes

```
neuron-infra plan    shop.infra.json   what a release would change; changes nothing
neuron-infra release shop.infra.json   plan, ask you, apply once, audit, and ask about going back
```

`release` is a network of its own (`src/build.mjs`, `changeOf`), and the engine runs it:

```
plan -> you -> apply -> audit -> judge -> you -> go back -> audit
                                   \- good: it stops here
```

- **The plan is asked of Docker,** not worked out from the last file: which machines
  it would make, replace, restart, remove or leave alone.
- **Your yes is for that plan.** If anything it was based on changes while you
  read, nothing is applied and you are asked again on the next run.
- **Nothing is applied twice.** `apply` is an `effect` neuron. If it is cut off, the
  engine says `unknown` instead of guessing, and the next release plans from what is
  really running.
- **A release is good only when its audit is true.** If it is not, you are offered
  the last good one. Going back restores machines and files, not what is in volumes.
- **`up` asks nobody.** It is for trying things out.

`npm run demo:release` does six releases on real containers, with the answers
scripted: approved, unchanged, refused by you, out of date, approved again, and one
that breaks and is undone. `examples/shop/recorded/` holds the traces of one such run.

## Notice what nobody released

```
neuron-infra watch shop.infra.json                looks every 5 minutes; --every <minutes>
neuron-infra watch shop.infra.json --once         one answer, for a scheduler of your own
```

Each look is one run of a small network (`src/build.mjs`, `driftOf`). It asks Docker
what differs from the last good release, and every machine whether its routes answer.

- **Silent while all is well.** It asks about a difference only when it has seen it
  twice, ten seconds apart, so a machine that is restarting bothers nobody.
- **It never mends anything alone.** You put it back, or you leave it. Left, it is not
  asked about again until something else differs. To keep a change for good, write
  it in the file and release.
- **It sees a machine cut off its network,** which Docker calls healthy, and joins it
  again without a restart.
- **When Docker is right and a program does not answer,** it says so and offers no
  way back, because there is none: look at the program.
- **It runs while this computer is awake,** and asks on a page only this computer can
  open. A question nobody answers for an hour is asked again. While it waits for an
  answer it does not look again.

`npm run demo:drift` stops, cuts off and removes machines by hand on real containers.
`examples/shop/recorded/drift/` holds the traces of one such run.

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
npm run demo:release  # six releases of it, one undone (needs Docker)
npm run demo:drift  # things changed by hand, noticed (needs Docker)
npm run demo:shop  # builds, audits, breaks and removes the shop (needs Docker)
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

- **Hold a lock.** Two releases at the same moment are not kept apart: the second is
  refused only if the first had changed something by then.
- **Prove who approved.** The desk is a page on this computer; anyone at it can answer.
- **Enforce a route.** A label is descriptive (SPEC 2.5): an engine never
  dials it. The machine's `run` command is the executable claim, and it repeats
  the target. An infra file (above) writes both from one line.
- **Nest groups.** A group is a naming convention here, not a composed
  network; composed neurons exist in the format and are unexplored for maps.
- **Call its outside hosts over `https`.** The engine can since v0.22.0, through
  the system's `curl`; the workbox example's hosts are still `http://` stand-ins.

## Layout

```
bin/neuron-infra.mjs   the commands
bin/probe-inside.mjs   dials from inside a container
bin/probe-outside.mjs  calls the published ports from this computer
bin/report.mjs         every answer in, one verdict out
src/spec.mjs           the infra file and its rules
src/build.mjs          the map, the audit and the compose file made from it
bin/change.mjs         the steps of a release and of a look
src/release.mjs        releases kept on disk, and what one would change
src/watch.mjs          the drift check
src/run.mjs            the commands that touch files, Docker and the engine
bin/probe.mjs          the program a machine neuron runs
src/map.mjs            read the file, roles, groups, profile rules
src/graph.mjs          the SVG drawing
src/engine.mjs         where neuron-engine is
examples/shop/          the infra file to build, and a demo that breaks it
examples/workbox/      the example map, its inputs, the rehearsal
test/                  node --test
docs/DESIGN.md         the reasoning, the audit's semantics, the next steps
```

MIT. Built by Kevin Ferron, on the agent-neuron specification.
