import {
  createSpriteThumbnail,
  loadThumbnail,
  positionSpriteStrip,
} from "../../libraries/common/cs/sprite-thumbnail.js";

/** A passive two-sprite strip. The destination lands directly beneath the history control. */
export function showSpriteTransition(anchor, from, to, direction) {
  const layer = document.createElement("div");
  layer.className = "sa-sprite-thumbnail-row sa-history-sprite-transition";
  layer.setAttribute("aria-hidden", "true");
  const strip = layer.appendChild(document.createElement("div"));
  const destination = direction > 0 ? 1 : 0;
  for (const target of direction > 0 ? [from, to] : [to, from]) {
    const tile = strip.appendChild(createSpriteThumbnail("span", target));
    if (target === to) tile.setAttribute("aria-current", "true");
    loadThumbnail(tile.firstElementChild, target);
  }
  anchor.append(layer);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduced) {
    positionSpriteStrip(strip, 1 - destination, 0);
    // Commit the starting transform so the browser can animate the first step.
    strip.getBoundingClientRect();
  }
  positionSpriteStrip(strip, destination, reduced ? 0 : 210);
  return layer;
}
