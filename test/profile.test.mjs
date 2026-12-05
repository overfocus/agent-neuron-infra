import test from "node:test";
import assert from "node:assert/strict";
import { checkProfile, groupOf, groups, roleOf } from "../src/map.mjs";

function sample() {
  return {
    version: 0,
    name: "sample",
    neurons: [
      { id: "internet", source: true },
      { id: "edge-1", run: ["true"] },
      { id: "edge-2", run: ["true"] },
      { id: "api-partner", http: "https://example.com/" },
    ],
    links: [
      { from: "internet", to: "edge-1", label: "tcp/443" },
      { from: "edge-1", to: "edge-2", label: "tcp/8080" },
      { from: "edge-2", to: "api-partner", label: "tls/443" },
    ],
  };
}

test("a labelled map passes the profile", () => {
  assert.deepEqual(checkProfile(sample()), []);
});

test("every link needs a label", () => {
  const map = sample();
  delete map.links[1].label;
  const findings = checkProfile(map);
  assert.equal(findings.length, 1);
  assert.match(findings[0], /every link carries a label/);
  assert.match(findings[0], /edge-1 -> edge-2/);
});

test("a label that looks like a route must be one", () => {
  for (const label of ["tcp/70000", "tcp/0", "tcp/0443", "TCP/443", "tcp/443 -> 8080"]) {
    const map = sample();
    map.links[0].label = label;
    const findings = checkProfile(map);
    assert.equal(findings.length, 1, `expected a finding for ${label}`);
    assert.match(findings[0], /is not protocol\/port/);
  }
});

test("an attachment label is free text", () => {
  for (const label of ["env", "mount", "start", "run by digest"]) {
    const map = sample();
    map.links[0].label = label;
    assert.deepEqual(checkProfile(map), [], `expected ${label} to pass`);
  }
});

test("a route mapping is allowed, as an ingress has", () => {
  const map = sample();
  map.links[0].label = "https/443 -> tcp/8080";
  assert.deepEqual(checkProfile(map), []);
});

test("a link to an id the map does not have is a finding", () => {
  const map = sample();
  map.links[2].to = "nowhere";
  const findings = checkProfile(map);
  assert.equal(findings.length, 1);
  assert.match(findings[0], /no neuron has the id "nowhere"/);
});

test("a machine's id is group and number", () => {
  const map = sample();
  map.neurons[1].id = "edge";
  map.links[0].to = "edge";
  map.links[1].from = "edge";
  const findings = checkProfile(map);
  assert.equal(findings.length, 1);
  assert.match(findings[0], /should be <group>-<n>/);
});

test("roles come from the kind field", () => {
  const [internet, edge, , partner] = sample().neurons;
  assert.equal(roleOf(internet), "source");
  assert.equal(roleOf(edge), "machine");
  assert.equal(roleOf(partner), "host");
});

test("groups box two machines or more", () => {
  const map = sample();
  assert.equal(groupOf(map.neurons[1]), "edge");
  assert.equal(groupOf(map.neurons[3]), null);
  assert.deepEqual([...groups(map).keys()], ["edge"]);
});
