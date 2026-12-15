import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDesktopUpdater, checkUpdate, selectUpdate } from "../desktop/updates.cjs";

const product = { repository: "DivoomDevelop/pixoo64_dial_tool", productPrefix: "PIXOO64-Watchface-Editor-" };
const REPO = `https://github.com/${product.repository}/releases`;
const WINDOWS = "-win-x64-setup.exe";
const MAC = "-mac-arm64.dmg";
const bytes = Buffer.from("installer bytes");

function release(version, { suffix = WINDOWS, tag = `test-${version}`, draft = false } = {}) {
  const name = `${product.productPrefix}${version}${suffix}`;
  return {
    tag_name: tag, draft, prerelease: true, published_at: "2026-12-07T08:00:00Z",
    assets: [{
      name, state: "uploaded", size: bytes.length,
      digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
      browser_download_url: `${REPO}/download/${tag}/${name}`
    }]
  };
}

test("chooses the highest compatible published version by asset name, including dated prereleases", () => {
  const foreign = release("8.0.0");
  foreign.assets[0].browser_download_url = "https://example.com/installer.exe";
  const incomplete = release("7.0.0");
  incomplete.assets[0].digest = null;
  const releases = [release("1.2.9"), release("9.0.0", { draft: true }), release("1.2.10"),
    release("6.0.0", { suffix: MAC }), foreign, incomplete, release("2.0.0", { tag: "../invalid" })];
  assert.equal(selectUpdate(releases, "1.2.8", WINDOWS, product)?.version, "1.2.10");
  assert.equal(selectUpdate(releases, "1.2.10", WINDOWS, product), null);
  assert.equal(selectUpdate(releases, "1.2.10", MAC, product)?.version, "6.0.0");
});

test("PIXOO64 checks its own releases and distinguishes failures from current", async () => {
  const fetch = async url => {
    assert.equal(url, "https://api.github.com/repos/DivoomDevelop/pixoo64_dial_tool/releases?per_page=100");
    return Response.json([release("0.1.14")]);
  };
  assert.equal((await checkUpdate("0.1.13", fetch, "win32", "x64")).version, "0.1.14");
  assert.equal(await checkUpdate("0.1.14", fetch, "win32", "x64"), null);
  await assert.rejects(checkUpdate("0.1.13", async () => new Response(null, { status: 403 }), "win32", "x64"));
});

test("Windows updater validates downloads, retries and rechecks before launching", async t => {
  const dir = await mkdtemp(join(tmpdir(), "pixoo-update-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const events = [];
  let data = Buffer.alloc(bytes.length);
  const updater = createDesktopUpdater({
    app: { isPackaged: true, getPath: () => dir, getVersion: () => "1.0.0", quit: () => events.push("quit") },
    platform: "win32", arch: "x64",
    fetch: async url => url.startsWith(REPO) ? new Response(data) : Response.json([release("1.1.0")]),
    notify: state => events.push(state.status),
    launchInstaller: async () => events.push("launch")
  });
  assert.equal((await updater.check()).status, "available");
  assert.equal((await updater.apply()).status, "applyFailed");
  data = bytes;
  assert.equal((await updater.apply()).status, "ready");
  await writeFile(join(dir, "desktop-updates", "pending.exe"), Buffer.alloc(bytes.length));
  assert.equal((await updater.install()).status, "applyFailed");
  assert.ok(!events.includes("launch"));
  await updater.apply();
  await updater.install();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events.slice(-2), ["launch", "quit"]);
});
