import { collectTransforms } from "../../libraries/common/cs/svg-utils.js";
import { prepareMovedBlocks } from "./replay-moves.js";

const svgNS = "http://www.w3.org/2000/svg";
let nextId = 0;

export function svg(name, attributes = {}) {
  const node = document.createElementNS(svgNS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

// Snapshot geometry only. Replaying may dispose the original block and its SVG.
export function shapeOf(block, canvas, fieldName) {
  if (!block) return;
  const border = fieldName ? block.getField(fieldName)?.getSvgRoot()?.querySelector("rect.blocklyFieldRect") : null;
  const source = border?.getBoundingClientRect().width ? border : block.pathObject?.svgPath;
  if (!source || !canvas.contains(source) || (source !== border && !source.getAttribute("d"))) return;
  const transforms = collectTransforms(source, canvas);
  if (source.hasAttribute("transform")) transforms.push(source.getAttribute("transform"));
  const shape = svg(source.localName, { transform: transforms.join(" "), "vector-effect": "non-scaling-stroke" });
  const geometry = source === border ? ["x", "y", "width", "height", "rx", "ry"] : ["d"];
  for (const name of geometry) if (source.hasAttribute(name)) shape.setAttribute(name, source.getAttribute(name));
  return shape;
}

/** Re-read the named controls after replay because a new value can resize or replace the field. */
export function fieldShapes(workspace, group) {
  if (!group?.every((event) => event.element === "field")) return;
  const canvas = workspace.getCanvas();
  const shapes = new Map();
  for (const { blockId, name } of group) {
    const block = workspace.getBlockById(blockId);
    const control = block?.getField(name) ?? block;
    if (control && !shapes.has(control)) shapes.set(control, shapeOf(block, canvas, name));
  }
  return [...shapes.values()];
}

/** Remember removed shapes before replay. Read surviving shapes after Blockly has rendered the edit. */
export function prepareReplayOutline(workspace, events, group, redo, alreadyShown) {
  const canvas = workspace.getCanvas();
  const removed = redo ? events.BLOCK_DELETE : events.BLOCK_CREATE;
  const ids = new Set();
  const ghosts = new Map();
  for (const event of group) {
    if (event.type === events.BLOCK_CREATE || event.type === events.BLOCK_DELETE) {
      for (const id of event.ids ?? [event.blockId]) {
        ids.add(id);
        if (event.type === removed) ghosts.set(id, shapeOf(workspace.getBlockById(id), canvas));
      }
    }
  }
  // Blockly detaches and reconnects the tail when inserting or healing the middle of a stack.
  const reconnected = new Set(
    group.filter((e) => ids.has(e.oldParentId) || ids.has(e.newParentId)).map((e) => e.blockId)
  );
  const structural = new Set([...ids, ...reconnected]);
  const moves = group.filter((event) => event.type === events.BLOCK_MOVE && !structural.has(event.blockId));
  const movedBlocks = prepareMovedBlocks(workspace, moves);
  for (const event of group) {
    if (event.type === events.BLOCK_CHANGE) ids.add(event.blockId);
  }

  return (frameShape, highlight) => {
    for (const block of movedBlocks()) ids.add(block.id);
    const paths =
      fieldShapes(workspace, group) ??
      [...ids].map((id) => shapeOf(workspace.getBlockById(id), canvas) ?? ghosts.get(id));
    drawOutline(workspace, paths, frameShape, alreadyShown ? "landed" : "arrival", highlight);
  };
}

export function drawOutline(workspace, paths, frameShape, effect = "departure", highlight = true) {
  const canvas = workspace.getCanvas();
  const id = `sa-replay-shape-${++nextId}`;
  const shape = svg("g", { id });
  for (const path of paths) if (path) shape.append(path);
  if (!shape.childElementCount) return;

  // Mask out all the interiors together so joined blocks have one outside edge.
  const mask = svg("mask", { id: id + "-edge", maskUnits: "userSpaceOnUse" });
  const use = (attributes) => svg("use", { href: "#" + id, ...attributes });
  mask.append(use({ fill: "white", stroke: "white", "stroke-width": 13 }), use({ fill: "black" }));
  const defs = svg("defs");
  defs.append(shape, mask);
  const outline = svg("g", { mask: `url(#${id}-edge)`, fill: "none" });
  outline.append(use({ stroke: "#000", "stroke-width": 11 }), use({ stroke: "#fff", "stroke-width": 4 }));
  const layer = svg("g", {
    class: "sa-find-replay-outline",
    "data-phase": frameShape ? "arrival" : "departure",
    "aria-hidden": "true",
    "pointer-events": "none",
    "stroke-linejoin": "round",
  });
  layer.append(defs, outline);
  canvas.append(layer);
  // Measure the same paths that flash, including ghosts and grouped edits, before the first paint.
  const settle = frameShape?.(outline.getBBox());
  if (!highlight) {
    layer.remove();
    return;
  }
  if (settle) {
    layer.remove();
    settle.then((show) => {
      if (!show || !canvas.isConnected) return;
      canvas.append(layer);
      animateOutline(workspace, layer, mask, effect);
    });
    return;
  }
  return animateOutline(workspace, layer, mask, effect);
}

// Apply the edit as the second flash ends.
const outlineEffects = {
  beforeEdit: {
    duration: 250,
    frames: [
      { opacity: 1, offset: 0, easing: "step-end" },
      { opacity: 0, offset: 0.36, easing: "step-end" },
      { opacity: 1, offset: 0.64, easing: "step-end" },
      { opacity: 0, offset: 1 },
    ],
  },
  landed: {
    duration: 600,
    frames: [
      { opacity: 1, offset: 0 },
      { opacity: 1, offset: 0.35 },
      { opacity: 0, offset: 1 },
    ],
  },
  arrival: {
    duration: 900,
    frames: [
      { opacity: 1, offset: 0, easing: "step-end" },
      { opacity: 0, offset: 0.12, easing: "step-end" },
      { opacity: 1, offset: 0.25 },
      { opacity: 1, offset: 0.45 },
      { opacity: 0, offset: 1 },
    ],
  },
  departure: {
    duration: 260,
    frames: [
      { opacity: 1, offset: 0, easing: "step-end" },
      { opacity: 0, offset: 0.34, easing: "step-end" },
      { opacity: 1, offset: 0.56, easing: "step-end" },
      { opacity: 0, offset: 0.9 },
      { opacity: 0, offset: 1 },
    ],
  },
  reduced: { duration: 450, frames: [{ opacity: 1 }, { opacity: 0 }] },
};

function animateOutline(workspace, layer, mask, effect) {
  const metrics = workspace.getMetrics();
  mask.setAttribute("x", metrics.viewLeft / workspace.scale);
  mask.setAttribute("y", metrics.viewTop / workspace.scale);
  mask.setAttribute("width", metrics.viewWidth / workspace.scale);
  mask.setAttribute("height", metrics.viewHeight / workspace.scale);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const { frames, duration } = outlineEffects[reducedMotion ? "reduced" : effect];
  const animation = layer.animate(frames, { duration, fill: "forwards" });
  animation.onfinish = animation.oncancel = () => layer.remove();
  return animation;
}
