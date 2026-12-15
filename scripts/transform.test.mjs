import assert from "node:assert/strict";
import { test } from "node:test";
import { transformItem } from "../src/editor/pixooTransform.js";

const start = Object.freeze({ x: 10, y: 12, w: 20, h: 16 });

test("moving snaps to device pixels and preserves dimensions", () => {
  assert.deepEqual(transformItem(start, undefined, -12.8, 3.4), { ...start, x: -3, y: 15 });
  assert.deepEqual(transformItem(start, undefined, 100, -100), { ...start, x: 63, y: -15 });
});

test("moving or shrinking a clipped element keeps at least one pixel in view", () => {
  const clipped = transformItem(start, undefined, -100, -100);
  assert.deepEqual(clipped, { ...start, x: -19, y: -15 });
  assert.deepEqual(transformItem(clipped, "se", -8, -8), clipped);
});

test("each resize handle moves only its own edges", () => {
  for (const [handle, x, y, w, h] of [
    ["n", 10, 9, 20, 19], ["s", 10, 12, 20, 13],
    ["w", 12, 12, 18, 16], ["e", 10, 12, 22, 16],
    ["nw", 12, 9, 18, 19], ["ne", 10, 9, 22, 19],
    ["sw", 12, 12, 18, 13], ["se", 10, 12, 22, 13]
  ]) {
    assert.deepEqual(transformItem(start, handle, 1.8, -3.2), { x, y, w, h }, handle);
  }
});

test("resizing respects the screen limits and cannot flip or collapse an element", () => {
  assert.deepEqual(transformItem(start, "nw", 100, 100), { x: 29, y: 27, w: 1, h: 1 });
  assert.deepEqual(transformItem(start, "nw", -100, -100), { x: -34, y: -36, w: 64, h: 64 });
  assert.deepEqual(transformItem(start, "se", 100, 100), { ...start, w: 64, h: 64 });
  const clipped = { ...start, x: 52, y: 49 };
  assert.deepEqual(transformItem(clipped, "nw", 100, 100), { x: 63, y: 63, w: 9, h: 2 });
});

test("spectrum elements keep their firmware minimum size and opposite corner", () => {
  const item = { x: 2, y: 4, w: 48, h: 24 };
  for (const type of [34, 50]) {
    assert.deepEqual(transformItem({ ...item, type }, "nw", 40, 20), { x: 19, y: 12, w: 31, h: 16 });
  }
  assert.deepEqual(transformItem({ ...item, type: 106 }, "se", -40, -20), { ...item, w: 14, h: 9 });
});
