import { collectTransforms } from "../../libraries/common/cs/svg-utils.js";
import { drawOutline, fieldShapes, shapeOf, svg } from "./replay-outline.js";

/** Pair each carried block and input with its displacement in workspace units. */
export function movingParts(preview) {
  const parts = new Map();
  const origin = preview.movedBlock?.getRelativeToSurfaceXY();
  const offset = origin && preview.point && { x: preview.point.x - origin.x, y: preview.point.y - origin.y };
  function include(block, delta, includeTail) {
    if (!block || parts.has(block)) return;
    parts.set(block, delta);
    for (const input of block.inputList) include(input.connection?.targetBlock(), delta, true);
    if (includeTail) include(block.getNextBlock(), delta, true);
  }
  if (preview.moving) {
    for (const block of preview.moving) include(block, preview.offsets?.get(block) ?? offset, false);
  } else {
    for (const block of preview.movedBlock.getDescendants(false)) parts.set(block, offset);
  }
  return parts;
}

/** Measure the same visible shapes used by the flash at both ends of the move. */
export function travelBounds(workspace, parts) {
  const matrix = workspace.getCanvas().getScreenCTM();
  if (!matrix?.a || !matrix.d) return;
  const empty = () => ({ left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
  const from = empty(),
    to = empty();
  function include(bounds, left, top, right, bottom) {
    bounds.left = Math.min(bounds.left, left);
    bounds.top = Math.min(bounds.top, top);
    bounds.right = Math.max(bounds.right, right);
    bounds.bottom = Math.max(bounds.bottom, bottom);
  }
  for (const [block, delta] of parts) {
    if (!delta) return;
    const rect = block.pathObject?.svgPath?.getBoundingClientRect();
    if (!rect?.width || !rect.height) continue;
    const left = (rect.left - matrix.e) / matrix.a,
      right = (rect.right - matrix.e) / matrix.a;
    const top = (rect.top - matrix.f) / matrix.d,
      bottom = (rect.bottom - matrix.f) / matrix.d;
    include(from, left, top, right, bottom);
    include(to, left + delta.x, top + delta.y, right + delta.x, bottom + delta.y);
  }
  if (Number.isFinite(from.left)) return { from, to };
}

function untilFinished(animation, signal) {
  const cancel = () => animation.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  return animation.finished
    .then(
      () => true,
      () => false
    )
    .finally(() => signal.removeEventListener("abort", cancel));
}

/** Blink the original shapes while the native undo group is still untouched. */
export function flashDeparture(workspace, blocks, signal, editGroup) {
  const canvas = workspace.getCanvas();
  const animation = drawOutline(
    workspace,
    fieldShapes(workspace, editGroup) ?? Array.from(blocks, (block) => shapeOf(block, canvas)),
    undefined,
    editGroup ? "beforeEdit" : "departure"
  );
  if (animation) return untilFinished(animation, signal);
}

/** Only painted paths and labels travel. The overlay is outside Blockly's measured canvas. */
export async function glideMove(workspace, parts, signal) {
  const canvas = workspace.getCanvas();
  const layer = svg("g", {
    class: "sa-find-replay-glide",
    "aria-hidden": "true",
    "pointer-events": "none",
    opacity: 0.84,
    transform: canvas.getAttribute("transform") ?? "",
  });
  const groups = new Map();
  let complete = true;
  for (const [block, delta] of parts) {
    if (!delta) {
      complete = false;
      continue;
    }
    if (Math.hypot(delta.x, delta.y) * workspace.scale < 2) continue;
    const path = shapeOf(block, canvas);
    if (!path) {
      complete = false;
      continue;
    }
    const key = `translate(${delta.x}px, ${delta.y}px)`;
    if (!groups.has(key)) {
      const g = svg("g");
      layer.append(g);
      groups.set(key, g);
    }
    const group = groups.get(key);
    const paint = getComputedStyle(block.pathObject.svgPath);
    path.setAttribute("fill", paint.fill);
    path.setAttribute("stroke", paint.stroke);
    group.append(path);
    for (const input of block.inputList)
      for (const field of input.fieldRow) {
        const fieldRoot = field.getSvgRoot?.();
        if (!fieldRoot) continue;
        for (const label of fieldRoot.matches("text") ? [fieldRoot] : fieldRoot.querySelectorAll("text")) {
          const transforms = collectTransforms(label, canvas);
          if (label.hasAttribute("transform")) transforms.push(label.getAttribute("transform"));
          const copy = svg("text", {
            x: label.getAttribute("x") ?? 0,
            y: label.getAttribute("y") ?? 0,
            transform: transforms.join(" "),
          });
          const style = getComputedStyle(label);
          Object.assign(copy.style, {
            fill: style.fill,
            font: style.font,
            textAnchor: style.textAnchor,
            dominantBaseline: style.dominantBaseline,
          });
          copy.textContent = label.textContent;
          group.append(copy);
        }
      }
  }
  if (!groups.size) return false;
  canvas.after(layer);
  try {
    const finished = await Promise.all(
      Array.from(groups, ([transform, group]) =>
        untilFinished(
          group.animate([{ transform: "translate(0, 0)" }, { transform }], {
            duration: 150,
            easing: "ease-in-out",
            fill: "forwards",
          }),
          signal
        )
      )
    );
    return complete && !signal.aborted && finished.every(Boolean);
  } finally {
    layer.remove();
  }
}
