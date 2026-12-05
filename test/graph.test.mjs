import test from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "../src/map.mjs";
import { renderSvg } from "../src/graph.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXAMPLE = resolve(ROOT, "examples/workbox/workbox.network.json");

test("the example draws every neuron, every label, every group", () => {
  const map = load(EXAMPLE);
  const svg = renderSvg(map);
  for (const n of map.neurons) assert.ok(svg.includes(`data-id="${n.id}"`), `missing ${n.id}`);
  for (const link of map.links) {
    assert.ok(svg.includes(`data-from="${link.from}" data-to="${link.to}"`), `missing ${link.from} -> ${link.to}`);
    assert.ok(svg.includes(`>${link.label}<`), `missing label ${link.label}`);
  }
  assert.equal((svg.match(/class="edge"/g) ?? []).length, map.links.length);
  for (const group of ["edge", "web", "api", "worker"]) {
    assert.ok(svg.includes(`>Group: ${group}<`), `missing group ${group}`);
  }
  assert.equal((svg.match(/data-kind="route"/g) ?? []).length, 12);
  assert.equal((svg.match(/data-kind="attachment"/g) ?? []).length, 6);
  assert.equal((svg.match(/stroke-dasharray="4 3"/g) ?? []).length, 8, "two outside hosts and six attachments are dashed");
});

test("a map without at still draws, laid out by its links", () => {
  const map = {
    version: 0,
    name: "bare",
    neurons: [
      { id: "in", source: true },
      { id: "mid-1", run: ["true"] },
      { id: "out", http: "https://example.com/" },
    ],
    links: [
      { from: "in", to: "mid-1", label: "tcp/1" },
      { from: "mid-1", to: "out", label: "tls/443" },
    ],
  };
  const svg = renderSvg(map);
  for (const id of ["in", "mid-1", "out"]) assert.ok(svg.includes(`data-id="${id}"`));
  assert.equal((svg.match(/class="edge"/g) ?? []).length, 2);
  assert.ok(Number(/width="(\d+)"/.exec(svg)[1]) > 0);
});

test("text from the file is escaped", () => {
  const map = {
    version: 0,
    name: "escape",
    description: "a <b> & </b> description",
    neurons: [{ id: "in", description: "<script>alert(1)</script>", source: true }],
    links: [],
  };
  const svg = renderSvg(map);
  assert.ok(!svg.includes("<script>"));
  assert.ok(svg.includes("&lt;script&gt;"));
  assert.ok(svg.includes("&amp;"));
});
