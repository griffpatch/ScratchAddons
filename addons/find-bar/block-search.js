import { getTopBlocks } from "../../libraries/common/cs/devtools-utils.js";
import BlockInstance from "./blockly/BlockInstance.js";
import { blockTypeKey, describeBlockType, isSearchableBlock } from "./blockTypes.js";

const eventFields = {
  event_whenkeypressed: "KEY_OPTION",
  event_whenbackdropswitchesto: "BACKDROP",
  event_whengreaterthan: "WHENGREATERTHANMENU",
};

// Shared headings do not change what a row selects. For example, a broadcast block
// visits one opcode, while a named message visits its senders and receivers.
const blockSections = {
  control_create_clone_of: "clone-create",
  event_broadcast: "broadcast",
  event_broadcastandwait: "broadcast",
  event_whenbroadcastreceived: "broadcast",
};

export function sectionClass(result) {
  if (result.cls !== "block") return result.cls;
  return blockSections[result.opcode] ?? (Object.hasOwn(eventFields, result.opcode) ? "event" : "block");
}

const resultOrder = {
  event: 0,
  broadcast: 1,
  "clone-hat": 2,
  "clone-delete": 2,
  "clone-create": 2,
  define: 3,
  var: 4,
  VAR: 5,
  list: 6,
  LIST: 7,
  block: 8,
  text: 9,
};
// These named results already represent every instance of the underlying opcode.
const namedBlockTypes = new Set([
  "event_whenflagclicked",
  "event_whenthisspriteclicked",
  "event_whenstageclicked",
  "control_start_as_clone",
  "control_delete_this_clone",
]);
const collator = new Intl.Collator(undefined, { sensitivity: "base" });
const resultKey = (...parts) => JSON.stringify(parts);
const getOpcode = (block) => block.type ?? block.opcode;
const getFieldValue = (block, name) => block.getFieldValue?.(name) ?? block.fields?.[name]?.value;
const getFieldText = (block, name) => block.getField?.(name)?.getText() ?? getFieldValue(block, name);

const variableKey = (ownerId, id) => resultKey("variable", ownerId, id);
const procedureKey = (targetId, code) => resultKey("define", targetId, code);
const procedureLabel = (code) => code.replace(/%s/g, "()").replace(/%b/g, "<>");

function variableClass(type, local) {
  const cls = type || "var";
  return local ? cls : cls.toUpperCase();
}
export const sameOccurrence = (a, b) => a?.id === b?.id && a?.targetId === b?.targetId;

function getProcedureCode(block, target) {
  const prototype = getOpcode(block) === "procedures_definition" ? getInputBlock(block, "custom_block", target) : block;
  return prototype?.getProcCode?.() ?? prototype?.mutation?.proccode;
}

function getInputBlock(block, name, target) {
  if (block.getInputTargetBlock) return block.getInputTargetBlock(name);
  return target.blocks.getBlock(block.inputs?.[name]?.block);
}

function getBroadcast(block, target) {
  const isReceiver = getOpcode(block) === "event_whenbroadcastreceived";
  const input = isReceiver ? block : getInputBlock(block, "BROADCAST_INPUT", target);
  if (!input) return null;

  // Scratch resolves broadcast names case-insensitively. A reporter input has
  // no known destination, so it gets a separate key from any literal message.
  const name =
    isReceiver || getOpcode(input) === "event_broadcast_menu" ? getFieldText(input, "BROADCAST_OPTION") : null;
  return { key: resultKey("broadcast", name?.toLowerCase() ?? null), name };
}

export function getCloneTarget(block, target, targets) {
  if (getOpcode(block) !== "control_create_clone_of") return target;
  const input = getInputBlock(block, "CLONE_OPTION", target);
  if (!input || getOpcode(input) !== "control_create_clone_of_menu") return null;
  const name = getFieldValue(input, "CLONE_OPTION");
  return name === "_myself_" ? target : targets.find((candidate) => candidate.getName() === name);
}

function getEventKey(block) {
  const opcode = getOpcode(block);
  const field = eventFields[opcode];
  return resultKey("event", opcode, field ? getFieldValue(block, field) : null);
}

function getEventLabel(block, msg) {
  switch (getOpcode(block)) {
    case "event_whenflagclicked":
      return msg("when-flag-clicked", { flag: msg("/_general/blocks/green-flag") });
    case "event_whenkeypressed":
      return msg("when-key-pressed", { key: getFieldText(block, "KEY_OPTION") });
    case "event_whenthisspriteclicked":
      return msg("when-this-sprite-clicked");
    case "event_whenstageclicked":
      return msg("when-stage-clicked");
    case "event_whenbackdropswitchesto":
      return msg("when-backdrop-switches", { backdrop: getFieldText(block, "BACKDROP") });
    case "event_whengreaterthan":
      return msg("when-greater-than", { option: getFieldText(block, "WHENGREATERTHANMENU") });
    default:
      return getOpcode(block);
  }
}

/** A palette block can describe a valid search even when its key has no indexed occurrences. */
export function getExploreResult(results, block, target, msg, blockMessages) {
  const opcode = getOpcode(block);
  const resolve = (key, cls, label, extra) =>
    results.find((result) => result.key === key) ?? { key, cls, label, ...extra, occurrences: [] };

  if (opcode === "procedures_definition" || opcode === "procedures_call") {
    const code = getProcedureCode(block, target);
    if (code) return resolve(procedureKey(target.id, code), "define", procedureLabel(code), { targetId: target.id });
  }
  if (opcode === "event_broadcast" || opcode === "event_broadcastandwait" || opcode === "event_whenbroadcastreceived") {
    const broadcast = getBroadcast(block, target);
    if (broadcast) return resolve(broadcast.key, "broadcast", broadcast.name ?? msg("complex-broadcast"));
  } else if (opcode.startsWith("event_when")) {
    return resolve(getEventKey(block), "event", getEventLabel(block, msg), { eventOpcode: opcode });
  }

  const model = block.getVarModels?.()[0];
  if (model && (model.type === "" || model.type === "list")) {
    const id = model.getId();
    const local = !target.isStage && Object.hasOwn(target.variables, id);
    return resolve(variableKey(local ? target.id : null, id), variableClass(model.type, local), model.name);
  }
  const key = blockTypeKey(opcode, block);
  return (
    results.find((result) => result.key === key) ?? {
      key,
      cls: "block",
      opcode,
      ...describeBlockType(opcode, block, blockMessages, msg),
      occurrences: [],
    }
  );
}

// Most groups are only displayed as counts. Store IDs by sprite and expand just the browsed group.
class BlockTypeResult {
  constructor(key, opcode, description) {
    this.key = key;
    this.opcode = opcode;
    this.cls = "block";
    Object.assign(this, description);
    this.byTarget = new Map();
    this.count = 0;
  }

  add(targetId, blockId) {
    let ids = this.byTarget.get(targetId);
    if (!ids) this.byTarget.set(targetId, (ids = []));
    ids.push(blockId);
    this.count++;
  }

  get occurrences() {
    if (this.byTarget) {
      this.matches = [];
      for (const [targetId, ids] of this.byTarget) {
        for (const id of ids) this.matches.push(new BlockInstance(targetId, id));
      }
      this.byTarget = null;
    }
    return this.matches;
  }
}

// The generic key reporter includes computed inputs. A literal dropdown also has a searchable value.
function addLiteralKeyResult(results, generic, block, target, example, messages) {
  const menu = getInputBlock(block, "KEY_OPTION", target);
  if (!menu || getOpcode(menu) !== "sensing_keyoptions") return;
  const value = getFieldValue(menu, "KEY_OPTION");
  const key = resultKey(generic.opcode, value);
  let result = results.get(key);
  if (!result) {
    // An inactive sprite only has VM data. Read its translated dropdown text from the palette.
    const field = example?.getInputTargetBlock("KEY_OPTION")?.getField("KEY_OPTION");
    const option = field?.getOptions(false).find(([, id]) => id === value);
    const keyName = menu.getField?.("KEY_OPTION")?.getText() ?? option?.[0] ?? value;
    const label = messages.SENSING_KEYPRESSED.replace("%1", () => keyName);
    result = new BlockTypeResult(key, generic.opcode, { label, color: generic.color, keyName });
    results.set(key, result);
  }
  result.add(target.id, block.id);
}

function* walkTargetBlocks(target, workspace) {
  if (workspace) {
    for (const top of getTopBlocks(workspace)) {
      yield* top.getDescendants();
    }
    return;
  }

  const blocks = target.blocks;
  const tops = blocks.getScripts().map((id) => blocks.getBlock(id));
  tops.sort((a, b) => {
    const x = (a.x ?? 0) - (b.x ?? 0);
    return Math.abs(x) > 256 ? x : (a.y ?? 0) - (b.y ?? 0);
  });

  // Visit the active input before the next statement, as on the Blockly canvas.
  const pending = tops.reverse();
  while (pending.length) {
    const block = pending.pop();
    yield block;
    const next = blocks.getBlock(block.next);
    if (next) pending.push(next);
    const inputs = Object.values(block.inputs ?? {});
    for (let i = inputs.length - 1; i >= 0; i--) {
      const child = blocks.getBlock(inputs[i].block);
      if (child) pending.push(child);
    }
  }
}

/**
 * A result key describes what was searched for. Occurrence identity is the
 * pair of sprite and block IDs, which survives rebuilding the Blockly workspace.
 * Custom block names are scoped to their defining sprite.
 */
export function buildBlockSearch({ workspace, editingTarget, targets, allSprites, includeText, msg, blockMessages }) {
  const results = new Map();
  const ordinary = new Map();
  const palette = workspace.getFlyout()?.getWorkspace().getTopBlocks(false) ?? [];
  const examples = new Map(palette.map((block) => [block.type, block]));
  const globals = new Map();
  const locals = new Map();

  const add = (key, cls, label, block, target, extra = {}) => {
    if (!results.has(key)) results.set(key, { key, cls, label, occurrences: [], ...extra });
    const result = results.get(key);
    if (block) result.occurrences.push(new BlockInstance(target.id, block.id));
    return result;
  };

  // Blockly exposes only the visible sprite's variables. Index VM declarations by
  // owner so even duplicated sprites that share a local variable ID stay distinct.
  for (const owner of targets) {
    if (!owner.isStage && !allSprites && owner !== editingTarget) continue;
    const byId = owner.isStage ? globals : new Map();
    if (!owner.isStage) locals.set(owner.id, byId);
    for (const { id, name, type } of Object.values(owner.variables)) {
      if (type !== "" && type !== "list") continue;
      const local = !owner.isStage;
      const key = variableKey(local ? owner.id : null, id);
      const extra = local ? { targetId: owner.id, spriteName: owner.getName() } : {};
      byId.set(id, add(key, variableClass(type, local), name, null, owner, extra));
    }
  }

  for (const target of allSprites ? targets : [editingTarget]) {
    const currentWorkspace = target === editingTarget ? workspace : null;
    const local = locals.get(target.id);
    const variableFor = (id) => local?.get(id) ?? globals.get(id);
    for (const block of walkTargetBlocks(target, currentWorkspace)) {
      const opcode = getOpcode(block);
      if (currentWorkspace) {
        for (const model of new Set(block.getVarModels?.())) {
          variableFor(model.getId())?.occurrences.push(new BlockInstance(target.id, block.id));
        }
      } else {
        const fields = block.fields;
        const variable = variableFor(fields?.VARIABLE?.id ?? fields?.LIST?.id);
        if (variable) variable.occurrences.push(new BlockInstance(target.id, block.id));
      }

      if (isSearchableBlock(block) && !opcode.startsWith("procedures_") && !namedBlockTypes.has(opcode)) {
        const key = blockTypeKey(opcode, block);
        let result = ordinary.get(key);
        if (!result) {
          result = new BlockTypeResult(
            key,
            opcode,
            describeBlockType(opcode, block, blockMessages, msg, examples.get(opcode))
          );
          ordinary.set(key, result);
        }
        result.add(target.id, block.id);
        if (opcode === "sensing_keypressed") {
          addLiteralKeyResult(ordinary, result, block, target, examples.get(opcode), blockMessages);
        }
      }

      if (opcode === "procedures_definition" || opcode === "procedures_call") {
        const code = getProcedureCode(block, target);
        if (!code) continue;
        const key = procedureKey(target.id, code);
        let result = results.get(key);
        if (!result) {
          const label = procedureLabel(code);
          result = add(key, "define", label, null, target, { spriteName: target.getName(), targetId: target.id });
        }
        const occurrence = new BlockInstance(target.id, block.id);
        result.occurrences.push(occurrence);
        if (opcode === "procedures_definition") result.firstOccurrence = occurrence;
      } else if (
        opcode === "event_broadcast" ||
        opcode === "event_broadcastandwait" ||
        opcode === "event_whenbroadcastreceived"
      ) {
        const broadcast = getBroadcast(block, target);
        if (broadcast) add(broadcast.key, "broadcast", broadcast.name ?? msg("complex-broadcast"), block, target);
      } else if (opcode.startsWith("event_when")) {
        add(getEventKey(block), "event", getEventLabel(block, msg), block, target, { eventOpcode: opcode });
      } else if (opcode === "control_start_as_clone") {
        add(resultKey("clone-hat"), "clone-hat", msg("when-i-start-as-clone"), block, target);
      } else if (opcode === "control_delete_this_clone") {
        add(resultKey("clone-delete"), "clone-delete", msg("delete-this-clone"), block, target);
      } else if (opcode === "control_create_clone_of") {
        const cloneTarget = getCloneTarget(block, target, targets);
        if (cloneTarget) {
          const label = msg("create-clone-of-sprite", { sprite: cloneTarget.getName() });
          add(resultKey("clone-create", cloneTarget.id), "clone-create", label, block, target, {
            cloneTargetId: cloneTarget.id,
          });
        }
      } else if (includeText && opcode === "text") {
        const text = getFieldValue(block, "TEXT");
        if (typeof text === "string" && text) {
          const excerpt = text.length > 50 ? text.slice(0, 50) + "â€¦" : text;
          add(resultKey("text", text), "text", '"' + excerpt + '"', block, target, { text });
        }
      }
    }
  }

  // Qualify a local name only when another sprite has the same name in that section.
  const names = new Set();
  const repeated = new Set();
  for (const result of results.values()) {
    if (!result.spriteName) continue;
    const name = resultKey(result.cls, result.label);
    if (names.has(name)) repeated.add(name);
    names.add(name);
  }
  for (const result of results.values()) {
    if (result.spriteName && repeated.has(resultKey(result.cls, result.label))) {
      result.unqualifiedLabel = result.label;
      result.label += " (" + result.spriteName + ")";
    }
  }

  const searchable = [...results.values(), ...ordinary.values()].filter(
    (result) => allSprites || (result.cls !== "VAR" && result.cls !== "LIST") || result.occurrences.length > 0
  );
  if (allSprites) {
    const names = new Map(targets.map((target) => [target.id, target.getName()]));
    for (const result of searchable) {
      // Ordinary block groups already index sprite IDs. Keep their occurrence arrays lazy.
      const first = result.byTarget ? result.byTarget.keys().next().value : result.occurrences[0]?.targetId;
      if (!first || first === editingTarget.id) continue;
      const hasLocalMatch = result.byTarget
        ? result.byTarget.has(editingTarget.id)
        : result.occurrences.some((block) => block.targetId === editingTarget.id);
      if (!hasLocalMatch && !result.unqualifiedLabel) {
        result.destinationName = names.get(first);
        // Occurrences are collected one sprite at a time, so the endpoints identify a single-sprite group.
        result.multipleDestinations = result.byTarget
          ? result.byTarget.size > 1
          : result.occurrences.at(-1).targetId !== first;
      }
    }
  }
  // Sort a named variant beside the translated template for its operation.
  function templateFor(result) {
    if (result.cls === "clone-create") return ordinary.get("control_create_clone_of");
    if (result.keyName) return ordinary.get(result.opcode);
    if (result.eventOpcode) return ordinary.get(result.eventOpcode);
  }

  return searchable.sort((a, b) => {
    const section = sectionClass(a);
    const category = resultOrder[section] - resultOrder[sectionClass(b)];
    if (category) return category;
    if (a.cls === "var" || a.cls === "list") {
      const aIsLocal = a.targetId === editingTarget.id;
      const bIsLocal = b.targetId === editingTarget.id;
      if (aIsLocal !== bIsLocal) return aIsLocal ? -1 : 1;
    }
    // Named broadcasts span several opcodes. Show the operations before the message names.
    if (section === "broadcast" && a.cls !== b.cls) return a.cls === "block" ? -1 : 1;
    const aTemplate = templateFor(a);
    const bTemplate = templateFor(b);
    return (
      collator.compare(aTemplate?.label ?? a.label, bTemplate?.label ?? b.label) ||
      Number(Boolean(aTemplate)) - Number(Boolean(bTemplate)) ||
      collator.compare(a.label, b.label)
    );
  });
}

export function buildCloneSearch(results, target, msg) {
  const occurrences = [];
  // Put the receiving clone hats first, followed by creation and cleanup.
  for (const cls of ["clone-hat", "clone-create", "clone-delete"]) {
    const result = results.find(
      (result) => result.cls === cls && (cls !== "clone-create" || result.cloneTargetId === target.id)
    );
    for (const block of result?.occurrences ?? []) {
      if (cls === "clone-create" || block.targetId === target.id) occurrences.push(block);
    }
  }
  return {
    key: resultKey("clone-usages", target.id),
    cls: "clone-hat",
    label: msg("clone-of-sprite", { sprite: target.getName() }),
    cloneScopeTargetId: target.id,
    occurrences,
  };
}
