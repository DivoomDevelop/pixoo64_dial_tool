import { contentDigest, makeCloudDraft, makeCover, missingElementAssets } from "./pixooShare.js";
import { canUseDesign, uploadFor } from "./localWatchfacesStore.js";
import { FIRST_ONLINE_CLOCK_ID, LAST_ONLINE_CLOCK_ID } from "./pixooConfig.js";

export function createOnlineUi({ el, t, selectedDevice, activeDesign, types, save, updateLibrary, status, snapshot, showMissingAssets, selectOnline, localClockIds }) {
  const onlineByDevice = new Map();
  const clockRequests = new Map();
  let activeRequest = 0;
  let busy = false;
  let editRevision = 0;
  let comparison;

  function statusLabel(code) {
    return ({
      0: t("localWatch.status.private"),
      1: t("localWatch.status.waitingUser"),
      2: t("localWatch.status.waitingAdmin"),
      3: t("localWatch.status.approved"),
      4: t("localWatch.status.rejected")
    })[code] || t("localWatch.status.unknown");
  }

  function currentClock(design, device = selectedDevice()) {
    const upload = uploadFor(design, device?.deviceId);
    return upload && onlineByDevice.get(device.deviceId)?.get(upload.clockId);
  }

  async function confirmDeletion(design, name) {
    if (busy) return false;
    const deviceId = selectedDevice()?.deviceId;
    if (!canUseDesign(design, deviceId)) throw new Error(t("pixoo.selectDeleteDevice"));
    const clockId = uploadFor(design, deviceId)?.clockId;
    if (!clockId) {
      return confirm(t("localWatch.confirmDelete", { name }) + "\n" + t("pixoo.deleteWarning"));
    }
    if (!confirm(t("pixoo.deleteOnline", { name, deviceId, clockId }) + "\n" + t("pixoo.deleteWarning"))) return false;
    busy = true;
    const layout = el("main-layout");
    const toolbar = document.querySelector(".topbar");
    layout.inert = toolbar.inert = true;
    try {
      buttons();
      status("");
      await window.pixoo64.deleteWatchface(deviceId, clockId);
      clockRequests.delete(deviceId);
      onlineByDevice.get(deviceId)?.delete(clockId);
      return true;
    } catch (error) {
      throw new Error(t("pixoo.deleteFailed") + " " + error.message);
    } finally {
      layout.inert = toolbar.inert = false;
      busy = false;
      buttons();
    }
  }

  function libraryStatus(design) {
    const device = selectedDevice();
    const clock = currentClock(design, device);
    if (clock) return statusLabel(clock.Status);
    if (uploadFor(design, device?.deviceId)) return statusLabel(null);
    return t("localWatch.status.local");
  }

  async function publication(source, elementTypes, includeAutomaticCover) {
    const manualCover = source.appPreview?.blob;
    const cover = manualCover || includeAutomaticCover
      ? await makeCover(manualCover ?? await snapshot(source), { automatic: !manualCover })
      : null;
    const draft = await makeCloudDraft(source, elementTypes, cover);
    const previewText = manualCover ? undefined : source.config.ItemList.map(item => item.previewText || "");
    return { draft, digest: await contentDigest(draft, previewText) };
  }

  function compareDesign(design) {
    if (comparison?.design === design) return comparison;
    const state = { design, pending: true };
    comparison = state;
    state.ready = publication(structuredClone(design), types(), false)
      .then(({ digest }) => { state.digest = digest; }, () => {
        // Let the action report invalid or missing assets if the draft cannot be compared.
      })
      .finally(() => {
        state.pending = false;
        if (comparison === state) buttons();
      });
    return state;
  }

  function designChanged() {
    editRevision++;
    comparison = undefined;
    return buttons();
  }

  function buttons() {
    const device = selectedDevice();
    const design = activeDesign();
    const online = currentClock(design, device);
    el("btn-lan-create-on-device").textContent = online ? t("ui.btn.lanApplyWatchfaceConfig")
      : t("ui.btn.lanCreate");
    el("btn-lan-share-watchface").textContent = online ? t("ui.btn.lanUpdateOnline")
      : t("ui.btn.lanShare");
    const unavailable = busy || !device?.deviceId || !canUseDesign(design, device.deviceId);
    const previous = uploadFor(design, device?.deviceId);
    const state = !unavailable && online && previous?.clockId === design.config.ClockId && previous.digest
      ? compareDesign(design) : null;
    const noEdits = state && (state.pending || state.digest === previous.digest);
    el("btn-lan-create-on-device").disabled = unavailable || Boolean(noEdits);
    el("btn-lan-share-watchface").disabled = unavailable || !online || Boolean(noEdits);
    el("btn-lan-review-history").disabled = unavailable || !previous;
    return state?.ready;
  }

  function updateUi() {
    buttons();
    updateLibrary();
  }

  async function refresh(device = selectedDevice()) {
    if (!device?.deviceId) { updateUi(); return null; }
    const id = device.deviceId;
    const request = Symbol();
    clockRequests.set(id, request);
    try {
      const rows = await window.pixoo64.onlineClocks(id);
      const indexed = new Map(rows.map(row => [row.ClockId, row]));
      if (clockRequests.get(id) === request) onlineByDevice.set(id, indexed);
      return indexed;
    } catch (error) {
      if (clockRequests.get(id) === request) onlineByDevice.delete(id);
      throw error;
    } finally {
      if (clockRequests.get(id) === request) {
        clockRequests.delete(id);
        if (selectedDevice()?.deviceId === id) updateUi();
      }
    }
  }

  async function openReview() {
    const device = selectedDevice();
    const design = activeDesign();
    const id = uploadFor(design, device?.deviceId)?.clockId;
    if (busy || !id) return;
    const dialog = el("lan-review-dialog");
    if (!dialog.open) dialog.showModal();
    const request = ++activeRequest;
    const current = () => request === activeRequest && dialog.open && design === activeDesign()
      && device.deviceId === selectedDevice()?.deviceId && uploadFor(design, device.deviceId)?.clockId === id;
    el("lan-review-context").textContent = design.name + " · ClockId " + id + " · " + device.name + " (" + device.deviceId + ")";
    el("lan-review-status").textContent = t("lan.review.statusLoading");
    el("lan-review-status").className = "";
    el("lan-review-status-note").textContent = "";
    el("lan-review-list").replaceChildren();
    el("lan-review-empty").hidden = false;
    el("lan-review-empty").textContent = t("lan.review.loading");
    el("lan-review-refresh").disabled = true;
    // A slow or failed clock list must not block the review comments.
    const state = el("lan-review-status");
    const statusRequest = refresh(device).then(clocks => {
      if (!current()) return;
      const clock = clocks.get(id);
      state.textContent = clock ? statusLabel(clock.Status) : t("lan.review.statusNotListed");
      const style = ({ 0: "private", 1: "pending", 2: "pending", 3: "approved", 4: "rejected" })[clock?.Status];
      if (style) state.className = "lan-review-status--" + style;
    }, error => {
      if (!current()) return;
      state.textContent = statusLabel(null);
      el("lan-review-status-note").textContent = error.message;
    });
    try {
      const notes = await window.pixoo64.reviewHistory(device.deviceId, id);
      if (current()) renderNotes(notes);
    } catch (error) {
      if (current()) el("lan-review-empty").textContent = t("lan.review.loadFailed") + " · " + error.message;
    } finally {
      if (current()) el("lan-review-refresh").disabled = false;
    }
    await statusRequest;
  }

  function renderNotes(notes) {
    const list = el("lan-review-list");
    for (const note of notes) {
      const row = document.createElement("li");
      row.className = note.actor === 1 ? "lan-review-entry--user" : "lan-review-entry--admin";
      const title = document.createElement("strong");
      title.textContent = note.actor === 1 ? t("lan.review.actorUser") : t("lan.review.actorAdmin");
      const detail = document.createElement("span");
      detail.textContent = [note.description, note.time > 0 && new Date(note.time < 1e12 ? note.time * 1000 : note.time)
        .toLocaleString(document.documentElement.lang)].filter(Boolean).join(" · ");
      row.append(title, detail);
      list.append(row);
    }
    el("lan-review-empty").hidden = notes.length > 0;
    el("lan-review-empty").textContent = t("lan.review.noRecord");
  }

  function confirmUpload({ design, device, online, apply }) {
    const dialog = el("lan-upload-dialog");
    const publicBox = el("lan-upload-share-public");
    const message = el("lan-upload-message");
    const note = el("lan-upload-review-note");
    const error = el("lan-upload-message-error");
    const submit = el("lan-upload-submit");
    publicBox.checked = online?.Status > 0;
    message.value = "";
    error.hidden = true;
    el("lan-upload-message-field").hidden = !online;
    el("lan-upload-title").textContent = apply
      ? online ? t("ui.btn.lanApplyWatchfaceConfig") : t("ui.btn.lanCreate")
      : online ? t("ui.btn.lanUpdateOnline") : t("ui.btn.lanShare");
    el("lan-upload-body").textContent = design.name + " · " + device.name + " · ClockId " + design.config.ClockId;
    function refreshNote() {
      note.textContent = publicBox.checked
        ? t("lan.upload.publicNote")
        : t("lan.upload.privateNote");
      error.hidden = true;
    }
    refreshNote();
    submit.textContent = apply ? t("lan.dialog.ok") : t("lan.upload.submit");
    dialog.showModal();
    return new Promise(resolve => {
      let result = null;
      const form = el("lan-upload-form");
      const cancel = el("lan-upload-cancel");
      const onCancel = () => dialog.close();
      function onSubmit(event) {
        event.preventDefault();
        const messageInfo = message.value.trim();
        if (online && !messageInfo) {
          error.hidden = false;
          error.textContent = t("lan.upload.messageRequired");
          message.focus();
          return;
        }
        result = { shareToOthers: publicBox.checked, messageInfo, isUpdate: Boolean(online) };
        dialog.close();
      }
      form.addEventListener("submit", onSubmit);
      cancel.addEventListener("click", onCancel);
      publicBox.addEventListener("change", refreshNote);
      dialog.addEventListener("close", () => {
        form.removeEventListener("submit", onSubmit);
        cancel.removeEventListener("click", onCancel);
        publicBox.removeEventListener("change", refreshNote);
        resolve(result);
      }, { once: true });
    });
  }

  async function upload(apply = false) {
    const device = selectedDevice();
    const design = activeDesign();
    if (busy || !device?.deviceId || !canUseDesign(design, device.deviceId) || (!apply && !currentClock(design, device))) return;
    const source = structuredClone(design);
    const originalId = source.config.ClockId;
    if (!source.config.ItemList.length) throw new Error(t("lan.err.emptyItemList"));
    const elementTypes = types();
    const missing = missingElementAssets(source, elementTypes);
    if (missing.length) {
      showMissingAssets(missing);
      return;
    }
    const revision = editRevision;
    const stillActive = () => design === activeDesign() && design.config.ClockId === originalId && revision === editRevision
      && selectedDevice()?.deviceId === device.deviceId;
    busy = true;
    buttons();
    try {
      const clocks = await refresh(device);
      const previous = uploadFor(source, device.deviceId);
      const existing = previous && clocks.get(previous.clockId);
      if (previous) source.config.ClockId = previous.clockId;
      if (!stillActive()) return;
      if (!apply && !existing) return;
      if (existing && previous.clockId <= 1103) throw new Error(t("about.open") + " · ClockId > 1103");
      const used = !previous && new Set([...localClockIds(source.id), ...clocks.keys()]);
      if (used && (used.has(originalId) || originalId < FIRST_ONLINE_CLOCK_ID || originalId > LAST_ONLINE_CLOCK_ID)) {
        let candidate = FIRST_ONLINE_CLOCK_ID;
        while (used.has(candidate) && candidate <= LAST_ONLINE_CLOCK_ID) candidate++;
        if (candidate > LAST_ONLINE_CLOCK_ID) throw new Error(t("pixoo.onlineClockIdsFull"));
        source.config.ClockId = candidate;
      }
      const id = source.config.ClockId;
      const { draft, digest } = await publication(source, elementTypes, true);
      if (!stillActive()) return;
      if (existing && digest === previous.digest) return;
      const options = await confirmUpload({ design: source, device, online: existing, apply });
      if (!options || !stillActive()) return;
      const layout = el("main-layout");
      const toolbar = document.querySelector(".topbar");
      layout.inert = true;
      toolbar.inert = true;
      status(t("lan.share.busy"));
      try {
        if (id !== originalId) {
          // Keep the confirmed ID for retries if the server saves it before a connection is lost.
          design.config.ClockId = id;
          await save(design);
        }
        if (selectedDevice()?.deviceId !== device.deviceId || activeDesign() !== design) return;
        const result = await window.pixoo64.uploadWatchface(device.deviceId, draft, options);
        clockRequests.delete(device.deviceId);
        if (result.verificationError) {
          design.uploads = { [device.deviceId]: { clockId: id } };
          await save(design);
          throw new Error(result.verificationError);
        }
        const latest = onlineByDevice.get(device.deviceId) ?? clocks;
        latest.set(id, result);
        onlineByDevice.set(device.deviceId, latest);
        design.uploads = { [device.deviceId]: { clockId: id, digest } };
        await save(design);
        comparison = { design, digest };
        status(result.Status === 2 ? t("lan.share.successPublic")
          : t("lan.share.successPrivate"));
        if (selectedDevice()?.deviceId === device.deviceId) await selectOnline(device, id, !apply);
      } finally {
        layout.inert = false;
        toolbar.inert = false;
      }
    } finally { busy = false; updateUi(); }
  }

  return { isBusy: () => busy, buttons, designChanged, libraryStatus, confirmDeletion, currentClock, refresh, openReview, upload };
}
