import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePixooImage } from "../src/editor/pixooImage.js";

const firmware = process.argv[2] || "Z:/anyka/AnyCloud39AV130_SDK_V1.01/thirdlib/divoom";
const output = fileURLToPath(new URL("../public/firmware/", import.meta.url));
const dir = (...parts) => join(firmware, "resource", ...parts);
const text = (relative) => readFile(join(firmware, relative), "utf8");
const number = (a, b) => a.id - b.id;

async function writeResource(relative, data) {
  const target = join(output, relative);
  await mkdir(join(target, ".."), { recursive: true });
  const current = await readFile(target).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  const incoming = Buffer.from(data);
  if (!current?.equals(incoming)) await writeFile(target, incoming);
}
const writeJson = (relative, value) => writeResource(relative, JSON.stringify(value, null, 2) + "\n");

const header = await text("divoom_light/include/divoom_disp_clock.h");
const renderer = (await text("divoom_light/src/divoom_disp_clock.c"))
  .replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, "");
const loader = await text("middle/src/divoom_clock_manage.c");
const deviceConfig = await text("middle/include/divoom.h");
const clockWriteThreshold = Number(deviceConfig.match(/#define\s+DIVOOM_READ_ONLY_CLOCK_END_ID\s+(\d+)/)?.[1]);
const slotCount = Number(deviceConfig.match(/#define\s+DIVOOM_DEVICE_CLOCK_CUSTOME_MAX_IMAGE\s+(\d+)/)?.[1]);
if (!clockWriteThreshold || !slotCount) throw new Error("Missing PIXOO64 resource constants");

const offsets = [...header.matchAll(/^\s*(DIVOOM_DISP_CLOCK_IMAGE_OFFSET_IMG_\w+)\s*,/gm)]
  .map((match) => match[1]);
const slots = new Map([...loader.matchAll(/\{\s*(DIVOOM_DISP_CLOCK_IMAGE_OFFSET_IMG_\w+)\s*,\s*(DIVOOM_CLOCK_DISP_\w+|0)\s*\}/g)]
  .map(([, offset, name]) => [name, offsets.indexOf(offset)]));
const imageTypes = new Set([10, 11, 13, 14, 18, 34, 45, 50, 55, 63, 64, 65, 98, 105, 106, 110, 111, 150, 151, 152, 172, 173, 174, 175, 191]);
const types = [...header.matchAll(/^\s*(DIVOOM_CLOCK_DISP_\w+)\s*=\s*(\d+),\s*\/\/([^\r\n]*)/gm)]
  .map(([, symbol, value, comment]) => {
    const id = Number(value);
    const slot = slots.get(symbol);
    return {
      id,
      name: symbol.replace(/^DIVOOM_CLOCK_DISP_(?:SUPPORT_)?/, ""),
      label: comment.replace(/[\t　]+/g, " ").split(/\s{2,}/)[0].trim(),
      kind: slot >= 0 || imageTypes.has(id) ? "image" : "text",
      implemented: new RegExp("\\bcase\\s+" + symbol + "\\s*:(?!\\s*break\\s*;)").test(renderer),
      ...(slot >= 0 ? { slot } : {})
    };
  }).sort(number);
if (types.length < 100 || types.find(({ id }) => id === 13)?.slot !== 29) throw new Error("Display table parse failed: " + JSON.stringify({ types: types.length, offsets: offsets.length, net: types.find(({ id }) => id === 13), slots: slots.size }));

const fontsData = await readFile(dir("write", "divoom_config", "font_list.cfg"));
const fontCount = fontsData.readUInt32LE(0);
const records = fontsData.subarray(8, -4);
const sum = records.reduce((total, byte) => total + byte, 0);
if (records.length !== fontCount * 172 || sum !== fontsData.readUInt32LE(fontsData.length - 4)) {
  throw new Error("Invalid PIXOO64 font list size or checksum");
}
const fonts = [];
for (let index = 0; index < fontCount; index++) {
  const offset = index * 172;
  const [id, type, width, height] = Array.from({ length: 4 }, (_, field) => records.readUInt32LE(offset + field * 4));
  const charset = records.subarray(offset + 16, offset + 116).toString("ascii").split("\0")[0];
  const bin = [dir("write", "divoom", "14", id + ".bin"), dir("read", "divoom", "14", id + ".bin")].find(existsSync);
  const asset = bin ? "14/" + id + ".bin" : null;
  let glyphCount;
  if (bin) {
    const bytes = await readFile(bin);
    glyphCount = type === 1 ? decodePixooImage(bytes).frames.length : (bytes.length - 256) / 32;
    await writeResource(asset, bytes);
  }
  fonts.push({ id, type, width, height, charset, asset, glyphCount });
}

const allConfigs = new Map();
for (const part of ["read", "write"]) {
  const path = dir(part, "clock");
  for (const file of await readdir(path).catch((error) => { if (error.code === "ENOENT") return []; throw error; })) {
    if (!/^\d+\.cfg$/.test(file)) continue;
    const bytes = await readFile(join(path, file));
    let decoded;
    try {
      decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      decoded = new TextDecoder("gb18030").decode(bytes);
    }
    const config = JSON.parse(decoded);
    if (typeof config.ClockId === "number" && Array.isArray(config.ItemList)) allConfigs.set(config.ClockId, config);
  }
}

async function copyImage(relative) {
  const bin = [dir("write", "divoom", relative), dir("read", "divoom", relative)].find(existsSync);
  if (!bin) return null;
  const bytes = await readFile(bin);
  decodePixooImage(bytes);
  await writeResource(relative, bytes);
  return relative;
}

const templateIds = [625, 212, 144, 122, 128, 126, 132, 108, 178];
// Saved designs can still reference assets from factory templates previously offered in the editor.
const factoryTemplates = new Map();
for (const [id, config] of allConfigs) {
  const background = await copyImage("8/" + id + ".bin");
  const images = {};
  for (const value of config.ItemList) {
    const type = Number(value.split(",")[4]);
    const slot = types.find((entry) => entry.id === type)?.slot;
    if (slot === undefined || images[slot]) continue;
    const relative = await copyImage("22/" + (id * slotCount + slot) + ".bin");
    if (relative) images[slot] = relative;
  }
  const cfg = "clock/" + id + ".cfg";
  await writeJson(cfg, config);
  factoryTemplates.set(id, { id, config: cfg, background, images });
}

const templates = templateIds.map((id) => {
  const template = factoryTemplates.get(id);
  if (!template?.background) throw new Error("Missing PIXOO64 template configuration or background #" + id);
  return template;
});

await writeJson("catalog.json", {
  clockWriteThreshold,
  slotCount,
  fonts: fonts.sort(number),
  types,
  templates
});
console.log("PIXOO64 firmware catalog: " + types.length + " display types, " + fonts.length + " fonts, " + templates.length + " templates");
