import { contentDigest, makeCloudDraft, makeCover, missingElementAssets } from "./pixooShare.js";
import { FIRST_ONLINE_CLOCK_ID, LAST_ONLINE_CLOCK_ID } from "./pixooConfig.js";

export function createOnlineUi({ el, t, selectedDevice, activeDesign, types, save, updateLibrary, status, snapshot, showMissingAssets, selectOnline, localClockIds }) {
  const onlineByDevice = new Map();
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
    return onlineByDevice.get(device?.deviceId)?.get(design?.config.ClockId);
  }

  function libraryStatus(design) {
    const device = selectedDevice();
    const clock = currentClock(design, device);
    if (clock) return statusLabel(clock.Status);
    if (device?.deviceId && !onlineByDevice.has(device.deviceId) && design.uploads?.[device.deviceId]?.clockId === design.config.ClockId) return statusLabel(null);
    return t("localWatch.status.local");
  }

  async function publication(source, elementTypes, includeAutomaticCover) {
    const manualCover = source.appPreview?.blob;
    const cover = manualCover || includeAutomaticCover
      ? await makeCover(manualCover ?? await snapshot(source))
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
    const unavailable = busy || !device?.deviceId || !design;
    const previous = online && design.uploads?.[device.deviceId];
    const state = !unavailable && previous?.clockId === design.config.ClockId && previous.digest
      ? compareDesign(design) : null;
    const noEdits = state && (state.pending || state.digest === previous.digest);
    el("btn-lan-create-on-device").disabled = unavailable || Boolean(noEdits);
    el("btn-lan-share-watchface").disabled = unavailable || !online || Boolean(noEdits);
    el("btn-lan-review-history").disabled = unavailable;
    return state?.ready;
  }

  function updateUi() {
    buttons();
    updateLibrary();
  }

  async function refresh(device = selectedDevice()) {
    if (!device?.deviceId) { updateUi(); return null; }
    try {
      const rows = await window.pixoo64.onlineClocks(device.deviceId);
      const indexed = new Map(rows.map(row => [row.ClockId, row]));
      onlineByDevice.set(device.deviceId, indexed);
      updateUi();
      return indexed;
    } catch (error) {
      onlineByDevice.delete(device.deviceId);
      updateUi();
      throw error;
    }
  }

  async function openReview() {
    const device = selectedDevice();
    const design = activeDesign();
    if (!device?.deviceId || !design) return;
    const dialog = el("lan-review-dialog");
    const id = design.config.ClockId;
    if (!dialog.open) dialog.showModal();
    const request = ++activeRequest;
    el("lan-review-context").textContent = design.name + " · ClockId " + id + " · " + device.name;
    el("lan-review-status").textContent = t("lan.review.statusLoading");
    el("lan-review-status").className = "";
    el("lan-review-status-note").textContent = "";
    el("lan-review-list").replaceChildren();
    el("lan-review-empty").hidden = false;
    el("lan-review-empty").textContent = t("lan.review.loading");
    el("lan-review-refresh").disabled = true;
    const [clocks, notes] = await Promise.allSettled([refresh(device), window.pixoo64.reviewHistory(device.deviceId, id)]);
    if (request !== activeRequest || !dialog.open) return;
    el("lan-review-refresh").disabled = false;
    const clock = clocks.status === "fulfilled" ? clocks.value?.get(id) : null;
    const state = el("lan-review-status");
    state.textContent = clock ? statusLabel(clock.Status) : clocks.status === "fulfilled"
      ? t("lan.review.statusNotListed") : statusLabel(null);
    const style = ({ 0: "private", 1: "pending", 2: "pending", 3: "approved", 4: "rejected" })[clock?.Status];
    if (style) state.className = "lan-review-status--" + style;
    if (clocks.status === "rejected") el("lan-review-status-note").textContent = clocks.reason.message;
    const list = el("lan-review-list");
    if (notes.status === "rejected") {
      el("lan-review-empty").textContent = t("lan.review.loadFailed") + " · " + notes.reason.message;
      return;
    }
    for (const note of notes.value) {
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
    el("lan-review-empty").hidden = notes.value.length > 0;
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
    if (busy || !device?.deviceId || !design || (!apply && !currentClock(design, device))) return;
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
      const existing = clocks.get(originalId);
      if (!stillActive()) return;
      if (!apply && !existing) return;
      if (existing && originalId <= 1103) throw new Error(t("about.open") + " · ClockId > 1103");
      if (!existing && (originalId < FIRST_ONLINE_CLOCK_ID || originalId > LAST_ONLINE_CLOCK_ID)) {
        const used = new Set([...localClockIds(), ...clocks.keys()]);
        let candidate = FIRST_ONLINE_CLOCK_ID;
        while (used.has(candidate) && candidate <= LAST_ONLINE_CLOCK_ID) candidate++;
        if (candidate > LAST_ONLINE_CLOCK_ID) throw new Error(t("pixoo.onlineClockIdsFull"));
        source.config.ClockId = candidate;
      }
      const id = source.config.ClockId;
      const { draft, digest } = await publication(source, elementTypes, true);
      if (!stillActive()) return;
      const previous = source.uploads?.[device.deviceId];
      if (existing && previous?.clockId === id && digest === previous.digest) return;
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
        const result = await window.pixoo64.uploadWatchface(device.deviceId, draft, options);
        const latest = onlineByDevice.get(device.deviceId) ?? clocks;
        latest.set(id, result);
        onlineByDevice.set(device.deviceId, latest);
        design.uploads ||= {};
        design.uploads[device.deviceId] = { clockId: id, digest };
        await save(design);
        comparison = { design, digest };
        status(result.Status === 2 ? t("lan.share.successPublic")
          : t("lan.share.successPrivate"));
        await selectOnline(device, id, !apply);
      } finally {
        layout.inert = false;
        toolbar.inert = false;
      }
    } finally { busy = false; updateUi(); }
  }

  return { buttons, designChanged, libraryStatus, currentClock, refresh, openReview, upload };
}
