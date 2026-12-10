import { strict as assert } from "node:assert";
import { test } from "node:test";
import { FIRST_ONLINE_CLOCK_ID, makeItem, newConfig } from "../src/editor/pixooConfig.js";
import { createOnlineUi } from "../src/editor/pixooOnlineUi.js";
import { contentDigest, makeCloudDraft, missingElementAssets } from "../src/editor/pixooShare.js";

const clockId = 20018;
const device = { deviceId: 300001234, name: "PIXOO64" };
const types = new Map([
  [4, { kind: "text" }],
  [55, { kind: "image", slot: 10 }],
  [111, { kind: "image" }]
]);
const design = () => ({ name: "Fixture", config: newConfig(clockId), parts: {} });

test("required part files are checked per element, excluding firmware-provided images", async () => {
  const row = design();
  row.config.ItemList.push(makeItem({ type: 55, w: 32, h: 32, address: "weather.bin" }),
    makeItem({ type: 111 }), makeItem({ type: 55, w: 32, h: 32 }));
  assert.deepEqual(missingElementAssets(row, types), [1, 3]);
  await assert.rejects(makeCloudDraft(row, types, Uint8Array.of(1)), /Missing image assets: #1, #3/);
  row.parts[10] = { blob: new Blob([]) };
  assert.deepEqual(missingElementAssets(row, types), [1, 3]);
  row.parts[10] = { file: "factory-weather.bin" };
  assert.deepEqual(missingElementAssets(row, types), []);
  row.parts[10] = { blob: new Blob([Uint8Array.of(1)]), native: true };
  const draft = await makeCloudDraft(row, types, Uint8Array.of(1));
  assert.deepEqual(Object.keys(draft.elementAssets), ["1", "3"]);
});

test("automatic cover comparisons account for preview text and ignore the live frame", async () => {
  const first = await makeCloudDraft(design(), types, Uint8Array.of(1));
  const later = { ...first, cover: Uint8Array.of(2, 3) };
  assert.equal(await contentDigest(first, [""]), await contentDigest(later, [""]));
  assert.notEqual(await contentDigest(first, [""]), await contentDigest(later, ["12:34"]));
  assert.notEqual(await contentDigest(first), await contentDigest(later));
  assert.notEqual(await contentDigest(first), await contentDigest(first, [""]));
});

class Control extends EventTarget {
  showModal() { queueMicrotask(() => this.onOpen()); }
  close() { this.dispatchEvent(new Event("close")); }
  focus() {}
}

for (const { share, startId } of [
  { share: false, startId: 625 },
  { share: false, startId: clockId },
  { share: true, startId: FIRST_ONLINE_CLOCK_ID + 2 }
]) {
  test(`first create from ClockId ${startId} is ${share ? "submitted for review" : "private"} and enables online updates`, async t => {
    const row = design();
    const assignedId = FIRST_ONLINE_CLOCK_ID + 2;
    row.config.ClockId = startId;
    const controls = new Map();
    function el(id) {
      if (!controls.has(id)) controls.set(id, new Control());
      return controls.get(id);
    }

    const submissions = [];
    const selected = [];
    const missing = [];
    const coverSources = [];
    const snapshots = [];
    const savedIds = [];
    const frame = { width: 64, height: 64 };
    const manual = new Blob(["custom cover"], { type: "image/png" });
    const jpeg = Uint8Array.of(255, 216, 255, 217);
    const occupied = { ClockId: FIRST_ONLINE_CLOCK_ID, Status: 0 };
    let rows = [occupied];
    let refreshes = 0;
    globalThis.window = { pixoo64: {
      onlineClocks: async () => { refreshes++; return rows; },
      uploadWatchface: async (id, draft, options) => {
        assert.equal(id, device.deviceId);
        assert.deepEqual(draft.cover, jpeg);
        assert.equal(draft.config.ClockId, assignedId);
        assert.equal(row.config.ClockId, assignedId);
        submissions.push(options);
        const published = { ClockId: assignedId, Status: options.shareToOthers ? 2 : 0, ClassifyId: share ? 62 : 0 };
        rows = [occupied, published];
        return published;
      }
    } };
    globalThis.createImageBitmap = async source => {
      coverSources.push(source);
      return { width: 64, height: 64, close() {} };
    };
    globalThis.document = {
      querySelector: () => ({}),
      createElement: () => ({
        getContext: () => ({ drawImage() {} }),
        toBlob(callback, mime) {
          assert.equal(mime, "image/jpeg");
          assert.equal(this.width, 60);
          assert.equal(this.height, 60);
          callback(new Blob([jpeg]));
        }
      })
    };
    t.after(() => {
      delete globalThis.window;
      delete globalThis.createImageBitmap;
      delete globalThis.document;
    });

    const ui = createOnlineUi({
      el, t: key => key, selectedDevice: () => device, activeDesign: () => row, types: () => types,
      localClockIds: () => [FIRST_ONLINE_CLOCK_ID + 1],
      save: async record => savedIds.push(record.config.ClockId), updateLibrary: () => {}, status: () => {},
      showMissingAssets: indices => missing.push(indices),
      snapshot: async source => { snapshots.push(source); return frame; },
      selectOnline: async (target, id, onlyIfCurrent) => selected.push([target, id, onlyIfCurrent])
    });
    const uploadButton = el("btn-lan-share-watchface");
    const applyButton = el("btn-lan-create-on-device");
    const form = el("lan-upload-form");
    const shareBox = el("lan-upload-share-public");
    const dialog = el("lan-upload-dialog");
    const submit = () => form.dispatchEvent(new Event("submit", { cancelable: true }));

    ui.buttons();
    assert.equal(uploadButton.disabled, true);
    await ui.upload();
    assert.equal(refreshes, 0);

    row.config.ItemList.push(makeItem({ type: 55, w: 32, h: 32 }));
    await ui.upload(true);
    assert.deepEqual(missing, [[1]]);
    assert.equal(refreshes, 0);
    row.config.ItemList.pop();

    dialog.onOpen = () => {
      shareBox.checked = share;
      shareBox.dispatchEvent(new Event("change"));
      submit();
    };
    await ui.upload(true);
    assert.deepEqual(submissions, [{ shareToOthers: share, messageInfo: "", isUpdate: false }]);
    assert.deepEqual(coverSources, [frame]);
    assert.equal(snapshots.length, 1);
    assert.notEqual(snapshots[0], row);
    assert.equal(row.appPreview, undefined);
    assert.deepEqual(savedIds, startId === assignedId ? [assignedId] : [assignedId, assignedId]);
    assert.deepEqual(selected, [[device, assignedId, false]]);
    assert.equal(uploadButton.disabled, true);
    assert.equal(applyButton.disabled, true);
    assert.equal(uploadButton.textContent, "ui.btn.lanUpdateOnline");
    await ui.designChanged();
    assert.equal(uploadButton.disabled, true);
    assert.equal(applyButton.disabled, true);

    row.config.ItemList.push(makeItem({ type: 55, w: 32, h: 32 }));
    await ui.upload();
    assert.deepEqual(missing, [[1], [1]]);
    assert.equal(submissions.length, 1);
    row.config.ItemList.pop();

    row.appPreview = { blob: manual };
    await ui.designChanged();
    assert.equal(uploadButton.disabled, false);
    assert.equal(applyButton.disabled, false);
    dialog.onOpen = () => {
      el("lan-upload-message").value = "Updated cover";
      submit();
    };
    await ui.upload();
    assert.equal(snapshots.length, 1);
    assert.equal(await coverSources[1].text(), "custom cover");
    assert.deepEqual(submissions[1], { shareToOthers: share, messageInfo: "Updated cover", isUpdate: true });
    assert.deepEqual(selected, [[device, assignedId, false], [device, assignedId, true]]);
    assert.equal(uploadButton.disabled, true);
    assert.equal(applyButton.disabled, true);
  });
}
