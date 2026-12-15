import { validateImageSizes } from "./pixooImageRules.js";
import { PixooItemError } from "./pixooItemError.js";

export const SCREEN_SIZE = 64;
export const FIRST_LOCAL_CLOCK_ID = 20001;
// The watchface store accepts new PC designs in the user range. 60000 is reserved by the firmware.
export const FIRST_ONLINE_CLOCK_ID = 60001;
export const LAST_ONLINE_CLOCK_ID = 69999;
// Image IDs are signed int and use ClockId * 128 + slot in firmware.
export const MAX_CLOCK_ID = 16777215;

const integerFields = ["x", "y", "w", "h", "type", "align", "sep", "font"];
const addressMax = 51;

export function makeItem(overrides = {}) {
  return {
    x: 0, y: 29, w: 64, h: 5, type: 4, align: 3, sep: 1, font: 34,
    front: "#ffffff", back: "#ff0000", imageId: 0, address: "", ...overrides
  };
}

export function newConfig(clockId) {
  return {
    ClockId: clockId, UpdateTime: 0, DeviceImageUrl: "", AppNum: 0, AppList: [],
    ItemList: [makeItem()]
  };
}

function int(value, label) {
  if (!/^[+-]?\d+$/.test(String(value).trim())) throw new Error(label + " must be an integer");
  const number = Number(value);
  if (!Number.isInteger(number) || number < -2147483648 || number > 2147483647) {
    throw new Error("Integer outside the firmware range: " + label);
  }
  return number;
}

export function color(value) {
  const hex = String(value).trim().replace(/^(?:#|0x)/i, "");
  if (!/^[0-9a-f]{1,6}$/i.test(hex)) throw new Error("Invalid RGB color: " + value);
  return "#" + hex.toLowerCase().padStart(6, "0");
}

function address(value) {
  const result = String(value || "").trim();
  if (/[,\x00-\x20]/.test(result) || new TextEncoder().encode(result).length > addressMax) {
    throw new Error("Invalid firmware item image address (51 bytes maximum)");
  }
  return result;
}

export function parseItem(line) {
  if (typeof line !== "string") throw new Error("PIXOO64 ItemList entries must be comma-separated strings");
  const fields = line.split(",");
  if (fields.length < 11 || fields.length > 12) throw new Error("Invalid PIXOO64 ItemList entry");
  const item = Object.fromEntries(integerFields.map((key, index) => [key, int(fields[index], key)]));
  return {
    ...item, front: color(fields[8]), back: color(fields[9]),
    imageId: int(fields[10], "imageId"), address: address(fields[11])
  };
}

export function encodeItem(item) {
  return [
    ...integerFields.map((key) => int(item[key], key)),
    color(item.front).slice(1), color(item.back).slice(1),
    int(item.imageId, "imageId"), address(item.address)
  ].join(",");
}

export function readConfig(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.ItemList)) throw new Error("Missing PIXOO64 ItemList");
  const clockId = int(raw.ClockId, "ClockId");
  if (clockId < 1 || clockId > MAX_CLOCK_ID) throw new Error("ClockId is out of range");
  const apps = Array.isArray(raw.AppList) ? raw.AppList : [];
  const config = {
    ...raw,
    ClockId: clockId,
    UpdateTime: Number(raw.UpdateTime) || 0,
    DeviceImageUrl: typeof raw.DeviceImageUrl === "string" ? raw.DeviceImageUrl : "",
    AppNum: apps.length,
    AppList: apps,
    ItemList: raw.ItemList.map((line, index) => {
      try { return parseItem(line); }
      catch (error) { throw new Error("ItemList[" + index + "]: " + error.message); }
    })
  };
  if (typeof raw.RequestUrlAddr === "string" && raw.RequestUrlAddr.trim()) {
    setExternalRequest(config, raw.RequestUrlAddr, readExternalRequest(config).time);
  }
  return config;
}

export function writeConfig(config, now = Date.now()) {
  const clockId = int(config.ClockId, "ClockId");
  if (clockId < 1 || clockId > MAX_CLOCK_ID) throw new Error("ClockId is out of range");
  validateWatchface(config);
  return {
    ...config,
    UpdateTime: Math.floor(now / 1000),
    AppNum: config.AppList.length,
    ItemList: config.ItemList.map(encodeItem)
  };
}

export function validateWatchface(config) {
  validateImageSizes(config.ItemList);
  for (const [index, item] of config.ItemList.entries()) {
    const { type, w, h } = item;
    if (type >= 118 && type <= 123 && w && h) {
      const app = config.AppList[0];
      const slot = type - 117;
      const settings = new URLSearchParams(app?.Config);
      if (config.AppList.length !== 1 || Number(app?.DivoomAppType) !== 18
          || !Number(settings.get("DivoomRequestSwitch" + slot))
          || !settings.get("DivoomRequestUrl" + slot)
          || !Number(settings.get("CustomDialFontListUrl" + slot))) {
        throw new PixooItemError(index, item, "需要旧版自定义表盘的独立请求配置。普通外部请求请选应用项数据。 / Requires legacy custom-dial request settings. For external requests, use app data elements.");
      }
    }
  }
}

const APP_TYPE_PC_DATA = 32;
const APP_TYPE_REQUEST = 33;
export const DEFAULT_REQUEST_TIME = 1800;

function validRequestTime(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 10 && number <= 2147483647;
}

function requestAppIndex(config) {
  return config.AppList.findIndex(app => {
    const type = Number(app.DivoomAppType);
    return type === APP_TYPE_PC_DATA || (type === APP_TYPE_REQUEST && Boolean(String(app.UrlInfo || "").trim()));
  });
}

export function readExternalRequest(config) {
  const app = config.AppList[requestAppIndex(config)];
  const url = String(config.RequestUrlAddr ?? (Number(app?.DivoomAppType) === APP_TYPE_PC_DATA
    ? "localrequest" : app?.UrlInfo || ""));
  const value = config.RequestTime ?? app?.UpdateTime;
  return { url, time: validRequestTime(value) ? Number(value) : DEFAULT_REQUEST_TIME };
}

export function setExternalRequest(config, nextUrl, nextTime) {
  const url = String(nextUrl || "").trim();
  const pcData = url === "localrequest";
  if (url && !pcData) {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || new TextEncoder().encode(url).length > 512) {
      throw new Error("请求 URL 须为 HTTP、HTTPS 或 localrequest / Enter an HTTP or HTTPS URL, or localrequest");
    }
  }
  if (!validRequestTime(nextTime)) throw new Error("请求间隔须为 10 秒或以上 / Request interval must be at least 10 seconds");
  const apps = config.AppList.slice();
  const index = requestAppIndex(config);
  if (!url) {
    if (index >= 0) {
      const current = apps[index];
      if (current.Config || current.AppTitle || current.UrlHead?.length || current.DispData?.length) {
        apps[index] = { ...current, DivoomAppType: 0, UrlInfo: "" };
      } else {
        apps.splice(index, 1);
      }
    }
    delete config.RequestUrlAddr;
    delete config.RequestTime;
  } else {
    const first = apps[0];
    const staticIndex = first?.Config && !first.UrlInfo && [0, APP_TYPE_REQUEST].includes(Number(first.DivoomAppType)) ? 0 : -1;
    const existing = index >= 0 ? index : staticIndex;
    const old = existing >= 0 ? apps.splice(existing, 1)[0] : null;
    const id = Math.max(0, ...apps.map(item => Number(item.AppID) || 0)) + 1;
    const app = {
      AppID: id, AppName: "No Select", AppNameRule: "", ImgAddr: "", Config: "", UrlHead: [], DispData: [],
      ...old, DivoomAppType: pcData ? APP_TYPE_PC_DATA : APP_TYPE_REQUEST,
      UrlInfo: pcData ? "" : url, UpdateTime: pcData ? DEFAULT_REQUEST_TIME : Number(nextTime)
    };
    if (pcData && !old) app.AppName = "PC";
    apps.unshift(app);
    config.RequestUrlAddr = url;
    config.RequestTime = Number(nextTime);
  }
  config.AppList = apps;
  config.AppNum = apps.length;
}

export function primaryApp(config) {
  return config.AppList[0] ||= {
    AppID: 0, DivoomAppType: 0, AppName: "", AppNameRule: "", ImgAddr: "", UpdateTime: 60, Config: ""
  };
}

export function readUserMessage(config) {
  return new URLSearchParams(config.AppList[0]?.Config || "").get("UserMessage") || "";
}

export function setUserMessage(config, value) {
  const app = primaryApp(config);
  const fields = String(app.Config || "").split("&").filter((field) => !field.startsWith("UserMessage="));
  fields.push("UserMessage=" + encodeURIComponent(value));
  app.Config = fields.join("&");
}

export function readJsonBytes(bytes) {
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { text = new TextDecoder("gb18030").decode(bytes); }
  return JSON.parse(text);
}
