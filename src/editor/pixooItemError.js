// Keep the row from the validated snapshot, even if the user later selects another item.
export class PixooItemError extends Error {
  constructor(index, item, detail) {
    super(`#${index} · ${item.info || item.type} · ${detail}`);
    this.index = index;
    this.type = item.type;
    this.info = item.info;
    this.detail = detail;
  }

  format(displayName) {
    return `#${this.index} · ${this.info || displayName(this.type)} · ${this.detail}`;
  }
}
