// The level 1 protocol (agent-neuron SPEC 3.2): serve(decide) answers each
// signal with what `decide(payload, inputs, { neuron, signal })` says,
// { payload, to? }.
//
// `signal` aborts when the engine cancels the call or goes away. `gone` runs once, when the engine has closed the door.
import readline from 'node:readline';

export function serve(decide, gone = () => {}) {
  const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
  const open = new Map(); // re -> { stop, done }
  let neuron = '';

  async function answer(m, signal) {
    let reply;
    try {
      const out = await decide(m.payload, m.inputs, { neuron, signal });
      reply = out === null ? { type: 'quiet', re: m.re } : { type: 'answer', re: m.re, payload: out.payload, ...(out.to && { to: out.to }) };
    } catch (e) {
      reply = { type: 'error', re: m.re, message: String(e?.message ?? e) };
    }
    open.delete(m.re);
    send(signal.aborted ? { type: 'quiet', re: m.re } : reply);
  }

  readline.createInterface({ input: process.stdin }).on('line', (line) => {
    if (!line.trim()) return;
    const m = JSON.parse(line);
    if (m.type === 'hello') {
      neuron = m.neuron;
      return send({ v: 1, type: 'ready', maxInflight: 1 });
    }
    if (m.type === 'ping') return send({ type: 'pong', n: m.n });
    if (m.type === 'cancel') return open.get(m.re)?.stop.abort('cancel');
    if (m.type !== 'signal') return;
    const stop = new AbortController();
    const entry = { stop };
    open.set(m.re, entry);
    entry.done = answer(m, stop.signal);
  }).on('close', async () => {
    const left = [...open.values()];
    for (const { stop } of left) stop.abort('shutdown');
    gone();
    await Promise.all(left.map(({ done }) => done));
    process.exit(0);
  });
}
