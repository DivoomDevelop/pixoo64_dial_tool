const { app, BrowserWindow, ipcMain, net, protocol, shell } = require("electron");
const { createDesktopUpdater } = require("./updates.cjs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { discoverDevices, pathForAsset, sendPreview, selectClock } = require("./pixooLan.cjs");
const cloud = require("./pixooCloud.cjs");

const appUrl = "pixoo64://editor/index.html";
const dist = path.resolve(__dirname, "../dist");
protocol.registerSchemesAsPrivileged([
  { scheme: "pixoo64", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }
]);

app.whenReady().then(() => {
  protocol.handle("pixoo64", (request) => {
    try {
      return net.fetch(pathToFileURL(pathForAsset(dist, request.url)).href);
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });

  const discovered = new Set();
  function editor(event, action) {
    if (event.senderFrame?.url !== appUrl) throw new Error("PIXOO64 operations must be run from the editor.");
    return action();
  }
  const updates = createDesktopUpdater({
    app, shell, fetch: net.fetch.bind(net),
    notify(state) {
      for (const window of BrowserWindow.getAllWindows()) {
        if (window.webContents.getURL() === appUrl) window.webContents.send("pixoo64:update-state", state);
      }
    }
  });
  for (const [command, handler] of Object.entries(updates)) {
    ipcMain.handle("pixoo64:update-" + command, event => editor(event, handler));
  }
  void updates.check();

  function owner(deviceId) {
    if (!discovered.has(deviceId)) throw new Error("请刷新设备列表并选择 PIXOO64 / Discover and select a PIXOO64");
    return deviceId;
  }
  ipcMain.handle("pixoo64:send-preview", (event, address, pixels, hardware, token) =>
    editor(event, () => sendPreview(address, pixels, hardware, token)));
  ipcMain.handle("pixoo64:select-clock", (event, address, hardware, token, clockId, onlyIfCurrent) =>
    editor(event, () => selectClock(address, hardware, token, clockId, fetch, onlyIfCurrent === true)));
  ipcMain.handle("pixoo64:discover", (event) => editor(event, async () => {
    const devices = await discoverDevices();
    discovered.clear();
    for (const device of devices) if (device.deviceId) discovered.add(device.deviceId);
    return devices;
  }));
  ipcMain.handle("pixoo64:online-clocks", (event, deviceId) =>
    editor(event, async () => (await cloud.clocks(owner(deviceId))).map(({ ClockId, Status, ClassifyId, Classify }) =>
      ({ ClockId, Status, ClassifyId: Number(ClassifyId ?? Classify) || 0 }))));
  ipcMain.handle("pixoo64:delete-watchface", (event, deviceId, clockId) =>
    editor(event, () => cloud.deleteWatchface(owner(deviceId), clockId)));
  ipcMain.handle("pixoo64:review-history", (event, deviceId, clockId) =>
    editor(event, () => cloud.history(owner(deviceId), clockId)));
  ipcMain.handle("pixoo64:upload-watchface", (event, deviceId, draft, options) =>
    editor(event, async () => {
      try {
        return await cloud.submit(owner(deviceId), draft, options);
      } catch (error) {
        // Electron does not forward custom Error properties through invoke().
        if (error.acceptedClockId) return { ClockId: error.acceptedClockId, verificationError: error.message };
        throw error;
      }
    }));

  function openEditor() {
    const window = new BrowserWindow({
      width: 1440,
      height: 960,
      minWidth: 800,
      minHeight: 600,
      show: !app.commandLine.hasSwitch("headless"),
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false
      }
    });
    window.removeMenu();
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.loadURL(appUrl);
  }

  openEditor();
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) openEditor(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
