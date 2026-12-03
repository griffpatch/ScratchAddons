import { SpriteHandoff } from "./sprite-handoff.js";
import BlockFlasher from "../../libraries/common/cs/block-flasher.js";
import BlockInstance from "./blockly/BlockInstance.js";
import BlockNavigation from "../../libraries/common/cs/block-navigation.js";
import UsagesPanel from "./usages-panel.js";
import { button, MatchPages, pageSize } from "./finder-controls.js";
import { isCloneBlock, isSearchableBlock } from "./blockTypes.js";
import {
  buildBlockSearch,
  buildCloneSearch,
  getCloneTarget,
  getExploreResult,
  sameOccurrence,
  sectionClass,
} from "./block-search.js";

/** Mounts the editor controls and owns their lifetime across tab changes and addon toggles. */
export default async function ({ addon, msg }) {
  const Blockly = await addon.tab.traps.getBlockly();

  const tokenKind = {
    var: "variable",
    VAR: "variable",
    list: "list",
    LIST: "list",
    define: "custom-block",
    broadcast: "broadcast",
    text: "text",
  };

  const usageFilters = {
    variable: [
      ["read", "reads"],
      ["set", "sets"],
      ["change", "changes"],
    ],
    broadcast: [
      ["send", "sends"],
      ["send-and-wait", "sends-and-waits"],
      ["receive", "receives"],
    ],
    "custom-block": [
      ["definition", "definition"],
      ["call", "calls"],
    ],
  };

  // Named-result matches start at word boundaries and never cross a space.
  function appendNamePart(parent, label, matches, start, end) {
    const part = parent.appendChild(document.createElement("span"));
    let offset = start;
    for (const match of matches) {
      const from = Math.max(start, match.start);
      const to = Math.min(end, match.start + match.length);
      if (from >= to) continue;
      part.append(label.slice(offset, from));
      part.appendChild(document.createElement("b")).textContent = label.slice(from, to);
      offset = to;
    }
    part.append(label.slice(offset, end));
  }

  function initialOccurrence(result, targetId) {
    return result.firstOccurrence ?? result.occurrences.find((block) => block.targetId === targetId);
  }

  function wrapMatchIndex(index, direction, total) {
    return (index + direction + total) % total;
  }

  function formatMatchCount(index, total) {
    return (total ? index + 1 : 0) + " / " + total;
  }

  function renderResultLabel(textSpan, result, matches) {
    const { text } = result;
    const label = result.unqualifiedLabel ?? result.label;
    if (!text) {
      // Keep the distinguishing last word when a result needs an ellipsis.
      const split = label.trimEnd().lastIndexOf(" ") + 1;
      if (split) appendNamePart(textSpan, label, matches, 0, split);
      appendNamePart(textSpan, label, matches, split, label.length);
    } else if (matches.length) {
      const { start, length } = matches[0];
      const excerptStart = Math.max(0, start - 14);
      const excerptEnd = Math.max(excerptStart + 50, start + length);
      textSpan.append('"' + (excerptStart > 0 ? "…" : "") + text.slice(excerptStart, start));
      const match = textSpan.appendChild(document.createElement("b"));
      match.textContent = text.slice(start, start + length);
      textSpan.append(text.slice(start + length, excerptEnd) + (text.length > excerptEnd ? "…" : "") + '"');
    } else {
      textSpan.textContent = label;
    }
  }

  class FindBar {
    constructor() {
      this.utils = new BlockNavigation(addon, (workspace) => this.carousel.handoff?.getTopInset(workspace) ?? 0);
      this.searchResults = [];
      this.previousQuery = "";
      this.utils.navigationHistory.addEventListener("beforecommand", () => this.cancelJump());
      this.allSprites = true;
      this.dropdown = new Dropdown(this);
      this.carousel = new Carousel(this.utils, this);
      addon.settings.addEventListener("change", () => this.carousel.updateSpriteRow());
      document.addEventListener("keydown", (e) => this.eventKeyDown(e), true);

      const runtime = this.utils.vm.runtime;
      let removalFrame;
      runtime.on("targetWasRemoved", (target) => {
        if (!target.isOriginal || !this.findBarOuter || (!this.carousel.result && !this.isDropdownOpen)) return;
        // Scratch emits this before removing the sprite and choosing the next editing target.
        cancelAnimationFrame(removalFrame);
        removalFrame = requestAnimationFrame(() => {
          if (this.carousel.result) this.carousel.refresh();
          else if (this.isDropdownOpen) this.rebuildDropdownItems();
        });
      });
      runtime.on("PROJECT_LOADED", () => {
        cancelAnimationFrame(removalFrame);
        if (!this.findBarOuter) return;
        this.hideDropDown();
        this.clearToken();
        this.findInput.value = "";
      });
    }

    get workspace() {
      return addon.tab.traps.getWorkspace();
    }

    createDom() {
      if (this.findBarOuter) {
        this.nameObserver.disconnect();
        this.hideDropDown();
        this.clearToken();
        this.findBarOuter.remove();
      }
      this.findBarOuter = document.createElement("div");
      this.findBarOuter.className = "sa-find-bar sa-editor-tab-control";
      this.findBarOuter.setAttribute("role", "search");
      addon.tab.displayNoneWhileDisabled(this.findBarOuter);
      addon.tab.appendToSharedSpace({ space: "editorTabControls", element: this.findBarOuter, order: 4 });

      this.wrapper = this.findBarOuter.appendChild(document.createElement("div"));
      this.wrapper.className = "sa-find-wrapper";
      this.dropdownOut = this.wrapper.appendChild(document.createElement("div"));
      this.dropdownOut.className = "sa-find-dropdown-out";
      const field = this.dropdownOut.appendChild(document.createElement("div"));
      field.className = "sa-find-input-wrap";
      const entry = field.appendChild(document.createElement("div"));
      entry.className = "sa-find-entry";

      this.findInput = entry.appendChild(document.createElement("input"));
      this.findInput.className = addon.tab.scratchClass("input_input-form", { others: "sa-find-input" });
      this.findInput.id = "sa-find-input";
      this.findInput.type = "search";
      this.findInput.autocomplete = "off";
      this.findInput.setAttribute("role", "combobox");
      this.findInput.setAttribute("aria-autocomplete", "list");
      this.findInput.setAttribute("aria-controls", "sa-find-options");
      this.findInput.setAttribute("aria-expanded", "false");

      this.token = entry.appendChild(document.createElement("div"));
      this.token.className = "sa-find-token";
      this.token.hidden = true;
      button(this.token, "sa-find-clear-btn", "×", msg("clear-selection"), () => this.resumeSearch(""));
      this.tokenButton = button(this.token, "sa-find-token-label", "", null, () => {
        const { result, currentOccurrence } = this.carousel;
        this.resumeSearch(this.previousQuery, result, currentOccurrence);
      });
      this.tokenType = this.tokenButton.appendChild(document.createElement("span"));
      this.tokenType.className = "sa-find-token-type";
      const nameClip = this.tokenButton.appendChild(document.createElement("span"));
      nameClip.className = "sa-find-token-name";
      this.tokenName = nameClip.appendChild(document.createElement("span"));
      // Either the name or the space available can change without the other resizing.
      this.nameObserver = new ResizeObserver(() => {
        nameClip.classList.toggle("is-clipped", nameClip.scrollWidth > nameClip.clientWidth);
      });
      this.nameObserver.observe(nameClip);
      this.nameObserver.observe(this.tokenName);

      this.navControls = field.appendChild(document.createElement("span"));
      this.navControls.className = "sa-find-nav-controls";
      this.navControls.hidden = true;

      this.scope = button(field, "sa-find-scope", "", null, (e) => {
        this.allSprites = !this.allSprites;
        this.updateScopeLabel();
        if (this.carousel.result) {
          const previous = this.carousel.currentOccurrence;
          this.carousel.refresh();
          if (!sameOccurrence(previous, this.carousel.currentOccurrence)) this.carousel.jumpToCurrent();
        } else if (this.isDropdownOpen) {
          this.rebuildDropdownItems();
        }
        // Pointer users can keep typing. Keyboard activation leaves the toggle in the tab order.
        if (e.detail > 0) this.findInput.focus({ preventScroll: true });
      });

      this.scopeLabel = this.scope.appendChild(document.createElement("span"));
      this.shortScope = this.scope.appendChild(document.createElement("span"));
      this.shortScope.className = "sa-find-scope-short";
      this.updateScopeLabel();

      this.dropdown.createDom(this.dropdownOut);
      // Keep focus while browsing results or pressing the panel padding.
      this.dropdownOut.addEventListener("mousedown", (e) => {
        if (!field.contains(e.target) || this.scope.contains(e.target)) e.preventDefault();
      });

      this.useFilter = this.findBarOuter.appendChild(document.createElement("select"));
      this.useFilter.className = "sa-find-use-filter";
      this.useFilter.setAttribute("aria-label", msg("filter-usages"));
      this.useFilter.hidden = true;
      this.useFilter.addEventListener("change", () => {
        this.carousel.activeSubTypeFilters = new Set(this.useFilter.value ? [this.useFilter.value] : []);
        this.carousel.updateFilters();
      });

      const openResults = () => {
        if (!this.carousel.result && !this.isDropdownOpen) this.inputChange();
      };
      this.findInput.addEventListener("focus", openResults);
      this.findInput.addEventListener("click", openResults);
      this.findInput.addEventListener("input", () => {
        // Keep the native input focused behind the token so typing, paste and IME use
        // the browser's normal input path. It starts empty when a result is committed.
        if (this.carousel.result) this.clearToken();
        this.inputChange();
        if (this.findInput.value.trim()) this.dropdown.select(this.dropdown.items[0] ?? null);
      });
      this.findBarOuter.addEventListener("keydown", (e) => this.inputKeyDown(e));
      this.findBarOuter.addEventListener("focusout", (e) => {
        if (!this.findBarOuter.contains(e.relatedTarget)) {
          this.hideDropDown();
        }
      });
      this.tabChanged();
    }

    updateScopeLabel() {
      this.shortScope.textContent = msg(this.allSprites ? "scope-all-short" : "scope-sprite-short");
      const current = msg(this.allSprites ? "scope-all-sprites" : "scope-this-sprite");
      const next = msg(this.allSprites ? "scope-this-sprite" : "scope-all-sprites");
      this.scopeLabel.textContent = current;
      this.scope.setAttribute("aria-label", msg("scope-toggle", { current, next }));
    }

    tabChanged() {
      if (!this.findBarOuter) return;
      const tab = this.selectedTab;
      if (this.activeTabIndex !== undefined && this.activeTabIndex !== tab) {
        this.hideDropDown();
        this.clearToken();
      }
      this.activeTabIndex = tab;
      const placeholder = ["find-placeholder", "costume-placeholder", "sound-placeholder"][tab];
      this.findBarOuter.hidden = !placeholder;
      this.scope.hidden = tab !== 0;
      if (placeholder) {
        this.placeholder = msg(placeholder);
        this.findInput.placeholder = this.placeholder;
        this.findInput.setAttribute("aria-label", this.placeholder);
      }
    }

    // Text literals use substring matching at word boundaries.
    textMatch(searchText, targetText) {
      if (!searchText) return [];

      const searchLower = searchText.toLowerCase();
      const targetLower = targetText.toLowerCase();
      const matches = [];

      // Find all occurrences of the search text
      let searchPos = 0;
      while (searchPos < targetText.length) {
        const idx = targetLower.indexOf(searchLower, searchPos);
        if (idx === -1) break;

        // Check if this is at a word boundary (start of string or after space/punctuation)
        const isWordStart =
          idx === 0 ||
          targetText[idx - 1] === " " ||
          targetText[idx - 1] === "_" ||
          /[^a-zA-Z0-9]/.test(targetText[idx - 1]);

        if (isWordStart) {
          matches.push({ start: idx, length: searchText.length });
          // Only return the first match for highlighting
          return matches;
        }

        searchPos = idx + 1;
      }

      return matches.length > 0 ? matches : null;
    }

    // Names use word and camel-case prefixes, in the order they were typed.
    smartMatch(searchText, targetText) {
      // Split by spaces first, then split camelCase within each token
      const rawTokens = searchText.split(/\s+/).filter((t) => t.length > 0);
      const tokens = [];

      for (const rawToken of rawTokens) {
        // Split camelCase only at lowercase->uppercase boundaries: "gD" becomes ["g", "D"], "HEAD" stays ["HEAD"]
        const camelSplit = rawToken.split(/(?<=[a-z])(?=[A-Z])/).filter((t) => t.length > 0);
        tokens.push(...camelSplit.map((t) => t.toLowerCase()));
      }

      if (tokens.length === 0) return [];

      const targetLower = targetText.toLowerCase();
      const matches = [];
      let searchPos = 0;

      for (const token of tokens) {
        let found = false;

        // Search for token starting at searchPos
        for (let i = searchPos; i < targetText.length; i++) {
          // Check if this position is a valid word start
          const isWordStart =
            i === 0 || // Start of string
            targetText[i - 1] === " " || // After space
            targetText[i - 1] === "(" || // Start of a custom block's sprite qualifier
            targetText[i - 1] === "[" || // Inside a displayed dropdown field
            targetText[i - 1] === "_" || // After underscore
            (i > 0 &&
              targetText[i - 1] >= "a" &&
              targetText[i - 1] <= "z" &&
              targetText[i] >= "A" &&
              targetText[i] <= "Z"); // Camel case boundary

          if (isWordStart) {
            // Check if token matches at this position
            const matchesHere = targetLower.substr(i, token.length) === token;
            if (matchesHere) {
              matches.push({ start: i, length: token.length });
              searchPos = i + token.length;
              found = true;
              break;
            }
          }
        }

        if (!found) {
          return null; // Token not found, no match
        }
      }

      return matches;
    }

    applyFilter(query, revealResult) {
      const exact = [];
      const visible = [];
      const search = query.toLowerCase();
      const results =
        revealResult && !this.searchResults.includes(revealResult)
          ? [...this.searchResults, revealResult]
          : this.searchResults;
      for (const result of results) {
        const { label, text } = result;
        const queryOnly = result.cls === "block" || (result.targetId && result.targetId !== this.searchTargetId);
        if (result !== revealResult && ((text && query.length < 3) || (!query && queryOnly))) continue;
        const matches = text ? this.textMatch(query, text) : this.smartMatch(query, label);
        if (!matches && result !== revealResult) continue;
        const name = text ?? result.unqualifiedLabel ?? label;
        const isExact = search && (name.toLowerCase() === search || result.keyName?.toLowerCase() === search);
        (isExact ? exact : visible).push({ result, matches: matches ?? [] });
      }
      this.dropdown.render(exact.concat(visible));
    }

    get isDropdownOpen() {
      return this.dropdownOut.classList.contains("visible");
    }

    setDropdownOpen(open) {
      if (this.isDropdownOpen === open) return;
      const previousWidth = this.wrapper.getBoundingClientRect().width;
      this.dropdownOut.classList.toggle("visible", open);
      this.findInput.setAttribute("aria-expanded", String(open));
      this.animateWidthFrom(previousWidth);
    }

    inputChange() {
      const query = this.findInput.value.trim();
      const opening = !this.isDropdownOpen;
      this.setDropdownOpen(true);
      if (opening || this.searchTargetId !== this.utils.getEditingTarget()?.id) {
        this.rebuildDropdownItems();
      } else {
        this.applyFilter(query);
      }
    }

    inputKeyDown(e) {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target === this.useFilter && e.key !== "Escape") return;
      if (this.carousel.result && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        this.carousel.navigate(e.key === "ArrowLeft" ? -1 : 1);
      } else if (this.carousel.result) {
        if (e.key === "ArrowDown") {
          if (this.carousel.isDirty) this.carousel.refresh();
          if (!this.carousel.handoff.canBrowse) return;
          this.carousel.handoff.focusCurrent(this.findInput);
        } else if (e.key === "Escape") {
          // A held Escape closes only the topmost layer.
          if (!e.repeat) {
            // Focus while the token is active so the focus handler keeps the dropdown closed.
            this.findInput.focus({ preventScroll: true });
            this.clearToken();
          }
        } else if (e.key === "Backspace") {
          this.resumeSearch(this.previousQuery);
        } else if (e.target !== this.findInput && e.key.length === 1 && e.key !== " ") {
          this.findInput.focus({ preventScroll: true });
          this.findInput.value = e.key;
          this.findInput.dispatchEvent(new Event("input"));
        } else {
          return;
        }
      } else if (e.target !== this.findInput) {
        return;
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (!this.isDropdownOpen) this.inputChange();
        this.dropdown.navigate(e.key === "ArrowDown" ? 1 : -1);
      } else if (e.key === "Enter" && this.isDropdownOpen) {
        this.dropdown.commit(this.dropdown.selected ?? this.dropdown.items[0]);
      } else if (e.key === "Escape" && this.isDropdownOpen) {
        this.hideDropDown();
      } else if (e.key === "Escape" && !this.findInput.value && this.selectedTab === 0) {
        // DOM focus can restore an offscreen block and pan away from the search result.
        const workspace = this.workspace;
        if (!e.repeat && workspace) Blockly.getFocusManager().focusNode(workspace);
      } else {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    }

    showToken() {
      const previousWidth = this.wrapper.getBoundingClientRect().width;
      const { result } = this.carousel;
      if (this.carousel.el.parentNode !== this.navControls) this.navControls.replaceChildren(this.carousel.el);
      this.navControls.hidden = false;
      this.token.hidden = false;
      this.findBarOuter.classList.add("has-token");
      const kind = tokenKind[result.cls];
      this.tokenType.hidden = !kind;
      this.tokenType.textContent = msg("token-" + (kind ?? "block"));
      this.wrapper.className = "sa-find-wrapper sa-block-color sa-block-color-" + resultColor(result);
      const name = result.text ? '"' + result.text + '"' : result.label;
      this.tokenName.textContent = name;
      const label = msg("edit-token", { type: this.tokenType.textContent, name });
      this.tokenButton.setAttribute("aria-label", label);
      this.findInput.placeholder = "";
      this.findInput.setAttribute("aria-label", label);
      this.findInput.setAttribute("aria-describedby", this.carousel.count.id);
      this.syncUseFilter();
      this.animateWidthFrom(previousWidth);
    }

    // Animate between actual flex allocations, including the space the usage filter needs.
    animateWidthFrom(previousWidth) {
      this.widthAnimation?.cancel();
      if (!previousWidth || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const width = this.wrapper.getBoundingClientRect().width;
      if (width && Math.abs(width - previousWidth) > 1) {
        this.widthAnimation = this.wrapper.animate([{ width: previousWidth + "px" }, { width: width + "px" }], {
          duration: 170,
          easing: "ease-out",
        });
      }
    }

    syncUseFilter() {
      const kind = tokenKind[this.carousel.result.cls];
      const filters = usageFilters[kind];
      this.useFilter.hidden = !filters;
      if (!filters) return;

      if (this.useFilter.dataset.kind !== kind) {
        this.useFilter.replaceChildren(
          new Option(msg("filter-all-uses"), ""),
          ...filters.map(([key, label]) => new Option(msg("filter-" + label), key))
        );
        this.useFilter.dataset.kind = kind;
      }

      // The usages panel can select several types. Reflect that combination without
      // discarding it just because the compact toolbar shows one preset at a time.
      const active = [...this.carousel.activeSubTypeFilters];
      const preset = !active.length || (active.length === 1 && filters.some(([key]) => key === active[0]));
      let custom = this.useFilter.querySelector('option[value="custom"]');
      if (!preset && !custom) {
        custom = new Option(msg("filter-custom-uses"), "custom");
        custom.disabled = true;
        this.useFilter.add(custom);
      } else if (preset) {
        custom?.remove();
      }
      this.useFilter.value = preset ? active[0] ?? "" : "custom";
    }

    clearToken() {
      const previousWidth = this.carousel.result ? this.wrapper.getBoundingClientRect().width : 0;
      this.previousQuery = "";
      this.carousel.remove();
      this.token.hidden = true;
      this.navControls.hidden = true;
      this.useFilter.hidden = true;
      this.findBarOuter.classList.remove("has-token");
      this.wrapper.className = "sa-find-wrapper";
      if (previousWidth) this.animateWidthFrom(previousWidth);
      this.findInput.placeholder = this.placeholder;
      this.findInput.setAttribute("aria-label", this.placeholder);
      this.findInput.removeAttribute("aria-describedby");
      this.findInput.removeAttribute("aria-keyshortcuts");
    }

    resumeSearch(query, result, occurrence) {
      this.clearToken();
      this.findInput.value = query;
      if (document.activeElement === this.findInput) this.inputChange();
      else this.findInput.focus({ preventScroll: true });
      if (result) {
        // Keep a zero-use palette choice editable without adding it to subsequent searches.
        if (!result.occurrences.length && !this.searchResults.some((item) => item.key === result.key)) {
          this.applyFilter(query.trim(), result);
        }
        this.dropdown.reveal(result.key, occurrence, true);
      }
    }

    cancelJump() {
      this.carousel.handoff?.cancelPending();
      this.utils.cancelNavigation();
    }

    eventKeyDown(e) {
      if (addon.self.disabled || !this.findBarOuter?.isConnected || addon.tab.editorMode !== "editor") return;

      const ctrlKey = e.ctrlKey || e.metaKey;

      // Hover can open the sprite row while focus is still on the workspace.
      if (e.key === "Escape" && !ctrlKey && !e.altKey && !e.isComposing && this.carousel.handoff?.browsing) {
        this.findInput.focus({ preventScroll: true });
        this.carousel.handoff.dismiss();
        e.preventDefault();
        e.stopPropagation();
        return true;
      }

      if (
        e.key?.toLowerCase() === "f" &&
        ctrlKey &&
        !e.shiftKey &&
        !e.altKey &&
        !e.isComposing &&
        !this.findBarOuter.hidden
      ) {
        const focused = document.activeElement;
        if (this.findBarOuter.contains(focused) || this.carousel.infoPanel.el?.contains(focused)) {
          this.hideDropDown();
          this.resumeSearch("");
        } else {
          this.findInput.focus();
          this.findInput.select();
        }
        e.stopPropagation();
        e.preventDefault();
        return true;
      }

      // In Chrome, Ctrl+Z will undo edits to the find bar input even if it doesn't have focus.
      // Call preventDefault() to make sure that the event only goes to scratch-blocks or scratch-paint.
      // globalShortcutHandler() in Blockly:
      // https://github.com/RaspberryPiFoundation/blockly/blob/39c4b58/packages/blockly/core/common.ts#L322
      // KeyboardShortcutsHOC.handleKeyPress:
      // https://github.com/scratchfoundation/scratch-paint/blob/8119055/src/hocs/keyboard-shortcuts-hoc.jsx#L29
      if (!Blockly.browserEvents.isTargetInput(e) && addon.tab.redux.state?.scratchPaint.textEditTarget === null) {
        if (
          (ctrlKey || e.altKey) &&
          (e.keyCode === 90 || e.key === "z" || (e.shiftKey && e.key.toLowerCase() === "z"))
        ) {
          e.preventDefault();
        }
      }
    }

    get selectedTab() {
      return addon.tab.redux.state.scratchGui.editorTab.activeTabIndex;
    }

    get canExplore() {
      return (
        !addon.self.disabled &&
        this.findBarOuter?.isConnected &&
        addon.tab.editorMode === "editor" &&
        this.selectedTab === 0
      );
    }

    get targets() {
      return this.utils.vm.runtime.targets.filter((target) => target.isOriginal);
    }

    getResults({ includeText = false } = {}) {
      const editingTarget = this.utils.getEditingTarget();
      if (!editingTarget) return [];

      if (this.selectedTab === 0) {
        const workspace = this.workspace;
        return workspace
          ? buildBlockSearch({
              workspace,
              editingTarget,
              targets: this.targets,
              allSprites: this.allSprites,
              includeText,
              msg,
              blockMessages: Blockly.Msg,
            })
          : [];
      }

      const costume = this.selectedTab === 1;
      const assets = costume ? editingTarget.getCostumes() : editingTarget.getSounds();
      return assets.map((asset, assetIndex) => ({
        key: assetIndex,
        cls: costume ? "costume" : "sound",
        label: asset.name,
        assetIndex,
      }));
    }

    rebuildDropdownItems() {
      const highlighted = this.dropdown.selected;
      this.searchTargetId = this.utils.getEditingTarget()?.id;
      this.searchResults = this.getResults({ includeText: true });
      this.applyFilter(this.findInput.value.trim());
      if (highlighted) this.dropdown.reveal(highlighted.data.key, highlighted.resumeOccurrence);
    }

    hideDropDown() {
      this.setDropdownOpen(false);
      this.searchResults = [];
      this.dropdown.clear();
    }

    getCloneResult(target) {
      return buildCloneSearch(this.getResults({ includeText: false }), target, msg);
    }

    commitResult(result, occurrence) {
      this.hideDropDown();
      if (result.assetIndex !== undefined) {
        this.selectAsset(result.assetIndex);
        return;
      }
      if (!this.carousel.result) this.previousQuery = this.findInput.value;
      this.findInput.value = "";
      this.carousel.build(result, occurrence);
      this.findInput.focus({ preventScroll: true });
    }

    selectAsset(index) {
      const assetPanel = document.querySelector("[class*=asset-panel_wrapper_]");
      if (!assetPanel) return;
      const item = assetPanel.querySelectorAll('[class*="selector_list-item_"]')[index];
      if (!item) return;
      item.click();
      item.scrollIntoView({
        behavior: "auto",
        block: "center",
        inline: "start",
      });
      const wrapper = assetPanel.closest("[class*=gui_flex-wrapper_]");
      if (wrapper) wrapper.scrollTop = 0;
    }
  }

  const groupByClass = {
    broadcast: "broadcasts",
    event: "events",
    "clone-hat": "clones",
    "clone-delete": "clones",
    "clone-create": "clones",
    define: "define",
    VAR: "variables-global",
    var: "variables-local",
    LIST: "lists-global",
    list: "lists-local",
    costume: "costumes",
    sound: "sounds",
    text: "text",
    block: "blocks",
  };

  const colorsByClass = {
    broadcast: "events",
    event: "events",
    "clone-hat": "control",
    "clone-delete": "control",
    "clone-create": "control",
    define: "more",
    var: "data",
    VAR: "data",
    list: "data-lists",
    LIST: "data-lists",
    costume: "looks",
    sound: "sounds",
    text: "operators",
  };

  function resultColor(result) {
    if (result.eventOpcode === "event_whenflagclicked") return "operators";
    return result.color ?? colorsByClass[result.cls];
  }

  class Dropdown {
    constructor(findBar) {
      this.findBar = findBar;
      this.items = [];
      this.entries = [];
      this.selected = null;
    }

    createDom(parent) {
      const results = parent.appendChild(document.createElement("div"));
      results.className = "sa-find-results";
      this.el = results.appendChild(document.createElement("ul"));
      this.el.className = "sa-find-dropdown";
      this.el.id = "sa-find-options";
      this.el.setAttribute("role", "listbox");
      this.pages = new MatchPages(results, msg, (page) => {
        this.renderPage(page);
        this.findBar.findInput.focus({ preventScroll: true });
      });
    }

    select(row) {
      if (row === this.selected) return;
      if (this.selected) {
        this.selected.classList.remove("sel");
        this.selected.setAttribute("aria-selected", "false");
      }
      this.selected = row;
      if (!row) {
        this.findBar.findInput.removeAttribute("aria-activedescendant");
        return;
      }
      row.classList.add("sel");
      row.setAttribute("aria-selected", "true");
      this.findBar.findInput.setAttribute("aria-activedescendant", row.id);
    }

    commit(row) {
      if (row) this.findBar.commitResult(row.data, row.resumeOccurrence);
    }

    rowAt(index) {
      const page = Math.floor(index / pageSize);
      if (this.pages.index !== page) this.renderPage(page);
      return this.items[index % pageSize];
    }

    navigate(direction) {
      if (!this.entries.length) return;
      const start = this.pages.index * pageSize;
      let index;
      if (this.selected) index = start + this.items.indexOf(this.selected) + direction;
      else if (direction > 0) index = start;
      else index = this.pages.index ? start + this.items.length - 1 : this.entries.length - 1;
      const row = this.rowAt(Math.max(0, Math.min(index, this.entries.length - 1)));
      this.select(row);
      row.scrollIntoView({ block: "nearest" });
    }

    reveal(key, occurrence, showCommitted = false) {
      let index = this.entries.findIndex(({ result }) => result.key === key);
      if (index < 0 && showCommitted) {
        // An empty query hides ordinary blocks. Clone contexts span several named results.
        const results = this.findBar.searchResults;
        const result =
          results.find((item) => item.key === key) ??
          results.find(
            (item) =>
              item.cls.startsWith("clone-") && item.occurrences.some((block) => sameOccurrence(block, occurrence))
          );
        if (result) {
          this.findBar.applyFilter(this.findBar.findInput.value.trim(), result);
          index = this.entries.findIndex((entry) => entry.result.key === result.key);
        }
      }
      if (index < 0) return;
      const row = this.rowAt(index);
      // Reopening a context and choosing it again should keep its place in the matches.
      if (occurrence && row.data.occurrences?.some((block) => sameOccurrence(block, occurrence))) {
        row.resumeOccurrence = occurrence;
      }
      this.select(row);
      row.scrollIntoView({ block: "nearest" });
    }

    clear() {
      this.select(null);
      this.el.replaceChildren();
      this.entries = [];
      this.items = [];
      this.pages.update(0, 0);
    }

    render(entries) {
      // Exact rows arrive first, so insertion order also ranks the sections that contain them first.
      const sections = new Map();
      for (const entry of entries) {
        const group = groupByClass[sectionClass(entry.result)];
        if (!sections.has(group)) sections.set(group, []);
        sections.get(group).push(entry);
      }
      this.entries = Array.from(sections.values()).flat();
      this.renderPage(0);
    }

    renderPage(page) {
      this.select(null);
      this.el.replaceChildren();
      this.el.scrollTop = 0;
      const start = this.pages.update(this.entries.length, page);
      let group = null;
      this.items = this.entries.slice(start, start + pageSize).map(({ result, matches }, index) => {
        const resultGroup = groupByClass[sectionClass(result)];
        if (resultGroup !== group) {
          group = resultGroup;
          const heading = this.el.appendChild(document.createElement("li"));
          heading.className = "sa-find-heading";
          heading.setAttribute("role", "presentation");
          heading.textContent = msg("group-" + group);
        }

        const row = this.el.appendChild(document.createElement("li"));
        row.id = "sa-find-option-" + (start + index);
        if (this.entries.length > pageSize) {
          row.setAttribute("aria-posinset", start + index + 1);
          row.setAttribute("aria-setsize", this.entries.length);
        }
        row.data = result;
        row.title = result.text ?? result.label;
        row.className = "sa-block-color sa-block-color-" + resultColor(result);
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", "false");
        const text = row.appendChild(document.createElement("span"));
        text.className = result.text ? "sa-find-item-text" : "sa-find-item-text sa-find-item-name";
        renderResultLabel(text, result, matches);
        if (result.unqualifiedLabel || result.destinationName) {
          const sprite = row.appendChild(document.createElement("span"));
          sprite.className = "sa-find-item-sprite";
          if (result.unqualifiedLabel) {
            // Matches use offsets in the full “name (sprite)” label, including its separator.
            const start = result.unqualifiedLabel.length + 2;
            appendNamePart(sprite, result.label, matches, start, start + result.spriteName.length);
          } else {
            const hint = msg(result.multipleDestinations ? "first-in-sprite" : "in-sprite", {
              sprite: result.destinationName,
            });
            sprite.classList.add("sa-find-destination");
            sprite.textContent = hint;
            sprite.setAttribute("aria-hidden", "true");
            row.setAttribute("aria-description", hint);
          }
        }
        const total = result.count ?? result.occurrences?.length;
        if (total) {
          const count = row.appendChild(document.createElement("span"));
          count.className = "sa-find-item-count";
          count.textContent = total;
        }
        row.addEventListener("click", () => this.commit(row));
        return row;
      });
      if (!this.entries.length) {
        const empty = this.el.appendChild(document.createElement("li"));
        empty.className = "sa-find-empty";
        empty.setAttribute("role", "status");
        empty.textContent = msg("no-results");
      }
    }
  }

  const maxOutlinesPerSprite = 50;

  class Carousel {
    constructor(utils, findBar) {
      this.utils = utils;
      this.findBar = findBar;
      this.result = null;
      this.blocks = [];
      this.idx = 0;
      this.isDirty = false;
      this.highlighter = new BlockHighlighter();
      this.singleOutlineTargetId = null;
      this.activeSubTypeFilters = new Set();
      this.activeSpriteFilters = new Set();
      this.infoPanel = new UsagesPanel(this, msg);
    }

    get currentOccurrence() {
      return this.blocks[this.idx];
    }

    getBlockOpcode(block) {
      return this.utils.vm.runtime.getTargetById(block.targetId)?.blocks.getBlock(block.id)?.opcode;
    }

    /**
     * Returns the sub-type key for a block within a given carousel item cls,
     * used for filter chip grouping. Returns null for cls values with no sub-types.
     */
    getSubTypeKey(block, cls) {
      if (
        cls !== "var" &&
        cls !== "VAR" &&
        cls !== "list" &&
        cls !== "LIST" &&
        cls !== "broadcast" &&
        cls !== "define"
      ) {
        return null;
      }
      const opcode = this.getBlockOpcode(block);
      if (!opcode) return null;
      if (cls === "var" || cls === "VAR") {
        if (opcode === "data_setvariableto") return "set";
        if (opcode === "data_changevariableby") return "change";
        return opcode === "data_variable" ? "read" : "use";
      }
      if (cls === "list" || cls === "LIST") {
        const modifyOpcodes = [
          "data_addtolist",
          "data_deleteoflist",
          "data_deletealloflist",
          "data_insertatlist",
          "data_replaceitemoflist",
        ];
        return modifyOpcodes.includes(opcode) ? "modify" : "read";
      }
      if (cls === "broadcast") {
        if (opcode === "event_whenbroadcastreceived") return "receive";
        return opcode === "event_broadcastandwait" ? "send-and-wait" : "send";
      }
      if (cls === "define") {
        return opcode === "procedures_definition" ? "definition" : "call";
      }
      return null;
    }

    applyFilters(occurrence = this.currentOccurrence) {
      const { cls, occurrences } = this.result;
      const spriteIds = this.activeSpriteFilters;
      const subTypes = this.activeSubTypeFilters;
      this.blocks = occurrences.filter(
        (block) =>
          (!spriteIds.size || spriteIds.has(block.targetId)) &&
          (!subTypes.size || subTypes.has(this.getSubTypeKey(block, cls)))
      );
      let index = this.blocks.findIndex((block) => sameOccurrence(block, occurrence));
      if (index < 0 && occurrence && !this.utils.vm.runtime.getTargetById(occurrence.targetId)) {
        const targetId = this.utils.getEditingTarget()?.id;
        index = this.blocks.findIndex((block) => block.targetId === targetId);
      }
      this.idx = Math.max(0, index);
      this.handoff.setMatches(this.blocks, this.currentOccurrence);
      this.updateSpriteRow();
      this.updateControls();
      this.reapplyHighlights();
    }

    updateSpriteRow() {
      if (!this.handoff) return;
      this.handoff.setEnabled(addon.settings.get("sprite-row"));
      const canBrowseSprites = this.handoff.canBrowse;
      this.findBar.findInput.setAttribute(
        "aria-keyshortcuts",
        canBrowseSprites ? "ArrowLeft ArrowRight ArrowDown" : "ArrowLeft ArrowRight"
      );
      for (const arrow of [this.previous, this.next]) {
        if (canBrowseSprites) arrow.setAttribute("aria-description", msg("browse-sprites-shortcut"));
        else arrow.removeAttribute("aria-description");
      }
    }

    build(result, occurrence) {
      if (this.result?.key === result.key && !occurrence) {
        this.navigate(1);
        return;
      }

      this.remove();
      this.result = result;
      this.currentTargetId = this.utils.getEditingTarget().id;
      this.createDom();
      this.startListeningForChanges();
      occurrence ??= initialOccurrence(result, this.currentTargetId);
      this.applyFilters(occurrence);
      this.findBar.showToken();
      // Keep the starting view of a new search, even if its first match is on another sprite.
      if (this.currentOccurrence) this.utils.navigationHistory.record();
      this.jumpToCurrent();
    }

    startListeningForChanges() {
      if (this.workspaceChangeListener) return; // Already listening

      this.listeningWorkspace = addon.tab.traps.getWorkspace();
      this.workspaceChangeListener = (e) => {
        // Minimal guards
        if (e.isUiEvent) return;

        // Clear suppression when finished loading a batch
        const FINISHED_LOADING = (Blockly?.Events && Blockly.Events.FINISHED_LOADING) || "finished_loading";
        if (e.type === FINISHED_LOADING) {
          this._suppressDirty = false;
          return;
        }

        // Detect sprite switch and start a short suppression
        const currentTargetId = this.utils.getEditingTarget()?.id;
        if (!currentTargetId) return;
        if (currentTargetId !== this.currentTargetId) {
          this.currentTargetId = currentTargetId;
          if (!this.findBar.allSprites) this.isDirty = true;
          this._suppressDirty = true;
          if (this._suppressTimer) clearTimeout(this._suppressTimer);
          this._suppressTimer = setTimeout(() => {
            this._suppressDirty = false;
            // Re-apply highlights after sprite switch
            this.reapplyHighlights();
          }, 200);
          return;
        }

        if (this._suppressDirty) return;

        // Remove outline from edited blocks (shape may change when typing)
        if (e.blockId && this.highlighter.outlines.has(e.blockId)) {
          // Remove outline on any change to a highlighted block (typing, dragging, etc.)
          if (
            e.type === Blockly.Events.BLOCK_CHANGE ||
            e.type === Blockly.Events.BLOCK_FIELD_INTERMEDIATE_CHANGE ||
            e.type === Blockly.Events.BLOCK_MOVE
          ) {
            this.highlighter.removeOutline(e.blockId);
          }
        }

        // Only mark as dirty for actual block changes on the current sprite
        if (
          e.type === Blockly.Events.BLOCK_CHANGE ||
          e.type === Blockly.Events.BLOCK_CREATE ||
          e.type === Blockly.Events.BLOCK_DELETE ||
          e.type === Blockly.Events.BLOCK_MOVE ||
          e.type === Blockly.Events.VAR_CREATE ||
          e.type === Blockly.Events.VAR_DELETE ||
          e.type === Blockly.Events.VAR_RENAME
        ) {
          this.isDirty = true;
        }
      };
      this.listeningWorkspace?.addChangeListener(this.workspaceChangeListener);
    }

    stopListeningForChanges() {
      if (this.workspaceChangeListener) {
        this.listeningWorkspace?.removeChangeListener(this.workspaceChangeListener);
        this.listeningWorkspace = null;
        this.workspaceChangeListener = null;
      }
      clearTimeout(this._suppressTimer);
      this._suppressDirty = false;
    }

    refresh() {
      const previous = this.result;
      if (!previous) return;
      const current = this.currentOccurrence;
      let updated;
      if (previous.cloneScopeTargetId) {
        const target = this.utils.vm.runtime.getTargetById(previous.cloneScopeTargetId);
        if (target) updated = this.findBar.getCloneResult(target);
      } else {
        updated = this.findBar
          .getResults({ includeText: previous.cls === "text" })
          .find((result) => result.key === previous.key);
      }

      // A narrower scope can temporarily hide an exact result. Keep its token and
      // filter so changing the scope again can restore the same search.
      this.result = updated ?? { ...previous, count: 0, firstOccurrence: undefined, occurrences: [] };
      this.isDirty = false;
      const spriteIds = new Set(this.result.occurrences.map((block) => block.targetId));
      for (const sprite of this.activeSpriteFilters) {
        if (!spriteIds.has(sprite)) this.activeSpriteFilters.delete(sprite);
      }
      if (!usageFilters[tokenKind[this.result.cls]]) {
        const subTypes = new Set(this.result.occurrences.map((block) => this.getSubTypeKey(block, this.result.cls)));
        for (const subType of this.activeSubTypeFilters) {
          if (!subTypes.has(subType)) this.activeSubTypeFilters.delete(subType);
        }
      }
      this.applyFilters(current);
      this.findBar.showToken();
      if (this.infoPanel.isVisible()) {
        this.infoPanel.remove();
        if (this.result.occurrences.length) this.infoPanel.show(this.count);
      }
    }

    updateFilters() {
      if (this.isDirty) this.refresh();
      else {
        this.applyFilters();
        this.findBar.syncUseFilter();
        if (this.infoPanel.isVisible()) this.infoPanel.updateFilters();
      }
      this.jumpToCurrent();
    }

    createDom() {
      this.el = document.createElement("span");
      this.el.className = "sa-find-carousel";

      this.previous = button(this.el, "sa-find-carousel-control", "", msg("previous-match"), () => this.navigate(-1));
      this.count = button(this.el, "sa-find-carousel-count", "", msg("show-usages"), () => {
        this.handoff.dismiss();
        const wasOpen = this.infoPanel.isVisible();
        if (this.isDirty) this.refresh();
        if (!this.result?.occurrences.length) return;
        if (wasOpen) this.infoPanel.hide();
        else this.infoPanel.show(this.count);
      });
      this.count.id = "sa-find-match-count";
      this.count.setAttribute("aria-expanded", "false");
      this.count.setAttribute("aria-controls", "sa-find-usage-panel");
      this.next = button(this.el, "sa-find-carousel-control", "", msg("next-match"), () => this.navigate(1));
      this.handoff = new SpriteHandoff(this.el, this.utils.vm.runtime, msg, (id) => {
        if (this.isDirty) this.refresh();
        const occurrence = this.handoff.matches.get(id)?.first;
        if (occurrence && !sameOccurrence(occurrence, this.currentOccurrence)) this.jumpTo(occurrence);
      });
    }

    updateControls() {
      const count = formatMatchCount(this.idx, this.blocks.length);
      this.count.textContent = count;
      this.count.disabled = !this.result.occurrences.length;
      this.count.setAttribute(
        "aria-label",
        this.count.disabled ? msg("no-results") : msg("show-usages-count", { count })
      );
      this.previous.disabled = this.next.disabled = this.blocks.length < 2;
    }

    navigate(direction) {
      if (this.isDirty) this.refresh();
      if (this.blocks.length < 2) return;
      this.idx = wrapMatchIndex(this.idx, direction, this.blocks.length);
      this.updateControls();
      this.jumpToCurrent();
    }

    jumpTo(occurrence) {
      const index = this.blocks.findIndex((block) => sameOccurrence(block, occurrence));
      if (index < 0) return;
      this.idx = index;
      this.updateControls();
      this.jumpToCurrent();
    }

    jumpToCurrent() {
      const occurrence = this.currentOccurrence;
      const from = this.utils.getEditingTarget();
      const runtime = this.utils.vm.runtime;
      const to = occurrence && runtime.getTargetById(occurrence.targetId);
      if (!from || !to || from === to) {
        this.handoff.cancelPending();
        if (to) {
          this.handoff.center(to.id, 0);
          this.updateCurrentOutline();
          this.utils.scrollBlockIntoView(occurrence);
        }
        return;
      }

      this.utils.cancelNavigation();
      this.handoff.show(from, to, () => {
        if (
          !sameOccurrence(occurrence, this.currentOccurrence) ||
          this.utils.getEditingTarget() !== from ||
          !runtime.getTargetById(to.id)
        )
          return false;
        this.utils.scrollBlockIntoView(occurrence, false, () => this.reapplyHighlights());
        return true;
      });
    }

    updateCurrentOutline() {
      const occurrence = this.currentOccurrence;
      if (!occurrence || occurrence.targetId !== this.singleOutlineTargetId) return;
      if (occurrence.targetId !== this.utils.getEditingTarget()?.id || this.highlighter.outlines.has(occurrence.id))
        return;

      this.highlighter.clearAll();
      this.highlighter.highlight(addon.tab.traps.getWorkspace()?.getBlockById(occurrence.id));
    }

    reapplyHighlights() {
      this.highlighter.clearAll();
      this.singleOutlineTargetId = null;
      const workspace = addon.tab.traps.getWorkspace();
      if (!workspace) return;
      const targetId = this.utils.getEditingTarget()?.id;
      const localMatches = [];
      for (const occurrence of this.blocks) {
        if (occurrence.targetId !== targetId) continue;
        // Decide before drawing so a crowded sprite never creates a batch of unused SVG paths.
        if (localMatches.length === maxOutlinesPerSprite) {
          this.singleOutlineTargetId = targetId;
          this.updateCurrentOutline();
          return;
        }
        localMatches.push(occurrence);
      }
      for (const occurrence of localMatches) this.highlighter.highlight(workspace.getBlockById(occurrence.id));
    }

    remove() {
      this.stopListeningForChanges();
      this.highlighter.clearAll();
      this.singleOutlineTargetId = null;
      this.infoPanel.remove();
      if (this.result) this.utils.cancelNavigation();
      this.handoff?.clear();
      this.handoff = null;
      this.el?.remove();
      this.el = null;
      this.count = null;
      this.blocks = [];
      this.idx = 0;
      this.result = null;
      this.isDirty = false;
      this.activeSubTypeFilters.clear();
      this.activeSpriteFilters.clear();
    }
  }

  class BlockHighlighter {
    constructor() {
      this.outlines = new Map();
    }

    highlight(block) {
      const svgPath = BlockFlasher.getSvgPath(block);
      if (!svgPath?.parentNode) return;

      const outline = svgPath.cloneNode(true);
      outline.style.fill = "none";
      outline.style.stroke = "rgba(0, 0, 0, 0.6)";
      outline.style.strokeWidth = "3";
      outline.style.pointerEvents = "none";
      outline.setAttribute("data-sa-find-outline", "true");
      svgPath.parentNode.appendChild(outline);
      this.outlines.set(block.id, outline);
    }

    removeOutline(blockId) {
      this.outlines.get(blockId)?.remove();
      this.outlines.delete(blockId);
    }

    clearAll() {
      for (const outline of this.outlines.values()) outline.remove();
      this.outlines.clear();
    }
  }

  const findBar = new FindBar();

  Object.defineProperty(Blockly.Gesture.prototype, "exploreBlocks", {
    get: () => findBar.canExplore,
  });

  function findExplorableBlock(block) {
    for (let candidate = block; candidate; candidate = candidate.getSurroundParent()) {
      if (isSearchableBlock(candidate)) return candidate;
    }
    return null;
  }

  function exploreBlock(block) {
    if (!findBar.canExplore) return false;
    const candidate = findExplorableBlock(block);
    if (!candidate) return false;

    const editingTarget = findBar.utils.getEditingTarget();
    if (!editingTarget) return false;
    const cloneTarget = isCloneBlock(candidate.type) && getCloneTarget(candidate, editingTarget, findBar.targets);
    const result = cloneTarget
      ? findBar.getCloneResult(cloneTarget)
      : getExploreResult(findBar.getResults(), candidate, editingTarget, msg, Blockly.Msg);

    // Palette templates have no canvas occurrence. Prefer a real match on the current sprite.
    const occurrence = candidate.isInFlyout
      ? initialOccurrence(result, editingTarget.id) ?? result.occurrences[0]
      : result.firstOccurrence ?? new BlockInstance(editingTarget.id, candidate.id);
    findBar.commitResult(result, occurrence);
    return true;
  }

  // Keep the wrapper installed so addon load order and dynamic toggles preserve the chain.
  const originalBlockClick = Blockly.Gesture.prototype.doBlockClick;
  Blockly.Gesture.prototype.doBlockClick = function (...args) {
    const event = this.mostRecentEvent;
    if (event && (event.button === 1 || event.shiftKey)) {
      const block = this.startBlock ?? this.startField?.getSourceBlock();
      if (exploreBlock(block)) return;
    }
    return originalBlockClick.apply(this, args);
  };

  // Blockly handles fields separately from block clicks.
  const onFieldMouseDown = (e) => {
    if (!findBar.canExplore || e.button !== 1) return;
    const field = e.target.closest?.("[data-argument-type]");
    const element = field?.closest(".blocklyBlockCanvas .blocklyDraggable[data-id]");
    const block = element && findBar.workspace.getBlockById(element.dataset.id);
    if (exploreBlock(block)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  addon.tab.createBlockContextMenu(
    (items, block) => {
      if (findBar.canExplore && findExplorableBlock(block)) {
        items.push({
          enabled: true,
          text: msg("explore-usages"),
          callback: () => exploreBlock(block),
        });
      }
      return items;
    },
    { blocks: true, flyout: true }
  );

  const listenForFieldClicks = () => document.addEventListener("mousedown", onFieldMouseDown, true);
  addon.self.addEventListener("reenabled", listenForFieldClicks);
  addon.self.addEventListener("disabled", () => {
    document.removeEventListener("mousedown", onFieldMouseDown, true);
    findBar.utils.cancelNavigation();
    if (findBar.findBarOuter) {
      findBar.hideDropDown();
      findBar.clearToken();
    }
  });
  if (!addon.self.disabled) listenForFieldClicks();

  addon.tab.redux.initialize();
  addon.tab.redux.addEventListener("statechanged", (e) => {
    if (e.detail.action.type === "scratch-gui/navigation/ACTIVATE_TAB") {
      findBar.tabChanged();
    }
  });

  while (true) {
    await addon.tab.waitForElement("ul[class*=gui_tab-list_]", {
      markAsSeen: true,
      reduxEvents: ["scratch-gui/mode/SET_PLAYER", "fontsLoaded/SET_FONTS_LOADED", "scratch-gui/locales/SELECT_LOCALE"],
      reduxCondition: (state) => !state.scratchGui.mode.isPlayerOnly,
    });
    findBar.createDom();
  }
}
