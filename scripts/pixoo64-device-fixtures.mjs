import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { unzipSync } from "fflate";
import { makeItem, newConfig, setExternalRequest, setUserMessage } from "../src/editor/pixooConfig.js";
import { encodePixooImage } from "../src/editor/pixooImage.js";
import { imageFrameRule, imageMinimumSize } from "../src/editor/pixooImageRules.js";
import { makeArchive, openDesignFiles } from "../src/editor/pixooPackage.js";

const catalog = JSON.parse(await readFile(new URL("../public/firmware/catalog.json", import.meta.url), "utf8"));
const [output, base, dataUrl] = process.argv.slice(2);
const firstId = Number(base);
if (!output || !dataUrl || !Number.isInteger(firstId) || firstId <= catalog.clockWriteThreshold || firstId > 9900) {
  throw new Error("Usage: node scripts/pixoo64-device-fixtures.mjs <new-output-directory> <first-unused-id 1104–9900> <test-data-url>");
}
const folder = resolve(output);
await mkdir(folder);

function pixels(frames, seed, background = false) {
  return encodePixooImage(Array.from({ length: frames }, (_, frame) => {
    const rgb = new Uint8Array(64 * 64 * 3);
    for (let y = 0; y < (background ? 64 : 14); y++) {
      for (let x = 0; x < (background ? 64 : 30); x++) {
        const offset = (y * 64 + x) * 3;
        if (background) {
          if (y % 16 === 15 || x % 32 === 31) rgb.set([14, 14, seed % 64 + 10], offset);
        } else if (x === 0 || y === 0 || x === 29 || y === 13 || (x + y + frame) % 9 === 0) {
          rgb.set([seed % 96 + 96, frame * 23 % 190 + 50, 180], offset);
        }
      }
    }
    return { rgb, delay: 500 };
  }));
}

async function writeFixture(file, design) {
  const zip = await makeArchive(design, catalog);
  const imported = await openDesignFiles([new File([zip], file)], catalog);
  assert.deepEqual(imported.config.ItemList.map(({ type }) => type), design.config.ItemList.map(({ type }) => type));
  assert.deepEqual(Object.keys(imported.parts).sort(), Object.keys(design.parts || {}).sort());
  await writeFile(resolve(folder, file), zip, { flag: "wx" });
  return Object.keys(unzipSync(zip)).filter(name => name !== "design.json");
}

const definitions = catalog.types.filter(({ implemented, id }) => implemented && (id < 118 || id > 123));
const runs = [];
for (let start = 0; start < definitions.length; start += 8) {
  const entries = definitions.slice(start, start + 8);
  const id = firstId + runs.length;
  const config = newConfig(id);
  setUserMessage(config, "QA PIXOO64");
  const lanPush = entries.some(({ id: type }) => type === 16);
  if (lanPush) setExternalRequest(config, "localrequest", 10);
  config.ItemList = entries.map(({ id: type }, index) => makeItem({
    type, x: (index % 2) * 32, y: Math.floor(index / 2) * 16,
    w: Math.max(30, imageMinimumSize(type)?.width ?? 0),
    h: Math.max(14, imageMinimumSize(type)?.height ?? 0), font: 2,
    itemId: "type-" + type, info: entries[index].label
  }));
  const parts = {};
  for (const { id: type, slot } of entries) {
    if (slot !== undefined) parts[slot] = {
      native: true, blob: new Blob([pixels(imageFrameRule(type)?.multiple ?? 1, type)])
    };
  }
  const file = id + ".zip";
  const assets = await writeFixture(file, {
    config, name: "PIXOO64 QA " + id, parts, background: { blob: new Blob([pixels(1, id, true)]) }
  });
  runs.push({ id, file, types: entries.map(({ id: type }) => type), assets, lanPush });
}

const legacyId = firstId + runs.length;
const legacy = newConfig(legacyId);
const legacySettings = new URLSearchParams();
legacy.ItemList = Array.from({ length: 6 }, (_, index) => {
  const slot = index + 1;
  const x = (index % 2) * 32;
  const y = Math.floor(index / 2) * 16;
  for (const [key, value] of Object.entries({
    DivoomRequestSwitch: 1, DivoomRequestXpos: x, DivoomRequestYpos: y, DivoomRequestWidth: 30,
    DivoomRequestColor: "#ffffff", CustomDialFontListUrl: 2, DivoomRequestUrl: dataUrl + "/" + slot,
    DivoomRequestTime: 10
  })) legacySettings.set(key + slot, value);
  return makeItem({ type: 117 + slot, x, y, w: 30, h: 16, font: 2 });
});
legacy.AppList = [{ AppID: 1, DivoomAppType: 18, UpdateTime: 10, Config: [...legacySettings].map(pair => pair.join("=")).join("&") }];
const legacyFile = legacyId + ".zip";
runs.push({ id: legacyId, file: legacyFile, types: legacy.ItemList.map(({ type }) => type),
  assets: await writeFixture(legacyFile, { config: legacy, name: "PIXOO64 QA legacy requests" }) });

const updateId = firstId;
const original = newConfig(updateId);
original.ItemList = [makeItem({ type: 4, x: 0, y: 12, w: 64, h: 16, font: 2, front: "#00ff88" })];
const update = { id: updateId, file: "update.zip", types: [4] };
update.assets = await writeFixture(update.file, {
  config: original, name: "PIXOO64 QA update", background: { blob: new Blob([pixels(1, 21, true)]) }
});
await writeFile(resolve(folder, "manifest.json"), JSON.stringify({ runs, update }, null, 2) + "\n", { flag: "wx" });
console.log(`Generated ${runs.length} new watchfaces and an update covering ${definitions.length + 6} selectable elements.`);
