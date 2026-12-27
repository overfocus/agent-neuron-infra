# Design: an infrastructure map as an agent-neuron network

**Status: v0, built 2026-12-05.** This is the reasoning behind the profile in
`src/map.mjs` and the drawing in `src/graph.mjs`, plus the audit's semantics.
The one thing it needed from the protocol is the link `label`
(agent-neuron decision 0026), which is descriptive: no engine acts on it.

## The shape of the problem

Three things want the same graph:

1. A person reading an environment needs the boxes, the panels and the arrows
   with their routes.
2. A tool needs the same facts as data, checked, versioned, diffable.
3. Something has to tell you whether the map is still true.

agent-neuron already gives (2): a closed JSON schema, an engine that checks it,
and a trace for what happened. It nearly gives (1): `at` places each neuron,
`description` labels it, composed neurons nest — but a link was only
`from`/`to`, so an arrow had nowhere to put `tcp 443`. That is why the protocol
gained a descriptive `label` before this repository existed. (3) is the
interesting part: the engine runs programs, so a map can also be an audit.

## The profile

| Diagram | File | Rule |
|---|---|---|
| environment | the file | one file, one environment; `name` and `description` are the title |
| machine | `run` neuron | its command is the probe; id `<group>-<n>` |
| group | the prefix of machine ids | boxed when two machines share it; no field |
| outside host | `http` neuron | the engine POSTs to it; the answer is the host's |
| internet, scheduler | `source` neuron | a producer injects here; `source` cannot receive a link |
| secret, registry, volume | `source` neuron | attached by a link into the machine that uses it |
| route | link `label` | `protocol/port`, or `protocol/port -> protocol/port` |
| attachment | link `label` | free text: `env`, `mount`, `start`, `digest` |

Why those choices:

- **A machine is a `run` neuron, not a new kind.** The engine already starts
  programs, applies a timeout, reports failures and records answers; a machine
  that cannot start is an error on the trace, which is what a failed audit
  should look like. No SPEC change is needed for the machine.
- **A host is an `http` neuron.** The engine owns that call, so the map does
  not need a probe program to say "this endpoint answers".
- **A group is a naming convention, not a nested file.** A composed neuron is
  one callable unit; a group is a set. Making a group a `network` neuron would
  make the drawing true and the audit false (a call enters one machine), so the
  drawing infers the box from the ids and the engine sees the machines.
- **Attachments are links, drawn dashed.** They are not routes, and nothing
  flows along them during an audit (the source never injects). They exist so a
  map says where the password, the image and the volume land, the way the
  diagram does.
- **The label grammar is the profile's, not the protocol's.** The SPEC says a
  label is a string; this tool says a string with a `/` must be a route. A label
  that does not parse is still a valid label the engine accepts — the profile
  is the layer that cares.

## The audit

`npm run demo` is the whole idea, executed:

1. Stand-in services listen on the ports the example declares.
2. `scheduler` and `internet` inject one payload each.
3. The engine fans the signal along the links. A machine's probe dials the
   routes its command names, and answers a report.
4. The answer is forwarded along that machine's outgoing links, so the audit
   follows the drawing: ingress, then edge, then web and api, then the database.
   A route that does not answer is an `error` at that machine, and the path
   stops there — downstream machines are not audited, because what they depend
   on was not there.
5. The trace is the report: `answer` per machine, `error` where a route failed,
   `finished` at the end.

There is no controller. The graph decides the order, which is the same property
the protocol claims for its messages; the audit inherits it.

Two consequences worth stating:

- **A machine with no incoming link is not audited.** The example's workers
  would be invisible to a run that only injected at `internet`, which is why
  the map has a `scheduler` source: the thing outside the environment that
  starts workers says so, and injects.
- **The probe repeats its targets.** A program receives a payload, never its
  own links, so a machine that dials two routes names both in its command (or
  reads them from a file it owns). A later `neuron-infra build` could emit
  those commands from the labels; doing it today would hide the duplication
  rather than remove it.

## Building from an infra file

- The infra file is not a network file. The format's schema is closed, and an
  image or a volume is no business of an engine, so the network files are made
  from it and hold only what an engine reads.
- The audit is a network of its own, not a run of the map. Following the arrows
  stops at the first break and asks a machine once for every way that leads to
  it; asking all of them at once, with one neuron that waits (`threshold`), does
  neither. A failed route is an answer, not an error, so the report always comes.
- Building runs against the arrows: a machine starts after those it has routes to.
  Compose does that, from `depends_on`, so no engine run is needed for it yet.
- A network per route makes the file's silence mean something. A network the file
  no longer names is not removed by `up`; `down` first, after changing routes.

## A release

- What would change is read from Docker: Compose marks each container with a hash of
  its settings and prints the hash a file would give. Comparing them needs no state
  of ours, and shows a machine somebody changed by hand.
- Compose restarts whatever depends on a machine it replaces. The plan says so; the
  real demo checks that a machine the plan leaves alone has not restarted.
- Mounted files are kept by their content, so an unchanged file is the same path and
  does not replace a machine, and going back finds the file as it was.
- `apply` is a `serve` neuron so that it can say "I did nothing" (`error`), which the
  engine keeps apart from "it may have happened" (`unknown`).
- `judge` asks two things: is the audit true, and is Docker running exactly this
  release. Every route can answer while an old machine still serves it.

## A look for drift

- It compares with the last good release, not with the file: a file being edited is
  nobody's drift.
- Docker and the machines are asked side by side, because each misses something. A
  hash does not show a machine taken off its network, and a machine that answers does
  not show that it runs an old image.
- The loop is outside the engine: a look is a run that ends, so its trace is whole and
  nothing has to live for weeks.
- `.releases/drift.json` holds the last difference seen and the one that was left. A
  release puts its process id in `.releases/releasing`, and a look keeps away meanwhile.

## The drawing

- `at` is the layout: x right, y down (the stage treats z as depth; this tool
  ignores it). A map with no `at` anywhere is laid out by the links in layers,
  so a sketch still draws.
- Groups are rectangles around the machines that share an id prefix, with a
  header strip for the title. Arrows stop at a group's border, not at a
  machine's box, so a line never crosses the title.
- Labels take the first free spot along their line (midpoint, then 40/60%,
  then further out) and never cover a box, a group title or another label.
  Attachment labels are dashed, routes are solid; outside hosts are dashed
  boxes.
- The SVG is standalone: no scripts, no external fonts, no dependencies.

## What v0 leaves out

- State and a cloud. `up` and `release` start containers through Docker Compose,
  and that is all the provisioning there is.
- Composed maps: an environment of environments, or a group whose machines
  are themselves networks. The format allows it; the drawing does not read
  inner files yet.
- Comparing the drawing with a cloud: only Docker is read.
- TLS to a host: the engine calls `https://` since v0.22.0 (agent-neuron's
  decision 0044). The workbox example does not use it yet.
- A live view. The trace is a file; a viewer could follow it.

## Next, in order

1. **A real cloud, through OpenTofu.** The infra file writes OpenTofu's input as it
   writes a compose file now. `plan` keeps `tofu plan`'s saved plan and shows it; the
   approval carries that plan's hash; `apply` applies that saved plan and nothing
   else, and OpenTofu itself refuses one that is out of date. Its state goes in a
   locked remote store. The audit's probe has to run on each machine. A plan that
   deletes something holding data, or passes a spending limit, is refused before
   anybody is asked. The first target is made to be thrown away.
2. **Drift, away from home.** `watch` is done for Docker on one computer. It still
   needs a computer that is always on, and a question that reaches a person who is
   not at it (agent-neuron's decision 0040).
3. **Composed maps**: read `network` neurons in the drawing, so an environment
   can be a file per group, and choose whether the audit enters a group at its
   `entry` or at every machine (the audit wants every machine; that may want a
   profile-level `fanout` convention).
4. **A viewer**: follow a run's trace and light the routes as they are probed.
   The stage and the demos already prove the shape of that.
