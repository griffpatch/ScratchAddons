export function button(parent, className, text, name, onClick) {
  const el = parent.appendChild(document.createElement("button"));
  el.className = className;
  el.type = "button";
  el.textContent = text;
  if (name) el.setAttribute("aria-label", name);
  el.addEventListener("click", onClick);
  return el;
}

// Both lists can contain thousands of matches. Keep at most one page of interactive rows in the DOM.
export const pageSize = 100;

export class MatchPages {
  constructor(parent, msg, showPage) {
    this.el = parent.appendChild(document.createElement("div"));
    this.el.className = "sa-find-pages";
    this.previous = button(this.el, "", "‹", msg("previous-page"), () => showPage(this.index - 1));
    this.range = this.el.appendChild(document.createElement("span"));
    this.range.setAttribute("aria-live", "polite");
    this.next = button(this.el, "", "›", msg("next-page"), () => showPage(this.index + 1));
    this.update(0, 0);
  }

  update(total, page) {
    const last = Math.max(0, Math.ceil(total / pageSize) - 1);
    this.index = Math.max(0, Math.min(last, page));
    this.el.hidden = last === 0;
    this.previous.disabled = this.index === 0;
    this.next.disabled = this.index === last;
    const start = this.index * pageSize;
    if (last) this.range.textContent = start + 1 + "–" + Math.min(start + pageSize, total) + " / " + total;
    return start;
  }
}
