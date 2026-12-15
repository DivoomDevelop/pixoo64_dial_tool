import { strict as assert } from "node:assert";
import { createDecipheriv } from "node:crypto";
import { test } from "node:test";
import cloud from "../desktop/pixooCloud.cjs";
import { makeItem, newConfig, setExternalRequest } from "../src/editor/pixooConfig.js";
import { decodePixooImage, encodePixooImage } from "../src/editor/pixooImage.js";

const deviceId = 300001234;
const clockId = 20018;
const coverRef = "group1/M00/app-preview.jpg";
const assetRef = "group1/M00/background.bin";

test("delete sends one clock and requires explicit server confirmation", async () => {
  const calls = [];
  const request = async (url, options) => {
    calls.push(JSON.parse(options.body));
    assert.equal(url, "https://appchina.divoom-gz.com/Channel/DelDeviceClockInfo");
    assert.equal(options.method, "POST");
    return Response.json({ ReturnCode: 0 });
  };
  for (const id of [-1, 0, [clockId], 1.5]) await assert.rejects(cloud.deleteWatchface(deviceId, id, request));
  await cloud.deleteWatchface(deviceId, clockId, request);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].DeviceId, deviceId);
  assert.equal(calls[0].ClockId, clockId);
  for (const ReturnCode of [null, 1, undefined, false]) {
    await assert.rejects(cloud.deleteWatchface(deviceId, clockId, async () => Response.json({ ReturnCode })));
  }
});

function draft() {
  const config = newConfig(clockId);
  config.ItemList = [makeItem({ itemId: "demo-time", front: "#050708" })];
  setExternalRequest(config, "https://example.com/fixture.json", 15);
  const rgb = Uint8Array.from({ length: 64 * 64 * 3 }, (_, i) => (Math.floor(i / 3) + i) % 251);
  const background = encodePixooImage([{ rgb, delay: 120 }]);
  return { name: "PIXOO64 test", config, cover: Uint8Array.of(255, 216, 255, 217), background };
}

test("Anyka cloud BIN encryption preserves the header and decodes to the cached firmware asset", () => {
  const source = draft().background;
  const wire = cloud.encodeCloudBin(Buffer.from(source));
  assert.deepEqual(wire.subarray(0, 6), Buffer.from(source.subarray(0, 6)));
  assert.equal((wire.length - 6) % 16, 0);
  assert.notDeepEqual(wire.subarray(6, 22), Buffer.from(source.subarray(6, 22)));
  const decipher = createDecipheriv("aes-128-cbc", Buffer.from("78hrey23y28ogs89"), Buffer.from("1234567890123456"));
  decipher.setAutoPadding(false);
  const cache = Buffer.concat([wire.subarray(0, 6), decipher.update(wire.subarray(6)), decipher.final()]);
  assert.deepEqual(cache.subarray(0, source.length), Buffer.from(source));
  assert.deepEqual(decodePixooImage(cache).frames[0].rgb, decodePixooImage(source).frames[0].rgb);
});

test("sharing uploads assets, submits to review, then verifies the native device response", async () => {
  let publication;
  const actions = [];
  const request = async (target, options) => {
    const uri = new URL(target);
    if (uri.pathname === "/Upload/UploadUserDialFile") {
      assert.equal(uri.searchParams.get("DeviceId"), String(deviceId));
      const file = options.body.get("upFile");
      actions.push(file.name);
      if (file.name === "background.bin") assert.equal((file.size - 6) % 16, 0);
      return Response.json({ ReturnCode: 0, FileId: file.name === "app-preview.jpg" ? coverRef : assetRef });
    }
    const body = JSON.parse(options.body);
    assert.equal(body.DeviceId, deviceId);
    assert.equal(body.DeviceType, "Divoom");
    actions.push(body.Command);
    if (body.Command === "Channel/GetDeviceClockInfo") {
      return Response.json({ ReturnCode: 0, ClockList: publication ? [publication] : [] });
    }
    if (body.Command === "Channel/Upload_device_clock_info") {
      publication = body;
      assert.equal(body.ClockId, clockId);
      assert.equal(body.DialType, 2);
      assert.equal(body.Status, 2);
      assert.equal(body.GetRawDataUrl, "https://example.com/fixture.json");
      assert.equal(body.RequestTime, 15);
      assert.equal(body.AppList[0].DivoomAppType, 33);
      assert.equal(body.ClassifyId, 62);
      assert.equal(body.DeviceImageId, assetRef);
      assert.equal(body.PreviewImageUrl, coverRef);
      assert.equal(body.ItemList[0].disp, 4);
      assert.equal(body.ItemList[0].font, 34);
      assert.equal(body.ItemList[0].item_id, "demo-time");
      return Response.json({ ReturnCode: 0 });
    }
    if (body.Command === "Device/GetClockInfo") {
      assert.equal(body.ClockId, clockId);
      return Response.json({
        ReturnCode: 0, ClockId: clockId, DeviceImageUrl: assetRef,
        AppList: publication.AppList,
        ItemList: ["0,29,64,5,4,3,1,34,50708,ff0000,0,"]
      });
    }
    assert.equal(body.Command, "Channel/GetUserClockReview");
    assert.equal(body.ClockId, clockId);
    return Response.json({ ReturnCode: 0, ReviewList: [{ IsUser: 0, ReviewDesc: "Pending", UpdateTime: 123 }] });
  };
  assert.deepEqual(await cloud.submit(deviceId, draft(), { shareToOthers: true }, request), {
    ClockId: clockId, Status: 2, ClassifyId: 62, MessageInfo: ""
  });
  assert.deepEqual(actions, [
    "Channel/GetDeviceClockInfo", "app-preview.jpg", "background.bin", "Channel/Upload_device_clock_info",
    "Channel/GetDeviceClockInfo", "Device/GetClockInfo"
  ]);
  assert.deepEqual(await cloud.history(deviceId, clockId, request), [{ actor: 0, description: "Pending", time: 123 }]);
  await assert.rejects(cloud.submit(deviceId, draft(), { isUpdate: true }, request), /更新说明/);
});

test("native device mismatches never report a successful private upload", async () => {
  const targetDevice = deviceId + 1;
  let posted = false;
  const request = async (url, options) => {
    if (options.body instanceof FormData) {
      return Response.json({ ReturnCode: 0, FileId: options.body.get("upFile").name === "background.bin" ? assetRef : coverRef });
    }
    const payload = JSON.parse(options.body);
    if (payload.Command === "Device/GetClockInfo") {
      return Response.json({ ReturnCode: 0, ClockId: clockId, DeviceImageUrl: assetRef, ItemList: [] });
    }
    if (payload.Command === "Channel/Upload_device_clock_info") {
      assert.equal(payload.Status, 0);
      assert.equal(payload.ClassifyId, 0);
      posted = true;
      return Response.json({ ReturnCode: 0 });
    }
    return Response.json({
      ReturnCode: 0,
      ClockList: posted ? [{ ClockId: clockId, Status: 0, PreviewImageUrl: coverRef }] : []
    });
  };
  await assert.rejects(cloud.submit(targetDevice, draft(), { shareToOthers: false }, request), {
    message: /设备接口尚未回读/, acceptedClockId: clockId
  });
});

test("private create and update retain ClockId and verify changed items, assets and request mode", async () => {
  const targetDevice = deviceId + 2;
  const created = draft();
  const updated = draft();
  updated.config.ItemList[0].y = 12;
  updated.config.ItemList[0].front = "#00ff88";
  updated.config.ItemList.push(makeItem({ type: 13, w: 16, h: 16 }));
  updated.elementAssets = { 1: updated.background };
  updated.background = null;
  setExternalRequest(updated.config, "localrequest", 10);
  let saved;
  const requests = [];
  const request = async (target, options) => {
    if (options.body instanceof FormData) {
      const { name } = options.body.get("upFile");
      requests.push(name);
      return Response.json({ ReturnCode: 0, FileId: name.endsWith(".jpg") ? coverRef : assetRef });
    }
    const body = JSON.parse(options.body);
    requests.push(body.Command);
    if (body.Command === "Channel/Upload_device_clock_info") {
      saved = body;
      return Response.json({ ReturnCode: 0 });
    }
    if (body.Command === "Channel/GetDeviceClockInfo") {
      return Response.json({ ReturnCode: 0, ClockList: saved ? [saved] : [] });
    }
    assert.equal(body.Command, "Device/GetClockInfo");
    const rows = saved.ItemList.map(i => [
      i.x, i.y, i.w, i.h, i.disp, i.alig, i.sep, i.font, i.color_1.slice(1), i.color_2.slice(1), i.image_id, i.image_addr
    ].join(","));
    return Response.json({
      ReturnCode: 0, ClockId: saved.ClockId, DeviceImageUrl: saved.DeviceImageId, ItemList: rows, AppList: saved.AppList
    });
  };
  const first = await cloud.submit(targetDevice, created, { shareToOthers: false }, request);
  assert.equal(first.Status, 0);
  assert.equal(saved.ItemList.length, 1);
  assert.equal(saved.DeviceImageId, assetRef);
  await assert.rejects(cloud.submit(targetDevice, updated, { isUpdate: false }, request), /线上已有此 ClockId/);
  await assert.rejects(cloud.submit(targetDevice, updated, { isUpdate: true, messageInfo: "  " }, request), /更新说明/);
  const edit = await cloud.submit(targetDevice, updated, { isUpdate: true, messageInfo: " QA update " }, request);
  assert.deepEqual(edit, { ClockId: clockId, Status: 0, ClassifyId: 0, MessageInfo: "QA update" });
  assert.equal(requests.filter(name => name === "Channel/Upload_device_clock_info").length, 2);
  assert.equal(requests.filter(name => name === "app-preview.jpg").length, 1);
  assert.equal(saved.ItemList[0].y, 12);
  assert.equal(saved.ItemList[0].color_1, "#00ff88");
  assert.equal(saved.ItemList[1].image_addr, assetRef);
  assert.equal(saved.DeviceImageId, "");
  assert.equal(saved.AppList[0].DivoomAppType, 32);
  assert.equal(saved.GetRawDataUrl, "");
});

test("a cloud save rejection identifies the failed operation and return code", async () => {
  const request = async (target, options) => {
    if (options.body instanceof FormData) {
      return Response.json({ ReturnCode: 0, FileId: coverRef });
    }
    if (new URL(target).pathname === "/Channel/GetDeviceClockInfo") {
      return Response.json({ ReturnCode: 0, ClockList: [] });
    }
    assert.equal(new URL(target).pathname, "/Channel/Upload_device_clock_info");
    return Response.json({ ReturnCode: 13, ReturnMessage: "Request data illegal json" });
  };
  await assert.rejects(cloud.submit(deviceId + 3, draft(), {}, request),
    /Channel\/Upload_device_clock_info \(13\).*Request data illegal json/);
});
