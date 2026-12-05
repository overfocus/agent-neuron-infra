// The drawing: a map as a standalone SVG, the way the source diagram is drawn.
//
// Positions come from each neuron's `at` (a descriptive field, SPEC 2.2, so no
// engine acts on them and this tool is the one that does). x runs right and y
// runs down; z is accepted and ignored. A map without coordinates still draws:
// machines are laid out by the links, in layers.
//
// A group's box is part of the drawing, not the file: machines named
// `<group>-<n>` are boxed together, and arrows stop at the box, so the lines
// and their labels live in the open space between groups.

import { groups, roleOf } from "./map.mjs";

const BOX_W = 132;
const BOX_H = 46;
const GROUP_PAD = 18;
const GROUP_HEAD = 30;
const MARGIN = 44;
const HEADER = 68;
const FONT = "ui-sans-serif, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";

const COLORS = {
  bg: "#f5f5f4",
  group: "#efeeec",
  box: "#ffffff",
  boxSource: "#fafaf9",
  border: "#d6d3d1",
  groupBorder: "#e2e0dd",
  text: "#1c1917",
  muted: "#78716c",
  edge: "#a8a29e",
  label: "#57534e",
};

function escape(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function hasPosition(n) {
  return Array.isArray(n.at) && n.at.length >= 2 && Number.isFinite(n.at[0]) && Number.isFinite(n.at[1]);
}

/** A layer per hop from the sources that send, for a map with no coordinates. */
function flowLayout(map, pos) {
  const depth = new Map();
  const out = new Map(map.neurons.map((n) => [n.id, []]));
  const incoming = new Map(map.neurons.map((n) => [n.id, 0]));
  for (const l of map.links) {
    out.get(l.from)?.push(l.to);
    if (incoming.has(l.to)) incoming.set(l.to, incoming.get(l.to) + 1);
  }
  const queue = map.neurons.filter((n) => incoming.get(n.id) === 0).map((n) => n.id);
  for (const id of queue) depth.set(id, 0);
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    for (const next of out.get(id) ?? []) {
      const d = Math.max(depth.get(next) ?? 0, depth.get(id) + 1);
      if (depth.get(next) !== d) {
        depth.set(next, d);
        queue.push(next);
      }
    }
  }
  const rows = new Map();
  for (const n of map.neurons) {
    const d = depth.get(n.id) ?? 0;
    rows.set(d, [...(rows.get(d) ?? []), n]);
  }
  for (const [d, row] of rows) {
    row.forEach((n, i) => pos.set(n.id, { x: i * (BOX_W + 52), y: d * (BOX_H + 92) }));
  }
}

function wrap(text, width = 26, maxLines = 2) {
  const words = String(text ?? "").split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const word of words) {
    if (lines.length === maxLines) break;
    const next = line ? `${line} ${word}` : word;
    if (next.length <= width) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = word;
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.join(" ").length < words.join(" ").length && lines.length > 0) {
    const last = lines[lines.length - 1];
    lines[lines.length - 1] = `${last.slice(0, Math.max(0, width - 1)).trimEnd()}…`;
  }
  return lines;
}

function isRouteLabel(label) {
  return /^[a-z][a-z0-9]*\/[1-9][0-9]{0,4}(?: -> [a-z][a-z0-9]*\/[1-9][0-9]{0,4})?$/.test(String(label ?? ""));
}

/** Where the centre-to-centre line leaves a rectangle. */
function edgePoints(from, to) {
  const dx = to.cx - from.cx;
  const dy = to.cy - from.cy;
  if (dx === 0 && dy === 0) return { x1: from.cx, y1: from.cy, x2: to.cx, y2: to.cy };
  const t1 = 1 / Math.max(Math.abs(dx) / from.hw, Math.abs(dy) / from.hh);
  const t2 = 1 / Math.max(Math.abs(dx) / to.hw, Math.abs(dy) / to.hh);
  return {
    x1: from.cx + dx * t1,
    y1: from.cy + dy * t1,
    x2: to.cx - dx * t2,
    y2: to.cy - dy * t2,
  };
}

export function renderSvg(map) {
  const pos = new Map();
  if (map.neurons.every(hasPosition)) {
    for (const n of map.neurons) pos.set(n.id, { x: n.at[0], y: n.at[1] });
  } else {
    flowLayout(map, pos);
  }

  // The groups, as rectangles in map coordinates: the machines inside, padded,
  // with a header strip for the title. Arrows use these rectangles, so a line
  // into a group stops at its border and never crosses its title.
  const groupBoxes = new Map();
  for (const [name, members] of groups(map)) {
    const xs = members.map((n) => pos.get(n.id).x);
    const ys = members.map((n) => pos.get(n.id).y);
    const x1 = Math.min(...xs) - BOX_W / 2 - GROUP_PAD;
    const x2 = Math.max(...xs) + BOX_W / 2 + GROUP_PAD;
    const y1 = Math.min(...ys) - BOX_H / 2 - GROUP_PAD - GROUP_HEAD;
    const y2 = Math.max(...ys) + BOX_H / 2 + GROUP_PAD;
    groupBoxes.set(name, {
      x1,
      y1,
      x2,
      y2,
      cx: (x1 + x2) / 2,
      cy: (y1 + y2) / 2,
      hw: (x2 - x1) / 2 + 3,
      hh: (y2 - y1) / 2 + 3,
    });
  }
  const groupOfId = new Map();
  for (const [name, members] of groups(map)) for (const n of members) groupOfId.set(n.id, name);

  const rectOf = (id) => {
    const name = groupOfId.get(id);
    if (name) return groupBoxes.get(name);
    const { x, y } = pos.get(id);
    return { cx: x, cy: y, hw: BOX_W / 2 + 4, hh: BOX_H / 2 + 4 };
  };

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { x, y } of pos.values()) {
    minX = Math.min(minX, x - BOX_W / 2);
    maxX = Math.max(maxX, x + BOX_W / 2);
    minY = Math.min(minY, y - BOX_H / 2);
    maxY = Math.max(maxY, y + BOX_H / 2);
  }
  for (const box of groupBoxes.values()) {
    minX = Math.min(minX, box.x1);
    maxX = Math.max(maxX, box.x2);
    minY = Math.min(minY, box.y1);
    maxY = Math.max(maxY, box.y2);
  }
  const px = (x) => x - minX + MARGIN;
  const py = (y) => y - minY + MARGIN + HEADER;
  const width = maxX - minX + MARGIN * 2;
  const height = maxY - minY + MARGIN * 2 + HEADER;

  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width)}" height="${Math.round(height)}" viewBox="0 0 ${Math.round(width)} ${Math.round(height)}" font-family="${FONT}">`,
  );
  parts.push(`<defs>
  <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M 0 0 L 10 5 L 0 10 z" fill="${COLORS.edge}"/>
  </marker>
</defs>`);
  parts.push(`<rect width="100%" height="100%" fill="${COLORS.bg}"/>`);
  parts.push(`<text x="${MARGIN}" y="34" font-size="18" font-weight="600" fill="${COLORS.text}">${escape(map.name ?? "network")}</text>`);
  if (map.description) {
    parts.push(`<text x="${MARGIN}" y="52" font-size="11" fill="${COLORS.muted}">${escape(map.description)}</text>`);
  }

  // Group panels, behind everything, title inside the header strip.
  const obstacles = [];
  for (const [name, box] of groupBoxes) {
    parts.push(
      `<g class="group" data-group="${escape(name)}">` +
        `<rect x="${px(box.x1)}" y="${py(box.y1)}" width="${box.x2 - box.x1}" height="${box.y2 - box.y1}" rx="10" fill="${COLORS.group}" stroke="${COLORS.groupBorder}" stroke-width="1"/>` +
        `<text x="${px(box.x1) + 12}" y="${py(box.y1) + 19}" font-size="10.5" fill="${COLORS.muted}">Group: ${escape(name)}</text>` +
        `</g>`,
    );
    obstacles.push({ x1: px(box.x1) + 6, y1: py(box.y1) + 2, x2: px(box.x1) + 130, y2: py(box.y1) + 24 });
  }
  for (const n of map.neurons) {
    const { x, y } = pos.get(n.id);
    obstacles.push({
      x1: px(x) - BOX_W / 2 - 3,
      y1: py(y) - BOX_H / 2 - 3,
      x2: px(x) + BOX_W / 2 + 3,
      y2: py(y) + BOX_H / 2 + 3,
    });
  }
  const overlaps = (a, b) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;

  // Edges under the boxes, with the label from the link. A label takes the
  // first spot along the line that covers no box, no group title and no other
  // label, so a busy map stays readable.
  for (const link of map.links) {
    if (!pos.has(link.from) || !pos.has(link.to)) continue;
    const sameGroup = groupOfId.get(link.from) && groupOfId.get(link.from) === groupOfId.get(link.to);
    const from = sameGroup ? { ...rectOf(link.from), ...groupOfNode(pos.get(link.from)) } : rectOf(link.from);
    const to = sameGroup ? { ...rectOf(link.to), ...groupOfNode(pos.get(link.to)) } : rectOf(link.to);
    const { x1, y1, x2, y2 } = edgePoints(from, to);
    const route = isRouteLabel(link.label);
    parts.push(
      `<g class="edge" data-kind="${route ? "route" : "attachment"}" data-from="${escape(link.from)}" data-to="${escape(link.to)}">` +
        `<line x1="${px(x1)}" y1="${py(y1)}" x2="${px(x2)}" y2="${py(y2)}" stroke="${COLORS.edge}" stroke-width="1.3"${route ? "" : ` stroke-dasharray="4 3"`} marker-end="url(#arrow)"/>`,
    );
    if (link.label) {
      const w = link.label.length * 6.1 + 12;
      const ax = px(x1);
      const ay = py(y1);
      const bx = px(x2);
      const by = py(y2);
      const rectAt = (t) => {
        const mx = ax + (bx - ax) * t;
        const my = ay + (by - ay) * t;
        return { x1: mx - w / 2 - 2, y1: my - 11, x2: mx + w / 2 + 2, y2: my + 11, mx, my };
      };
      let label = null;
      for (const t of [0.5, 0.4, 0.6, 0.32, 0.68, 0.26, 0.74]) {
        const candidate = rectAt(t);
        if (!obstacles.some((o) => overlaps(candidate, o))) {
          label = candidate;
          break;
        }
      }
      label ??= rectAt(0.5);
      obstacles.push(label);
      parts.push(
        `<rect x="${label.mx - w / 2}" y="${label.my - 9}" width="${w}" height="17" rx="3" fill="${COLORS.bg}" stroke="${COLORS.border}" stroke-width="0.8"/>` +
          `<text x="${label.mx}" y="${label.my + 3.5}" font-size="10" fill="${COLORS.label}" text-anchor="middle">${escape(link.label)}</text>`,
      );
    }
    parts.push(`</g>`);
  }

  // The neurons.
  for (const n of map.neurons) {
    const { x, y } = pos.get(n.id);
    const role = roleOf(n);
    const box = px(x) - BOX_W / 2;
    const top = py(y) - BOX_H / 2;
    const dash = role === "host" ? ` stroke-dasharray="4 3"` : "";
    const lines = wrap(n.description ?? "", 26, 2);
    parts.push(
      `<g class="neuron" data-id="${escape(n.id)}" data-role="${role}">` +
        `<title>${escape(`${n.id}: ${n.description ?? ""}`)}</title>` +
        `<rect x="${box}" y="${top}" width="${BOX_W}" height="${BOX_H}" rx="6" fill="${role === "source" ? COLORS.boxSource : COLORS.box}" stroke="${COLORS.border}" stroke-width="1"${dash}/>` +
        `<text x="${px(x)}" y="${top + 18}" font-size="12" font-weight="600" fill="${COLORS.text}" text-anchor="middle">${escape(n.id)}</text>` +
        lines
          .map(
            (line, i) =>
              `<text x="${px(x)}" y="${top + 31 + i * 11}" font-size="9" fill="${COLORS.muted}" text-anchor="middle">${escape(line)}</text>`,
          )
          .join("") +
        `</g>`,
    );
  }

  parts.push(`</svg>`);
  return `${parts.join("\n")}\n`;
}

/** The node's own rectangle, when two ends share a group box. */
function groupOfNode({ x, y }) {
  return { cx: x, cy: y, hw: BOX_W / 2 + 4, hh: BOX_H / 2 + 4 };
}
