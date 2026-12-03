function statementOrder(block) {
  while (block.getParent()?.getNextBlock() === block) block = block.getParent();
  const order = [];
  for (; block; block = block.getNextBlock()) order.push(block);
  return order;
}

// Some keyboard or addon commands record only connections. Recognize a swap or a single relocation
// by the order it leaves behind when the relocated statement is taken out of both sequences.
function reorderedBlocks(before, after) {
  if (after.length !== before.length) return [];
  const changed = before.filter((b, i) => b !== after[i]);
  if (changed.length === 2 && after.includes(changed[0]) && after.includes(changed[1])) return changed;
  if (changed.length < 3) return [];
  const first = before.indexOf(changed[0]);
  for (const block of [before[first], after[first]]) {
    const oldOrder = before.filter((b) => b !== block);
    const newOrder = after.filter((b) => b !== block);
    if (oldOrder.length === newOrder.length && oldOrder.every((b, i) => b === newOrder[i])) return [block];
  }
  return [];
}

/** Predict the occupied slots of a reorder without replaying events or touching Blockly's connections. */
export function reorderPreview(workspace, moves, redo) {
  const root = workspace.getBlockById(moves[0].blockId);
  if (!root) return;
  const before = statementOrder(root);
  const byId = new Map(before.map((block) => [block.id, block]));
  const parents = new Map(before.slice(1).map((block) => [block, block.getParent()]));
  for (const move of redo ? moves : [...moves].reverse()) {
    const block = byId.get(move.blockId);
    if (!block) return;
    const parent = byId.get(redo ? move.newParentId : move.oldParentId);
    parents.set(block, parent);
  }
  // Only make a prediction if every statement still belongs to the same anchored chain.
  const next = new Map();
  for (const [block, parent] of parents) {
    if (!parent || next.has(parent) || block === before[0]) return;
    next.set(parent, block);
  }
  const after = [];
  for (let block = before[0]; block && after.length <= before.length; block = next.get(block)) after.push(block);
  if (after.length !== before.length) return;

  const dragged = new Set(moves.filter((e) => e.reason?.includes("drag")).map((e) => byId.get(e.blockId)));
  const moving = dragged.size ? dragged : new Set(reorderedBlocks(before, after));
  if (!moving.size) return;
  // A substack carried by the gesture keeps its internal next connections.
  for (const block of after) {
    const parent = block.getParent();
    if (moving.has(parent) && next.get(parent) === block) moving.add(block);
  }
  let top = before[0].getRelativeToSurfaceXY().y;
  const offsets = new Map();
  for (const block of after) {
    const origin = block.getRelativeToSurfaceXY();
    if (moving.has(block)) offsets.set(block, { x: 0, y: top - origin.y });
    // Socket spacing includes the body and any nested branches, but excludes the following statement.
    const following = block.getNextBlock();
    if (following) top += following.getRelativeToSurfaceXY().y - origin.y;
    else if (block.nextConnection && block.previousConnection)
      top += block.nextConnection.y - block.previousConnection.y;
    else if (block !== after.at(-1)) return;
  }
  return { moving, offsets, stack: root.getRootBlock() };
}

/** Resolve the blocks carried by a move after native replay has finished reconnecting the stack. */
export function prepareMovedBlocks(workspace, moves) {
  const roots = [...new Set(moves.map((e) => workspace.getBlockById(e.blockId)).filter(Boolean))];
  if (!moves.some((e) => e.oldParentId || e.newParentId)) {
    const carried = new Set(roots.flatMap((b) => b.getDescendants(false)));
    return () => carried;
  }

  const draggedIds = new Set(moves.filter((e) => e.reason?.includes("drag")).map((e) => e.blockId));
  const dragged = roots.filter((b) => draggedIds.has(b.id));
  const order = !dragged.length && roots.length ? statementOrder(roots[0]) : [];
  const singleStack = new Set(order);
  const beforeOrder = roots.every((b) => singleStack.has(b)) ? order : [];
  const parents = new Map();
  const positions = new Map();
  for (const root of dragged.length ? dragged : roots) {
    for (const block of root.getDescendants(false)) {
      if (parents.has(block)) continue;
      parents.set(block, block.getParent());
      if (!dragged.length) positions.set(block, block.getRelativeToSurfaceXY());
    }
  }

  return () => {
    const moving = dragged.length
      ? dragged
      : reorderedBlocks(
          beforeOrder,
          beforeOrder.length && !beforeOrder[0].isDisposed() ? statementOrder(beforeOrder[0]) : []
        );
    const selected = new Set();
    if (moving.length) {
      const pending = [...moving];
      while (pending.length) {
        const block = pending.pop();
        if (selected.has(block)) continue;
        selected.add(block);
        // A carried input, branch or tail stays attached through the move.
        for (const child of block.getChildren(false)) if (parents.get(child) === block) pending.push(child);
      }
      return selected;
    }
    // For other compound edits the event group provides no single drag or unambiguous reorder.
    for (const [block, before] of positions) {
      if (block.isDisposed()) continue;
      const after = block.getRelativeToSurfaceXY();
      if (Math.abs(after.x - before.x) > 0.01 || Math.abs(after.y - before.y) > 0.01) selected.add(block);
    }
    return selected.size ? selected : roots;
  };
}
