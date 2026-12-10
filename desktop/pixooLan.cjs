const path = require("node:path");
const { isIPv4 } = require("node:net");
const { setTimeout: delay } = require("node:timers/promises");

function pathForAsset(root, address) {
  const url = new URL(address);
  if (url.protocol !== "pixoo64:" || url.host !== "editor") throw new Error("Invalid editor origin");
  const relative = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  const target = path.resolve(root, relative);
  const local = path.relative(root, target);
  if (!local || local === ".." || local.startsWith(".." + path.sep) || path.isAbsolute(local)) {
    throw new Error("Invalid editor asset path");
  }
  return target;
}

function isLocalDevice(address) {
  if (typeof address !== "string" || !isIPv4(address)) return false;
  const [a, b] = address.split(".").map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 169 && b === 254);
}

const legacy = Object.freeze({ port: 80, path: "/post" });
const anyka = Object.freeze({ port: 9000, path: "/divoom_api" });
const discoveryUrl = "https://app.divoom-gz.com/Device/ReturnSameLANDevice";

function isPixooHardware(value) {
  return Number.isInteger(value) && value >= 90 && value < 100;
}

function classifyDevices(list) {
  if (!Array.isArray(list)) throw new Error("Missing Divoom DeviceList");
  const devices = new Map();
  for (const row of list) {
    if (!row || !isLocalDevice(row.DevicePrivateIP)) continue;
    const hardware = typeof row.Hardware === "string" && /^\d+$/.test(row.Hardware)
      ? Number(row.Hardware) : row.Hardware;
    if (!isPixooHardware(hardware)) continue;
    const ip = row.DevicePrivateIP;
    const name = typeof row.DeviceName === "string" ? row.DeviceName.trim().slice(0, 80) : "";
    const deviceId = Number(row.DeviceId);
    devices.set(ip, { ip, hardware, name: name || "PIXOO64", deviceId: Number.isSafeInteger(deviceId) && deviceId > 0 ? deviceId : 0 });
  }
  return [...devices.values()];
}

async function requestJson(request, url, body, timeout) {
  const response = await request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error("Divoom HTTP " + response.status);
  return response.json();
}

function makeLanCredentials(address, hardware, token, requireToken = true) {
  if (!isLocalDevice(address)) throw new Error("请输入设备的局域网 IPv4 地址 / Enter the device's LAN IPv4 address");
  if (!isPixooHardware(hardware)) throw new Error("PIXOO64 硬件版本须为 90–99 / PIXOO64 hardware must be 90–99");
  if (hardware !== 90 && hardware !== 92) return {};
  if (!requireToken && !token) return {};
  const deviceToken = typeof token === "string" && /^\d+$/.test(token) ? Number(token) : NaN;
  if (!Number.isSafeInteger(deviceToken) || deviceToken > 2147483647) {
    throw new Error("硬件 90/92 需要设备的 DeviceToken / Hardware 90/92 requires the device's DeviceToken");
  }
  return { DeviceToken: deviceToken };
}

function deviceUrl(address, route) {
  return "http://" + address + ":" + route.port + route.path;
}

function returnedCode(value) {
  return value.ReturnCode ?? value.error_code;
}

function isCommandTimeout(value) {
  return typeof value.ReturnMessage === "string" && value.ReturnMessage.toLowerCase() === "command timeout";
}

async function discoverDevices(request = fetch) {
  const payload = await requestJson(request, discoveryUrl, {}, 7000);
  if (Number(returnedCode(payload)) !== 0) throw new Error("Divoom device discovery failed");
  return classifyDevices(payload.DeviceList);
}

async function findRoute(address, hardware, request) {
  if (hardware === 90 || hardware === 92) return legacy;
  if (hardware === 96 || hardware === 97) return anyka;
  for (const route of [anyka, legacy]) {
    try {
      const payload = await requestJson(request, deviceUrl(address, route), { Command: "Channel/GetIndex" }, 3500);
      if (Number(returnedCode(payload)) === 0 && (payload.SelectIndex !== undefined || payload.ChannelIndex !== undefined)) {
        return route;
      }
    } catch (error) {
      // Unlisted hardware is probed with a read-only command before sending a frame.
      if (!(error instanceof Error)) throw error;
    }
  }
  throw new Error("无法确认设备的局域网端口 / Could not identify the device's LAN endpoint");
}

let lastPicId = 0;
async function sendPreview(address, pixels, hardware, token, request = fetch) {
  const credentials = makeLanCredentials(address, hardware, token);
  if (!(pixels instanceof Uint8Array) || pixels.length !== 64 * 64 * 3) throw new Error("Expected 64×64 RGB");
  const route = await findRoute(address, hardware, request);
  const now = Math.floor(Date.now() / 1000);
  lastPicId = Math.max(lastPicId + 1, now);
  const payload = await requestJson(request, deviceUrl(address, route), {
    Command: "Draw/SendHttpGif",
    PicNum: 1, PicWidth: 64, PicOffset: 0, PicID: lastPicId, PicSpeed: 1000,
    PicData: Buffer.from(pixels).toString("base64"),
    ...credentials
  }, 12000);
  if (Number(returnedCode(payload)) === 0) return { confirmed: true };
  // The /divoom_api server can dispatch draws without a matching HTTP reply.
  if (route === anyka && isCommandTimeout(payload)) return { confirmed: false };
  throw new Error(payload.ReturnMessage || "PIXOO64 rejected the preview");
}

async function selectClock(address, hardware, token, clockId, request = fetch, onlyIfCurrent = false) {
  const credentials = makeLanCredentials(address, hardware, token, false);
  if (!Number.isInteger(clockId) || clockId < 1 || clockId > 16777215) throw new Error("Invalid ClockId");
  const route = await findRoute(address, hardware, request);
  const target = deviceUrl(address, route);
  const clockInfo = { Command: "Channel/GetClockInfo", ...credentials };
  if (onlyIfCurrent) {
    const current = await requestJson(request, target, clockInfo, 7000);
    if (hardware === 97 && isCommandTimeout(current)) return { confirmed: false };
    if (Number(returnedCode(current)) !== 0) {
      throw new Error(current.ReturnMessage || "Could not read the current PIXOO64 watchface");
    }
    if (Number(current.ClockId) !== clockId) return { confirmed: false };
    const channel = await requestJson(request, target, { Command: "Channel/GetIndex", ...credentials }, 7000);
    if (Number(returnedCode(channel)) !== 0 || ![0, "0"].includes(channel.SelectIndex ?? channel.ChannelIndex)) {
      return { confirmed: false };
    }
  }
  const result = await requestJson(request, target, {
    Command: "Channel/SetClockSelectId", ClockId: clockId, ...credentials
  }, 12000);
  if (Number(returnedCode(result)) !== 0 && !isCommandTimeout(result)) {
    throw new Error(result.ReturnMessage || "PIXOO64 rejected the clock selection");
  }
  // A queued or unacknowledged switch still needs device readback.
  const deadline = performance.now() + (hardware === 97 ? 15000 : 6000);
  for (;;) {
    const remaining = Math.ceil(deadline - performance.now());
    if (remaining <= 0) return { confirmed: false };
    try {
      const visible = await requestJson(request, target, clockInfo, Math.min(7000, remaining));
      if (Number(returnedCode(visible)) === 0 && Number(visible.ClockId) === clockId) return { confirmed: true };
    } catch (error) {
      // F101S3 can be busy loading the watchface. Retry the read, not the switch.
      if (hardware !== 97 || error.name !== "TimeoutError") throw error;
    }
    await delay(250);
  }
}

module.exports = { pathForAsset, isLocalDevice, isPixooHardware, classifyDevices, discoverDevices, sendPreview, selectClock };
