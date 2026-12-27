#!/usr/bin/env node
// report: every machine's answer in, one verdict out.
const { inputs } = JSON.parse(await new Response(process.stdin).text());
const own = (r) => r.to.startsWith("127.0.0.1:");
const down = inputs.filter((m) => !m.up).map((m) => ({ machine: m.machine, why: m.why }));
const broken = inputs.filter((m) => m.up).flatMap((m) => m.routes.filter((r) => !r.ok).map((r) => ({ from: m.machine, to: own(r) ? `its own port ${r.to.split(":")[1]}` : r.to })));
const tried = inputs.flatMap((m) => m.routes.filter((r) => !own(r)));
console.log(JSON.stringify({ true: down.length === 0 && broken.length === 0, machines: inputs.length, routes: tried.length, answered: tried.filter((r) => r.ok).length, down, broken }));
