const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { mkdtemp, readFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

async function retry(check, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    try { return await check(); }
    catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(250);
    }
  }
}

async function evaluate(url, expression) {
  const socket = new WebSocket(url);
  let timeout;
  try {
    return await new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error("Editor evaluation timed out")), 5_000);
      socket.addEventListener("open", () => socket.send(JSON.stringify({
        id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true }
      })), { once: true });
      socket.addEventListener("error", () => reject(new Error("Could not connect to packaged editor")), { once: true });
      socket.addEventListener("message", ({ data }) => {
        const { id, result, error } = JSON.parse(data);
        if (id !== 1) return;
        if (error || result.exceptionDetails) reject(new Error(JSON.stringify(error || result.exceptionDetails)));
        else resolve(result.result.value);
      });
    });
  } finally {
    clearTimeout(timeout);
    socket.close();
  }
}

async function smoke(executable) {
  assert.ok(executable, "Pass the packaged editor executable path");
  const profile = await mkdtemp(path.join(tmpdir(), "pixoo64-packaged-"));
  const child = spawn(path.resolve(executable), [
    "--headless", `--user-data-dir=${profile}`, "--remote-debugging-port=0"
  ], { windowsHide: true, stdio: "ignore" });
  let launchError;
  const closed = new Promise(resolve => child.once("close", resolve));
  child.on("error", error => { launchError = error; });
  try {
    const target = await retry(async () => {
      if (launchError) throw launchError;
      const [port] = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n");
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1_000) });
      const pages = await response.json();
      const page = pages.find(item => item.type === "page" && item.url === "pixoo64://editor/index.html");
      assert.ok(page, "Packaged editor did not open");
      return page;
    });
    const state = await retry(async () => {
      const result = await evaluate(target.webSocketDebuggerUrl, `(async () => {
        const canvas = document.querySelector("#watchface-canvas");
        const preview = document.querySelector("#app-resource-preview");
        const starter = document.querySelector("#txt-clock-id")?.textContent;
        if (!canvas || !preview || preview.hidden || !preview.naturalWidth) return { starter };
        async function resource(file) {
          const response = await fetch("/firmware/" + file);
          if (!response.ok) throw new Error("Missing packaged resource: " + file);
          return response;
        }
        const catalog = await (await resource("catalog.json")).json();
        const font = catalog.fonts.find(item => item.asset);
        const template = catalog.templates[0];
        const templateConfig = await (await resource(template.config)).json();
        const fontBytes = (await (await resource(font.asset)).arrayBuffer()).byteLength;
        const bridge = ["discover", "selectClock", "sendPreview", "onlineClocks", "uploadWatchface", "reviewHistory"]
          .every(key => typeof window.pixoo64?.[key] === "function");
        return { starter, width: canvas.width, height: canvas.height, templates: catalog.templates.length,
          fontBytes, templateClock: templateConfig.ClockId, bridge };
      })()`);
      assert.equal(result.starter, "20001");
      assert.equal(result.width, 64, "Packaged editor modules did not initialize");
      return result;
    });
    assert.equal(state.height, 64);
    assert.equal(state.templates, 9);
    assert.equal(state.templateClock, 625);
    assert.ok(state.fontBytes && state.bridge, "Packaged editor is missing bundled fonts or its desktop bridge");
    console.log(JSON.stringify(state));
  } finally {
    child.kill();
    await closed;
    await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

smoke(process.argv[2]).catch(error => { console.error(error); process.exitCode = 1; });
