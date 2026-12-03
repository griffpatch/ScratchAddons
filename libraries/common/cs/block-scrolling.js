/**
 * Shared utilities for scrolling Blockly blocks into view with smart positioning.
 * Handles viewport checking, stack alignment, and smooth animations.
 *
 * @module block-scrolling
 */

import { getTopOfStackFor } from "./devtools-utils.js";

/**
 * @typedef {import('blockly').Block} Blockly.Block
 * @typedef {import('blockly').WorkspaceSvg} Blockly.WorkspaceSvg
 */

// Module-level state for smooth scroll animation
let _blocklyInstance = null;
let _smoothScrollAnimator = null;

/**
 * Initialize the smooth scroll animator with the Blockly instance.
 * Call this once when Blockly is available to enable smooth scrolling.
 *
 * @param {any} blockly - The Blockly instance
 */
export function initializeSmoothScrolling(blockly) {
  if (_blocklyInstance === blockly) return;
  _blocklyInstance = blockly;
  _smoothScrollAnimator = createSmoothScrollAnimator(blockly);
}

/**
 * Animate scrolling to a specific position using the initialized smooth scroll animator.
 * Falls back to instant scroll if smooth scrolling hasn't been initialized.
 *
 * @param {Blockly.WorkspaceSvg} workspace - The Blockly workspace
 * @param {number} sx - Target scroll X position
 * @param {number} sy - Target scroll Y position
 * @param {AbortSignal} [signal] - Stops the animation if navigation is interrupted
 * @returns {Promise<void>}
 */
export async function animateScrollTo(workspace, sx, sy, signal) {
  if (signal?.aborted) return;
  if (_smoothScrollAnimator && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    await _smoothScrollAnimator(workspace, sx, sy, signal);
  } else {
    workspace.scrollbar.set(sx, sy);
  }
}

/**
 * Scroll a block into view if it's not fully visible in the workspace.
 * Uses smart positioning to try to include the top of the stack when reasonable.
 * Automatically uses smooth scrolling if initialized via initializeSmoothScrolling().
 *
 * @param {Blockly.WorkspaceSvg} workspace - The Blockly workspace
 * @param {Blockly.Block} block - The block to scroll to
 * @param {number} [offsetX=32] - X offset margin from viewport edge
 * @param {number} [offsetY=32] - Y offset margin from viewport edge
 * @param {boolean} [instant=false] - If true, skip smooth scrolling animation
 * @param {AbortSignal} [signal] - Cancels an in-progress scroll
 * @returns {Promise<{scrolled: boolean, targetX: number, targetY: number}>} Object with scrolled flag and target positions
 */
export async function scrollBlockIntoViewIfNeeded(
  workspace,
  block,
  offsetX = 32,
  offsetY = 32,
  instant = false,
  signal
) {
  if (!workspace || !block || signal?.aborted) {
    return { scrolled: false, targetX: 0, targetY: 0 };
  }

  // Calculate base and root blocks (always derived the same way)
  const root = block.getRootBlock ? block.getRootBlock() : block;
  const base = getTopOfStackFor(block);

  const ePos = base.getRelativeToSurfaceXY(); // Align with the top of the block
  const rPos = root.getRelativeToSurfaceXY(); // Align with the left of the block 'stack'
  const tPos = block.getRelativeToSurfaceXY(); // Get the actual target block position
  const scale = workspace.scale;
  // Reporter inputs can sit inside a wider or taller receiving block. Measure
  // the union of the target and that receiver instead of combining the
  // receiver's position with the target's dimensions, which does not describe
  // either real shape and becomes especially inaccurate when zoomed.
  const blockLeftEdge = Math.min(rPos.x, ePos.x, tPos.x) * scale;
  const blockTopEdge = Math.min(ePos.y, tPos.y) * scale;
  const blockRightEdge = Math.max(ePos.x + base.width, tPos.x + block.width) * scale;
  const blockBottomEdge = Math.max(ePos.y + base.height, tPos.y + block.height) * scale;
  const metrics = workspace.getMetrics();

  const needsHorizontalScroll =
    blockLeftEdge < metrics.viewLeft + offsetX - 4 || blockRightEdge > metrics.viewLeft + metrics.viewWidth;

  if (
    needsHorizontalScroll ||
    blockTopEdge < metrics.viewTop + offsetY - 4 ||
    blockBottomEdge > metrics.viewTop + metrics.viewHeight * 0.7
  ) {
    // Making room above a visible block should only move the scripts vertically.
    const targetX = needsHorizontalScroll
      ? Math.max(blockLeftEdge - offsetX, blockRightEdge - metrics.viewWidth + offsetX)
      : metrics.viewLeft;
    let targetY = blockTopEdge - offsetY;

    // Try to include the top of the stack if it's reasonable
    const topBlock = root.getRootBlock ? root.getRootBlock() : root;
    if (topBlock && topBlock !== block) {
      const topPos = topBlock.getRelativeToSurfaceXY();
      const topY = topPos.y * scale;
      const verticalDistance = blockTopEdge - topY;

      // If the top of the stack is within a reasonable distance (less than viewport height)
      // and we can fit both the block and the stack top, adjust the scroll position
      if (verticalDistance > 0 && verticalDistance < metrics.viewHeight * 0.8) {
        // Try to center the range between top of stack and current block
        const midPoint = topY + verticalDistance / 2;
        const idealTopY = midPoint - metrics.viewHeight / 2;

        // Only adjust if it would still keep our target block visible
        if (idealTopY <= topY && idealTopY + metrics.viewHeight - offsetY * 2 >= blockTopEdge) {
          targetY = topY - offsetY;
        }
      }
    }

    // Convert offset to scroll position
    const { sx, sy } = scrollPosFromOffset({ left: targetX, top: targetY }, metrics);

    // Use smooth scroll animation if available and not instant, otherwise instant scroll
    if (_smoothScrollAnimator && !instant) {
      await _smoothScrollAnimator(workspace, sx, sy, signal);
    } else {
      workspace.scrollbar.set(sx, sy);
    }

    return { scrolled: true, targetX: sx, targetY: sy };
  }

  return { scrolled: false, targetX: 0, targetY: 0 };
}

/**
 * Convert viewport offset to scroll position.
 * Handles both old Blockly (contentLeft/contentTop) and new Blockly (scrollLeft/scrollTop).
 *
 * @param {{left: number, top: number}} offset - The target offset position
 * @param {Object} metrics - The workspace metrics
 * @returns {{sx: number, sy: number}} The scroll position
 */
export function scrollPosFromOffset(offset, metrics) {
  // New Blockly uses "scrollLeft" and "scrollTop" instead of "contentLeft" and "contentTop"
  const scrollLeft = metrics.scrollLeft ?? metrics.contentLeft ?? 0;
  const scrollTop = metrics.scrollTop ?? metrics.contentTop ?? 0;

  return {
    sx: offset.left - scrollLeft,
    sy: offset.top - scrollTop,
  };
}

/**
 * Create a scroll adapter that abstracts Blockly version differences.
 * Returns getScrollPos/setScrollPos methods appropriate for the Blockly version.
 *
 * New Blockly uses only public APIs (getMetrics / scrollbar.set).
 * Old Blockly drives the scrollbar handle directly for smooth per-frame updates.
 *
 * @param {any} blockly - The Blockly instance
 * @returns {{getScrollPos: Function, setScrollPos: Function}}
 */
function createScrollAdapter(blockly) {
  if (blockly.registry) {
    // New Blockly: derive position from metrics, apply via public scrollbar.set()
    return {
      getScrollPos(workspace) {
        const m = workspace.getMetrics();
        const scrollLeft = m.scrollLeft ?? m.contentLeft ?? 0;
        const scrollTop = m.scrollTop ?? m.contentTop ?? 0;
        return { sx: m.viewLeft - scrollLeft, sy: m.viewTop - scrollTop };
      },
      setScrollPos(workspace, sx, sy) {
        workspace.scrollbar.set(sx, sy);
      },
    };
  } else {
    // Old Blockly: read/write the scrollbar handle position directly for smooth animation
    return {
      getScrollPos(workspace) {
        const { hScroll, vScroll } = workspace.scrollbar;
        return {
          sx: hScroll.handlePosition_ / hScroll.ratio_,
          sy: vScroll.handlePosition_ / vScroll.ratio_,
        };
      },
      setScrollPos(workspace, sx, sy) {
        const { hScroll, vScroll } = workspace.scrollbar;
        const hx = sx * hScroll.ratio_;
        const vy = sy * vScroll.ratio_;
        hScroll.setHandlePosition(hx);
        vScroll.setHandlePosition(vy);
        workspace.setMetrics({
          x: workspace.scrollbar.getRatio_(hx, hScroll.scrollViewSize_),
          y: workspace.scrollbar.getRatio_(vy, vScroll.scrollViewSize_),
        });
      },
    };
  }
}

/**
 * Create a smooth scroll animator compatible with both old and new Blockly.
 * Uses an adapter to abstract version-specific scroll read/write APIs, while
 * sharing the animation loop, user-interaction cancellation, and widget hiding.
 *
 * @param {any} blockly - The Blockly instance
 * @param {number} [duration=300] - Base animation duration in milliseconds
 * @returns {Function} Animation function (workspace, sx, sy) => Promise<void>
 */
export function createSmoothScrollAnimator(blockly, duration = 300) {
  const adapter = createScrollAdapter(blockly);
  let cancelAnimation = null;

  return function animateScroll(workspace, targetSx, targetSy, signal) {
    return new Promise((resolve) => {
      if (signal?.aborted) {
        resolve();
        return;
      }
      if (cancelAnimation) {
        cancelAnimation();
      }

      let cancelled = false;
      let userInteractionListeners = [];

      const removeListeners = () => {
        userInteractionListeners.forEach(({ el, type, fn }) => el.removeEventListener(type, fn));
        userInteractionListeners = [];
        signal?.removeEventListener("abort", cancelOnAbort);
      };

      const cancelOnAbort = () => {
        cancelled = true;
        cancelAnimation = null;
        removeListeners();
        resolve();
      };
      cancelAnimation = cancelOnAbort;

      const start = adapter.getScrollPos(workspace);
      const deltaX = targetSx - start.sx;
      const deltaY = targetSy - start.sy;
      const dist = Math.sqrt(deltaX * deltaX + deltaY * deltaY);

      if (dist < 2) {
        adapter.setScrollPos(workspace, targetSx, targetSy);
        cancelAnimation = null;
        resolve();
        return;
      }

      signal?.addEventListener("abort", cancelOnAbort, { once: true });
      const scaledDuration = Math.min(300, Math.max(50, duration * (dist / 100)));

      // Cancel animation if the user touches the scrollbar
      const cancelOnUserInteraction = (e) => {
        if (
          e.target?.classList?.contains("blocklyScrollbarHandle") ||
          e.target?.classList?.contains("blocklyScrollbarBackground")
        ) {
          cancelAnimation?.();
        }
      };
      const svgGroup = workspace.svgGroup_;
      if (svgGroup) {
        svgGroup.addEventListener("mousedown", cancelOnUserInteraction, true);
        svgGroup.addEventListener("touchstart", cancelOnUserInteraction, true);
        userInteractionListeners.push(
          { el: svgGroup, type: "mousedown", fn: cancelOnUserInteraction },
          { el: svgGroup, type: "touchstart", fn: cancelOnUserInteraction }
        );
      }

      // Hide any open widgets/dropdowns before animating
      blockly.WidgetDiv?.hide(true);
      blockly.DropDownDiv?.hideWithoutAnimation();

      const startTime = Date.now();

      const animate = () => {
        if (cancelled) return;

        const progress = Math.min((Date.now() - startTime) / scaledDuration, 1);
        const ease = 1 - Math.pow(1 - progress, 3); // ease-out cubic

        adapter.setScrollPos(workspace, start.sx + deltaX * ease, start.sy + deltaY * ease);

        if (progress < 1) {
          requestAnimationFrame(animate);
        } else {
          cancelAnimation = null;
          removeListeners();
          resolve();
        }
      };

      animate();
    });
  };
}
