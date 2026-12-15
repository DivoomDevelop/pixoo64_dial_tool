const product = { repository: "DivoomDevelop/pixoo64_dial_tool", productPrefix: "PIXOO64-Watchface-Editor-" };

function compareVersions(left, right) {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function selectUpdate(releases, currentVersion, suffix, { repository, productPrefix }) {
  const releasesUrl = `https://github.com/${repository}/releases`;
  let latest = null;
  for (const release of releases) {
    const tag = release?.tag_name;
    if (release?.draft !== false || !release.published_at ||
        typeof tag !== "string" || !/^[\w.-]+$/.test(tag) || !Array.isArray(release.assets)) continue;
    for (const asset of release.assets) {
      if (typeof asset?.name !== "string" || !asset.name.startsWith(productPrefix) ||
          !asset.name.endsWith(suffix)) continue;
      const version = asset.name.slice(productPrefix.length, -suffix.length);
      if (!/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(version) ||
          compareVersions(version, currentVersion) <= 0 ||
          (latest && compareVersions(version, latest.version) <= 0)) continue;
      const url = `${releasesUrl}/download/${tag}/${asset.name}`;
      if (asset.state !== "uploaded" || asset.browser_download_url !== url ||
          !Number.isSafeInteger(asset.size) || asset.size <= 0 ||
          typeof asset.digest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) continue;
      latest = { version, prerelease: release.prerelease === true, url, size: asset.size,
        sha256: asset.digest.slice(7), releaseUrl: `${releasesUrl}/tag/${tag}` };
    }
  }
  return latest;
}


async function checkUpdate(currentVersion, fetch, platform = process.platform, arch = process.arch) {
  const suffix = platform === "win32" && arch === "x64" ? "-win-x64-setup.exe"
    : platform === "darwin" && ["arm64", "x64"].includes(arch) ? "-mac-" + arch + ".dmg" : null;
  if (!suffix) throw new Error("Unsupported platform");
  const response = await fetch("https://api.github.com/repos/" + product.repository + "/releases?per_page=100", {
    headers: { Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(15000), redirect: "error", cache: "no-store"
  });
  if (!response.ok) throw new Error("Release check failed: " + response.status);
  const releases = await response.json();
  if (!Array.isArray(releases)) throw new Error("Invalid release list");
  return selectUpdate(releases, currentVersion, suffix, product);
}

module.exports = { checkUpdate, selectUpdate };
