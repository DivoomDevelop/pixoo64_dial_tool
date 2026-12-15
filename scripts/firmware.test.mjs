import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { unzipSync } from "fflate";
import {
  makeItem, newConfig, readConfig, readExternalRequest, readJsonBytes, readUserMessage, setExternalRequest, setUserMessage, writeConfig
} from "../src/editor/pixooConfig.js";
import { decodePixooImage, encodePixooImage } from "../src/editor/pixooImage.js";
import { imageFrameRule, imageMinimumSize } from "../src/editor/pixooImageRules.js";
import { makeArchive, openDesignFiles } from "../src/editor/pixooPackage.js";
import lan from "../desktop/pixooLan.cjs";

const firmware = new URL("../public/firmware/", import.meta.url);
const resource = (file) => readFile(new URL(file, firmware));
const catalog = readJsonBytes(await resource("catalog.json"));

test("image rules match selectable firmware types and reject unsafe display sizes", () => {
  for (const [id, count] of [[57, 12], [59, 10], [66, 7], [68, 60], [73, 2], [74, 3], [124, 10]]) {
    assert.equal(imageFrameRule(id).multiple, count);
    assert.equal(catalog.types.find(type => type.id === id).kind, "image");
  }
  const config = newConfig(20001);
  const { width, height } = imageMinimumSize(34);
  config.ItemList = [makeItem({ type: 34, w: width, h: height })];
  assert.doesNotThrow(() => writeConfig(config));
  config.ItemList[0].h = height - 1;
  assert.throws(() => writeConfig(config), /requires at least/);
  config.ItemList = [makeItem({ type: 118 })];
  assert.throws(() => writeConfig(config), /legacy custom-dial/);
});

test("validation uses the visible row and label even for duplicate types", async () => {
  const config = newConfig(20001);
  const spectrum = makeItem({ type: 34, x: 33, y: 48, w: 31, h: 16 });
  config.ItemList = [spectrum, { ...spectrum, w: 30 }];
  assert.throws(() => writeConfig(config), error => {
    assert.equal(error.format(type => type === 34 ? "频谱" : ""), "#1 · 频谱 · 30×16 px · 最小尺寸 / requires at least 31×16 px");
    return true;
  });
  config.ItemList[1] = makeItem({ type: 118, info: "报价" });
  assert.throws(() => writeConfig(config), /#1 · 报价 · .*legacy custom-dial/);
  const logo = makeItem({ type: 13, w: 12, h: 8, info: "Logo" });
  config.ItemList = [spectrum, logo, { ...logo, w: 14 }];
  const design = { config, parts: { 29: { blob: new Blob() } } };
  await assert.rejects(makeArchive(design, catalog), /#2 · Logo · 14×8 → 12×8 px .*\(#1\)/);
  config.ItemList = [{ ...logo, w: 65 }];
  await assert.rejects(makeArchive(design, catalog), /#0 · Logo · 65×8 px/);
});

test("factory configurations preserve native CSV, AppList, and SDK IDs", async () => {
  assert.deepEqual(catalog.templates.map(({ id }) => id), [625, 212, 144, 122, 128, 126, 132, 108, 178]);
  assert.equal(catalog.types.find(({ id }) => id === 13).slot, 29);
  assert.equal(catalog.fonts.find(({ id }) => id === 34).width, 5);
  for (const template of catalog.templates) {
    const original = readJsonBytes(await resource(template.config));
    const parsed = readConfig(original);
    assert.deepEqual(readConfig(writeConfig(parsed, parsed.UpdateTime * 1000)), parsed);
    assert.equal(parsed.ClockId, template.id);
    assert.ok(parsed.ItemList.every((item) => catalog.types.some((meta) => meta.id === item.type)));
  }
  assert.throws(() => readConfig({ ClockId: 1, ItemList: [{}] }), /comma-separated strings/);
});

test("external requests preserve existing apps and become native PIXOO64 HTTP or LAN app entries", () => {
  const config = newConfig(20001);
  const preset = { AppID: 8, DivoomAppType: 27, UrlInfo: "https://example.com/preset" };
  config.AppList.push(preset);
  assert.throws(() => setExternalRequest(config, "https://example.com/data.json", 9), /10/);
  setExternalRequest(config, "https://example.com/data.json", 10);
  assert.deepEqual(readExternalRequest(config), { url: "https://example.com/data.json", time: 10 });
  assert.equal(config.AppList[0].DivoomAppType, 33);
  assert.equal(config.AppList[0].UrlInfo, "https://example.com/data.json");
  assert.equal(config.AppList[0].UpdateTime, 10);
  assert.equal(config.AppList[1], preset);
  setExternalRequest(config, "localrequest", 10);
  assert.equal(config.AppList[0].DivoomAppType, 32);
  assert.equal(config.AppList[0].UrlInfo, "");
  const roundTrip = readConfig(writeConfig(config));
  assert.deepEqual(readExternalRequest(roundTrip), { url: "localrequest", time: 10 });
  assert.equal(roundTrip.AppList[1].AppID, preset.AppID);
  setExternalRequest(roundTrip, "", 10);
  assert.deepEqual(roundTrip.AppList, [preset]);
  const imported = readConfig({ ClockId: 20002, RequestUrlAddr: "https://example.com/import", RequestTime: 15, ItemList: [] });
  assert.equal(imported.AppList[0].DivoomAppType, 33);
  assert.equal(imported.AppList[0].UpdateTime, 15);
});

test("clearing an external request keeps the existing static reminder text", () => {
  const config = newConfig(20001);
  setUserMessage(config, "Remember me");
  setExternalRequest(config, "", 10);
  assert.equal(readUserMessage(config), "Remember me");
  setExternalRequest(config, "localrequest", 10);
  assert.equal(config.AppList[0].DivoomAppType, 32);
  setExternalRequest(config, "", 10);
  assert.equal(config.AppList[0].DivoomAppType, 0);
  assert.equal(readUserMessage(config), "Remember me");
});

test("factory image resources decode in the original PIXOO64 media formats", async () => {
  const backgrounds = new Set();
  for (const entry of catalog.templates) {
    assert.ok(entry.background, "Template " + entry.id + " must have a background");
    backgrounds.add(entry.background);
    Object.values(entry.images).forEach((file) => backgrounds.add(file));
  }
  for (const font of catalog.fonts) if (font.type === 1 && font.asset) backgrounds.add(font.asset);
  for (const file of backgrounds) {
    const bytes = await resource(file);
    const decoded = decodePixooImage(bytes);
    assert.ok(decoded.frames.length > 0, file);
    assert.ok(decoded.frames.every(({ rgb }) => rgb.length === decoded.width * decoded.height * 3), file);
    assert.equal(decodePixooImage(bytes, 1).frames.length, 1, file);
  }
  for (const font of catalog.fonts.filter((entry) => entry.type === 0)) {
    const bytes = await resource(font.asset);
    assert.ok(bytes.length >= 256 + 128 * 32);
  }
});

test("new frames round trip across 16px tiles with the native header and duration", () => {
  const rgb = Uint8Array.from({ length: 64 * 64 * 3 }, (_, i) => (i + Math.floor(i / 192)) % 251);
  const bytes = encodePixooImage([{ rgb, delay: 180 }, { rgb, delay: 180 }]);
  assert.deepEqual([...bytes.subarray(0, 6)], [18, 2, 0, 180, 4, 0]);
  const { frames, width } = decodePixooImage(bytes);
  assert.equal(width, 64);
  assert.deepEqual(frames.map(({ delay }) => delay), [180, 180]);
  assert.deepEqual(frames[0].rgb, rgb);
  assert.throws(() => decodePixooImage(bytes.subarray(0, bytes.length - 1)), /Truncated PIXOO64 frame/);
});

test("native ZIP layout retains the editable config, background, and per-element image", async () => {
  const id = 20018;
  const config = newConfig(id);
  config.ItemList.push(makeItem({ type: 13, w: 12, h: 8, itemId: "image", info: "Logo" }));
  setUserMessage(config, "测试 & +");
  config.DescCn = "像素表盘";
  const rgb = Uint8Array.from({ length: 64 * 64 * 3 }, (_, index) => index % 251);
  const bin = encodePixooImage([{ rgb, delay: 120 }]);
  const background = { name: "bg.bin", blob: new Blob([bin]) };
  const parts = { 29: { ...background, name: "image.png" } };
  const zip = await makeArchive({ name: "Test", config, background, parts }, catalog);
  const entries = unzipSync(zip);
  assert.deepEqual(Object.keys(entries).sort(), [
    "clock/20018.cfg", "design.json", "divoom/22/2562333.bin", "divoom/8/20018.bin"
  ]);
  assert.deepEqual(entries["divoom/8/20018.bin"], bin);
  const framed = decodePixooImage(entries["divoom/22/2562333.bin"]).frames[0].rgb;
  assert.deepEqual(framed.slice(3, 6), rgb.slice(15, 18));
  assert.deepEqual(framed.slice(36, 39), Uint8Array.of(0, 0, 0));
  const result = await openDesignFiles([new File([zip], "watchface.zip")], catalog);
  assert.equal(result.name, "Test");
  assert.equal(result.config.DescCn, config.DescCn);
  assert.equal(readUserMessage(result.config), "测试 & +");
  assert.deepEqual(result.config.ItemList, config.ItemList);
  assert.equal(result.parts[29].native, true);
  assert.equal(result.background.blob.size, bin.length);
  const reserved = { ...config, ClockId: 4 };
  await assert.rejects(makeArchive({ name: "Reserved", config: reserved, background, parts }, catalog), /ClockId must be greater/);
});

test("device discovery filters strictly to the PIXOO64 hardware range", async () => {
  const hardware = [89, 90, 92, 96, "97", 99, 100, null, "wrong", 90.5];
  const mock = async (url, options) => {
    assert.equal(url, "https://app.divoom-gz.com/Device/ReturnSameLANDevice");
    assert.equal(options.body, "{}");
    return Response.json({
      ReturnCode: 0,
      DeviceList: hardware.map((version, index) => ({
        DevicePrivateIP: "192.168.10." + (index + 10), Hardware: version, DeviceName: "Device " + index
      }))
    });
  };
  const devices = await lan.discoverDevices(mock);
  assert.deepEqual(devices.map((device) => device.hardware), [90, 92, 96, 97, 99]);
  assert.equal(lan.isPixooHardware(90), true);
  assert.equal(lan.isPixooHardware(99), true);
  assert.equal(lan.isPixooHardware(100), false);
});

test("desktop preview uses version-specific LAN routes and keeps tokens on 90/92 only", async () => {
  const rgb = Uint8Array.from({ length: 64 * 64 * 3 }, (_, index) => index % 251);
  for (const hardware of [90, 92, 96, 97, 98]) {
    const calls = [];
    const legacy = hardware === 90 || hardware === 92;
    const url = "http://192.168.10.11:" + (legacy ? "80/post" : "9000/divoom_api");
    const mock = async (address, options) => {
      assert.equal(address, url);
      assert.equal(options.method, "POST");
      const payload = JSON.parse(options.body);
      calls.push(payload.Command);
      if (payload.Command === "Channel/GetIndex") {
        assert.deepEqual(payload, { Command: "Channel/GetIndex" });
        return Response.json({ ReturnCode: 0, SelectIndex: 0 });
      }
      assert.equal(payload.Command, "Draw/SendHttpGif");
      assert.equal(payload.PicNum, 1);
      assert.equal(payload.PicWidth, 64);
      assert.equal(payload.PicOffset, 0);
      assert.deepEqual(Buffer.from(payload.PicData, "base64"), Buffer.from(rgb));
      assert.equal(payload.DeviceToken, legacy ? 123456 : undefined);
      return Response.json(legacy ? { error_code: 0 } : {
        ReturnCode: 1, ReturnMessage: hardware === 97 ? "Command timeout" : "command timeout"
      });
    };
    assert.deepEqual(await lan.sendPreview("192.168.10.11", rgb, hardware, "123456", mock), { confirmed: legacy });
    assert.deepEqual(calls, hardware === 98 ? ["Channel/GetIndex", "Draw/SendHttpGif"] : ["Draw/SendHttpGif"]);
  }
  await assert.rejects(lan.sendPreview("192.168.10.11:80", rgb, 96), /IPv4/);
  await assert.rejects(lan.sendPreview("192.168.10.11", rgb.subarray(0, 32), 96), /64×64/);
  await assert.rejects(lan.sendPreview("192.168.10.11", rgb, 100), /90–99/);
  await assert.rejects(lan.sendPreview("192.168.10.11", rgb, 90), /DeviceToken/);
});

test("first-generation clock selection waits for the queued switch on /post", async () => {
  const clockId = 60002;
  for (const hardware of [90, 92]) {
    let queries = 0;
    const calls = [];
    const mock = async (address, options) => {
      assert.equal(address, "http://192.168.10.11:80/post");
      const body = JSON.parse(options.body);
      calls.push(body.Command);
      assert.equal(body.DeviceToken, undefined);
      if (body.Command === "Channel/SetClockSelectId") {
        assert.deepEqual(body, { Command: "Channel/SetClockSelectId", ClockId: clockId });
        return Response.json({ error_code: 0 });
      }
      assert.equal(body.Command, "Channel/GetClockInfo");
      return Response.json({ error_code: 0, ClockId: ++queries === 1 ? 182 : clockId });
    };
    assert.deepEqual(await lan.selectClock("192.168.10.11", hardware, "", clockId, mock), { confirmed: true });
    assert.deepEqual(calls, ["Channel/SetClockSelectId", "Channel/GetClockInfo", "Channel/GetClockInfo"]);
  }
});

test("F101S3 clock selection checks the active clock when the RTOS reply times out", async () => {
  const clockId = 60002;
  for (const timeout of [true, false]) {
    const calls = [];
    let queries = 0;
    const mock = async (address, options) => {
      assert.equal(address, "http://192.168.10.11:9000/divoom_api");
      const body = JSON.parse(options.body);
      calls.push(body.Command);
      if (body.Command === "Channel/GetClockInfo") {
        if (++queries === 1) throw new DOMException("Test read timed out", "TimeoutError");
        return Response.json({ ReturnCode: 0, ClockId: clockId });
      }
      assert.deepEqual(body, { Command: "Channel/SetClockSelectId", ClockId: clockId });
      return Response.json({ ReturnCode: 1, ReturnMessage: timeout ? "Command timeout" : "Command queue unavailable" });
    };
    const selected = lan.selectClock("192.168.10.11", 97, "", clockId, mock);
    if (timeout) {
      assert.deepEqual(await selected, { confirmed: true });
      assert.deepEqual(calls, ["Channel/SetClockSelectId", "Channel/GetClockInfo", "Channel/GetClockInfo"]);
    } else {
      await assert.rejects(selected, /Command queue unavailable/);
      assert.deepEqual(calls, ["Channel/SetClockSelectId"]);
    }
  }
});

test("updating an online watchface reloads only when the device is already displaying it", async () => {
  const clockId = 60002;
  for (const { current, channel } of [{ current: 182, channel: 0 }, { current: clockId, channel: 3 }, { current: clockId, channel: 0 }]) {
    const calls = [];
    const mock = async (address, options) => {
      assert.equal(address, "http://192.168.10.11:9000/divoom_api");
      const body = JSON.parse(options.body);
      calls.push(body.Command);
      if (body.Command === "Channel/GetClockInfo") return Response.json({ ReturnCode: 0, ClockId: current });
      if (body.Command === "Channel/GetIndex") return Response.json({ ReturnCode: 0, SelectIndex: channel });
      assert.deepEqual(body, { Command: "Channel/SetClockSelectId", ClockId: clockId });
      return Response.json({ ReturnCode: 0 });
    };
    const result = await lan.selectClock("192.168.10.11", 96, "", clockId, mock, true);
    assert.equal(result.confirmed, current === clockId && channel === 0);
    const expected = ["Channel/GetClockInfo"];
    if (current === clockId) {
      expected.push("Channel/GetIndex");
      if (channel === 0) expected.push("Channel/SetClockSelectId", "Channel/GetClockInfo");
    }
    assert.deepEqual(calls, expected);
  }
});
