import { reorderPreview } from "./replay-moves.js";

function movePoint(workspace, move, forward, block) {
  const parentId = forward ? move?.newParentId : move?.oldParentId;
  if (!parentId) return forward ? move?.newCoordinate : move?.oldCoordinate;
  const parent = workspace.getBlockById(parentId);
  const input = forward ? move.newInputName : move.oldInputName;
  const connection = input ? parent?.getInput(input)?.connection : parent?.nextConnection;
  const plug = block?.outputConnection ?? block?.previousConnection;
  if (!connection || !plug) return connection;
  // The socket locates the plug, which may be inset from the moved block's origin.
  const origin = block.getRelativeToSurfaceXY();
  return { x: connection.x - (plug.x - origin.x), y: connection.y - (plug.y - origin.y) };
}

/** Read one native undo group in its original edit order without consuming it. */
export function nextEditGroup(stack, redo) {
  const head = stack.at(-1);
  if (!head) return [];
  let start = stack.length - 1;
  while (start > 0 && head.group && stack[start - 1].group === head.group) start--;
  const group = stack.slice(start);
  // Undo transfers events to the redo stack in reverse order.
  return redo ? group.reverse() : group;
}

/** Keep automatic spacing out of the preview, but include a dragged stack's final snap. */
export function visualEdits(events, group) {
  const isSpacing = (event) =>
    event.type === events.BLOCK_MOVE && event.reason?.length > 0 && event.reason.every((reason) => reason === "bump");
  const moved = new Set(
    group.filter((event) => event.type === events.BLOCK_MOVE && !isSpacing(event)).map((event) => event.blockId)
  );
  return group.filter((event) => !isSpacing(event) || moved.has(event.blockId));
}

/** Locate a single edit without guessing between unrelated blocks. */
export function blockEditPreview(workspace, events, group, redo) {
  const head = redo ? group[0] : group.at(-1);
  const edit = group.find((event) => event.type === events.BLOCK_CREATE || event.type === events.BLOCK_DELETE);
  if (!edit) {
    const id = head.blockId;
    if (id && group.every((e) => e.type === events.BLOCK_CHANGE && e.blockId) && group.some((e) => e.blockId !== id)) {
      return { id, ids: group.map((e) => e.blockId), point: workspace.getBlockById(id)?.getRelativeToSurfaceXY() };
    }
    if (group.every((e) => e.type === events.BLOCK_MOVE) && group.some((e) => e.blockId !== id)) {
      const reorder = reorderPreview(workspace, group, redo);
      if (reorder) return reorder;
      // Across stacks, the drag event identifies what was carried. Healing the tail generates extra moves.
      const drag = group.find((e) => e.reason?.includes("drag"));
      const block = drag && workspace.getBlockById(drag.blockId);
      if (!block) return;
      const own = group.filter((e) => e.blockId === block.id);
      const end = redo ? own.at(-1) : own[0];
      const changedParents = new Set(group.filter((e) => e.oldParentId || e.newParentId).map((e) => e.blockId));
      const moving = new Set([block]);
      for (let tail = block.getNextBlock(); tail && !changedParents.has(tail.id); tail = tail.getNextBlock())
        moving.add(tail);
      return {
        id: block.id,
        movedBlock: block,
        moving,
        ids: Array.from(moving, (b) => b.id),
        point: movePoint(workspace, end, redo, block),
        stack: workspace.getBlockById(redo ? end.newParentId : end.oldParentId)?.getRootBlock(),
      };
    }
    if (
      !id ||
      !group.every((e) => e.blockId === id && (e.type === events.BLOCK_MOVE || e.type === events.BLOCK_CHANGE))
    )
      return;
    const moved = (e) => e.type === events.BLOCK_MOVE;
    const move = redo ? group.findLast(moved) : group.find(moved);
    const block = workspace.getBlockById(id);
    return {
      point: move ? movePoint(workspace, move, redo, block) : block?.getRelativeToSurfaceXY(),
      id,
      movedBlock: move && block,
    };
  }
  if (edit.wasShadow) return;
  const id = edit.blockId;
  // Inserting into or healing a stack can detach and reconnect its tail in separate events.
  const related = new Set([id]);
  for (const event of group) {
    if (event.oldParentId === id || event.newParentId === id) related.add(event.blockId);
  }
  if (!group.every((event) => event === edit || (event.type === events.BLOCK_MOVE && related.has(event.blockId))))
    return;

  const created = edit.type === events.BLOCK_CREATE;
  if (created !== redo) return { id, ids: edit.ids, point: workspace.getBlockById(id)?.getRelativeToSurfaceXY() };

  // A created block can be attached after creation; a deleted block is detached before deletion.
  const ownMove = (event) => event.type === events.BLOCK_MOVE && event.blockId === id;
  const move = created ? group.findLast(ownMove) : group.find(ownMove);
  let point = movePoint(workspace, move, created);
  if (!move) {
    const saved = created ? edit.json : edit.oldJson;
    if (!Number.isFinite(saved?.x) || !Number.isFinite(saved.y)) return;
    point = { x: workspace.RTL ? workspace.getWidth() - saved.x : saved.x, y: saved.y };
  }
  return { id, ids: edit.ids, point };
}

const EDGE_MARGIN = 32;

// Scroll only far enough to clear the edge. Both ends can use the margin when space is tight.
function fitAxis(view, span, start, end) {
  const room = span - (end - start);
  if (room < 0) return view;
  const margin = Math.min(EDGE_MARGIN, room / 2);
  return Math.max(end + margin - span, Math.min(view, start - margin));
}

// An oversized stack is recognizable by its leading edge. Reserve half the exposed area
// for it so that nearby moves of a long script can still share one camera position.
function frameAxis(view, span, fromStart, fromEnd, toStart, toEnd, departure, alignEnd = false) {
  const readable = (span - 2 * Math.min(EDGE_MARGIN, span / 8)) / 2;
  if (fromEnd - fromStart > span) {
    if (alignEnd) fromStart = fromEnd - readable;
    else fromEnd = fromStart + readable;
  }
  if (toEnd - toStart > span) {
    if (alignEnd) toStart = toEnd - readable;
    else toEnd = toStart + readable;
  }
  let start = Math.min(fromStart, toStart);
  let end = Math.max(fromEnd, toEnd);
  const shared = end - start <= span;
  if (!shared) {
    start = departure ? fromStart : toStart;
    end = departure ? fromEnd : toEnd;
  }
  const clipped = start < view || end > view + span;
  const origin = clipped ? (start + end - span) / 2 : fitAxis(view, span, start, end);
  return { origin, start, end, shared };
}

/** Intersect Blockly's scrollable view with the exposed editor, in scaled workspace pixels. */
function visibleCodeArea(workspace, m) {
  const matrix = workspace.getCanvas().getScreenCTM();
  if (!matrix?.a || !matrix.d) return { left: m.viewLeft, top: m.viewTop, width: m.viewWidth, height: m.viewHeight };
  const host = workspace.getInjectionDiv();
  const pane = host.getBoundingClientRect();
  const palette = workspace.getFlyout()?.getWorkspace().getParentSvg().getBoundingClientRect();
  const scrollbar = (axis) =>
    host.querySelector(".blocklyMainWorkspaceScrollbar.blocklyScrollbar" + axis)?.getBoundingClientRect();
  const vertical = scrollbar("Vertical");
  const horizontal = scrollbar("Horizontal");
  const screen = window.visualViewport;
  let left = Math.max(pane.left, screen?.offsetLeft ?? 0);
  let right = Math.min(pane.right, screen ? screen.offsetLeft + screen.width : window.innerWidth);
  if (palette?.width) {
    if (workspace.RTL) right = Math.min(right, palette.left);
    else left = Math.max(left, palette.right);
  }
  if (vertical?.width) {
    if (workspace.RTL) left = Math.max(left, vertical.right);
    else right = Math.min(right, vertical.left);
  }
  const top = Math.max(pane.top, screen?.offsetTop ?? 0);
  const bottom = Math.min(
    pane.bottom,
    screen ? screen.offsetTop + screen.height : window.innerHeight,
    horizontal?.height ? horizontal.top : Infinity
  );
  const sx = matrix.a / workspace.scale;
  const sy = matrix.d / workspace.scale;
  const x = Math.max(m.viewLeft, (left - matrix.e) / sx);
  const y = Math.max(m.viewTop, (top - matrix.f) / sy);
  return {
    left: x,
    top: y,
    width: Math.min(m.viewLeft + m.viewWidth, (right - matrix.e) / sx) - x,
    height: Math.min(m.viewTop + m.viewHeight, (bottom - matrix.f) / sy) - y,
  };
}

function bodyBounds(block) {
  return block.getBoundingRectangleWithDimensions({ width: block.width, height: block.height });
}

function editBounds(workspace, preview, block, width, height) {
  if (preview.movedBlock && !preview.ids) return block.getBoundingRectangle();
  // A field on a shadow belongs visually to its enclosing statement or reporter.
  const anchor = !preview.ids && block.isShadow() ? block.getParent() ?? block : block;
  const bounds = bodyBounds(anchor);
  if (anchor !== block) {
    const field = bodyBounds(block);
    if ((bounds.right - bounds.left) * workspace.scale > width) {
      bounds.left = field.left;
      bounds.right = field.right;
    }
    if ((bounds.bottom - bounds.top) * workspace.scale > height) {
      bounds.top = field.top;
      bounds.bottom = field.bottom;
    }
  }
  for (const id of preview.ids ?? []) {
    const child = workspace.getBlockById(id);
    if (!child || child === block) continue;
    const rect = bodyBounds(child);
    bounds.left = Math.min(bounds.left, rect.left);
    bounds.right = Math.max(bounds.right, rect.right);
    bounds.top = Math.min(bounds.top, rect.top);
    bounds.bottom = Math.max(bounds.bottom, rect.bottom);
  }
  return bounds;
}

// Fit the edit first, then the script if there is room. A tall script can yield its hat
// when retaining it would pin the edited block in the bottom third of the editor.
function frameStackY(view, span, start, end, stack, scale) {
  const focus = end;
  if (end - start > span) return view;
  if (stack) {
    const top = Math.min(start, stack.top * scale);
    const bottom = Math.max(end, stack.bottom * scale);
    if (bottom - top <= span) {
      start = top;
      end = bottom;
    } else if (end - top <= (span * 2) / 3) {
      start = top;
    }
  }
  return fitAxis(Math.max(view, focus - (span * 2) / 3), span, start, end);
}

/** Return the scroll origin needed for the rendered edit in the unobstructed Code area. */
export function viewForEdit(workspace, preview, departure = false) {
  const point = preview?.point;
  if (!preview?.from && (!Number.isFinite(point?.x) || !Number.isFinite(point.y))) return;
  const m = workspace.getMetrics();
  const area = visibleCodeArea(workspace, m);
  if (area.width <= 0 || area.height <= 0) return;
  let { from, to } = preview;
  if (!from) {
    const block = workspace.getBlockById(preview.id);
    const origin = block?.getRelativeToSurfaceXY() ?? point;
    from = block
      ? editBounds(workspace, preview, block, area.width, area.height)
      : { left: point.x, right: point.x, top: point.y, bottom: point.y };
    const dx = point.x - origin.x;
    const dy = point.y - origin.y;
    to = { left: from.left + dx, right: from.right + dx, top: from.top + dy, bottom: from.bottom + dy };
    if (!preview.movedBlock) from = to;
  }
  const scale = workspace.scale;
  const horizontal = frameAxis(
    area.left,
    area.width,
    from.left * scale,
    from.right * scale,
    to.left * scale,
    to.right * scale,
    departure,
    workspace.RTL
  );
  const vertical = frameAxis(
    area.top,
    area.height,
    from.top * scale,
    from.bottom * scale,
    to.top * scale,
    to.bottom * scale,
    departure
  );
  let x = horizontal.origin;
  let y = vertical.origin;
  if (vertical.end > area.top + (area.height * 2) / 3 + 0.5 || x !== area.left || y !== area.top) {
    const block = preview.id && workspace.getBlockById(preview.id);
    const sourceStack = departure && (!horizontal.shared || !vertical.shared);
    const root = (sourceStack ? block?.getRootBlock() : preview.stack) ?? block?.getRootBlock();
    const stack = root?.getBoundingRectangle();
    y = frameStackY(y, area.height, vertical.start, vertical.end, stack, scale);
    if (stack) {
      const left = Math.min(horizontal.start, stack.left * scale);
      const right = Math.max(horizontal.end, stack.right * scale);
      if (right - left <= area.width) x = fitAxis(x, area.width, left, right);
    }
  }
  const left = m.viewLeft + x - area.left;
  const top = m.viewTop + y - area.top;
  if (Math.abs(left - m.viewLeft) > 0.5 || Math.abs(top - m.viewTop) > 0.5) return { left, top };
}

/** Constrain the planned view using the actual outline, including removed shapes and grouped edits. */
export function viewForOutline(workspace, bounds, preferred, expected) {
  const m = workspace.getMetrics();
  const area = visibleCodeArea(workspace, m);
  const scale = workspace.scale;
  // A planned move may have traded some margin to keep its departure visible.
  // Only correct axes where the rendered outline extends beyond the predicted landing.
  function correction(start, end, low, span, planned, predictedStart, predictedEnd) {
    if (start >= predictedStart - 0.5 && end <= predictedEnd + 0.5) return planned;
    return fitAxis(low + planned, span, start * scale, end * scale) - low;
  }
  const x = correction(
    bounds.x,
    bounds.x + bounds.width,
    area.left,
    area.width,
    (preferred?.left ?? m.viewLeft) - m.viewLeft,
    expected?.left,
    expected?.right
  );
  const y = correction(
    bounds.y,
    bounds.y + bounds.height,
    area.top,
    area.height,
    (preferred?.top ?? m.viewTop) - m.viewTop,
    expected?.top,
    expected?.bottom
  );
  if (Math.abs(x) > 0.5 || Math.abs(y) > 0.5) return { left: m.viewLeft + x, top: m.viewTop + y };
}
