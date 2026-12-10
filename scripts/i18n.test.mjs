import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { editorLabels } from "../src/i18n/editor.js";
import { LANGUAGE_OPTIONS, getLocaleCode, lookup, resolveInitialLanguage, setLanguage, t } from "../src/i18n/index.js";
import { LANGUAGE_STORAGE_KEY } from "../src/i18n/languages.js";
import { renderPixooRequestHelp } from "../src/editor/pixooRequestHelp.js";
import { createOnlineUi } from "../src/editor/pixooOnlineUi.js";
import { imageFrameRule } from "../src/editor/pixooImageRules.js";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");
const html = await read("index.html");
const catalog = JSON.parse(await read("public/firmware/catalog.json"));
const typeMap = new Map(catalog.types.map(type => [type.id, type]));
const scriptFiles = ["src/main.js", "src/editor/pixooOnlineUi.js", "src/editor/pixooRequestHelp.js"];
const source = (await Promise.all(scriptFiles.map(read))).join("\n");
const keys = new Set([
  ...Object.values(editorLabels),
  ...[...source.matchAll(/\bt\("([\w.]+)"\s*[,)]/g)].map(([, key]) => key),
  ...catalog.types.map(({ id }) => imageFrameRule(id)?.orderKey).filter(Boolean)
]);

test("language selection follows AstroToo and migrates both old PIXOO64 preferences", () => {
  const options = LANGUAGE_OPTIONS.map(({ locale }) => locale);
  assert.deepEqual(options, [
    "en-US", "zh-CN", "ja-JP", "th-TH", "fr-FR", "it-IT", "vi-VN", "es-ES", "de-DE",
    "ru-RU", "pt-PT", "ko-KR", "sv-SE", "uk-UA", "zh-TW", "da-DK", "tr-TR", "id-ID"
  ]);
  const saved = new Map();
  const storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  assert.equal(resolveInitialLanguage(storage, "zh-HK"), LANGUAGE_OPTIONS.find(option => option.locale === "zh-TW").value);
  saved.set("pixoo64-language", "en");
  assert.equal(resolveInitialLanguage(storage, "fr-FR"), LANGUAGE_OPTIONS[0].value);
  saved.set("pixoo64-language", "zh");
  assert.equal(resolveInitialLanguage(storage, "fr-FR"), LANGUAGE_OPTIONS[1].value);
  for (const { value, locale } of LANGUAGE_OPTIONS) {
    setLanguage(value, storage);
    assert.equal(getLocaleCode(), locale);
    assert.equal(saved.get(LANGUAGE_STORAGE_KEY), value);
    assert.equal(resolveInitialLanguage(storage, "en-US"), value);
  }
});

for (const { locale, value } of LANGUAGE_OPTIONS) {
  test(`${locale} uses localized controls and valid PIXOO64 request examples`, () => {
    setLanguage(value);
    const english = key => lookup("en-US", key);
    for (const key of keys) assert.ok(lookup(locale, key), `${locale}: ${key}`);
    for (const key of ["ui.tab.localWatchfaces", "ui.tab.templateWatchfaces", "editor.asset.ruleMultiple", "lan.review.title",
      "pixoo.automaticCoverHint", "pixoo.missingElementFiles"]) {
      if (locale !== "en-US") assert.notEqual(t(key), english(key), key);
    }
    assert.ok(t("pixoo.missingElementFiles", { items: "#0 · #3" }).includes("#0 · #3"));

    const staticNodes = [...html.matchAll(/data-help="([^"]+)"/g)].map(([, key]) => ({ dataset: { help: key } }));
    const rows = [];
    const mapping = { replaceChildren() { rows.length = 0; }, insertRow() {
      const cells = [];
      rows.push(cells);
      return { insertCell() { const cell = {}; cells.push(cell); return cell; } };
    } };
    const parts = Object.fromEntries(["lan", "url", "cycle"].map(mode => ["#request-help-" + mode + "-json", {}]));
    renderPixooRequestHelp({
      querySelectorAll: () => staticNodes,
      querySelector: id => id === "#request-help-mapping" ? mapping : parts[id]
    }, typeMap);
    for (const node of staticNodes.filter(node => !node.hidden)) {
      assert.ok(node.textContent && !node.textContent.startsWith("help."), node.dataset.help);
    }
    const lan = JSON.parse(parts["#request-help-lan-json"].textContent);
    const poll = JSON.parse(parts["#request-help-url-json"].textContent);
    assert.equal(lan.Command, "Device/UpdatePCParaInfo");
    assert.deepEqual(lan.ScreenList[0].DispData, ["23c", "62%"]);
    assert.equal(poll.DispData.length, 2);
    assert.equal(rows.length, 16);
    assert.ok(rows.every(row => row.every(cell => typeof cell.textContent === "string" && !cell.textContent.includes("{n}"))));

    const controls = new Map();
    const element = id => {
      if (!controls.has(id)) controls.set(id, {});
      return controls.get(id);
    };
    const online = createOnlineUi({ el: element, t, selectedDevice: () => null, activeDesign: () => null });
    online.buttons();
    assert.equal(element("btn-lan-share-watchface").textContent, t("ui.btn.lanShare"));
    assert.equal(online.libraryStatus({}), t("localWatch.status.local"));
    assert.equal(element("btn-lan-review-history").disabled, true);
  });
}
