const { createCipheriv, createHash } = require("node:crypto");

const CLOUD = "https://appchina.divoom-gz.com";
const CDN = "https://f.divoom-gz.com";
const USER_CREATIONS = 62;
const MAX_FILE = 8 * 1024 * 1024;
const MAX_UPLOAD = 48 * 1024 * 1024;
let packetFlag = 0;
const assetIds = new Map();
const submitting = new Set();

function validId(value, max = 2147483647) {
  if (!Number.isInteger(value) || value <= 0 || value > max) throw new Error("Invalid DeviceId or ClockId");
  return value;
}

function assetId(value) {
  return typeof value === "string" && /^group1\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+$/.test(value)
    && value.length < 52 && !value.split("/").some(part => part === "." || part === "..") ? value : "";
}

async function reply(response, operation) {
  if (!response.ok) throw new Error("Divoom HTTP " + response.status);
  const value = await response.json();
  if (value.ReturnCode == null || Number(value.ReturnCode) !== 0) {
    const message = String(value.ReturnMessage || "Divoom server did not confirm the request").slice(0, 220);
    const code = value.ReturnCode == null ? "" : " (" + String(value.ReturnCode).slice(0, 12) + ")";
    throw new Error(operation + code + " · " + message);
  }
  return value;
}

async function command(path, deviceId, fields, request) {
  packetFlag = packetFlag % 2147483646 + 1;
  return reply(await request(CLOUD + "/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json;charset=UTF-8" },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      Command: path, ReturnCode: 0, ReturnMessage: "", DeviceType: "Divoom",
      DeviceId: validId(deviceId), PacketFlag: packetFlag, ...fields
    })
  }), path);
}

async function clocks(deviceId, request = fetch) {
  const data = await command("Channel/GetDeviceClockInfo", deviceId, {}, request);
  if (!Array.isArray(data.ClockList)) throw new Error("Divoom response omitted ClockList");
  return data.ClockList.filter(row => row && Number.isInteger(Number(row.ClockId))).map((row) => ({
    ...row, ClockId: Number(row.ClockId),
    Status: row.Status == null || ![0, 1, 2, 3, 4].includes(Number(row.Status)) ? null : Number(row.Status)
  }));
}

async function deleteWatchface(deviceId, clockId, request = fetch) {
  const result = await command("Channel/DelDeviceClockInfo", deviceId, { ClockId: validId(clockId, 16777215) }, request);
  if (result.ReturnCode !== 0 && result.ReturnCode !== "0") throw new Error("Divoom server did not confirm deletion");
}

async function history(deviceId, clockId, request = fetch) {
  const data = await command("Channel/GetUserClockReview", deviceId, { ClockId: validId(clockId, 16777215) }, request);
  if (!Array.isArray(data.ReviewList)) throw new Error("Divoom response omitted ReviewList");
  return data.ReviewList.filter(Boolean).map(row => ({
    actor: row.IsUser == null ? null : Number(row.IsUser),
    description: String(row.ReviewDesc || "").slice(0, 2000),
    time: Number(row.UpdateTime) || 0
  })).sort((a, b) => b.time - a.time);
}

function bytesOf(value) {
  if (!(value instanceof Uint8Array) || !value.length || value.length > MAX_FILE) throw new Error("Invalid or oversized watchface asset");
  return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
}

/** The Anyka downloader unwraps AES-CBC for these network BIN kinds before caching them. */
function encodeCloudBin(bytes) {
  const offset = ({ 8: 1, 9: 4, 12: 4, 17: 7, 18: 6 })[bytes[0]];
  if (offset === undefined) return bytes;
  // Fixed legacy image-format bytes from divoom_format_srv_file.c.
  const key = Buffer.from("78hrey23y28ogs89", "ascii");
  const iv = Buffer.from("1234567890123456", "ascii");
  const data = bytes.subarray(offset);
  const padded = Buffer.alloc(Math.ceil(data.length / 16) * 16);
  data.copy(padded);
  const cipher = createCipheriv("aes-128-cbc", key, iv);
  cipher.setAutoPadding(false);
  return Buffer.concat([bytes.subarray(0, offset), cipher.update(padded), cipher.final()]);
}

function confirmDeviceConfig(config, clockId, bgId, items) {
  if (Number(config.ClockId) !== clockId || (config.DeviceImageUrl || "") !== bgId
      || !Array.isArray(config.ItemList) || config.ItemList.length !== items.length) return false;
  return items.every((item, index) => {
    const row = config.ItemList[index];
    if (typeof row !== "string") return false;
    const values = row.split(",");
    const expected = [item.x, item.y, item.w, item.h, item.disp, item.alig, item.sep, item.font];
    return expected.every((value, field) => values[field] !== "" && Number(values[field]) === value)
      && parseInt(values[8], 16) === parseInt(item.color_1.slice(1), 16)
      && parseInt(values[9], 16) === parseInt(item.color_2.slice(1), 16)
      && /^-?\d+$/.test(values[10] || "") && Number(values[10]) === item.image_id
      && (values[11] || "") === item.image_addr;
  });
}

async function uploadAsset(deviceId, filename, bytes, previousId, request) {
  if (filename.endsWith(".bin")) bytes = encodeCloudBin(bytes);
  const key = deviceId + ":" + createHash("sha256").update(bytes).digest("hex");
  if (assetIds.has(key)) return assetIds.get(key);
  const existing = assetId(previousId);
  if (existing) {
    try {
      const response = await request(CDN + "/" + existing, { redirect: "error", signal: AbortSignal.timeout(8000) });
      const length = Number(response.headers.get("content-length"));
      if (response.ok && (!length || length === bytes.length) && bytes.equals(Buffer.from(await response.arrayBuffer()))) {
        return existing;
      }
    } catch (error) {
      if (!(error instanceof Error)) throw error;
    }
  }
  const uri = new URL("/Upload/UploadUserDialFile", CLOUD);
  uri.searchParams.set("DeviceId", deviceId);
  const form = new FormData();
  form.set("upFile", new Blob([bytes]), filename);
  const result = await reply(await request(uri.href, {
    method: "POST", body: form, redirect: "error", signal: AbortSignal.timeout(25000)
  }), filename);
  const id = assetId(result.FileId);
  if (!id) throw new Error("Divoom response did not contain a valid FileId");
  if (assetIds.size >= 128) assetIds.delete(assetIds.keys().next().value);
  assetIds.set(key, id);
  return id;
}

function cloudItem(item, index, uploadedItemId) {
  const int = (value) => {
    if (!Number.isInteger(value) || Math.abs(value) > 2147483647) throw new Error("Invalid display element value");
    return value;
  };
  if (!/^#[a-f0-9]{6}$/i.test(item.front) || !/^#[a-f0-9]{6}$/i.test(item.back)) throw new Error("Invalid display color");
  return {
    x: int(item.x), y: int(item.y), w: int(item.w), h: int(item.h),
    disp: int(item.type), alig: int(item.align), sep: int(item.sep), font: int(item.font), size: int(item.h),
    color_1: item.front, color_2: item.back, image_id: int(item.imageId), image_addr: uploadedItemId || assetId(item.address),
    item_id: String(item.itemId || "").trim().slice(0, 64) || "P" + (index + 1),
    info: String(item.info || "").slice(0, 128), id: index + 1, transp: 100, angle: 0, hier: index
  };
}

async function submit(deviceId, draft, options, request = fetch) {
  const ClockId = validId(draft?.config?.ClockId, 16777215);
  validId(deviceId);
  const Name = String(draft.name || "").trim();
  if (!Name || Buffer.byteLength(Name) > 63) throw new Error("表盘名称须为 1–63 UTF-8 字节 / Watchface name must be 1–63 UTF-8 bytes");
  const MessageInfo = String(options?.messageInfo || "").trim();
  if (Array.from(MessageInfo).length > 500) throw new Error("Update message limit is 500 characters");
  const items = draft.config.ItemList;
  if (!Array.isArray(items) || !items.length || items.length > 126) throw new Error("Invalid PIXOO64 display element list");
  items.forEach((item, index) => cloudItem(item, index));
  const cover = bytesOf(draft.cover);
  const bg = draft.background ? bytesOf(draft.background) : null;
  const elements = new Map(Object.entries(draft.elementAssets || {}).map(([index, value]) => {
    const position = Number(index);
    if (!Number.isInteger(position) || position < 0 || position >= items.length) throw new Error("Invalid element image slot");
    return [position, bytesOf(value)];
  }));
  let total = cover.length + (bg?.length || 0);
  for (const value of elements.values()) total += value.length;
  if (total > MAX_UPLOAD) throw new Error("Watchface assets exceed 48 MiB");
  const publicShare = options?.shareToOthers === true;
  const ClassifyId = publicShare ? USER_CREATIONS : 0;
  const Status = publicShare ? 2 : 0;
  const key = deviceId + ":" + ClockId;
  if (submitting.has(key)) throw new Error("Watchface upload is already in progress");
  submitting.add(key);
  let accepted = false;
  try {
    const existing = (await clocks(deviceId, request)).find(row => row.ClockId === ClockId);
    if (existing && (existing.Status == null || !options?.isUpdate || !MessageInfo)) {
      throw new Error("线上已有此 ClockId。请刷新后确认更新，并填写更新说明。");
    }
    const AppImageUrl = await uploadAsset(deviceId, "app-preview.jpg", cover, existing?.AppImageUrl, request);
    const DeviceImageId = bg ? await uploadAsset(deviceId, "background.bin", bg, existing?.DeviceImageId, request)
      : assetId(draft.config.DeviceImageUrl);
    const ItemList = [];
    for (const [index, item] of items.entries()) {
      const element = elements.get(index);
      const ref = element ? await uploadAsset(deviceId, "element-" + index + ".bin", element,
        existing?.ItemList?.[index]?.image_addr, request) : "";
      ItemList.push(cloudItem(item, index, ref));
    }
    const app = draft.config.AppList?.[0] || {};
    const requestUrl = String(draft.config.RequestUrlAddr ?? (Number(app.DivoomAppType) === 32
      ? "localrequest" : app.UrlInfo || "")).slice(0, 512);
    const lanPush = requestUrl === "localrequest";
    await command("Channel/Upload_device_clock_info", deviceId, {
      ClockId, Name, AppId: Number(app.AppID) || 0, DialType: 2, SubClockIds: [],
      AppImageUrl, DeviceImageId, PreviewImageUrl: AppImageUrl, ItemList,
      Status, Classify: ClassifyId, ClassifyId, MessageInfo, ReviewDesc: MessageInfo,
      Desc: String(draft.config.DescCn || draft.config.DescEn || "").slice(0, 1000),
      RequestUrlAddr: requestUrl, GetRawDataUrl: lanPush ? "" : requestUrl,
      RequestTime: lanPush ? 0 : Number(app.UpdateTime) || 0,
      ...(app.DivoomAppType === undefined ? {} : { AppType: Number(app.DivoomAppType) }),
      AppList: draft.config.AppList || []
    }, request);
    accepted = true;
    const saved = (await clocks(deviceId, request)).find(row => row.ClockId === ClockId);
    if (!saved || saved.Status !== Status || (saved.PreviewImageUrl || saved.AppImageUrl) !== AppImageUrl) {
      throw new Error("服务器尚未回读确认表盘状态及预览图，请刷新审核记录。");
    }
    const config = await command("Device/GetClockInfo", deviceId, { ClockId, IsAppCommand: 0 }, request);
    if (!confirmDeviceConfig(config, ClockId, DeviceImageId, ItemList)) {
      throw new Error("服务器已保存记录，但设备接口尚未回读到相同的 PIXOO64 表盘配置。");
    }
    if (draft.config.RequestUrlAddr) {
      const current = config.AppList?.[0];
      if (!current || Number(current.DivoomAppType) !== Number(app.DivoomAppType)
          || (!lanPush && (current.UrlInfo !== requestUrl || Number(current.UpdateTime) !== Number(app.UpdateTime)))) {
        throw new Error("服务器已保存记录，但设备接口尚未回读到相同的外部请求设置。");
      }
    }
    return { ClockId, Status, ClassifyId, MessageInfo };
  } catch (error) {
    // The device owns the upload even if verification fails after server acceptance.
    if (accepted) error.acceptedClockId = ClockId;
    throw error;
  } finally { submitting.delete(key); }
}

module.exports = { clocks, history, deleteWatchface, submit, encodeCloudBin };
