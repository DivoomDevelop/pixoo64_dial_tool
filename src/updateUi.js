const labels = {
  "zh-CN": "检查更新|正在检查更新…|当前已是最新版本|检查更新失败，请稍后重试|发现新版本|发现预发行版|打开下载页|关闭",
  "zh-TW": "檢查更新|正在檢查更新…|目前已是最新版本|檢查更新失敗，請稍後重試|發現新版本|發現預發行版|開啟下載頁|關閉",
  en: "Check for updates|Checking for updates…|You’re up to date.|Update check failed. Try again later.|Update available|Prerelease available|Open download page|Close",
  ja: "更新を確認|確認中…|最新版です|更新の確認に失敗しました|新しいバージョン|プレリリース|ダウンロードページ|閉じる",
  de: "Nach Updates suchen|Suche läuft…|Aktuell|Suche fehlgeschlagen|Neue Version|Vorabversion|Downloadseite öffnen|Schließen",
  fr: "Rechercher des mises à jour|Vérification…|À jour|Échec de la vérification|Nouvelle version|Préversion|Page de téléchargement|Fermer",
  es: "Buscar actualizaciones|Buscando…|Al día|Error al buscar|Nueva versión|Versión preliminar|Ver descargas|Cerrar",
  it: "Cerca aggiornamenti|Ricerca…|Aggiornato|Ricerca non riuscita|Nuova versione|Versione preliminare|Pagina di download|Chiudi",
  ko: "업데이트 확인|확인 중…|최신 버전입니다|확인 실패|새 버전|사전 출시 버전|다운로드 페이지|닫기",
  pt: "Procurar atualizações|A verificar…|Atualizado|Falha na verificação|Nova versão|Pré-lançamento|Página de transferência|Fechar",
  ru: "Проверить обновления|Проверка…|Установлена последняя версия|Ошибка проверки|Новая версия|Предварительная версия|Страница загрузки|Закрыть",
  uk: "Перевірити оновлення|Перевірка…|Версія актуальна|Помилка перевірки|Нова версія|Попередня версія|Сторінка завантаження|Закрити",
  sv: "Sök uppdateringar|Söker…|Uppdaterad|Sökningen misslyckades|Ny version|Förhandsversion|Hämtningssida|Stäng",
  da: "Søg efter opdateringer|Søger…|Opdateret|Søgning mislykkedes|Ny version|Testversion|Downloadside|Luk",
  tr: "Güncellemeleri denetle|Denetleniyor…|Güncel|Denetim başarısız|Yeni sürüm|Ön sürüm|İndirme sayfası|Kapat",
  id: "Periksa pembaruan|Memeriksa…|Sudah terbaru|Pemeriksaan gagal|Versi baru|Prarilis|Halaman unduhan|Tutup",
  vi: "Kiểm tra cập nhật|Đang kiểm tra…|Đã cập nhật|Kiểm tra thất bại|Phiên bản mới|Bản thử nghiệm|Trang tải xuống|Đóng",
  th: "ตรวจสอบการอัปเดต|กำลังตรวจสอบ…|เป็นเวอร์ชันล่าสุดแล้ว|ตรวจสอบไม่สำเร็จ|เวอร์ชันใหม่|เวอร์ชันทดลอง|หน้าดาวน์โหลด|ปิด"
};

const actions = {
  "zh-CN": "立即更新|下载中|继续安装|请保存设计并等待设备操作完成|正在启动安装程序，编辑器即将关闭|更新失败，请重试",
  "zh-TW": "立即更新|下載中|繼續安裝|請儲存設計並等待裝置操作完成|正在啟動安裝程式，編輯器即將關閉|更新失敗，請重試",
  en: "Update now|Downloading|Continue installation|Save your design and wait for device operations to finish|Starting installer. The editor will close.|Update failed. Try again."
};

export function setupUpdates(el, locale, prepareInstall) {
  const api = window.pixoo64?.updates;
  if (!api) return () => {};
  const check = el("desktop-update-check");
  const banner = el("desktop-update-banner");
  const open = el("desktop-update-open");
  const dismiss = el("desktop-update-dismiss");
  let state;
  let manual = false;
  let running = false;
  function render() {
    if (!state?.enabled) return;
    const language = locale();
    const [label, busy, current, error, available, preview, download, close] =
      (labels[language] || labels[language.split("-")[0]] || labels.en).split("|");
    const [apply, progress, resume, save, installing, applyFailed] = (actions[language] || actions.en).split("|");
    const { status, version, percent, canInstall, prerelease } = state;
    check.hidden = false;
    check.disabled = running || ["checking", "downloading", "installing"].includes(status);
    check.textContent = label;
    open.textContent = !canInstall ? download : status === "ready" ? resume : apply;
    open.hidden = !["available", "ready", "applyFailed"].includes(status);
    open.disabled = running;
    dismiss.textContent = close;
    dismiss.disabled = running || status === "installing";
    el("desktop-update-status").textContent = {
      checking: busy, current, checkFailed: error, applyFailed, installing,
      available: (prerelease ? preview : available) + " v" + version,
      downloading: progress + " v" + version + " · " + percent + "%",
      ready: "v" + version + " · " + save
    }[status] || "";
  }
  function show(next) {
    state = next;
    banner.hidden = !state.enabled || (!manual && ["idle", "checking", "current", "checkFailed"].includes(state.status));
    render();
  }
  api.onState(show);
  api.getState().then(show);
  check.onclick = async () => {
    manual = true;
    show(await api.check());
  };
  dismiss.onclick = () => { banner.hidden = true; };
  open.onclick = async () => {
    running = true;
    render();
    try {
      if (state.status !== "ready") show(await api.apply());
      if (state.status !== "ready") return;
      document.body.inert = true;
      if (await prepareInstall()) show(await api.install());
    } catch (error) {
      console.warn("Update interrupted", error);
      show(await api.getState());
    } finally {
      if (state.status !== "installing") document.body.inert = false;
      running = false;
      render();
    }
  };
  return render;
}
