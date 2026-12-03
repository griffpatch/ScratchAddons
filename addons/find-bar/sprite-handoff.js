import {
  createSpriteThumbnail,
  loadThumbnail,
  positionSpriteStrip,
} from "../../libraries/common/cs/sprite-thumbnail.js";

// Owns the sprite row for one committed search. Its tiles move, but the pointer
// can stay anywhere in the stationary band until it returns to the scripts.
export class SpriteHandoff {
  constructor(anchor, runtime, msg, onPick) {
    this.anchor = anchor;
    this.runtime = runtime;
    this.onPick = onPick;
    this.msg = msg;
    this.ids = [];
    this.trackPointer = (event) => this.checkPointer(event);
    this.leaveDocument = (event) => {
      if (!event.relatedTarget) this.closeAfter(320);
    };
    anchor.addEventListener("pointerover", (event) => {
      const button = event.target.closest("button");
      if (!this.canBrowse || event.pointerType === "touch" || !button) return;
      if (button.parentElement !== anchor && !button.hasAttribute("aria-current")) return;
      clearTimeout(this.openTimer);
      if (this.browsing) this.keepOpen();
      else this.openTimer = setTimeout(() => this.browse(), 250);
    });
    anchor.addEventListener("pointerleave", (event) => {
      clearTimeout(this.openTimer);
      if (this.browsing) this.checkPointer(event);
    });
    anchor.addEventListener("focusout", (event) => {
      if (this.browsing && !this.strip.contains(event.relatedTarget) && !anchor.matches(":hover")) this.closeAfter(320);
    });
  }

  get canBrowse() {
    return this.enabled && this.ids.length > 1;
  }

  setEnabled(enabled) {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      // Finish a committed cross-sprite jump before removing its visual transition.
      clearTimeout(this.moveTimer);
      this.pendingMove?.();
      if (this.strip?.contains(document.activeElement)) this.returnToInstances();
      this.clear();
    }
  }

  setMatches(blocks, current) {
    // Index once after filtering. An arrow step only needs the destination sprite.
    this.matches = new Map();
    for (const block of blocks) {
      const group = this.matches.get(block.targetId);
      if (group) group.count++;
      else this.matches.set(block.targetId, { first: block, count: 1 });
    }
    const ids = [...this.matches.keys()];
    if (ids.length !== this.ids.length || ids.some((id, index) => id !== this.ids[index])) this.clear();
    this.ids = ids;
    // Edits and filters can change the counts without changing the row's order.
    if (this.tiles) {
      for (const [id, tile] of this.tiles) this.updateCount(tile, this.matches.get(id).count);
    }
    this.center(current?.targetId, 0);
  }

  // Hiding the picker (e.g. to show usages) must not discard a committed jump.
  dismiss() {
    clearTimeout(this.openTimer);
    this.keepOpen();
    document.removeEventListener("pointermove", this.trackPointer);
    document.removeEventListener("pointerout", this.leaveDocument);
    clearTimeout(this.settleTimer);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.observer?.disconnect();
    this.observer = null;
    this.tabStop = null;
    this.returnFocus = null;
    this.tiles = null;
    this.strip = null;
    this.layer?.remove();
    this.layer = null;
    this.browsing = false;
  }

  clear() {
    this.cancelPending();
    this.dismiss();
  }

  cancelPending() {
    clearTimeout(this.moveTimer);
    this.pendingMove = null;
    if (this.pendingUntil && !this.browsing) this.dismiss();
    this.pendingUntil = 0;
  }

  keepOpen() {
    clearTimeout(this.closeTimer);
    this.closeTimer = null;
    this.fade?.cancel();
    this.fade = null;
  }

  closeAfter(delay) {
    if (!this.layer || this.closeTimer || this.fade || this.strip.contains(document.activeElement)) return;
    this.closeTimer = setTimeout(() => {
      this.fade = this.layer.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: this.reducedMotion ? 0 : 120,
        fill: "forwards",
      });
      this.fade.onfinish = () => this.dismiss();
    }, delay);
  }

  get reducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  updateCount(tile, count) {
    if (count > 1) tile.dataset.count = count;
    else delete tile.dataset.count;
    tile.setAttribute("aria-description", this.msg("sprite-match-count", { count }));
  }

  mount() {
    if (this.layer) return;
    this.layer = this.anchor.appendChild(document.createElement("span"));
    this.layer.className = "sa-sprite-thumbnail-row sa-find-sprite-handoff";
    this.layer.setAttribute("aria-hidden", "true");
    this.strip = this.layer.appendChild(document.createElement("span"));
    this.strip.className = "sa-find-sprite-strip";
    this.strip.style.setProperty("--sa-find-tile-count", this.ids.length);
    this.tiles = new Map();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target: tile, isIntersecting } of entries) {
          if (!isIntersecting) continue;
          observer.unobserve(tile);
          const target = this.runtime.getTargetById(tile.dataset.id);
          if (target) loadThumbnail(tile.firstElementChild, target);
        }
      },
      { root: this.layer, rootMargin: "0px 80px" }
    );
    this.observer = observer;
    for (const id of this.ids) {
      const target = this.runtime.getTargetById(id);
      if (!target) continue;
      const tile = this.strip.appendChild(createSpriteThumbnail("button", target));
      tile.type = "button";
      tile.classList.add("sa-find-sprite-tile");
      tile.tabIndex = -1;
      tile.dataset.id = id;
      tile.setAttribute("aria-label", target.getName());
      this.updateCount(tile, this.matches.get(id).count);
      this.tiles.set(id, tile);
      observer.observe(tile);
    }
    this.strip.addEventListener("mousedown", (e) => e.preventDefault());
    this.strip.addEventListener("focusin", (e) => {
      this.keepOpen();
      this.setTabStop(e.target);
      this.position(e.target.dataset.id, 150);
    });
    this.strip.addEventListener("click", (e) => {
      const id = e.target.closest("button")?.dataset.id;
      if (!this.browsing || !id) return;
      if (id !== this.currentId) this.onPick(id);
      if (e.detail === 0) this.returnToInstances(); // Native keyboard or assistive activation.
    });
    this.strip.addEventListener("keydown", (e) => {
      const tile = e.target.closest("button");
      if (!tile || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "ArrowUp") {
        this.returnToInstances();
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const adjacent =
          e.key === "ArrowLeft"
            ? tile.previousElementSibling ?? this.strip.lastElementChild
            : tile.nextElementSibling ?? this.strip.firstElementChild;
        this.onPick(adjacent.dataset.id);
        this.tiles?.get(this.currentId)?.focus({ preventScroll: true });
      } else if (e.key !== "ArrowDown") return;
      e.preventDefault();
      e.stopPropagation();
    });
    this.center(this.currentId, 0);
  }

  focusCurrent(returnFocus) {
    this.browse();
    if (!this.browsing) return;
    // A quick Down after an instance arrow can arrive during the outgoing sprite's hold.
    if (this.pendingMove) {
      clearTimeout(this.moveTimer);
      this.pendingMove();
    }
    this.returnFocus = returnFocus;
    this.tiles?.get(this.currentId)?.focus({ preventScroll: true });
  }

  returnToInstances() {
    const control = this.returnFocus ?? this.anchor.querySelector(".sa-find-carousel-control");
    control.focus({ preventScroll: true });
    this.dismiss();
  }

  setTabStop(tile) {
    if (this.tabStop) this.tabStop.tabIndex = -1;
    this.tabStop = tile;
    if (tile) tile.tabIndex = 0;
  }

  browse() {
    if (!this.canBrowse || this.anchor.querySelector('.sa-find-carousel-count[aria-expanded="true"]')) return;
    this.mount();
    this.keepOpen();
    this.browsing = true;
    this.layer.removeAttribute("aria-hidden");
    this.setTabStop(this.tiles.get(this.currentId));
    this.layer.classList.add("browsing");
    this.layout();
    if (!this.resizeObserver) {
      this.resizeObserver = new ResizeObserver(() => this.layout());
      this.resizeObserver.observe(this.anchor.closest(".sa-find-bar"));
      this.resizeObserver.observe(this.anchor.closest(".sa-find-wrapper"));
    }
    document.addEventListener("pointermove", this.trackPointer);
    document.addEventListener("pointerout", this.leaveDocument);
  }

  getTopInset(workspace) {
    if (!this.canBrowse) return 0;
    const field = this.anchor.closest(".sa-find-input-wrap").getBoundingClientRect();
    // Reserve room before hover, so opening the row doesn't move the match. Two
    // control heights cover the costume, caption and gutters in both toolbar sizes.
    const rowBottom = Math.max(field.bottom + 2 * field.height, this.layer?.getBoundingClientRect().bottom ?? 0);
    return rowBottom - workspace.getParentSvg().getBoundingClientRect().top + 16;
  }

  layout() {
    const nav = this.anchor.getBoundingClientRect();
    this.layer.style.setProperty("--sa-find-row-origin", nav.left + nav.width / 2 + "px");
  }

  checkPointer(event) {
    const nav = this.anchor.getBoundingClientRect();
    const row = this.layer.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    const onControls = x >= nav.left && x <= nav.right && y >= nav.top && y < row.top;
    const onRow = x >= row.left && x <= row.right && y >= row.top && y <= row.bottom + 6;
    if (onControls || onRow) this.keepOpen();
    else this.closeAfter(320);
  }

  position(id, duration) {
    const index = this.ids.indexOf(id);
    if (index < 0 || !this.layer) return;
    positionSpriteStrip(this.strip, index, this.reducedMotion ? 0 : duration);
  }

  center(id, duration) {
    const previous = this.currentId;
    this.currentId = id;
    if (!this.layer) return;
    const old = this.tiles.get(previous);
    old?.removeAttribute("aria-current");
    const tile = this.tiles.get(id);
    if (tile) {
      tile.setAttribute("aria-current", "true");
      if (this.browsing) this.setTabStop(tile);
      this.position(id, duration);
    }
  }

  show(from, to, go) {
    if (!this.canBrowse) {
      go();
      return;
    }
    const deadline = this.pendingUntil || performance.now() + 100;
    this.cancelPending();
    // Pause only to introduce the outgoing sprite when the row first appears.
    const opening = !this.layer;
    this.mount();
    if (!this.browsing) this.keepOpen();
    if (opening && this.tiles.has(from.id)) this.center(from.id, 0);
    const move = () => {
      this.pendingMove = null;
      this.pendingUntil = 0;
      if (!go()) {
        this.dismiss();
        return;
      }
      const distance = Math.abs(this.ids.indexOf(to.id) - this.ids.indexOf(from.id));
      const duration = distance > 2 ? 320 : 210;
      this.center(to.id, duration);
      if (!this.browsing && this.layer) {
        this.layer.classList.add("moving");
        clearTimeout(this.settleTimer);
        const layer = this.layer;
        this.settleTimer = setTimeout(() => layer.classList.remove("moving"), duration);
        this.closeAfter(duration + 1250);
      }
    };
    if (!opening || this.reducedMotion) move();
    else {
      this.pendingUntil = deadline;
      this.pendingMove = move;
      this.moveTimer = setTimeout(move, Math.max(0, deadline - performance.now()));
    }
  }
}
