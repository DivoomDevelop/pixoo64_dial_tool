import { SCREEN_SIZE } from "./pixooConfig.js";
import { imageMinimumSize } from "./pixooImageRules.js";

const limit = SCREEN_SIZE - 1;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Always measure from pointer-down so snapping and reversing direction don't accumulate errors.
export function transformItem({ x, y, w, h, type }, handle, dx, dy) {
  dx = Math.round(dx);
  dy = Math.round(dy);
  if (!handle) {
    // Keep at least one pixel on screen so the element can be dragged back.
    return {
      x: clamp(x + dx, Math.max(-limit, 1 - w), limit),
      y: clamp(y + dy, Math.max(-limit, 1 - h), limit),
      w, h
    };
  }

  const { width, height } = imageMinimumSize(type) || { width: 1, height: 1 };
  if (handle.includes("w")) {
    const right = x + w;
    x = clamp(x + dx, Math.max(-limit, right - SCREEN_SIZE), Math.min(limit, right - width));
    w = right - x;
  } else if (handle.includes("e")) {
    w = clamp(w + dx, Math.max(width, 1 - x), SCREEN_SIZE);
  }
  if (handle.includes("n")) {
    const bottom = y + h;
    y = clamp(y + dy, Math.max(-limit, bottom - SCREEN_SIZE), Math.min(limit, bottom - height));
    h = bottom - y;
  } else if (handle.includes("s")) {
    h = clamp(h + dy, Math.max(height, 1 - y), SCREEN_SIZE);
  }
  return { x, y, w, h };
}
