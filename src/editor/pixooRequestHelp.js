import { t } from "../i18n/index.js";

export function renderPixooRequestHelp(dialog, types) {
  const overrides = {
    intro: t("pixoo.requestIntro"),
    lanIntro: t("pixoo.lanIntro"),
    lanSend: "90 / 92 · POST /post + DeviceToken\n96 · POST :9000/divoom_api",
    mappingIntro: "DispData[i].AppData → APP_ITEM_DATA{i+1}",
    limits: t("pixoo.requestLimits"),
    cycleTiming: ""
  };
  for (const node of dialog.querySelectorAll("[data-help]")) {
    node.textContent = (overrides[node.dataset.help] ?? t("help." + node.dataset.help))
      .replaceAll("`", "").replaceAll("disp 42", "type 42");
    node.hidden = !node.textContent;
  }
  const lan = { Command: "Device/UpdatePCParaInfo", ScreenList: [{ LcdId: 0, DispData: ["23c", "62%"] }] };
  const url = {
    AppName: t("help.sample.environment"),
    DispData: [{ AppTitle: t("help.sample.temperature"), AppData: "23c" }, { AppTitle: t("help.sample.humidity"), AppData: "62%" }]
  };
  const cycle = { ...url, DispData: url.DispData.map(item => ({ ...item, AppData: item.AppTitle + " " + item.AppData })) };
  for (const [mode, value] of Object.entries({ lan, url, cycle })) {
    dialog.querySelector("#request-help-" + mode + "-json").textContent = JSON.stringify(value, null, 2);
  }
  const mapping = dialog.querySelector("#request-help-mapping");
  mapping.replaceChildren();
  function add(field, type, purpose) {
    const meta = types.get(type);
    if (!meta) return;
    const row = mapping.insertRow();
    for (const value of [field, meta.name, String(type), purpose]) row.insertCell().textContent = value;
  }
  add("AppName", 35, t("help.appName"));
  add("DispData[].AppData", 42, t("help.cycleMapping"));
  for (const [i, id] of [16, 38, 40, 41, 99, 100, 112, 113, 114, 115, 116, 117].entries()) {
    if (i === 0 || i === 2) add("DispData[" + i + "].AppTitle", i === 0 ? 17 : 43, t("help.titleSlot", { n: i + 1 }));
    add("DispData[" + i + "].AppData", id, t("help.dataSlot", { n: i + 1 }));
  }
}
