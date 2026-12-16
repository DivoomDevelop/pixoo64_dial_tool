import { getBytes, nativePart } from "./pixooPackage.js";
import { encodePixooImage } from "./pixooImage.js";
import { SCREEN_SIZE, validateWatchface } from "./pixooConfig.js";

const COVER_SIZE = 500;

export async function makeCover(blob, { automatic = false } = {}) {
  if (!blob) throw new Error("APP preview image is unavailable");
  const source = await createImageBitmap(blob);
  try {
    if (source.width !== source.height) {
      throw new Error("APP 预览图应为正方形 / App preview needs a square image");
    }
    const size = automatic ? COVER_SIZE : Math.min(source.width, COVER_SIZE);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d", { alpha: false });
    context.imageSmoothingEnabled = !automatic;
    context.imageSmoothingQuality = "high";
    context.drawImage(source, 0, 0, size, size);
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 1));
    if (!jpeg) throw new Error("APP 预览图编码失败 / Could not encode the app preview");
    return new Uint8Array(await jpeg.arrayBuffer());
  } finally { source.close(); }
}

export function missingElementAssets(design, types) {
  const missing = [];
  for (const [index, item] of design.config.ItemList.entries()) {
    const type = types.get(item.type);
    if (type?.kind !== "image" || type.slot === undefined) continue;
    const asset = design.parts?.[type.slot];
    if (!asset?.blob?.size && !asset?.file) missing.push(index);
  }
  return missing;
}

export async function makeCloudDraft(design, types, cover) {
  validateWatchface(design.config);
  const missing = missingElementAssets(design, types);
  if (missing.length) throw new Error("Missing image assets: " + missing.map(index => "#" + index).join(", "));
  const elements = {};
  const images = new Map();
  for (const [index, item] of design.config.ItemList.entries()) {
    const slot = types.get(item.type)?.slot;
    const asset = design.parts?.[slot];
    if (!asset) continue;
    if (!images.has(slot)) images.set(slot, await getBytes(asset));
    const bytes = images.get(slot);
    elements[index] = asset.file || asset.native ? bytes : nativePart(bytes, item, index);
  }
  const background = design.background ? await getBytes(design.background)
    : design.config.DeviceImageUrl ? null
      : encodePixooImage([{ rgb: new Uint8Array(SCREEN_SIZE * SCREEN_SIZE * 3), delay: 1000 }]);
  const config = {
    ...design.config,
    ItemList: design.config.ItemList.map(({ previewText, ...item }) => item)
  };
  return { name: design.name, config, cover, background, elementAssets: elements };
}

export async function contentDigest(draft, automaticPreviewText) {
  const encoder = new TextEncoder();
  // The rendered time and animated frame can change even when the design has not.
  const cover = automaticPreviewText ? null : draft.cover;
  const stable = JSON.stringify({
    name: draft.name,
    config: { ...draft.config, UpdateTime: 0 },
    assets: Object.entries(draft.elementAssets).map(([index, bytes]) => [index, bytes.length]),
    cover: cover ? cover.length : { automatic: automaticPreviewText, size: COVER_SIZE },
    background: draft.background?.length || 0
  });
  const metadata = encoder.encode(stable);
  const bytes = await new Blob([metadata, cover ?? new Uint8Array(), draft.background ?? new Uint8Array(),
    ...Object.values(draft.elementAssets)]).arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...hash].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
