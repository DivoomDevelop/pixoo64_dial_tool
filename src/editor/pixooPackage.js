import { strToU8, unzipSync, zipSync } from "fflate";
import { fetchFirmware } from "./pixooAssets.js";
import { readConfig, readJsonBytes, writeConfig } from "./pixooConfig.js";
import { decodePixooImage, encodePixooImage } from "./pixooImage.js";
import { PixooItemError } from "./pixooItemError.js";

const maxArchive = 64 * 1024 * 1024;
const cfgPath = (id) => "clock/" + id + ".cfg";
const backgroundPath = (id) => "divoom/8/" + id + ".bin";
const partPath = (id, slot, count) => "divoom/22/" + (id * count + Number(slot)) + ".bin";
const leaf = (path) => path.split("/").at(-1);

export const jsonBytes = (data) => strToU8(JSON.stringify(data, null, 2) + "\n");

export async function getBytes(asset) {
  if (asset.blob) return new Uint8Array(await asset.blob.arrayBuffer());
  const response = await fetchFirmware(asset.file);
  return new Uint8Array(await response.arrayBuffer());
}

export function nativePart(bytes, item, index) {
  if (!item || item.w < 1 || item.h < 1 || item.w > 64 || item.h > 64) {
    const message = "Image element width and height must be 1–64";
    if (item && index != null) throw new PixooItemError(index, item, `${item.w}×${item.h} px · ${message}`);
    throw new Error(message);
  }
  const { width, height, frames } = decodePixooImage(bytes);
  const converted = frames.map(({ rgb, delay }) => {
    const target = new Uint8Array(64 * 64 * 3);
    for (let y = 0; y < item.h; y++) {
      const row = Math.floor(y * height / item.h) * width;
      for (let x = 0; x < item.w; x++) {
        const source = (row + Math.floor(x * width / item.w)) * 3;
        target.set(rgb.subarray(source, source + 3), (y * 64 + x) * 3);
      }
    }
    return { rgb: target, delay };
  });
  return encodePixooImage(converted);
}

export async function makeArchive(design, catalog) {
  const config = writeConfig(design.config);
  const id = config.ClockId;
  const typeSlots = new Map(catalog.types.map((type) => [type.id, type.slot]));
  const parts = Object.entries(design.parts || {}).filter(([slot]) =>
    design.config.ItemList.some((item) => typeSlots.get(item.type) === Number(slot)));
  if ((design.background || parts.length) && id <= catalog.clockWriteThreshold) {
    throw new Error("ClockId must be greater than " + catalog.clockWriteThreshold + " for writable PIXOO64 image paths");
  }
  const entries = { [cfgPath(id)]: jsonBytes(config) };
  const manifest = { product: "PIXOO64", version: 1, name: design.name, config: cfgPath(id), preview: "" };
  if (design.background) entries[backgroundPath(id)] = await getBytes(design.background);
  for (const [slot, asset] of parts) {
    const matchingItems = design.config.ItemList.filter((item) => typeSlots.get(item.type) === Number(slot));
    const [item] = matchingItems;
    const index = design.config.ItemList.indexOf(item);
    const mismatch = matchingItems.find((other) => other.w !== item.w || other.h !== item.h);
    if (!asset.file && !asset.native && mismatch) {
      throw new PixooItemError(design.config.ItemList.indexOf(mismatch), mismatch,
        `${mismatch.w}×${mismatch.h} → ${item.w}×${item.h} px · Elements sharing image slot ${slot} must use the same size (#${index})`);
    }
    const bytes = await getBytes(asset);
    entries[partPath(id, slot, catalog.slotCount)] = asset.file || asset.native ? bytes : nativePart(bytes, item, index);
  }
  if (design.appPreview) {
    manifest.preview = "app-preview/" + (/^image\/(?:png|jpeg|webp|gif)$/.test(design.appPreview.blob.type)
      ? "preview." + design.appPreview.blob.type.split("/")[1].replace("jpeg", "jpg") : "preview.png");
    entries[manifest.preview] = await getBytes(design.appPreview);
  }
  const metadata = design.config.ItemList.map(({ itemId, info, previewText }) => editorMetadata({ itemId, info, previewText }));
  if (metadata.some(item => Object.keys(item).length)) manifest.elementMetadata = metadata;
  entries["design.json"] = jsonBytes(manifest);
  return zipSync(entries, { level: 4 });
}

function editorMetadata(item) {
  const result = {};
  if (!item || typeof item !== "object") return result;
  for (const [key, limit] of [["itemId", 64], ["info", 128], ["previewText", 500]]) {
    if (typeof item[key] === "string" && item[key]) result[key] = item[key].slice(0, limit);
  }
  return result;
}

function importedBin(bytes, name, native = true) {
  if (!bytes) return null;
  decodePixooImage(bytes);
  return { name, native, blob: new Blob([bytes], { type: "application/octet-stream" }) };
}

function imageMime(name) {
  const ext = name.split(".").at(-1).toLowerCase();
  return { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" }[ext];
}

function assetsFor(config, entries, catalog) {
  const id = config.ClockId;
  const backgroundName = leaf(backgroundPath(id));
  const relative = config.DeviceImageUrl;
  const background = importedBin(
    entries[backgroundPath(id)] || entries[backgroundName] || (/^[^/\\]+\.bin$/i.test(relative) ? entries[relative] : null),
    backgroundName
  );
  const parts = {};
  const types = new Map(catalog.types.map((type) => [type.id, type]));
  for (const item of config.ItemList) {
    const slot = types.get(item.type)?.slot;
    if (slot === undefined || parts[slot]) continue;
    const path = partPath(id, slot, catalog.slotCount);
    const bytes = entries[path] || entries[leaf(path)] || (/^[^/\\]+\.bin$/i.test(item.address) ? entries[item.address] : null);
    if (bytes) parts[slot] = importedBin(bytes, leaf(path));
  }
  return { background, parts };
}

export async function openDesignFiles(files, catalog) {
  if (!files.length || files.reduce((total, file) => total + file.size, 0) > maxArchive) {
    throw new Error("Choose a PIXOO64 package or files up to 64 MiB");
  }
  const archives = files.filter((file) => /\.zip$/i.test(file.name));
  let entries;
  let manifest;
  if (archives.length) {
    if (files.length !== 1) throw new Error("Import one ZIP at a time");
    let extracted = 0;
    entries = unzipSync(new Uint8Array(await files[0].arrayBuffer()), {
      filter({ name, originalSize }) {
        if (!/^(?:design\.json|clock\/\d+\.cfg|divoom\/(?:8|22)\/\d+\.bin|app-preview\/preview\.(?:png|jpe?g|gif|webp))$/i.test(name)) return false;
        extracted += originalSize;
        if (extracted > maxArchive) throw new Error("PIXOO64 ZIP expands past 64 MiB");
        return true;
      }
    });
    manifest = entries["design.json"] ? readJsonBytes(entries["design.json"]) : null;
    if (manifest && (manifest.product !== "PIXOO64" || manifest.version !== 1)) throw new Error("Unsupported PIXOO64 design package");
  } else {
    entries = Object.fromEntries(await Promise.all(files.map(async (file) => [file.name, new Uint8Array(await file.arrayBuffer())])));
  }
  const configs = Object.keys(entries).filter((name) => /\.(?:cfg|json)$/i.test(name) && name !== "design.json");
  if (configs.length !== 1) throw new Error("Choose exactly one ClockId.cfg or configuration JSON");
  const configName = configs[0];
  if (manifest && manifest.config !== configName) throw new Error("PIXOO64 ZIP configuration does not match design.json");
  const config = readConfig(readJsonBytes(entries[configName]));
  if (Array.isArray(manifest?.elementMetadata)) {
    config.ItemList.forEach((item, index) => Object.assign(item, editorMetadata(manifest.elementMetadata[index])));
  }
  const assets = assetsFor(config, entries, catalog);
  const previewName = manifest?.preview || Object.keys(entries).find((name) => /^app[-_]preview\./i.test(name));
  const previewBytes = previewName && entries[previewName];
  const mime = previewName && imageMime(previewName);
  const appPreview = previewBytes && mime ? { name: previewName, blob: new Blob([previewBytes], { type: mime }) } : null;
  return { name: manifest?.name || leaf(configName).replace(/\.[^.]+$/, ""), config, appPreview, ...assets };
}
