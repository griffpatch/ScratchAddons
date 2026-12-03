/** Finder fills images on intersection; History only creates the two visible thumbnails. */
export function createSpriteThumbnail(tag, target) {
  const tile = document.createElement(tag);
  tile.className = "sa-sprite-thumbnail";
  tile.appendChild(document.createElement("img")).alt = "";
  const label = tile.appendChild(document.createElement("span"));
  label.dir = "auto";
  label.textContent = target.getName();
  return tile;
}

export function positionSpriteStrip(strip, index, duration) {
  strip.style.transitionDuration = duration + "ms";
  strip.style.transform = `translateX(${-100 * index}%)`;
}

export function loadThumbnail(img, target) {
  const selector = target.isStage
    ? '[class*="stage-selector_costume-canvas_"]'
    : `[class*="sprite-selector-item_sprite-selector-item_"][aria-label="${CSS.escape(target.getName())}"] [class*="sprite-selector-item_sprite-image_"]`;
  const src =
    document.querySelector(selector)?.getAttribute("src") ||
    target.getCostumes()[target.currentCostume]?.asset?.encodeDataURI();
  if (src) img.src = src;
}
