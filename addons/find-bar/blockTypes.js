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

// Blockly orders the fields and inputs for the current language, including extension blocks.
function templateText(block, msg, fieldText, inputText) {
  const parts = [];
  for (const input of block.inputList) {
    for (const field of input.fieldRow) {
      let text = field.name ? fieldText(field) : field.getText().trim();
      if (!text && block.type === "motion_turnleft") text = msg("/_general/blocks/anticlockwise");
      if (!text && block.type === "motion_turnright") text = msg("/_general/blocks/clockwise");
      if (text !== "") parts.push(text);
    }
    if (input.type === 1) parts.push(inputText(input));
  }
  return parts.join(" ");
}

export function menuText(field, value) {
  if (field && field.getValue() === value) return field.getText();
  const label = field?.getOptions?.(false).find(([, id]) => id === value)?.[0];
  return typeof label === "string" ? label : String(value ?? "…");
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
    const label = templateText(
      example,
      msg,
      (field) => {
        if (field.name === "VARIABLE" || field.name === "LIST")
          return "[" + msg("token-" + field.name.toLowerCase()) + "]";
        if (operationFields[opcode] === field.name) return menuText(field, fieldValue(block, field.name));
        return "[…]";
      },
      (input) => (input.connection.getCheck()?.includes("Boolean") ? "<>" : "()")
    );
    if (label) return { label, color };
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
