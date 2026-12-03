import { formatBlockParts } from "./blockTypes.js";
import { MatchPages, pageSize } from "./finder-controls.js";

/** Filter a selected result by use and sprite, and jump to an individual occurrence. */
export default class UsagesPanel {
  constructor(carousel, msg) {
    this.msg = msg;
    this.carousel = carousel;
    this.el = null;
    this._outsideClickHandler = null;
    this._escKeyHandler = null;
  }

  /**
   * Returns an ordered array of sub-type definitions [{key, label}] for the given cls,
   * or null if the cls has no meaningful sub-type breakdown.
   */
  getSubTypes(cls) {
    if (cls === "var" || cls === "VAR") {
      return [
        { key: "set", label: this.msg("info-set") },
        { key: "change", label: this.msg("info-change") },
        { key: "read", label: this.msg("info-read") },
        { key: "use", label: this.msg("info-use") },
      ];
    }
    if (cls === "list" || cls === "LIST") {
      return [
        { key: "modify", label: this.msg("info-modify") },
        { key: "read", label: this.msg("info-read") },
      ];
    }
    if (cls === "broadcast") {
      return [
        { key: "send", label: this.msg("info-send") },
        { key: "send-and-wait", label: this.msg("info-send-and-wait") },
        { key: "receive", label: this.msg("info-receive") },
      ];
    }
    if (cls === "define") {
      return [
        { key: "definition", label: this.msg("info-definition") },
        { key: "call", label: this.msg("info-call") },
      ];
    }
    return null;
  }

  /**
   * Builds the panel DOM from the full (unfiltered) block list and appends it to
   * document.body (hidden). Call toggle() to show it.
   */
  build() {
    const runtime = this.carousel.utils.vm.runtime;
    const { cls, occurrences: allBlocks } = this.carousel.result;
    const allSubTypes = this.getSubTypes(cls);

    if (this.el) this.el.remove();
    this.el = document.createElement("div");
    this.el.className = "sa-find-info-panel";
    this.el.id = "sa-find-usage-panel";
    this.el.setAttribute("role", "region");
    this.el.setAttribute("aria-label", this.msg("show-usages"));
    this.el.style.display = "none";

    // Gather per-sprite, per-subtype counts from allBlocks
    const spriteOrder = []; // Ordered list of targetIds (insertion order)
    const spriteNames = new Map(); // targetId → display name
    const counts = new Map(); // targetId → { [subType]: number, total: number }

    for (const block of allBlocks) {
      const targetId = block.targetId;
      if (!counts.has(targetId)) {
        spriteOrder.push(targetId);
        const target = runtime.targets.find((t) => t.id === targetId);
        spriteNames.set(targetId, target?.getName() ?? "?");
        counts.set(targetId, { total: 0 });
      }
      const row = counts.get(targetId);
      row.total++;
      if (allSubTypes) {
        const subType = this.carousel.getSubTypeKey(block, cls);
        if (subType) row[subType] = (row[subType] ?? 0) + 1;
      }
    }

    const table = this.el.appendChild(document.createElement("table"));
    table.className = "sa-find-info-table";

    if (allSubTypes) {
      // Only show sub-type columns that actually have blocks
      const usedSubTypes = allSubTypes.filter(({ key }) => spriteOrder.some((id) => (counts.get(id)?.[key] ?? 0) > 0));

      if (usedSubTypes.length > 1) {
        // Header row with column checkboxes
        const thead = table.appendChild(document.createElement("thead"));
        const headerRow = thead.appendChild(document.createElement("tr"));
        headerRow.appendChild(document.createElement("th")); // empty corner

        for (const { key, label } of usedSubTypes) {
          const th = headerRow.appendChild(document.createElement("th"));
          th.className = "sa-find-info-col-header";
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.className = "sa-find-info-checkbox";
          cb.checked = this.carousel.activeSubTypeFilters.has(key);
          cb.addEventListener("change", (e) => this.onFilterChange(e.target));
          cb.dataset.subTypeKey = key;
          const lbl = document.createElement("label");
          lbl.appendChild(cb);
          lbl.appendChild(document.createTextNode(" " + label));
          th.appendChild(lbl);
        }
      }

      // Data rows — one per sprite
      const tbody = table.appendChild(document.createElement("tbody"));
      for (const targetId of spriteOrder) {
        const tr = tbody.appendChild(document.createElement("tr"));

        const spriteCell = tr.appendChild(document.createElement("td"));
        spriteCell.className = "sa-find-info-sprite-cell";
        const rowCb = document.createElement("input");
        rowCb.type = "checkbox";
        rowCb.className = "sa-find-info-checkbox";
        rowCb.checked = this.carousel.activeSpriteFilters.has(targetId);
        rowCb.dataset.spriteTargetId = targetId;
        rowCb.addEventListener("change", (e) => this.onFilterChange(e.target));
        const rowLbl = document.createElement("label");
        rowLbl.appendChild(rowCb);
        rowLbl.appendChild(document.createTextNode(" " + spriteNames.get(targetId)));
        spriteCell.appendChild(rowLbl);

        for (const { key } of usedSubTypes.length > 1 ? usedSubTypes : []) {
          const td = tr.appendChild(document.createElement("td"));
          td.className = "sa-find-info-count-cell";
          const n = counts.get(targetId)?.[key] ?? 0;
          td.textContent = n > 0 ? String(n) : "–";
          if (n === 0) td.classList.add("sa-find-info-count-zero");
        }

        // When only one sub-type column exists, show the total count instead
        if (usedSubTypes.length === 1) {
          const td = tr.appendChild(document.createElement("td"));
          td.className = "sa-find-info-count-cell";
          td.textContent = String(counts.get(targetId)?.total ?? 0);
        }
      }
    } else {
      // No sub-types — sprite rows with checkbox and total count
      const tbody = table.appendChild(document.createElement("tbody"));
      for (const targetId of spriteOrder) {
        const tr = tbody.appendChild(document.createElement("tr"));

        const spriteCell = tr.appendChild(document.createElement("td"));
        spriteCell.className = "sa-find-info-sprite-cell";
        const rowCb = document.createElement("input");
        rowCb.type = "checkbox";
        rowCb.className = "sa-find-info-checkbox";
        rowCb.checked = this.carousel.activeSpriteFilters.has(targetId);
        rowCb.dataset.spriteTargetId = targetId;
        rowCb.addEventListener("change", (e) => this.onFilterChange(e.target));
        const rowLbl = document.createElement("label");
        rowLbl.appendChild(rowCb);
        rowLbl.appendChild(document.createTextNode(" " + spriteNames.get(targetId)));
        spriteCell.appendChild(rowLbl);

        const td = tr.appendChild(document.createElement("td"));
        td.className = "sa-find-info-count-cell";
        td.textContent = String(counts.get(targetId)?.total ?? 0);
      }
    }

    // ── Instances table ─────────────────────────────────────────────
    const hr = this.el.appendChild(document.createElement("hr"));
    hr.className = "sa-find-info-divider";

    const instancesWrap = this.el.appendChild(document.createElement("div"));
    instancesWrap.className = "sa-find-info-instances-wrap";

    const instTable = instancesWrap.appendChild(document.createElement("table"));
    instTable.className = "sa-find-info-instances-table";

    const instHead = instTable.appendChild(document.createElement("thead"));
    const instHeadRow = instHead.appendChild(document.createElement("tr"));
    for (const label of [this.msg("info-col-sprite"), this.msg("info-col-hat"), this.msg("info-col-block")]) {
      const th = instHeadRow.appendChild(document.createElement("th"));
      th.textContent = label;
    }

    this.instances = instTable.appendChild(document.createElement("tbody"));
    this.pages = new MatchPages(this.el, this.msg, (page) => this.renderPage(page));

    document.body.appendChild(this.el);
    this.updateFilters();
  }

  renderPage(page) {
    const occurrences = this.carousel.blocks;
    const start = this.pages.update(occurrences.length, page);
    const end = start + pageSize;
    this.instances.replaceChildren();
    this.instances.closest(".sa-find-info-instances-wrap").scrollTop = 0;
    const runtime = this.carousel.utils.vm.runtime;
    for (const block of occurrences.slice(start, end)) {
      const targetId = block.targetId;
      const target = runtime.getTargetById(targetId);
      const blocks = target?.blocks;
      const rawBlock = blocks?.getBlock(block.id);
      const rootBlock = rawBlock ? this._getRootBlockData(rawBlock, blocks) : null;

      const tr = this.instances.appendChild(document.createElement("tr"));
      tr.className = "sa-find-info-instance-row";

      const spriteText = target?.getName() ?? "?";
      const hatText = rootBlock ? this._hatText(rootBlock, blocks) : "–";
      const blockText = rawBlock ? this._blockText(rawBlock, blocks) : "–";

      for (const [text, cls] of [
        [spriteText, "sa-find-info-inst-sprite"],
        [hatText, "sa-find-info-inst-hat"],
        [blockText, "sa-find-info-inst-block"],
      ]) {
        const td = tr.appendChild(document.createElement("td"));
        td.className = cls;
        if (cls === "sa-find-info-inst-block") {
          const button = td.appendChild(document.createElement("button"));
          button.className = "sa-find-occurrence";
          button.type = "button";
          button.textContent = text;
          button.addEventListener("click", () => {
            if (this.carousel.isDirty) this.carousel.refresh();
            this.carousel.jumpTo(block);
            this.hide(true);
          });
        } else {
          td.title = text;
          td.textContent = text;
        }
      }
    }
  }

  /** Walks up the parent chain and returns the root block data object. */
  _getRootBlockData(block, blocks) {
    while (block?.parent) block = blocks.getBlock(block.parent);
    return block;
  }

  /**
   * Resolves a block input slot to a short display string.
   * scratch-vm stores inputs as objects: {block: primaryId, shadow: shadowId}.
   * If block === shadow the slot holds a literal shadow value; otherwise a reporter is plugged in.
   */
  _resolveInput(inputs, key, blocks, depth = 0) {
    const input = inputs?.[key];
    if (!input) return "?";
    const primaryId = input.block;
    if (!primaryId) return "?";
    const primaryBlock = blocks.getBlock(primaryId);
    if (!primaryBlock) return "?";
    // Shadow (literal) — read the field value directly
    if (primaryId === input.shadow) {
      const firstField = Object.values(primaryBlock.fields ?? {})[0];
      return firstField ? String(firstField.value) : "";
    }
    // Reporter plugged in — describe it
    if (depth >= 3) return "(\u2026)";
    return this._describeReporter(primaryBlock, blocks, depth + 1);
  }

  /** Recursively describes a reporter block as a plain-text string. */
  _describeReporter(blockData, blocks, depth = 0) {
    if (!blockData) return "?";
    const { opcode, fields, inputs } = blockData;
    const f = (name) => fields?.[name]?.value ?? "?";
    const i = (name) => this._resolveInput(inputs, name, blocks, depth);

    switch (opcode) {
      case "data_variable":
        return f("VARIABLE");
      case "data_list":
        return f("LIST");
      case "data_itemoflist":
        return `item ${i("INDEX")} of ${f("LIST")}`;
      case "data_lengthoflist":
        return `length of ${f("LIST")}`;
      case "data_itemnumoflist":
        return `item # of ${i("ITEM")} in ${f("LIST")}`;
      case "data_listcontainsitem":
        return `${f("LIST")} contains ${i("ITEM")}`;
      case "operator_add":
        return `(${i("NUM1")} + ${i("NUM2")})`;
      case "operator_subtract":
        return `(${i("NUM1")} \u2212 ${i("NUM2")})`;
      case "operator_multiply":
        return `(${i("NUM1")} \u00D7 ${i("NUM2")})`;
      case "operator_divide":
        return `(${i("NUM1")} / ${i("NUM2")})`;
      case "operator_mod":
        return `(${i("NUM1")} mod ${i("NUM2")})`;
      case "operator_round":
        return `round ${i("NUM")}`;
      case "operator_join":
        return `join ${i("STRING1")} ${i("STRING2")}`;
      case "operator_letter_of":
        return `letter ${i("LETTER")} of ${i("STRING")}`;
      case "operator_length":
        return `length of ${i("STRING")}`;
      case "operator_contains":
        return `${i("STRING1")} contains ${i("STRING2")}`;
      case "operator_mathop":
        return `${f("OPERATOR")} of ${i("NUM")}`;
      case "motion_xposition":
        return "x";
      case "motion_yposition":
        return "y";
      case "motion_direction":
        return "direction";
      case "looks_size":
        return "size";
      case "looks_costumenumbername":
        return f("NUMBER_NAME") === "name" ? "costume name" : "costume #";
      case "looks_backdropnumbername":
        return f("NUMBER_NAME") === "name" ? "backdrop name" : "backdrop #";
      case "sound_volume":
        return "volume";
      case "sensing_timer":
        return "timer";
      case "sensing_answer":
        return "answer";
      case "sensing_loudness":
        return "loudness";
      case "sensing_dayssince2000":
        return "days since 2000";
      case "sensing_current":
        return `current ${f("CURRENTMENU").toLowerCase()}`;
      case "sensing_username":
        return "username";
      case "sensing_mousex":
        return "mouse x";
      case "sensing_mousey":
        return "mouse y";
      case "sensing_distanceto":
        return `distance to ${i("DISTANCETOMENU")}`;
      default:
        return opcode.replace(/^[a-zA-Z]+_/, "");
    }
  }

  /** Returns a human-readable text for a block, used in the instances table. */
  _blockText(blockData, blocks) {
    if (!blockData) return "?";
    const { opcode, fields, inputs, mutation } = blockData;
    const f = (name) => fields?.[name]?.value ?? "?";
    const i = (name) => this._resolveInput(inputs, name, blocks);
    const result = this.carousel.result;
    if (result.opcode === opcode) return result.parts ? formatBlockParts(result.parts, blockData, i) : result.label;

    switch (opcode) {
      case "data_setvariableto":
        return `set ${f("VARIABLE")} to ${i("VALUE")}`;
      case "data_changevariableby":
        return `change ${f("VARIABLE")} by ${i("VALUE")}`;
      case "data_variable":
        return f("VARIABLE");
      case "data_showvariable":
        return `show variable ${f("VARIABLE")}`;
      case "data_hidevariable":
        return `hide variable ${f("VARIABLE")}`;
      case "data_addtolist":
        return `add ${i("ITEM")} to ${f("LIST")}`;
      case "data_deleteoflist":
        return `delete ${i("INDEX")} of ${f("LIST")}`;
      case "data_deletealloflist":
        return `delete all of ${f("LIST")}`;
      case "data_insertatlist":
        return `insert ${i("ITEM")} at ${i("INDEX")} of ${f("LIST")}`;
      case "data_replaceitemoflist":
        return `replace item ${i("INDEX")} of ${f("LIST")} with ${i("ITEM")}`;
      case "data_itemoflist":
        return `item ${i("INDEX")} of ${f("LIST")}`;
      case "data_itemnumoflist":
        return `item # of ${i("ITEM")} in ${f("LIST")}`;
      case "data_lengthoflist":
        return `length of ${f("LIST")}`;
      case "data_listcontainsitem":
        return `${f("LIST")} contains ${i("ITEM")}`;
      case "data_showlist":
        return `show list ${f("LIST")}`;
      case "data_hidelist":
        return `hide list ${f("LIST")}`;
      case "data_list":
        return f("LIST");
      case "event_broadcast":
        return `broadcast ${i("BROADCAST_INPUT")}`;
      case "event_broadcastandwait":
        return `broadcast ${i("BROADCAST_INPUT")} and wait`;
      case "event_whenbroadcastreceived":
        return `when I receive ${f("BROADCAST_OPTION")}`;
      case "procedures_call": {
        const proccode = mutation?.proccode ?? "?";
        const argIds = JSON.parse(mutation?.argumentids ?? "[]");
        let text = proccode;
        for (const argId of argIds) {
          text = text.replace(/%(s|b)/, i(argId));
        }
        return text;
      }
      case "procedures_definition": {
        const protoId = inputs?.custom_block?.block;
        const proto = protoId ? blocks.getBlock(protoId) : null;
        return `define ${proto?.mutation?.proccode ?? "?"}`;
      }
      default:
        return this._describeReporter(blockData, blocks);
    }
  }

  /** Returns a human-readable text for a hat (root) block. */
  _hatText(blockData, blocks) {
    if (!blockData) return "–";
    const { opcode, fields, inputs } = blockData;
    const f = (name) => fields?.[name]?.value ?? "?";

    switch (opcode) {
      case "event_whenflagclicked":
        return "when \uD83C\uDFC1 clicked";
      case "event_whenkeypressed":
        return `when ${f("KEY_OPTION")} key pressed`;
      case "event_whenthisspriteclicked":
        return "when this sprite clicked";
      case "event_whenstageclicked":
        return "when stage clicked";
      case "event_whenbroadcastreceived":
        return `when I receive ${f("BROADCAST_OPTION")}`;
      case "event_whenbackdropswitchesto":
        return `when backdrop switches to ${f("BACKDROP")}`;
      case "event_whengreaterthan":
        return `when ${f("WHENGREATERTHANMENU")} > ${this._resolveInput(inputs, "VALUE", blocks)}`;
      case "control_start_as_clone":
        return "when I start as a clone";
      case "procedures_definition": {
        const protoId = inputs?.custom_block?.block;
        const proto = protoId ? blocks.getBlock(protoId) : null;
        return `define ${proto?.mutation?.proccode ?? "?"}`;
      }
      default:
        return this._blockText(blockData, blocks);
    }
  }

  /**
   * Reads all checkboxes and updates both filter sets on the carousel,
   * then applies filters and scrolls to the current block.
   */
  onFilterChange(checkbox) {
    const { subTypeKey, spriteTargetId } = checkbox.dataset;
    const filters = subTypeKey ? this.carousel.activeSubTypeFilters : this.carousel.activeSpriteFilters;
    const key = subTypeKey ?? spriteTargetId;
    if (checkbox.checked) filters.add(key);
    else filters.delete(key);
    this.carousel.updateFilters();
  }

  updateFilters() {
    const { activeSubTypeFilters, activeSpriteFilters, idx } = this.carousel;
    for (const checkbox of this.el.querySelectorAll("input")) {
      const { subTypeKey, spriteTargetId } = checkbox.dataset;
      checkbox.checked = subTypeKey ? activeSubTypeFilters.has(subTypeKey) : activeSpriteFilters.has(spriteTargetId);
    }
    this.renderPage(Math.floor(idx / pageSize));
  }

  isVisible() {
    return Boolean(this.el);
  }

  show(anchor) {
    this.build();
    this.anchor = anchor;
    const rect = anchor.getBoundingClientRect();
    this.el.style.display = "block";
    this.el.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - this.el.offsetWidth - 8)) + "px";
    this.el.style.top = Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - this.el.offsetHeight - 8)) + "px";
    anchor.setAttribute("aria-expanded", "true");

    this._outsideClickHandler = (e) => {
      if (!this.el?.contains(e.target) && !anchor.contains(e.target)) this.hide();
    };
    this._escKeyHandler = (e) => {
      if (e.key === "Escape") {
        this.hide(true);
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("mousedown", this._outsideClickHandler, true);
    document.addEventListener("keydown", this._escKeyHandler, true);
    this.el.querySelector("input, button")?.focus();
  }

  hide(restoreFocus = false) {
    const anchor = this.anchor;
    this.remove();
    if (restoreFocus) anchor?.focus();
  }

  _removeOutsideClickHandler() {
    if (this._outsideClickHandler) {
      window.removeEventListener("mousedown", this._outsideClickHandler, true);
      this._outsideClickHandler = null;
    }
    if (this._escKeyHandler) {
      document.removeEventListener("keydown", this._escKeyHandler, true);
      this._escKeyHandler = null;
    }
  }

  remove() {
    this._removeOutsideClickHandler();
    this.el?.remove();
    this.el = null;
    this.anchor?.setAttribute("aria-expanded", "false");
    this.anchor = null;
    this.instances = this.pages = null;
  }
}
