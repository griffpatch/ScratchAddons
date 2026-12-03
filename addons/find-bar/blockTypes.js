// A template comes from one real block per opcode, so dropdowns and extensions use the editor's language.
const colors = {
  event: "events",
  sound: "sounds",
  operator: "operators",
  operators: "operators",
  procedure: "more",
  data_lists: "data-lists",
};
const coreColors = new Set(["motion", "looks", "control", "sensing", "data", "pen"]);

// These reporter menus name the operation itself. For example, sqrt and abs should lead to different blocks.
const operationFields = {
  operator_mathop: "OPERATOR",
  sensing_current: "CURRENTMENU",
  looks_costumenumbername: "NUMBER_NAME",
  looks_backdropnumbername: "NUMBER_NAME",
  argument_reporter_string_number: "VALUE",
  argument_reporter_boolean: "VALUE",
};
const fieldValue = (block, name) => block.getFieldValue?.(name) ?? block.fields?.[name]?.value;

export function blockTypeKey(opcode, block) {
  const field = operationFields[opcode];
  return field ? JSON.stringify([opcode, fieldValue(block, field)]) : opcode;
}

export function isSearchableBlock(block) {
  if ((block.isShadow?.() ?? block.shadow) || block.isInsertionMarker?.()) return false;
  // Blockly generates parameter fields inside a definition. Only reporters used in scripts can be visited.
  return block.type !== "procedures_prototype" && block.getParent?.()?.type !== "procedures_prototype";
}

function blockColor(opcode, style) {
  if (opcode.startsWith("data_") && opcode.includes("list")) return "data-lists";
  const category = style || opcode.split("_")[0];
  return colors[category] ?? (coreColors.has(category) ? category : "pen");
}

function readTemplate(block, source, msg) {
  const parts = [];
  for (const input of block.inputList) {
    for (const field of input.fieldRow) {
      if (field.name) {
        const name = field.name;
        let placeholder = "[…]";
        if (name === "VARIABLE" || name === "LIST") placeholder = "[" + msg("token-" + name.toLowerCase()) + "]";
        else if (operationFields[block.type] === name) {
          const value = fieldValue(source, name);
          const option = field.getOptions?.(false).find(([, id]) => id === value);
          placeholder = String(source.getField?.(name)?.getText() ?? option?.[0] ?? value ?? "…");
        }
        parts.push({ field: name, placeholder });
      } else {
        const text = field.getText().trim();
        if (block.type === "motion_turnleft" && !text) parts.push(msg("/_general/blocks/anticlockwise"));
        else if (block.type === "motion_turnright" && !text) parts.push(msg("/_general/blocks/clockwise"));
        else if (text) parts.push(text);
      }
    }
    if (input.type === 1) {
      const placeholder = input.connection.getCheck()?.includes("Boolean") ? "<>" : "()";
      parts.push({ input: input.name, placeholder });
    }
  }
  return parts;
}

export function formatBlockParts(parts, block, inputText) {
  return parts
    .map((part) => {
      if (typeof part === "string") return part;
      if (block && part.field) return block.fields?.[part.field]?.value ?? part.placeholder;
      if (inputText && part.input) return inputText(part.input);
      return part.placeholder;
    })
    .join(" ");
}

/** Describe a project block using its translated palette example, or the clicked Blockly block itself. */
export function describeBlockType(opcode, block, messages, msg, example = block) {
  const color = blockColor(opcode, example?.getStyleName?.());
  if (opcode.startsWith("argument_reporter_")) {
    return { label: String(fieldValue(block, "VALUE") ?? "…"), color: "more" };
  }
  if (opcode === "data_variable" || opcode === "data_listcontents") {
    return { label: msg(opcode === "data_variable" ? "token-variable" : "token-list"), color };
  }
  if (example?.inputList) {
    const parts = readTemplate(example, block, msg);
    const label = formatBlockParts(parts);
    if (label) return { label, color, parts };
  }
  const messageKey = opcode.toUpperCase().replace(/^OPERATOR_/, "OPERATORS_");
  const message = messages[messageKey];
  // Unregistered/legacy opcodes still identify real blocks, even when Scratch supplies no translated caption.
  const label =
    message?.replace(/%\d+/g, (slot) => {
      if (slot === "%1" && opcode === "motion_turnleft") return msg("/_general/blocks/anticlockwise");
      if (slot === "%1" && opcode === "motion_turnright") return msg("/_general/blocks/clockwise");
      return "()";
    }) ??
    opcode
      .slice(opcode.indexOf("_") + 1)
      .replace(/_/g, " ")
      .replace(/([a-z])([A-Z])/g, "$1 $2");
  return { label, color };
}

const cloneBlocks = new Set(["control_start_as_clone", "control_create_clone_of", "control_delete_this_clone"]);

export function isCloneBlock(opcode) {
  return cloneBlocks.has(opcode);
}
