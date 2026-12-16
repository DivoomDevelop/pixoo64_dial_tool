# Divoom PIXOO64 Watchface Editor

Design and preview 64 × 64 watchfaces for Divoom PIXOO64 devices. The desktop editor follows AstroToo's three-panel layout and uses PIXOO64 firmware fonts, display elements, and image formats.

## Downloads

**Choose a package for your computer. Each package includes everything you need to run the editor.**

| Platform | Package |
| --- | --- |
| Windows 64-bit | [Download Windows installer (.exe)](https://github.com/DivoomDevelop/pixoo64_dial_tool/releases/download/desktop-test-v0.1.16/PIXOO64-Watchface-Editor-0.1.16-win-x64-setup.exe) |
| Windows 64-bit | [Download Windows portable version (.exe)](https://github.com/DivoomDevelop/pixoo64_dial_tool/releases/download/desktop-test-v0.1.16/PIXOO64-Watchface-Editor-0.1.16-win-x64-portable.exe) |
| Mac with Apple silicon | [Download Apple silicon installer (.dmg)](https://github.com/DivoomDevelop/pixoo64_dial_tool/releases/download/desktop-test-v0.1.16/PIXOO64-Watchface-Editor-0.1.16-mac-arm64.dmg) |
| Mac with an Intel processor | [Download Intel Mac installer (.dmg)](https://github.com/DivoomDevelop/pixoo64_dial_tool/releases/download/desktop-test-v0.1.16/PIXOO64-Watchface-Editor-0.1.16-mac-x64.dmg) |

Version 0.1.16 is a prerelease. Each package includes nine offline templates and PIXOO64 fonts. Both Windows packages are unsigned. The macOS apps use ad-hoc signing and are distributed without Apple notarization.

[Release notes and all downloads](https://github.com/DivoomDevelop/pixoo64_dial_tool/releases/tag/desktop-test-v0.1.16) · [SHA-256 checksums](https://github.com/DivoomDevelop/pixoo64_dial_tool/releases/download/desktop-test-v0.1.16/SHA256SUMS.txt)

## Run or build from source

Use Node.js 24 and npm. The GitHub Actions release workflow builds and verifies the packages on their respective platforms.

| Task | Command |
| --- | --- |
| Install dependencies | `npm ci` |
| Run the desktop app | `npm run desktop:start` |
| Run the browser editor | `npm run dev` |
| Run the automated tests | `npm test` |
| Build the Windows x64 installer | `npm run desktop:make:win` |
| Build the Windows x64 portable executable | `npm run desktop:make:portable` |
| Build the Apple silicon DMG | `npm run desktop:make:mac -- --arm64` |
| Build the Intel Mac DMG | `npm run desktop:make:mac -- --x64` |

Packages are written to `out/`. The LAN and online workflows are available in the desktop app.

## Edit and export a watchface

1. Open **My Designs** to create, copy, or import a watchface. **Templates** includes watchfaces 625, 212, 144, 122, 128, 126, 132, 108, and 178.
2. Select an element in the list or on the canvas. Drag inside the selection to move it. Drag a side handle to change the width or height, or a corner handle to change both. For text, resizing changes the text box and keeps the selected firmware font. The font selector shows the supported characters. Image elements show their applicable asset limits. Dynamic weather, network, and sensor elements use sample values or existing local images in the editor.
3. In **About**, set the ClockId for a draft and export the configuration or a ZIP package. The CFG uses the device's native comma-separated `ItemList` records. The ZIP includes the configuration and its assets and can be reimported into the editor.

## Preview on a PIXOO64

Connect your computer and PIXOO64 to the same local network. Refresh the LAN device list, select your PIXOO64, and click **Send Preview to Device** to display the current 64 × 64 canvas. Discovery accepts hardware versions 90 through 99.

## Create, update, and share online

- Refresh LAN devices and select a PIXOO64 that reports a DeviceId. **My Designs** shows shared local drafts and the selected device’s uploads. With no device selected, only drafts are visible.
- Uploading locks the design to its DeviceId and ClockId. Use **Review History** on its card to see the status and comments for that upload. If an older version uploaded one design to several devices, each device gets an independent copy of the last local design.
- **Create New Watchface** saves the first online version and asks the selected device to switch to it. Online ClockIds use the 60001–69999 range. When necessary, the editor allocates an available ID after confirmation. A new watchface is private by default. Select the sharing option to submit it for review.
- **Update Online Watchface** uploads edits to a watchface that already has an online version and accepts a note describing the changes. If the device is displaying that watchface, the editor requests a reload. **Apply Watchface Configuration** updates the configuration and switches the device. Both actions are disabled when the editor detects no changes since the last upload.
- The editor generates a 500 × 500 JPG preview from the current watchface by default. Custom square images larger than 500 × 500 pixels are reduced to that size. Smaller images keep their original dimensions. The editor reports any elements that are missing a required image before allowing creation or upload.

## External data sources

In **Watchface Description**, set the request URL and interval. The description is saved in both `DescCn` and `DescEn`.

- An HTTP or HTTPS URL configures firmware application type 33. The minimum request interval is 10 seconds.
- Enter `localrequest` to configure firmware application type 32 and accept LAN data from the `ScreenList[0].DispData` string array in `Device/UpdatePCParaInfo`.

The editor's request help shows the supported elements and payload examples. The CFG, ZIP, and online upload all carry the request settings.
