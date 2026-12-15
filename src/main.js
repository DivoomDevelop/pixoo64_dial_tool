import "./styles.css";
import "./pixoo.css";
import { version as editorVersion } from "../package.json";
import { setupUpdates } from "./updateUi.js";
import {
  BUNDLED_STARTER_WATCHFACE_ID, canUseDesign, uploadFor, getLastActiveId, initializeWatchfacesStore, listWatchfaces,
  newWatchfaceId, removeWatchface, setLastActiveId, upsert
} from "./editor/localWatchfacesStore.js";
import {
  fetchFirmware, frameBitmap, loadLocalAsset
} from "./editor/pixooAssets.js";
import {
  FIRST_LOCAL_CLOCK_ID, MAX_CLOCK_ID, SCREEN_SIZE, makeItem, newConfig, readConfig, readExternalRequest,
  readUserMessage, setExternalRequest, setUserMessage, writeConfig
} from "./editor/pixooConfig.js";
import { decodePixooImage } from "./editor/pixooImage.js";
import { imageFrameRule, imageMinimumSize } from "./editor/pixooImageRules.js";
import { PixooItemError } from "./editor/pixooItemError.js";
import { createPreviewLoader, previewScene } from "./editor/pixooPreview.js";
import { transformItem } from "./editor/pixooTransform.js";
import { getBytes, jsonBytes, makeArchive, openDesignFiles } from "./editor/pixooPackage.js";
import { createOnlineUi } from "./editor/pixooOnlineUi.js";
import { renderPixooRequestHelp } from "./editor/pixooRequestHelp.js";
import { getLanguage, getLocaleCode, LANGUAGE_OPTIONS, lookup, resolveInitialLanguage, setLanguage, t } from "./i18n/index.js";
import { editorLabels } from "./i18n/editor.js";
import { displayNamesEn } from "./i18n/astro.js";

const el = (id) => document.getElementById(id);
const canvas = el("watchface-canvas");
const stage = el("preview-stage");
const surface = el("preview-surface");
const selectionBox = el("item-selection");
let twelveHour = localStorage.getItem("pixoo64-hours") === "12";
const button = (label, action, className = "btn-ghost") => {
  const node = document.createElement("button");
  node.type = "button";
  node.className = className;
  node.textContent = label;
  node.addEventListener("click", protect(action));
  return node;
};

let catalog;
let types = new Map();
let loadScene;
let design;
let currentTemplate;
let mode = "local";
let selection = -1;
let listSelectedItem = null;
let prepared = null;
let generation = 0;
let templateGeneration = 0;
let previewStart = performance.now();
let drag;
let previewUrl = "";
let devices = [];
const selectedDevice = () => devices.find(record => record.ip === el("select-lan-device").value);
const online = createOnlineUi({
  el, t, selectedDevice, activeDesign: () => mode === "local" ? design : null, types: () => types,
  localClockIds: exceptId => visibleDesigns().filter(row => row.id !== exceptId)
    .map(row => uploadFor(row, selectedDevice()?.deviceId)?.clockId ?? row.config.ClockId),
  save: async (row) => {
    if (row === design && canUseDesign(row, selectedDevice()?.deviceId)) {
      renderWorkspace();
      await persist();
    } else {
      await upsert(structuredClone(row));
      if (row === design) await restoreDesign();
    }
  },
  updateLibrary: renderLibrary, status,
  snapshot: async (row) => snapshot(row, await loadScene(row)),
  showMissingAssets: (indices) => {
    const items = indices.map(index => {
      const item = design.config.ItemList[index];
      return "#" + index + " " + (item.info || displayName(item.type));
    });
    selectItem(indices[0]);
    status(t("pixoo.missingElementFiles", { items: items.join(" · ") }), true);
    el("item-image-file")?.focus();
  },
  selectOnline: async (device, id, onlyIfCurrent) => {
    const token = el("lan-token").value.trim();
    const result = await window.pixoo64.selectClock(device.ip, device.hardware, token, id, onlyIfCurrent);
    if (!onlyIfCurrent) {
      status(result.confirmed ? t("lan.success.setClockSelectId", { id }) : t("lan.dialog.title") + " · " + id);
    }
  }
});
const thumbnails = new Map();
const templateRows = new Map();

function status(message, error = false) {
  const output = el("workspace-status");
  output.hidden = !message;
  output.textContent = message;
  output.classList.toggle("workspace-error", error);
}

function protect(action) {
  return async (...args) => {
    try { await action(...args); }
    catch (error) {
      status(error instanceof PixooItemError ? error.format(displayName) : error.message || String(error), true);
    }
  };
}

function renderDeviceList() {
  const select = el("select-lan-device");
  const active = select.value;
  select.replaceChildren(new Option(t("pixoo.selectDevice"), ""));
  for (const device of devices) {
    select.add(new Option(device.name + " · " + device.hardware + " · " + device.ip, device.ip));
  }
  select.add(new Option(t("pixoo.manualDevice"), "__settings__"));
  select.value = devices.some((device) => device.ip === active) ? active : "";
}

const renderUpdates = setupUpdates(el, getLocaleCode, async () => {
  if (online.isBusy() || el("btn-device-preview").disabled) return false;
  await persist();
  return true;
});

function applyLanguage() {
  document.documentElement.lang = getLocaleCode();
  for (const [id, key] of Object.entries(editorLabels)) el(id).textContent = t(key);
  el("app-title").textContent += " v" + editorVersion;
  el("about-version-line").textContent = "v" + editorVersion;
  document.title = el("app-title").textContent;
  renderUpdates();
  el("app-mode-strip").setAttribute("aria-label", t("ui.aria.appModeTabs"));
  el("txt-request-url").placeholder = "https://example.com/watchface.json · localrequest";
  el("select-lang").value = getLanguage();
  renderDeviceList();
  const hours = el("preview-hours");
  hours.replaceChildren(new Option("24 h", "24"), new Option("12 h", "12"));
  hours.value = twelveHour ? "12" : "24";
  online.buttons();
  if (!catalog) return;
  el("template-hint").textContent = t("ui.sec.templateCategory") + " (" + catalog.templates.length + ")";
  el("browse-template-toolbar-hint").textContent = t("browseTemplate.toolbarHint");
  renderLibrary();
  if (mode === "template") renderTemplates();
  renderWorkspace();
}

function templateName(id) {
  return t("pixoo.watchface") + " #" + id;
}

const starterNames = new Set(["PIXOO64 入门表盘", "PIXOO64 Starter",
  ...LANGUAGE_OPTIONS.map(({ locale }) => "PIXOO64 · " + lookup(locale, "pixoo.starter"))]);

function designName(row) {
  if (row.id === BUNDLED_STARTER_WATCHFACE_ID && starterNames.has(row.name)) return "PIXOO64 · " + t("pixoo.starter");
  return row.name;
}

function displayName(type) {
  const meta = types.get(type);
  if (!meta) return t("ui.sec.items") + " #" + type;
  const label = getLocaleCode().startsWith("zh") ? meta.label
    : displayNamesEn[type] || meta.name.replace(/_/g, " ").toLowerCase();
  return label + " (" + type + ")";
}

function clockIdForNewDesign() {
  const ids = new Set(listWatchfaces().map((row) => row.config.ClockId));
  let id = FIRST_LOCAL_CLOCK_ID;
  while (ids.has(id)) id++;
  return id;
}

function applySize() {
  const range = el("input-zoom");
  el("txt-zoom").textContent = range.value + "%";
  const size = mode === "local" ? Math.round(SCREEN_SIZE * Number(range.value) / 100)
    : Math.max(64, Math.min(640, stage.clientWidth - 36, stage.clientHeight - 36));
  canvas.style.width = size + "px";
  canvas.style.height = size + "px";
}

function drawCanvas() {
  previewScene(canvas, design, prepared, new Date(), performance.now() - previewStart,
    !getLocaleCode().startsWith("zh"), twelveHour);
}

function redraw() {
  drawCanvas();
  const item = mode === "local" && design?.config.ItemList[selection];
  selectionBox.hidden = !item || item.w <= 0 || item.h <= 0;
  if (selectionBox.hidden) return;
  const percent = value => value / SCREEN_SIZE * 100 + "%";
  Object.assign(selectionBox.style, {
    left: percent(item.x), top: percent(item.y), width: percent(item.w), height: percent(item.h)
  });
}

async function prepare() {
  if (!design || !loadScene) return;
  const token = ++generation;
  const scene = await loadScene(design);
  if (token !== generation) return;
  prepared = scene;
  if (scene.errors.length) {
    status([...new Set(scene.errors)].join(", "), true);
  }
  refreshAssetPreviews();
  redraw();
}

function thumbnailForDesign(row) {
  return thumbnails.get(row.id) || row.thumbnail || "";
}

function libraryThumb(row) {
  const frame = document.createElement("div");
  frame.className = "local-watch-thumb";
  const source = thumbnailForDesign(row);
  if (source) {
    const img = document.createElement("img");
    img.alt = "";
    img.src = source;
    frame.append(img);
  } else frame.textContent = "64 × 64";
  return frame;
}

function visibleDesigns() {
  const deviceId = selectedDevice()?.deviceId;
  return listWatchfaces().filter(row => canUseDesign(row, deviceId));
}

function restoreDesign() {
  const rows = visibleDesigns();
  const lastId = getLastActiveId();
  return showDesign(structuredClone(rows.find(row => row.id === lastId) || rows[0] || null));
}

async function deviceChanged() {
  const review = el("lan-review-dialog");
  if (review.open) review.close();
  if (mode === "local" && !canUseDesign(design, selectedDevice()?.deviceId)) {
    await restoreDesign();
  } else {
    renderLibrary();
    online.buttons();
  }
  await online.refresh();
}

function renderLibrary() {
  const list = el("local-watchface-list");
  list.replaceChildren();
  for (const row of visibleDesigns()) {
    const node = document.createElement("li");
    node.classList.toggle("active", mode === "local" && row.id === design?.id);
    const open = button("", async () => showDesign(structuredClone(row), node), "local-watch-row-main");
    const meta = document.createElement("div");
    meta.className = "local-watch-meta";
    const title = document.createElement("span");
    title.className = "template-id";
    title.textContent = designName(row);
    const updated = document.createElement("time");
    updated.className = "local-watch-date";
    updated.textContent = new Date(row.updatedAt).toLocaleString(document.documentElement.lang);
    updated.dateTime = new Date(row.updatedAt).toISOString();
    const badge = document.createElement("span");
    badge.className = "local-watch-status";
    badge.textContent = online.libraryStatus(row);
    meta.append(title, badge, updated);
    open.append(libraryThumb(row), meta);
    const actions = document.createElement("div");
    actions.className = "btn-row local-watch-row-actions";
    actions.append(
      button(t("pixoo.rename"), async () => {
        const name = await askName(t("pixoo.rename"), designName(row));
        if (!name) return;
        if (design?.id === row.id) { design.name = name; await persist(); }
        else await upsert({ ...row, name, updatedAt: Date.now() });
        renderWorkspace();
        renderLibrary();
      }, "btn-ghost btn-compact"),
      button(t("localWatch.duplicateBtn"), async () => {
        await addDesign(structuredClone(design?.id === row.id ? design : row), t("pixoo.copyOf", { name: designName(row) }));
      }, "btn-ghost btn-compact"),
      button(t("ui.btn.del"), async () => {
        if (!await online.confirmDeletion(row, designName(row))) return;
        await removeWatchface(row.id);
        thumbnails.delete(row.id);
        if (design?.id === row.id) await restoreDesign();
        else renderLibrary();
      }, "btn-ghost btn-compact local-watch-delete")
    );
    node.append(open);
    if (uploadFor(row, selectedDevice()?.deviceId)) {
      node.append(button(t("ui.btn.lanReviewHistory"), async () => {
        const preview = design?.id !== row.id && showDesign(structuredClone(row), node);
        await Promise.all([preview, design?.id === row.id && online.openReview()]);
      }, "btn-ghost btn-compact"));
    }
    node.append(actions);
    list.append(node);
  }
}

async function addDesign(value, name, keepClockId = false) {
  const config = structuredClone(value?.config || newConfig(clockIdForNewDesign()));
  if (!keepClockId) config.ClockId = clockIdForNewDesign();
  const next = {
    ...value, uploads: {}, id: newWatchfaceId(), name, config, updatedAt: Date.now(), thumbnail: ""
  };
  await upsert(next);
  switchMode("local", false);
  await showDesign(structuredClone(next));
  await persist();
}

function askName(title, initial) {
  const dialog = el("local-save-named-dialog");
  const input = el("local-save-named-input");
  el("local-save-named-title").textContent = title;
  el("local-save-named-body").hidden = true;
  el("local-save-named-later").hidden = true;
  el("local-save-named-cancel").hidden = false;
  input.value = initial || "";
  dialog.showModal();
  input.select();
  return new Promise((resolve) => {
    let value = "";
    const submit = () => {
      if (!input.value.trim()) { input.focus(); return; }
      value = input.value.trim();
      dialog.close();
    };
    const close = () => dialog.close();
    const keydown = (event) => {
      if (event.key === "Enter") { event.preventDefault(); submit(); }
    };
    el("local-save-named-submit").addEventListener("click", submit);
    el("local-save-named-cancel").addEventListener("click", close);
    input.addEventListener("keydown", keydown);
    dialog.addEventListener("close", () => {
      el("local-save-named-submit").removeEventListener("click", submit);
      el("local-save-named-cancel").removeEventListener("click", close);
      input.removeEventListener("keydown", keydown);
      resolve(value);
    }, { once: true });
  });
}

function snapshot(row = design, scene = prepared) {
  const copy = document.createElement("canvas");
  copy.width = copy.height = SCREEN_SIZE;
  previewScene(copy, row, scene, new Date(), performance.now() - previewStart, !getLocaleCode().startsWith("zh"), twelveHour);
  return copy;
}

async function persist() {
  if (mode !== "local" || !design) return;
  const target = design;
  online.designChanged();
  target.updatedAt = Date.now();
  if (prepared) {
    target.thumbnail = snapshot().toDataURL("image/png");
    if (!target.appPreview?.blob) refreshAppPreview(target.thumbnail);
  }
  const stored = structuredClone(target);
  await upsert(stored);
  if (design === target) renderLibrary();
}

async function showDesign(row, libraryItem) {
  if (mode === "local" && row) {
    const deviceId = selectedDevice()?.deviceId;
    if (!canUseDesign(row, deviceId)) return;
    const upload = uploadFor(row, deviceId);
    if (upload) row.config.ClockId = upload.clockId;
  }
  status("");
  generation++;
  design = row;
  selection = -1;
  prepared = null;
  previewStart = performance.now();
  if (mode === "local" && row) setLastActiveId(row.id);
  renderWorkspace();
  if (libraryItem) {
    el("local-watchface-list").querySelector("li.active")?.classList.remove("active");
    libraryItem.classList.add("active");
  } else {
    renderLibrary();
  }
  redraw();
  await prepare();
}

async function loadTemplate(row) {
  const token = ++templateGeneration;
  status("");
  currentTemplate = row;
  el("btn-apply-template").disabled = true;
  renderTemplateSelection();
  const response = await fetchFirmware(row.config);
  const config = readConfig(await response.json());
  if (token !== templateGeneration || mode !== "template") return;
  const parts = Object.fromEntries(Object.entries(row.images).map(([slot, file]) => [slot, { file, name: file }]));
  await showDesign({
    name: templateName(row.id), config, parts,
    background: row.background ? { file: row.background, name: row.background } : null
  });
  if (token === templateGeneration && mode === "template") el("btn-apply-template").disabled = false;
}

const thumbObserver = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    thumbObserver.unobserve(entry.target);
    const img = entry.target;
    const file = img.dataset.asset;
    const load = async () => {
      let source = thumbnails.get(file);
      if (!source) {
        const response = await fetchFirmware(file);
        const first = decodePixooImage(new Uint8Array(await response.arrayBuffer()), 1);
        source = frameBitmap(first.frames[0].rgb, first.width, first.height).toDataURL("image/png");
        thumbnails.set(file, source);
      }
      img.src = source;
    };
    load().catch(() => { img.remove(); });
  }
});

function renderTemplateSelection() {
  for (const [id, row] of templateRows) row.classList.toggle("active", id === currentTemplate?.id);
}

function renderTemplates() {
  const list = el("template-list");
  thumbObserver.disconnect();
  list.replaceChildren();
  templateRows.clear();
  for (const row of catalog.templates) {
    const node = document.createElement("li");
    node.className = "template-row-thumb";
    node.tabIndex = 0;
    const preview = document.createElement("div");
    preview.className = "template-thumb-preview";
    if (row.background) {
      const img = document.createElement("img");
      img.alt = "";
      img.dataset.asset = row.background;
      preview.append(img);
      thumbObserver.observe(img);
    }
    const label = document.createElement("span");
    label.className = "template-thumb-text";
    const name = document.createElement("strong");
    name.className = "template-id";
    name.textContent = templateName(row.id);
    label.append(name);
    node.append(preview, label);
    const activate = protect(() => loadTemplate(row));
    node.addEventListener("click", activate);
    node.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void activate(); }
    });
    templateRows.set(row.id, node);
    list.append(node);
  }
  renderTemplateSelection();
}

function switchMode(next, load = true) {
  if (mode === next && load) return;
  if (next === "local") templateGeneration++;
  mode = next;
  const isLocal = mode === "local";
  el("main-layout").classList.toggle("layout-mode-local", isLocal);
  el("main-layout").classList.toggle("layout-mode-template", !isLocal);
  el("panel-local-shell").hidden = !isLocal;
  el("panel-template-shell").hidden = isLocal;
  el("right-editor-panel").hidden = !isLocal;
  el("topbar-shell-local-only").hidden = !isLocal;
  el("browse-template-toolbar-hint").hidden = isLocal;
  for (const id of ["local", "template"]) {
    const tab = el("app-mode-" + id);
    tab.classList.toggle("app-mode-strip__btn-active", mode === id);
    tab.setAttribute("aria-selected", String(mode === id));
  }
  if (!load) return;
  if (isLocal) {
    void protect(restoreDesign)();
  } else {
    design = null;
    prepared = null;
    generation++;
    renderTemplates();
    void protect(() => loadTemplate(currentTemplate || catalog.templates[0]))();
  }
  applySize();
}

function hitItem(items, point) {
  // Prefer a manual list choice, then the smallest box, breaking ties in paint order.
  let hit = -1;
  let minArea = Infinity;
  for (const [index, item] of items.entries()) {
    const { x, y, w, h } = item;
    if (point.x < x || point.x >= x + w || point.y < y || point.y >= y + h) continue;
    if (item === listSelectedItem) return index;
    if (w * h <= minArea) {
      hit = index;
      minArea = w * h;
    }
  }
  return hit;
}

function renderItemList() {
  const list = el("item-list");
  list.replaceChildren();
  const items = design?.config.ItemList || [];
  if (items[selection] !== listSelectedItem) listSelectedItem = null;
  el("txt-item-count").textContent = String(items.length);
  for (const [index, item] of items.entries()) {
    const row = document.createElement("li");
    row.classList.toggle("active", index === selection);
    row.tabIndex = 0;
    const mark = document.createElement("span");
    mark.className = "idx";
    mark.textContent = "#" + index;
    const label = document.createElement("span");
    label.className = "disp-label";
    label.textContent = item.info || displayName(item.type);
    row.append(mark, label);
    row.addEventListener("click", () => {
      listSelectedItem = item;
      selectItem(index);
    });
    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); row.click(); }
    });
    list.append(row);
  }
  el("btn-add-item").disabled = !design;
  el("btn-dup-item").disabled = selection < 0;
  el("btn-del-item").disabled = selection < 0;
  el("btn-item-up").disabled = selection <= 0;
  el("btn-item-down").disabled = selection < 0 || selection >= items.length - 1;
}

function selectItem(index) {
  selection = index;
  renderItemList();
  renderItemEditor();
  redraw();
}

async function changeItem(item, key, value, reload) {
  if (design?.config.ItemList[selection] !== item) return;
  const minimum = imageMinimumSize(key === "type" ? value : item.type);
  if (minimum && key === "type") {
    item.w = Math.max(item.w, minimum.width);
    item.h = Math.max(item.h, minimum.height);
  }
  item[key] = value;
  if (key === "info") renderItemList();
  if (reload) {
    renderItemList();
    renderItemEditor();
  }
  if (reload) {
    refreshRequestFields();
    await prepare();
  }
  await persist();
  redraw();
}

function renderItemEditor() {
  const editor = el("item-editor");
  editor.replaceChildren();
  const item = design?.config.ItemList[selection];
  if (!item) {
    const hint = document.createElement("p");
    hint.className = "hint editor-field full";
    hint.textContent = t("pixoo.chooseItem");
    editor.append(hint);
    return;
  }
  const type = types.get(item.type);
  function field(key, label, options) {
    const row = el("tpl-editor-field").content.firstElementChild.cloneNode(true);
    row.querySelector(".k").textContent = label;
    let input = row.querySelector("input");
    if (options.values) {
      const select = document.createElement("select");
      for (const [value, name] of options.values) select.add(new Option(name, value));
      if (!Array.from(select.options).some((entry) => entry.value === String(item[key]))) {
        select.add(new Option(String(item[key]), item[key]));
      }
      input.replaceWith(select);
      input = select;
    } else {
      input.type = options.type || "text";
      if (options.type === "number") {
        input.min = Math.min(options.min, item[key]);
        input.max = Math.max(options.max, item[key]);
        input.step = 1;
      }
    }
    input.value = item[key] ?? "";
    input.dataset.key = key;
    row.classList.toggle("full", Boolean(options.full));
    input.addEventListener("change", protect(async () => {
      if (!input.checkValidity() || (options.numeric && input.value === "")) {
        input.reportValidity();
        input.value = item[key];
        return;
      }
      if (key === "address" && (/[,\x00-\x20]/.test(input.value.trim()) ||
          new TextEncoder().encode(input.value.trim()).length > 51)) {
        input.value = item[key];
        throw new Error(t("pixoo.invalidAddress"));
      }
      await changeItem(item, key, options.numeric ? Number(input.value) : input.value.trim(), Boolean(options.reload));
    }));
    if (options.type === "color") {
      const picker = document.createElement("div");
      picker.className = "color-palette-editor";
      const top = document.createElement("div");
      top.className = "color-picker-row";
      const hex = document.createElement("span");
      hex.className = "color-hex-value";
      const palette = document.createElement("div");
      palette.className = "color-swatch-list";
      const colors = [
        "#ffffff", "#000000", "#ff0000", "#00ff00", "#0000ff", "#ffff00",
        "#ff00ff", "#00ffff", "#ff8c00", "#8a2be2", "#00bcd4", "#8fd2ff",
        "#90ee90", "#ffd700", "#ffa7c4", "#7f8c8d", "#2c3e50", "#e74c3c"
      ];
      for (const value of colors) {
        const swatch = button("", () => {
          input.value = value;
          input.dispatchEvent(new Event("input"));
          input.dispatchEvent(new Event("change"));
        }, "color-swatch-btn");
        swatch.title = value.toUpperCase();
        swatch.setAttribute("aria-label", swatch.title);
        swatch.style.backgroundColor = value;
        palette.append(swatch);
      }
      const update = () => {
        hex.textContent = input.value.toUpperCase();
        for (const swatch of palette.children) swatch.classList.toggle("active", swatch.title === hex.textContent);
      };
      input.classList.add("color-picker");
      input.addEventListener("input", update);
      input.replaceWith(picker);
      top.append(input, hex);
      picker.append(top, palette);
      update();
    } else if (options.slider) {
      const box = document.createElement("div");
      box.className = "sep-control-editor";
      const slider = document.createElement("input");
      slider.type = "range";
      slider.className = "sep-control-slider";
      slider.min = input.min;
      slider.max = input.max;
      slider.step = input.step;
      slider.value = input.value;
      slider.setAttribute("aria-label", label);
      slider.addEventListener("input", () => { input.value = slider.value; });
      slider.addEventListener("change", () => input.dispatchEvent(new Event("change")));
      input.addEventListener("input", () => { slider.value = input.value; });
      input.replaceWith(box);
      box.append(input, slider);
    }
    editor.append(row);
    return input;
  }

  field("itemId", t("editor.itemId"), { full: true });
  field("info", t("editor.info"), { full: true });
  const typeGroups = [
    ["clock", t("disp.cat.timeDate")],
    ["weather", t("disp.cat.weather")],
    ["network", t("disp.cat.appNet")],
    ["image", t("disp.cat.image")],
    ["text", t("disp.cat.text")]
  ];
  function groupFor({ name, kind }) {
    if (/^(WEATHER|TOMMOROW|AFTER_TOM|THREE_DAY|FOUR_DAY|TODAY|TEMP|WIND|VISIBILITY|NOISE_HUMI|SUNRISE|SUNSET|TIDAL)/.test(name)) return "weather";
    if (/^(APP_|NET|RSS_|STOCK_|SPOTIFY_|DIVOOM_USER)/.test(name)) return "network";
    if (/^(CHINA_|SINGLE_WORLD_TIME|FIVE_MIN_|AM_PM_)|(?:^|_)(SECOND|MIN|HOUR|MONTH|MON|MDAY|DAY|WEEK|YEAR)(?:_|$)/.test(name)
        && name !== "DAY_NIGHT_FLAG") return "clock";
    return kind === "image" ? "image" : "text";
  }
  const choices = catalog.types.filter((meta) => meta.implemented);
  const sections = typeGroups.map(([value, name]) => ({
    value, name, types: choices.filter((meta) => groupFor(meta) === value)
  }));
  const withCount = (name, count) => name + " (" + count + ")";
  const picker = document.createElement("div");
  picker.className = "disp-picker-row editor-field full";
  const group = document.createElement("select");
  group.className = "disp-picker-category";
  group.add(new Option(withCount(t("pixoo.allItems"), choices.length), "all"));
  for (const { value, name, types } of sections) {
    if (types.length) group.add(new Option(withCount(name, types.length), value));
  }
  const display = document.createElement("select");
  display.id = "item-display-type";
  display.dataset.key = "type";
  display.className = "disp-picker-item";
  function listTypes() {
    group.title = group.selectedOptions[0]?.textContent || "";
    display.replaceChildren();
    const all = group.value === "all";
    for (const section of sections) {
      if (!section.types.length || (!all && section.value !== group.value)) continue;
      const options = section.types.map(({ id }) => new Option(displayName(id), id));
      if (all) {
        const optgroup = document.createElement("optgroup");
        optgroup.label = section.name;
        optgroup.append(...options);
        display.append(optgroup);
      } else {
        display.append(...options);
      }
    }
    if (all && !type?.implemented) {
      display.prepend(new Option(displayName(item.type) + " · " + t("disp.cat.currentValue"), item.type));
    }
    if (Array.from(display.options).some(({ value }) => value === String(item.type))) {
      display.value = item.type;
    } else {
      const placeholder = new Option(t("editor.dispPickItem"), "", true, true);
      placeholder.disabled = true;
      display.prepend(placeholder);
      display.value = "";
    }
    display.title = display.selectedOptions[0]?.textContent || "";
  }
  group.addEventListener("change", listTypes);
  display.addEventListener("change", protect(() => {
    if (display.value !== "") return changeItem(item, "type", Number(display.value), true);
  }));
  listTypes();
  for (const [select, title] of [
    [group, t("editor.dispPickCategory")],
    [display, t("help.element") + " (type)"]
  ]) {
    const label = el("tpl-editor-field").content.firstElementChild.cloneNode(true);
    label.querySelector(".k").textContent = title;
    label.querySelector("input").replaceWith(select);
    picker.append(label);
  }
  editor.append(picker);
  const num = (key, label, min, max) => field(key, label, { type: "number", min, max, numeric: true });
  const image = type?.kind === "image";
  if (!image) {
    const fontInput = field("font", t("editor.font"), {
      values: catalog.fonts.map((font) => [
        font.id, "#" + font.id + " · " + font.width + "×" + font.height + " · " +
          (font.type ? t("pixoo.image") : t("pixoo.matrix")) + (font.asset ? "" : " · " + t("font.pending.reasonFileMissing"))
      ]),
      full: true, numeric: true, reload: true
    });
    const font = catalog.fonts.find(entry => entry.id === item.font);
    const charset = document.createElement("span");
    charset.id = "item-font-charset";
    charset.className = "font-charset";
    if (font?.type === 1 && font.charset) {
      const characters = font.charset.slice(0, font.glyphCount);
      charset.textContent = (font.asset ? t("pixoo.charset") : t("pixoo.configureCharset"))
        + " · " + Array.from(characters, (char) => char === " " ? "␠" : char).join(" ");
    } else if (font?.type === 0 && font.glyphCount) {
      const end = (font.glyphCount - 1).toString(16).toUpperCase().padStart(4, "0");
      charset.textContent = t("pixoo.fontRange", { range: "U+0000–U+" + end });
    } else {
      charset.textContent = t("font.select.noMeta");
    }
    const fontLabel = fontInput.previousElementSibling;
    fontLabel.id = "item-font-label";
    fontInput.setAttribute("aria-labelledby", fontLabel.id);
    fontInput.setAttribute("aria-describedby", charset.id);
    fontInput.after(charset);
    const text = field("previewText", t("editor.previewText"), { full: true });
    text.placeholder = t("pixoo.previewTextHint");
  }
  num("x", "X", -63, 63);
  num("y", "Y", -63, 63);
  num("w", t("editor.w"), 0, 64);
  num("h", t("editor.h"), 0, 64);
  if (item.type >= 118 && item.type <= 123) {
    const hint = document.createElement("div");
    hint.className = "editor-field full asset-frame-rule";
    hint.textContent = t("pixoo.legacyRequest");
    editor.append(hint);
  }
  if (!image) {
    field("align", t("editor.align").replace("(alig)", "(align)"), {
      values: [
        [4, t("editor.align.left")], [5, t("editor.align.right")], [3, t("editor.align.center")],
        [0, t("pixoo.scroll")], [1, t("pixoo.singleLine")],
        [2, t("pixoo.multiline")], [6, t("pixoo.calendar")]
      ], numeric: true
    });
    field("sep", t("editor.sep"), { type: "number", min: -16, max: 64, numeric: true, slider: true });
    field("front", t("editor.color1").replace(/\s*\(color_1\)/, ""), { type: "color" });
    field("back", t("pixoo.shadow"), { type: "color" });
  }
  if (type?.kind === "image" || item.imageId || item.address) {
    num("imageId", "ImageId", 0, 2147483647);
    field("address", t("pixoo.imageAddress"), { full: true });
    if (type?.kind === "image" && type.slot === undefined) {
      const rule = renderFrameHint(item.type);
      if (rule) editor.append(rule);
    }
  }
  if ([49, 56].includes(item.type)) {
    const row = document.createElement("label");
    row.className = "editor-field full";
    const label = document.createElement("span");
    label.className = "k";
    label.textContent = t("disp.cat.text");
    const text = document.createElement("textarea");
    text.value = readUserMessage(design.config);
    text.rows = 2;
    text.addEventListener("change", protect(async () => {
      if (new TextEncoder().encode(text.value).length > 240) {
        text.value = readUserMessage(design.config);
        throw new Error(t("disp.cat.text") + " · 240 UTF-8 bytes (max)");
      }
      setUserMessage(design.config, text.value);
      redraw();
      await persist();
    }));
    row.append(label, text);
    editor.append(row);
  }
  if (type?.slot !== undefined) renderPartPicker(editor, item.type, type.slot);
}

function renderFrameHint(type, asset) {
  const rule = imageFrameRule(type);
  const minimum = imageMinimumSize(type);
  if (!rule && !minimum) return null;
  const hint = document.createElement("div");
  hint.className = "editor-field full asset-frame-rule";
  if (minimum) {
    const size = minimum.width + "×" + minimum.height;
    hint.textContent = t("pixoo.minImageSize", { size });
    return hint;
  }
  const order = rule.orderKey ? t(rule.orderKey) : "AM, PM";
  hint.textContent = t("editor.asset.ruleMultiple", { n: rule.multiple }) + " " + t("pixoo.frameOrder", { order });
  if (type === 68) {
    hint.textContent += " " + t("pixoo.shortSeconds");
  }
  if (asset) {
    const count = document.createElement("span");
    hint.append(count);
    void getBytes(asset).then(bytes => {
      const frames = decodePixooImage(bytes).frames.length;
      count.textContent = t("editor.asset.frameCount", { count: frames });
      if (frames % rule.multiple) {
        count.textContent += " · " + t("editor.asset.validationFail", { rule: rule.multiple, actual: frames });
        count.className = "asset-frame-warning";
      }
    }).catch(() => {
      count.textContent = t("editor.asset.frameUnknown");
    });
  }
  return hint;
}

function renderPartPicker(editor, type, slot) {
  const box = document.createElement("div");
  box.className = "editor-field full asset-file-editor";
  const head = document.createElement("div");
  head.className = "asset-file-head";
  const title = document.createElement("span");
  title.className = "k";
  title.textContent = t("pixoo.image") + " · " + displayName(design.config.ItemList[selection].type);
  const asset = design.parts?.[slot];
  const clear = button(t("editor.asset.clear"), async () => {
    delete design.parts[slot];
    renderItemEditor();
    await prepare();
    await persist();
  });
  clear.disabled = !asset;
  head.append(title, clear);
  const hint = document.createElement("div");
  hint.className = "asset-pick-hint";
  hint.textContent = t("pixoo.assetFormats");
  const file = document.createElement("input");
  file.type = "file";
  file.accept = "image/*,.bin";
  file.id = "item-image-file";
  file.setAttribute("aria-label", hint.textContent);
  file.addEventListener("change", protect(async () => {
    const selected = file.files[0];
    const target = design;
    if (!selected) return;
    const blob = await loadLocalAsset(selected);
    if (design !== target) return;
    target.parts ||= {};
    target.parts[slot] = { blob, name: selected.name, native: /\.bin$/i.test(selected.name) };
    renderItemEditor();
    await prepare();
    await persist();
  }));
  function info(label, value) {
    const card = document.createElement("div");
    card.className = "asset-info-box";
    const caption = document.createElement("div");
    caption.className = "asset-info-title";
    caption.textContent = label;
    const body = document.createElement("div");
    body.className = "asset-info-body";
    body.textContent = value;
    card.append(caption, body);
    return card;
  }
  const grid = document.createElement("div");
  grid.className = "asset-info-grid";
  grid.append(info(t("editor.asset.fileInfoTitle"), asset?.name || t("editor.asset.empty")),
    info(t("editor.asset.ruleInfoTitle"), "BIN · " + slot));
  box.append(head, hint, file);
  const frameHint = renderFrameHint(type, asset);
  if (frameHint) box.append(frameHint);
  box.append(grid);
  editor.append(box);
}

function refreshAssetPreviews() {
  const bg = el("bg-resource-preview");
  const frame = prepared?.background?.[0];
  if (frame) bg.src = frame.bitmap.toDataURL("image/png");
  else bg.removeAttribute("src");
  bg.hidden = !frame;
  refreshAppPreview();
}

function refreshAppPreview(automatic = design && prepared ? snapshot().toDataURL("image/png") : "") {
  const app = el("app-resource-preview");
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  const blob = design?.appPreview?.blob;
  previewUrl = blob ? URL.createObjectURL(blob) : "";
  const source = previewUrl || automatic;
  if (source) app.src = source;
  else app.removeAttribute("src");
  app.hidden = !source;
}

function refreshRequestFields() {
  const config = design?.config;
  const request = config ? readExternalRequest(config) : null;
  const url = el("txt-request-url");
  const time = el("txt-request-time");
  url.value = request?.url || "";
  time.value = request?.time || "";
  url.disabled = !config;
  time.disabled = !config || request.url === "localrequest";
}

function renderWorkspace() {
  online.buttons();
  refreshRequestFields();
  const config = design?.config;
  el("txt-clock-title").textContent = config
    ? mode === "template" ? templateName(config.ClockId) : designName(design)
    : "–";
  el("txt-clock-id").textContent = config?.ClockId || "–";
  el("clock-id-input").value = config?.ClockId || "";
  el("txt-bg-source-path").value = design?.background?.name || "";
  el("txt-app-preview-source-path").value = design?.appPreview?.name || "";
  el("txt-desc-user").value = config?.DescCn || config?.DescEn || "";
  for (const id of ["btn-export-cfg", "btn-export-package", "btn-preview-png", "clock-id-input",
    "input-bg-file", "input-app-preview-file", "txt-desc-user"]) el(id).disabled = !config;
  el("clock-id-input").readOnly = Boolean(uploadFor(design, selectedDevice()?.deviceId));
  el("btn-clear-bg").disabled = !design?.background;
  el("btn-clear-app-preview").disabled = !design?.appPreview;
  refreshAssetPreviews();
  renderItemList();
  renderItemEditor();
  applySize();
}

async function changeAsset(property, input) {
  const file = input.files[0];
  input.value = "";
  const target = design;
  if (!file || !target) return;
  let blob;
  if (property === "background") blob = await loadLocalAsset(file);
  else {
    if (!/^image\/(?:png|jpe?g|webp|gif)$/.test(file.type) || file.size > 20 * 1024 * 1024) {
      throw new Error(t("ui.label.appPreviewFile") + " · PNG / JPG / WebP / GIF ≤ 20 MiB");
    }
    const bitmap = await createImageBitmap(file);
    bitmap.close();
    blob = file;
  }
  if (design !== target) return;
  design[property] = { blob, name: file.name };
  if (property === "background") design.config.DeviceImageUrl = "";
  renderWorkspace();
  await prepare();
  await persist();
}

function download(name, data, mime) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: mime }));
  const link = document.createElement("a");
  link.download = name;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function bind() {
  const language = el("select-lang");
  language.replaceChildren(...LANGUAGE_OPTIONS.map(({ label, value }) => new Option(label, value)));
  language.addEventListener("change", () => {
    setLanguage(language.value, localStorage);
    status("");
    applyLanguage();
  });
  const click = (id, action) => el(id).addEventListener("click", protect(action));
  const change = (id, action) => el(id).addEventListener("change", protect(action));
  click("app-mode-local", () => switchMode("local"));
  click("app-mode-template", () => switchMode("template"));
  click("btn-apply-template", async () => {
    if (mode === "template" && design) await addDesign(design, templateName(design.config.ClockId));
  });
  click("btn-new-watchface", async () => {
    const name = await askName(t("ui.btn.newWatchface"), t("ui.btn.newWatchface"));
    if (name) await addDesign(null, name);
  });
  click("btn-import-watchface", () => el("input-import-watchface-json").click());
  change("input-import-watchface-json", async (event) => {
    const files = Array.from(event.target.files);
    event.target.value = "";
    if (!files.length) return;
    const imported = await openDesignFiles(files, catalog);
    await addDesign(imported, imported.name, true);
    status(t("localWatch.importBtn"));
  });
  change("input-bg-file", (event) => changeAsset("background", event.target));
  change("input-app-preview-file", (event) => changeAsset("appPreview", event.target));
  click("btn-clear-bg", async () => {
    design.background = null;
    design.config.DeviceImageUrl = "";
    await prepare();
    renderWorkspace();
    await persist();
  });
  click("btn-clear-app-preview", async () => { design.appPreview = null; renderWorkspace(); await persist(); });
  change("txt-desc-user", ({ target }) => {
    if (!design) return;
    design.config.DescCn = target.value;
    design.config.DescEn = target.value;
    return persist();
  });
  change("txt-request-url", async ({ target }) => {
    if (!design) return;
    try {
      setExternalRequest(design.config, target.value, readExternalRequest(design.config).time);
    } finally { refreshRequestFields(); }
    await persist();
  });
  change("txt-request-time", async ({ target }) => {
    if (!design || !target.value || !target.checkValidity()) { target.reportValidity(); refreshRequestFields(); return; }
    const { url } = readExternalRequest(design.config);
    if (url) setExternalRequest(design.config, url, Number(target.value));
    else design.config.RequestTime = Number(target.value);
    await persist();
  });
  change("clock-id-input", async (event) => {
    const input = event.target;
    if (!design || input.readOnly) return;
    if (!input.value || !input.checkValidity()) { input.reportValidity(); input.value = design.config.ClockId; return; }
    design.config.ClockId = Number(input.value);
    renderWorkspace();
    await persist();
  });
  const ip = el("lan-device-ip");
  const hardware = el("lan-hardware");
  const token = el("lan-token");
  const selector = el("select-lan-device");
  function syncLanFields() {
    const device = selectedDevice();
    const version = device?.hardware ?? Number(hardware.value);
    el("lan-manual-ip").hidden = Boolean(device);
    el("lan-hardware-switch").hidden = Boolean(device);
    el("lan-token-switch").hidden = version !== 90 && version !== 92;
  }
  function showDeviceSettings() {
    syncLanFields();
    if (!el("pixoo-device-dialog").open) el("pixoo-device-dialog").showModal();
  }
  if (window.pixoo64?.sendPreview) {
    ip.value = localStorage.getItem("pixoo64-device-ip") || "";
    const stored = Number(localStorage.getItem("pixoo64-device-hardware"));
    hardware.value = stored >= 90 && stored < 100 ? String(stored) : "96";
    change("select-lan-device", async () => {
      if (selector.value === "__settings__") {
        selector.value = devices.some(row => row.ip === selector.dataset.lastDevice) ? selector.dataset.lastDevice : "";
        showDeviceSettings();
        return;
      }
      selector.dataset.lastDevice = selector.value;
      token.value = "";
      el("btn-lan-show-current-clock").hidden = !selectedDevice();
      syncLanFields();
      await deviceChanged();
    });
    change("lan-hardware", () => { token.value = ""; syncLanFields(); });
    click("btn-refresh-lan-devices", async () => {
      const refresh = el("btn-refresh-lan-devices");
      refresh.disabled = true;
      status(t("lan.busy"));
      try {
        const discovered = await window.pixoo64.discover();
        const previousId = selectedDevice()?.deviceId;
        devices = discovered;
        renderDeviceList();
        if (previousId) selector.value = devices.find(row => row.deviceId === previousId)?.ip || "";
        if (!selector.value && devices.length === 1) selector.value = devices[0].ip;
        if (selectedDevice()?.deviceId !== previousId) token.value = "";
        selector.dataset.lastDevice = selector.value;
        el("btn-lan-show-current-clock").hidden = !selectedDevice();
        syncLanFields();
        status(devices.length
          ? t("pixoo.selectDevice") + " (" + devices.length + ")"
          : t("pixoo.manualDevice"));
        await deviceChanged();
      } finally { refresh.disabled = false; }
    });
    syncLanFields();
  } else {
    el("btn-refresh-lan-devices").disabled = true;
    selector.disabled = true;
  }
  click("btn-lan-copy-debug", async () => {
    const device = selectedDevice();
    await navigator.clipboard.writeText(JSON.stringify({
      Product: "PIXOO64", DeviceId: device?.deviceId, Hardware: device?.hardware ?? Number(hardware.value),
      ClockId: design?.config.ClockId, ItemCount: design?.config.ItemList.length
    }, null, 2));
    status(t("lan.debug.copiedLog"));
  });
  click("btn-lan-share-watchface", () => online.upload());
  click("btn-lan-create-on-device", () => online.upload(true));
  click("btn-lan-review-history", online.openReview);
  click("lan-review-refresh", online.openReview);
  click("lan-review-close", () => el("lan-review-dialog").close());
  click("lan-message-dialog-ok", () => el("lan-message-dialog").close());
  async function reloadFirmCatalog() {
    const response = await fetchFirmware("catalog.json");
    catalog = await response.json();
    types = new Map(catalog.types.map(type => [type.id, type]));
    loadScene = createPreviewLoader(catalog);
    renderItemList();
    renderItemEditor();
    await prepare();
  }
  click("btn-sync-fonts", async () => {
    await reloadFirmCatalog();
    status(t("font.btn.sync") + " · " + catalog.fonts.length);
  });
  click("btn-sync-disp", async () => {
    await reloadFirmCatalog();
    const selectable = catalog.types.filter(({ implemented }) => implemented).length;
    status(t("disp.sync.done", { count: selectable }));
  });
  const previewButtons = [el("btn-lan-show-current-clock"), el("btn-device-preview")];
  async function sendDevicePreview() {
    if (!design || !prepared || !window.pixoo64?.sendPreview) return;
    const device = selectedDevice();
    if (!canUseDesign(design, device?.deviceId)) return;
    const address = device?.ip ?? ip.value.trim();
    const version = device?.hardware ?? Number(hardware.value);
    const deviceToken = token.value.trim();
    if (!address) { showDeviceSettings(); ip.focus(); return; }
    if (!device && (!hardware.value || !hardware.checkValidity())) { hardware.reportValidity(); return; }
    if ((version === 90 || version === 92) && !deviceToken) {
      showDeviceSettings();
      token.focus();
      return;
    }
    const rgba = snapshot().getContext("2d").getImageData(0, 0, SCREEN_SIZE, SCREEN_SIZE).data;
    const rgb = new Uint8Array(SCREEN_SIZE * SCREEN_SIZE * 3);
    for (let source = 0, target = 0; source < rgba.length; source += 4, target += 3) {
      rgb[target] = rgba[source];
      rgb[target + 1] = rgba[source + 1];
      rgb[target + 2] = rgba[source + 2];
    }
    previewButtons.forEach(button => { button.disabled = true; });
    status(t("pixoo.previewSending"));
    try {
      const result = await window.pixoo64.sendPreview(address, rgb, version, deviceToken);
      localStorage.setItem("pixoo64-device-ip", address);
      localStorage.setItem("pixoo64-device-hardware", String(version));
      status(result.confirmed ? t("pixoo.previewAccepted")
        : t("pixoo.previewUnconfirmed"));
    } finally { previewButtons.forEach(button => { button.disabled = false; }); }
  }
  click("btn-lan-show-current-clock", sendDevicePreview);
  click("btn-device-preview", sendDevicePreview);
  click("btn-export-cfg", () => {
    const config = writeConfig(design.config);
    download(config.ClockId + ".cfg", jsonBytes(config), "application/json");
  });
  click("btn-export-package", async () => {
    const current = structuredClone(design);
    const zip = await makeArchive(current, catalog);
    download("PIXOO64-" + current.config.ClockId + ".zip", zip, "application/zip");
    status(t("localWatch.export.done", { count: 1 }));
  });
  click("btn-preview-png", () => {
    const id = design.config.ClockId;
    snapshot().toBlob((blob) => download("PIXOO64-" + id + ".png", blob, "image/png"));
  });
  click("btn-about", () => el("about-dialog").showModal());
  click("btn-request-help", () => {
    const dialog = el("request-help-dialog");
    renderPixooRequestHelp(dialog, types);
    dialog.showModal();
    dialog.querySelector(".request-help-content").scrollTop = 0;
  });
  async function mutateItems(action) {
    if (!design) return;
    action(design.config.ItemList);
    refreshRequestFields();
    selectItem(selection);
    await prepare();
    await persist();
  }
  click("btn-add-item", () => mutateItems((items) => { selection = items.push(makeItem()) - 1; }));
  click("btn-dup-item", () => mutateItems((items) => { items.splice(selection + 1, 0, { ...items[selection] }); selection++; }));
  click("btn-del-item", () => mutateItems((items) => { items.splice(selection, 1); selection = Math.min(selection, items.length - 1); }));
  for (const [id, delta] of [["btn-item-up", -1], ["btn-item-down", 1]]) {
    click(id, () => mutateItems((items) => {
      const index = selection + delta;
      [items[index], items[selection]] = [items[selection], items[index]];
      selection = index;
    }));
  }
  el("input-zoom").addEventListener("input", applySize);
  change("preview-hours", ({ target }) => {
    twelveHour = target.value === "12";
    localStorage.setItem("pixoo64-hours", target.value);
    redraw();
    if (!design?.appPreview?.blob) refreshAppPreview();
  });
  new ResizeObserver(applySize).observe(stage);

  for (const direction of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) {
    const handle = document.createElement("span");
    handle.dataset.handle = direction;
    handle.style.cursor = direction + "-resize";
    selectionBox.append(handle);
  }
  const pointer = (event) => {
    const box = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - box.left - canvas.clientLeft) / canvas.clientWidth * SCREEN_SIZE,
      y: (event.clientY - box.top - canvas.clientTop) / canvas.clientHeight * SCREEN_SIZE
    };
  };
  surface.addEventListener("pointerdown", (event) => {
    if (mode !== "local" || !design || drag || event.button !== 0) return;
    const origin = pointer(event);
    const items = design.config.ItemList;
    if (!event.target.dataset.handle) {
      const hit = hitItem(items, origin);
      if (hit !== selection) selectItem(hit);
    }
    const item = items[selection];
    if (!item) return;
    drag = { origin, item, start: { ...item }, handle: event.target.dataset.handle, pointerId: event.pointerId };
    event.target.setPointerCapture(event.pointerId);
  });
  surface.addEventListener("pointermove", (event) => {
    if (!drag || drag.pointerId !== event.pointerId || design?.config.ItemList[selection] !== drag.item) return;
    const position = pointer(event);
    const rect = transformItem(drag.start, drag.handle, position.x - drag.origin.x, position.y - drag.origin.y);
    for (const [key, value] of Object.entries(rect)) {
      if (drag.item[key] === value) continue;
      drag.item[key] = value;
      const field = el("item-editor").querySelector('[data-key="' + key + '"]');
      if (field) field.value = value;
    }
    redraw();
  });
  const endDrag = protect(async (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const { item, start } = drag;
    drag = null;
    if (design?.config.ItemList.includes(item) && ["x", "y", "w", "h"].some(key => item[key] !== start[key])) {
      await persist();
    }
  });
  surface.addEventListener("pointerup", endDrag);
  surface.addEventListener("pointercancel", endDrag);
  surface.addEventListener("lostpointercapture", endDrag);
}

async function boot() {
  setLanguage(resolveInitialLanguage(localStorage, navigator.language), localStorage);
  el("clock-id-input").max = String(MAX_CLOCK_ID);
  bind();
  applyLanguage();
  const response = await fetchFirmware("catalog.json");
  catalog = await response.json();
  types = new Map(catalog.types.map((type) => [type.id, type]));
  loadScene = createPreviewLoader(catalog);
  await initializeWatchfacesStore();
  const seeded = localStorage.getItem("pixoo64-library-initialized");
  if (!listWatchfaces().length && !seeded) {
    await upsert({
      id: BUNDLED_STARTER_WATCHFACE_ID, name: "PIXOO64 · " + t("pixoo.starter"),
      config: newConfig(FIRST_LOCAL_CLOCK_ID), updatedAt: Date.now()
    });
  }
  localStorage.setItem("pixoo64-library-initialized", "1");
  applyLanguage();
  await restoreDesign();
  if (design && !design.thumbnail && prepared) await persist();
  new ResizeObserver(redraw).observe(canvas);
  setInterval(drawCanvas, 50);
}

void protect(boot)();
