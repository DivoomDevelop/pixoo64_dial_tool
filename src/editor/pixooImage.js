const PIXELS_PER_TILE = 16 * 16;
const RGB_TILE_BYTES = PIXELS_PER_TILE * 3;

/** Bounded LZO1X decoder for the tiled RGB streams used by Anyka. */
function decodeLzo(source, size) {
  const output = new Uint8Array(size);
  let inputOffset = 0;
  let outputOffset = 0;
  const fail = () => { throw new Error("Invalid PIXOO64 LZO frame"); };
  const byte = () => {
    if (inputOffset >= source.length) fail();
    return source[inputOffset++];
  };
  const literals = (count) => {
    if (inputOffset + count > source.length || outputOffset + count > size) fail();
    output.set(source.subarray(inputOffset, inputOffset + count), outputOffset);
    inputOffset += count;
    outputOffset += count;
  };
  const match = (distance, count) => {
    if (distance <= 0 || distance > outputOffset || outputOffset + count > size) fail();
    for (let i = 0; i < count; i++) {
      output[outputOffset] = output[outputOffset - distance];
      outputOffset++;
    }
  };
  const extended = (value, mask) => {
    if (value) return value;
    let length = mask;
    let next;
    while ((next = byte()) === 0) length += 255;
    return length + next;
  };

  let state = 0;
  let command = byte();
  if (command > 17) {
    const count = command - 17;
    literals(count);
    state = Math.min(count, 4);
    command = byte();
  }
  while (true) {
    let count;
    let distance;
    let trailing;
    if (command >= 64) {
      count = (command >> 5) + 1;
      distance = 1 + ((command >> 2) & 7) + (byte() << 3);
      trailing = command & 3;
    } else if (command >= 32) {
      count = extended(command & 31, 31) + 2;
      const offset = byte() | (byte() << 8);
      distance = 1 + (offset >> 2);
      trailing = offset & 3;
    } else if (command >= 16) {
      count = extended(command & 7, 7) + 2;
      const offset = byte() | (byte() << 8);
      const highDistance = ((command & 8) << 11) + (offset >> 2);
      if (highDistance === 0) {
        if (count !== 3 || inputOffset !== source.length || outputOffset !== size) fail();
        return output;
      }
      distance = 16384 + highDistance;
      trailing = offset & 3;
    } else if (state === 0) {
      literals(extended(command, 15) + 3);
      state = 4;
      command = byte();
      continue;
    } else {
      count = state === 4 ? 3 : 2;
      distance = (state === 4 ? 2049 : 1) + (command >> 2) + (byte() << 2);
      trailing = command & 3;
    }
    match(distance, count);
    literals(trailing);
    state = trailing;
    command = byte();
  }
}

function tileTransform(bytes, width, encode = false) {
  if (width <= 16) return bytes;
  const rgb = new Uint8Array(bytes.length);
  const perRow = width / 16;
  for (let tile = 0; tile < perRow ** 2; tile++) {
    for (let row = 0; row < 16; row++) {
      const tileOffset = tile * RGB_TILE_BYTES + row * 48;
      const rowOffset = ((Math.floor(tile / perRow) * 16 + row) * width + (tile % perRow) * 16) * 3;
      const start = encode ? rowOffset : tileOffset;
      const end = encode ? tileOffset : rowOffset;
      rgb.set(bytes.subarray(start, start + 48), end);
    }
  }
  return rgb;
}

function decodePaletteFrame(bytes, width, previousPalette) {
  if (bytes.length < 8 || bytes[0] !== 0xaa) throw new Error("Invalid PIXOO64 image frame");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = bytes[5] & 127;
  const raw = [2, 11, 14].includes(type);
  const small = type === 0 || type === 1;
  const appended = [1, 4, 13, 16].includes(type);
  const points = width ** 2;
  const offset = small ? 7 : 8;
  const delay = view.getUint16(3, true);
  if (raw && bytes.length >= offset + points * 3) {
    return { rgb: bytes.slice(offset, offset + points * 3), palette: null, delay };
  }
  if (![0, 1, 3, 4, 12, 13, 15, 16].includes(type) || (appended && !previousPalette)) {
    throw new Error("Unsupported PIXOO64 image frame");
  }
  const count = small ? bytes[6] || (appended ? 0 : 256) : view.getUint16(6, true);
  const dataOffset = offset + count * 3;
  const colors = bytes.subarray(offset, dataOffset);
  let palette = colors;
  if (appended) {
    palette = new Uint8Array(previousPalette.length + colors.length);
    palette.set(previousPalette);
    palette.set(colors, previousPalette.length);
  }
  const colorCount = palette.length / 3;
  const bits = Math.ceil(Math.log2(colorCount));
  if (!colorCount || bits > 12 || dataOffset + Math.ceil(points * bits / 8) > bytes.length) {
    throw new Error("Invalid PIXOO64 palette");
  }
  const rgb = new Uint8Array(points * 3);
  const mask = (1 << bits) - 1;
  for (let i = 0; i < points; i++) {
    const bit = i * bits;
    const cursor = dataOffset + (bit >> 3);
    const packed = bytes[cursor] | (bytes[cursor + 1] << 8) | (bytes[cursor + 2] << 16);
    const index = (packed >> (bit & 7)) & mask;
    if (index >= colorCount) throw new Error("PIXOO64 palette index out of range");
    rgb.set(palette.subarray(index * 3, index * 3 + 3), i * 3);
  }
  return { rgb, palette, delay };
}

/** Decode cached SDK resources, which have already been decrypted by the device. */
export function decodePixooImage(bytes, frameLimit = Infinity) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) throw new Error("Bad PIXOO64 BIN");
  const type = bytes[0];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const single = [1, 3, 8, 17].includes(type);
  const raw = [1, 2, 3, 4, 8, 9].includes(type);
  const width = raw ? (type < 3 ? 11 : 16) : (single ? bytes[1] : bytes[4]) * 16;
  if ((!raw && ![17, 18, 26].includes(type)) || ![11, 16, 32, 48, 64].includes(width)) {
    throw new Error("Unsupported PIXOO64 BIN");
  }
  let offset = raw ? (single ? 1 : 4) : (single ? 3 : 6);
  const size = width * width * 3;
  const count = single ? 1 : bytes[1] || (raw ? Math.floor((bytes.length - offset) / size) : 1);
  const interval = single ? 1000 : view.getUint16(2) || 500;
  const frames = [];
  let palette = null;
  for (let i = 0; i < Math.min(count, frameLimit); i++) {
    if (offset >= bytes.length || (!raw && offset + 4 > bytes.length)) throw new Error("Truncated PIXOO64 BIN");
    const length = raw ? size : view.getUint32(offset);
    if (!raw) offset += 4;
    if (!length || offset + length > bytes.length) throw new Error("Truncated PIXOO64 frame");
    const encoded = bytes.subarray(offset, offset + length);
    offset += length;
    let rgb;
    if (raw) rgb = encoded;
    else if (type !== 26) rgb = decodeLzo(encoded, size);
    else {
      const frame = decodePaletteFrame(encoded, width, palette);
      palette = frame.palette;
      rgb = frame.rgb;
    }
    frames.push({ rgb: tileTransform(rgb, width), delay: interval });
  }
  if (!frames.length) throw new Error("Empty PIXOO64 BIN");
  return { width, height: width, frames };
}

/** Encode a LZO1X literal run. A 64×64 frame fits under Anyka's packet limit. */
function encodeLzoLiterals(rgb) {
  let remaining = rgb.length - 18;
  const header = [0];
  while (remaining > 255) {
    header.push(0);
    remaining -= 255;
  }
  header.push(remaining);
  const bytes = new Uint8Array(header.length + rgb.length + 3);
  bytes.set(header);
  bytes.set(rgb, header.length);
  bytes.set([17, 0, 0], header.length + rgb.length);
  return bytes;
}

/** Serialize a 64×64 resource as the firmware's network-layout MiniLZO GIF (type 18). */
export function encodePixooImage(frames) {
  if (!frames.length || frames.length > 255) throw new RangeError("PIXOO64 BIN requires 1–255 frames");
  const encoded = frames.map(({ rgb }) => {
    if (rgb.length !== 64 * 64 * 3) throw new RangeError("PIXOO64 frame must be 64×64 RGB");
    return encodeLzoLiterals(tileTransform(rgb, 64, true));
  });
  const bytes = new Uint8Array(6 + encoded.reduce((length, frame) => length + 4 + frame.length, 0));
  const view = new DataView(bytes.buffer);
  bytes.set([18, frames.length, 0, 0, 4, 0]);
  view.setUint16(2, Math.max(1, Math.min(65535, Math.round(frames[0].delay || 100))));
  let offset = 6;
  for (const frame of encoded) {
    view.setUint32(offset, frame.length);
    bytes.set(frame, offset + 4);
    offset += 4 + frame.length;
  }
  return bytes;
}
