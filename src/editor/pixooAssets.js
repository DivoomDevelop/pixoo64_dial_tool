import { decodePixooImage, encodePixooImage } from "./pixooImage.js";

export const firmwareUrl = (file) => new URL("./firmware/" + file, document.baseURI).href;
const maxImageBytes = 20 * 1024 * 1024;
const maxFrames = 255;

export async function fetchFirmware(file) {
  const response = await fetch(firmwareUrl(file));
  if (!response.ok) throw new Error("Unable to read firmware resource: " + file);
  return response;
}

export function frameBitmap(rgb, width, height, transparent = false) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(width, height);
  for (let src = 0, dst = 0; src < rgb.length; src += 3, dst += 4) {
    image.data[dst] = rgb[src];
    image.data[dst + 1] = rgb[src + 1];
    image.data[dst + 2] = rgb[src + 2];
    image.data[dst + 3] = transparent && !(rgb[src] || rgb[src + 1] || rgb[src + 2]) ? 0 : 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

export function bitmapFrames(decoded, transparent = false) {
  return decoded.frames.map(({ rgb, delay }) => ({
    bitmap: frameBitmap(rgb, decoded.width, decoded.height, transparent),
    delay
  }));
}

export async function firmwareImage(file, transparent = false) {
  const response = await fetchFirmware(file);
  return bitmapFrames(decodePixooImage(new Uint8Array(await response.arrayBuffer())), transparent);
}

function rgbFrame(image, width, height, delay) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i];
    rgb[j + 1] = rgba[i + 1];
    rgb[j + 2] = rgba[i + 2];
  }
  return { rgb, delay };
}

export async function loadLocalAsset(blob) {
  if (!blob.size || blob.size > maxImageBytes) throw new Error("图片须小于 20 MiB / Image must be under 20 MiB");
  if (/\.bin$/i.test(blob.name || "")) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    decodePixooImage(bytes);
    return new Blob([bytes], { type: "application/octet-stream" });
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const gif = bytes[0] === 71 && bytes[1] === 73 && bytes[2] === 70;
  const png = bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71;
  const webp = bytes[0] === 82 && bytes[8] === 87 && bytes[9] === 69 && bytes[10] === 66 && bytes[11] === 80;
  const type = gif ? "image/gif" : png ? "image/png" : webp ? "image/webp" : "";
  if (type && typeof ImageDecoder !== "undefined" && await ImageDecoder.isTypeSupported(type)) {
    const decoder = new ImageDecoder({ data: bytes, type });
    try {
      await decoder.tracks.ready;
      const count = decoder.tracks.selectedTrack.frameCount;
      if (count > maxFrames) throw new Error("PIXOO64 最多支持 255 帧 / PIXOO64 supports up to 255 frames");
      const frames = [];
      for (let i = 0; i < count; i++) {
        const { image } = await decoder.decode({ frameIndex: i });
        try { frames.push(rgbFrame(image, 64, 64, (image.duration || 100000) / 1000)); }
        finally { image.close(); }
      }
      return new Blob([encodePixooImage(frames)], { type: "application/octet-stream" });
    } finally { decoder.close(); }
  }
  if (gif) throw new Error("请使用桌面版导入 GIF / Open GIFs in the desktop app");
  const bitmap = await createImageBitmap(blob);
  try {
    return new Blob([encodePixooImage([rgbFrame(bitmap, 64, 64, 100)])], { type: "application/octet-stream" });
  } finally { bitmap.close(); }
}

export async function localFrames(blob, transparent = false) {
  return bitmapFrames(decodePixooImage(new Uint8Array(await blob.arrayBuffer())), transparent);
}
