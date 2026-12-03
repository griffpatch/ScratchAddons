// Store inactive history as bytes. Native events can retain XML nodes and belong to a particular workspace.
const cacheLimit = 64 * 1024 * 1024;
const groupOverhead = 192;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

// VM blocks can also change while a sprite is inactive (for example, a script dropped on its thumbnail).
function scriptState(target) {
  return JSON.stringify([target.blocks._blocks, target.comments]);
}

function declarations(target) {
  return Object.values(target.variables).map(({ id, name, type }) => [id, name, type]);
}

// Blockly rounds move coordinates in its wire format. Preserve the native precision on both sides.
function encodeEvent(event, events) {
  const json = event.toJson();
  if (event.type === events.BLOCK_MOVE) {
    for (const key of ["oldCoordinate", "newCoordinate"]) {
      if (event[key]) json[key] = event[key].x + "," + event[key].y;
    }
  }
  return json;
}

function packStack(stack, events, limit) {
  const groups = [];
  let bytes = 0;
  // Nearest first, so an unsupported or oversized group is a boundary in that direction.
  for (let end = stack.length; end > 0; ) {
    let start = end - 1;
    const groupId = stack[start].group;
    while (start && groupId && stack[start - 1].group === groupId) start--;
    const group = stack.slice(start, end);
    if (
      !group.every(
        (e) =>
          !Object.hasOwn(e, "run") &&
          [
            events.BLOCK_CHANGE,
            events.BLOCK_MOVE,
            events.BLOCK_CREATE,
            events.BLOCK_DELETE,
            events.VAR_CREATE,
          ].includes(e.type)
      )
    )
      break;
    const data = encoder.encode(JSON.stringify(group.map((e) => encodeEvent(e, events))));
    if (bytes + data.byteLength + groupOverhead > limit) break;
    groups.push(data);
    bytes += data.byteLength + groupOverhead;
    end = start;
  }
  return { groups, bytes };
}

// Other sprites can acquire references to a global, or claim a name while creation is on Redo.
function variableCreationGuard(target, events) {
  let otherReferences;
  return (event, redo) => {
    if (event.type !== events.VAR_CREATE) return true;
    if (redo) {
      const owners = event.isLocal ? [target] : target.runtime.targets.filter((owner) => owner.isOriginal);
      return owners.every(
        (owner) =>
          !owner.lookupVariableById(event.varId) && !owner.lookupVariableByNameAndType(event.varName, event.varType)
      );
    }
    if (event.isLocal) return true;
    if (!otherReferences) {
      otherReferences = new Set();
      for (const owner of target.runtime.targets) {
        if (!owner.isOriginal || owner === target) continue;
        for (const block of Object.values(owner.blocks._blocks)) {
          for (const field of Object.values(block.fields)) {
            if (field.id) otherReferences.add(field.id);
          }
        }
      }
    }
    return !otherReferences.has(event.varId);
  };
}

function unpack(groups, workspace, events, canReplay, redo) {
  const stack = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const group = JSON.parse(decoder.decode(groups[i]));
    if (group.every((json) => canReplay(json, redo))) {
      for (const json of group) stack.push(events.fromJson(json, workspace));
    } else {
      // Keep newer groups reachable without replaying the conflicting declaration.
      stack.length = 0;
    }
  }
  return stack;
}

export class SpriteHistoryCache {
  constructor(limit = cacheLimit) {
    this.limit = limit;
    this.entries = new Map();
    this.bytes = 0;
  }

  discard(target) {
    const entry = this.entries.get(target);
    if (entry) this.bytes -= entry.bytes;
    this.entries.delete(target);
    return entry;
  }

  clear() {
    this.entries.clear();
    this.bytes = 0;
  }

  save(target, stage, workspace, events) {
    this.discard(target);
    const undo = packStack(workspace.getUndoStack(), events, this.limit);
    const redo = packStack(workspace.getRedoStack(), events, this.limit);
    if (!undo.groups.length && !redo.groups.length) return;
    const state = encoder.encode(scriptState(target));
    const variables = encoder.encode(JSON.stringify([declarations(target), declarations(stage)]));
    const metadataBytes = state.byteLength + variables.byteLength + 256;
    const nearest = Math.min(undo.groups[0]?.byteLength ?? Infinity, redo.groups[0]?.byteLength ?? Infinity);
    if (metadataBytes + nearest + groupOverhead > this.limit) return;
    const bytes = metadataBytes + undo.bytes + redo.bytes;
    this.entries.set(target, { state, variables, undo: undo.groups, redo: redo.groups, bytes });
    this.bytes += bytes;

    // Map order is visit order. Trim whole, distant groups first and keep each side contiguous.
    for (const [owner, entry] of this.entries) {
      while (this.bytes > this.limit && (entry.undo.length || entry.redo.length)) {
        const side = entry.undo.length >= entry.redo.length ? entry.undo : entry.redo;
        const freed = side.pop().byteLength + groupOverhead;
        entry.bytes -= freed;
        this.bytes -= freed;
      }
      if (!entry.undo.length && !entry.redo.length) this.discard(owner);
      if (this.bytes <= this.limit) break;
    }
  }

  restore(entry, target, stage, workspace, events) {
    if (!entry || workspace.getUndoStack().length || workspace.getRedoStack().length) return;
    if (decoder.decode(entry.state) !== scriptState(target)) return;
    // New variables are harmless. Removing or renaming a known declaration can invalidate old block references.
    const owners = [target, stage];
    const variables = JSON.parse(decoder.decode(entry.variables));
    if (
      !variables.every((list, i) =>
        list.every(([id, name, type]) => {
          const variable = owners[i].variables[id];
          return variable?.name === name && variable.type === type;
        })
      )
    )
      return;
    // Decode both sides before modifying either native stack.
    const canReplay = variableCreationGuard(target, events);
    const undo = unpack(entry.undo, workspace, events, canReplay, false);
    const redo = unpack(entry.redo, workspace, events, canReplay, true);
    for (const event of undo) workspace.getUndoStack().push(event);
    for (const event of redo) workspace.getRedoStack().push(event);
  }
}

export function attachSpriteHistory(addon, workspace, events) {
  const vm = addon.tab.traps.vm;
  const cache = new SpriteHistoryCache();
  let current = vm.editingTarget;
  let incoming;
  const enabled = () => addon.settings.get("sprite-history");
  const clear = () => {
    cache.clear();
    incoming = null;
    current = vm.editingTarget;
  };
  const beforeReload = () => {
    const next = vm.editingTarget;
    incoming = null;
    if (enabled() && next && current !== next) {
      incoming = cache.discard(next);
      if (current && vm.runtime.getTargetById(current.id) === current) {
        try {
          cache.save(current, vm.runtime.getTargetForStage(), workspace, events);
        } catch (error) {
          // A third-party event must never prevent Scratch from loading the next sprite.
          console.warn("Could not save sprite Undo history", error);
        }
      }
    }
    current = next;
  };
  const afterReload = () => {
    if (incoming && current === vm.editingTarget) {
      try {
        cache.restore(incoming, current, vm.runtime.getTargetForStage(), workspace, events);
      } catch (error) {
        console.warn("Could not restore sprite Undo history", error);
      }
    }
    incoming = null;
  };
  const removed = (target) => cache.discard(target);
  const settingsChanged = () => {
    if (!enabled()) clear();
  };
  vm.prependListener("workspaceUpdate", beforeReload);
  vm.on("workspaceUpdate", afterReload);
  vm.runtime.on("PROJECT_LOADED", clear);
  vm.runtime.on("targetWasRemoved", removed);
  addon.settings.addEventListener("change", settingsChanged);
  return () => {
    vm.removeListener("workspaceUpdate", beforeReload);
    vm.removeListener("workspaceUpdate", afterReload);
    vm.runtime.removeListener("PROJECT_LOADED", clear);
    vm.runtime.removeListener("targetWasRemoved", removed);
    addon.settings.removeEventListener("change", settingsChanged);
    clear();
  };
}
