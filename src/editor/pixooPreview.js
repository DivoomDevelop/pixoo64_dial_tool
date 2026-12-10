import { fetchFirmware, firmwareImage, localFrames } from "./pixooAssets.js";
import { decodePixooImage } from "./pixooImage.js";
import { readUserMessage, SCREEN_SIZE } from "./pixooConfig.js";

const two = (n) => String(n).padStart(2, "0");
const weekdays = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const elapsedFrame = (frames, elapsed) => {
  const total = frames.reduce((sum, frame) => sum + frame.delay, 0);
  let position = elapsed % total;
  for (const frame of frames) {
    if (position < frame.delay) return frame;
    position -= frame.delay;
  }
  return frames[0];
};

function textValue(item, date, config, english, twelveHour) {
  const apps = config.AppList;
  const hour = two(twelveHour ? date.getHours() % 12 || 12 : date.getHours());
  const minute = two(date.getMinutes());
  const second = two(date.getSeconds());
  const day = two(date.getDate());
  const month = two(date.getMonth() + 1);
  const year = date.getFullYear();
  const week = weekdays[date.getDay()];
  const engMonth = months[date.getMonth()];
  const values = {
    1: second, 2: minute, 3: hour, 4: hour + ":" + minute, 5: hour + ":" + minute + ":" + second,
    6: week.slice(0, 2), 7: year, 8: day, 9: month, 12: "星期" + "日一二三四五六"[date.getDay()],
    15: twelveHour ? (date.getHours() > 12 ? "p" : "a") : "", 19: "42", 20: "初九", 21: "丙午", 22: "辛卯", 23: "冬至", 24: "出行", 25: "动土", 26: "射手座",
    27: engMonth, 28: "冬月", 29: "初九", 30: "马年", 31: week, 32: "23c", 33: "42",
    35: apps[0]?.AppTitle || "DIVOOM", 36: month + "-" + year,
    37: week.slice(0, 3), 39: engMonth + "." + day, 42: "128",
    49: "", 51: "30", 52: "1", 53: day + "-" + engMonth + "-" + year,
    54: english ? "Sunny" : "晴", 56: "", 75: hour, 76: minute, 77: "HK",
    80: weekdays[(date.getDay() + 1) % 7].slice(0, 2), 82: "24c", 83: "16c",
    84: weekdays[(date.getDay() + 2) % 7].slice(0, 2), 86: "25c", 87: "17c",
    88: weekdays[(date.getDay() + 3) % 7].slice(0, 2), 90: "24c", 91: "16c",
    92: weekdays[(date.getDay() + 4) % 7].slice(0, 2), 94: "15c", 95: "24c",
    96: "26c", 97: "17c", 101: "马年冬月初九", 102: "宜出行 忌动土", 103: "冬月初九", 104: "DIVOOM",
    109: "25", 147: "8km", 148: "10km", 149: "55%", 153: year + "/" + month + "/" + day,
    154: "", 155: "", 156: month + "/" + day, 157: "17c-26c", 158: year + "." + engMonth,
    159: day + "." + week.slice(0, 3), 176: "06:42", 177: "18:21",
    178: english ? "Event" : "日历活动", 179: "12:00", 202: "30", 203: "16"
  };
  if (item.type === 49) return readUserMessage(config);
  if (item.type === 56) return "-" + day + "-" + engMonth + "-" + year + "\n-Sunny\n//23c\n" + readUserMessage(config);
  if ([17, 43].includes(item.type)) return "FANS";
  return String(values[item.type] ?? "123");
}

function imageGroup(type, date, count, twelveHour) {
  const hour = date.getHours();
  const displayHour = twelveHour ? hour % 12 || 12 : hour;
  const minute = date.getMinutes();
  const second = date.getSeconds();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const dayNight = hour >= 6 && hour < 18 ? 0 : 1;
  const map = {
    18: [10, dayNight * 5], 55: [10, dayNight * 5], 63: [10, dayNight * 5], 64: [10, dayNight * 5],
    57: [12, hour % 12], 58: [12, Math.floor(minute / 5)],
    59: [10, Math.floor(displayHour / 10)], 60: [10, displayHour % 10], 61: [10, Math.floor(minute / 10)], 62: [10, minute % 10],
    66: [7, date.getDay()], 68: count >= 60 ? [60, second] : [count, Math.min(count - 1, Math.floor(second / count))], 69: [10, Math.floor(month / 10)],
    70: [10, month % 10], 71: [10, Math.floor(day / 10)], 72: [10, day % 10], 73: [2, hour > 12 ? 1 : 0],
    79: [12, month - 1], 81: [10, 0], 85: [10, 1], 89: [10, 0], 93: [10, 0],
    105: [2, dayNight], 124: [10, dayNight * 5], 171: [7, date.getDay()]
  };
  return map[type];
}

function matrixGlyph(bytes, font, char) {
  const offset = 256 + char.codePointAt(0) * 32;
  if (offset + 32 > bytes.length) return null;
  const pixels = new Uint8Array(font.width * font.height);
  for (let x = 0; x < font.width; x++) {
    for (let y = 0; y < font.height; y++) pixels[y * font.width + x] = (bytes[offset + 2 * x + (y >> 3)] >> (y & 7)) & 1;
  }
  return pixels;
}

function imageGlyph(decoded, font, char) {
  const index = font.charset.indexOf(char);
  const rgb = decoded.frames[index]?.rgb;
  if (!rgb) return null;
  const pixels = new Uint8Array(font.width * font.height);
  const width = Math.min(decoded.width, font.width);
  for (let y = 0; y < Math.min(decoded.height, font.height); y++) {
    for (let x = 0; x < width; x++) {
      const cursor = (y * decoded.width + x) * 3;
      if (rgb[cursor] === 255) {
        if (rgb[cursor + 1] === 255 && rgb[cursor + 2] === 255) pixels[y * font.width + x] = 1;
        else if (!rgb[cursor + 1] && !rgb[cursor + 2]) pixels[y * font.width + x] = 2;
      }
    }
  }
  return pixels;
}

function trimmedGlyph(pixels, font) {
  let left = -1;
  let right = -1;
  for (let x = 0; x < font.width; x++) {
    let occupied = false;
    for (let y = 0; y < font.height; y++) {
      if (pixels[y * font.width + x]) { occupied = true; break; }
    }
    if (occupied) {
      if (left < 0) left = x;
      right = x;
    } else if (right >= 0 && x - right >= 2 && font.type === 1) break;
  }
  return { left: Math.max(0, left), width: right - left + (left >= 0 ? 1 : 0), pixels };
}

function drawText(ctx, item, font, asset, value, elapsed) {
  if (!value || !font || !asset) return;
  if (font.type === 1 && [17, 35, 43, 77].includes(item.type)) value = value.toUpperCase();
  const glyphs = Array.from(value, (character) => {
    if (character === "\n") return { newline: true };
    const pixels = font.type === 1 ? imageGlyph(asset, font, character) : matrixGlyph(asset, font, character);
    return pixels ? trimmedGlyph(pixels, font) : { width: character === " " ? Math.floor(font.width / 2) : 0 };
  });
  const gap = Math.max(-font.width + 1, item.sep);
  const row = [];
  let length = 0;
  let lineIndex = 0;
  const scroll = [0, 3, 4, 5].includes(item.align);
  const multiline = item.type === 56 || [2, 6].includes(item.align);
  const lineHeight = font.height + 1;
  const lines = [row];
  for (const glyph of glyphs) {
    if (multiline && (glyph.newline || (length > 0 && length + glyph.width > item.w))) {
      lines.push([]);
      length = 0;
      lineIndex++;
    }
    if (glyph.newline) continue;
    if (!multiline && item.align === 1 && length + glyph.width > item.w) break;
    lines[lineIndex].push({ ...glyph, x: length });
    length += Math.max(0, glyph.width + gap);
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(item.x, item.y, item.w, item.h);
  ctx.clip();
  let activeColor;
  for (const [line, glyphLine] of lines.entries()) {
    const last = glyphLine.at(-1);
    if (!last) continue;
    const lineWidth = last.x + last.width;
    const free = item.w - lineWidth;
    const shift = scroll && free < 0 ? -(Math.floor(elapsed / 100) % (lineWidth + item.w))
      : item.align === 3 ? Math.max(0, Math.trunc(free / 2)) : item.align === 5 ? Math.max(0, free) : 0;
    for (const glyph of glyphLine) {
      if (!glyph.pixels) continue;
      for (let y = 0; y < font.height; y++) {
        for (let x = 0; x < glyph.width; x++) {
          const pixel = glyph.pixels[y * font.width + glyph.left + x];
          if (!pixel) continue;
          const color = pixel === 1 ? item.front : item.back;
          if (color !== activeColor) ctx.fillStyle = activeColor = color;
          ctx.fillRect(item.x + shift + glyph.x + x, item.y + line * lineHeight + y, 1, 1);
        }
      }
    }
  }
  ctx.restore();
}

function drawPart(ctx, item, part, date, elapsed, twelveHour) {
  let frames = part.frames;
  const group = imageGroup(item.type, date, frames.length, twelveHour);
  if (group && frames.length >= group[0]) {
    const section = Math.floor(frames.length / group[0]);
    frames = frames.slice(section * group[1], section * (group[1] + 1));
  }
  const frame = elapsedFrame(frames, elapsed);
  if (!frame) return;
  const image = frame.bitmap;
  if (!part.native || image.width < item.w || image.height < item.h) {
    ctx.drawImage(image, item.x, item.y, item.w, item.h);
  } else {
    ctx.drawImage(image, 0, 0, item.w, item.h, item.x, item.y, item.w, item.h);
  }
}

export function previewScene(canvas, design, prepared, date, elapsed, selection = -1, english = false, twelveHour = false) {
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, SCREEN_SIZE, SCREEN_SIZE);
  if (!design || !prepared) return;
  const bg = prepared.background?.length ? elapsedFrame(prepared.background, elapsed) : null;
  if (bg) ctx.drawImage(bg.bitmap, 0, 0, SCREEN_SIZE, SCREEN_SIZE);
  const items = design.config.ItemList;
  items.forEach((item, index) => {
    if (item.w <= 0 || item.h <= 0) return;
    if (prepared.parts[index]) drawPart(ctx, item, prepared.parts[index], date, elapsed, twelveHour);
    else if (prepared.types.get(item.type)?.kind !== "image") {
      const loaded = prepared.fonts.get(item.font);
      if (loaded) drawText(ctx, item, loaded.font, loaded.data, item.previewText || textValue(item, date, design.config, english, twelveHour), elapsed);
    }
  });
  const current = items[selection];
  if (current) {
    ctx.strokeStyle = "#ff693c";
    ctx.lineWidth = 1;
    ctx.strokeRect(current.x + 0.5, current.y + 0.5, Math.max(0, current.w - 1), Math.max(0, current.h - 1));
  }
}

export function createPreviewLoader(catalog) {
  const fonts = new Map(catalog.fonts.map((font) => [font.id, font]));
  const types = new Map(catalog.types.map((type) => [type.id, type]));
  const fontCache = new Map();
  const imageCache = new Map();
  const localCache = new WeakMap();
  function fileFrames(file, transparent) {
    const key = file + ":" + transparent;
    if (!imageCache.has(key)) {
      if (imageCache.size >= 24) imageCache.delete(imageCache.keys().next().value);
      imageCache.set(key, firmwareImage(file, transparent));
    }
    return imageCache.get(key);
  }

  return async (design) => {
    const errors = [];
    const safely = async (label, promise) => {
      try { return await promise; }
      catch { errors.push(label); return null; }
    };
    function assetFrames(asset, transparent) {
      if (!asset) return Promise.resolve(null);
      if (asset.file) return safely(asset.file, fileFrames(asset.file, transparent));
      if (!localCache.has(asset.blob)) localCache.set(asset.blob, new Map());
      const modes = localCache.get(asset.blob);
      if (!modes.has(transparent)) modes.set(transparent, localFrames(asset.blob, transparent));
      return safely(asset.name, modes.get(transparent));
    }

    async function prepareFont(id) {
      const font = fonts.get(id);
      if (!font?.asset) {
        errors.push("Font #" + id);
        return null;
      }
      if (!fontCache.has(id)) {
        const promise = fetchFirmware(font.asset).then(async (res) => {
          const bytes = new Uint8Array(await res.arrayBuffer());
          return { font, data: font.type === 0 ? bytes : decodePixooImage(bytes) };
        });
        fontCache.set(id, promise);
      }
      return safely(font.asset, fontCache.get(id));
    }

    const fontIds = [...new Set(design.config.ItemList
      .filter((item) => types.get(item.type)?.kind !== "image").map((item) => item.font))];
    const background = assetFrames(design.background, false);
    const parts = Promise.all(design.config.ItemList.map(async (item) => {
      const slot = types.get(item.type)?.slot;
      const asset = design.parts?.[slot];
      if (!asset) return null;
      const frames = await assetFrames(asset, true);
      return frames ? { frames, native: Boolean(asset.file || asset.native) } : null;
    }));
    const loadedFonts = await Promise.all(fontIds.map(prepareFont));
    return {
      background: await background, parts: await parts, errors, types,
      fonts: new Map(fontIds.map((id, i) => [id, loadedFonts[i]]).filter(([, font]) => font))
    };
  };
}
