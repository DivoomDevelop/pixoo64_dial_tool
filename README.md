# PIXOO64 Watchface Editor

Design and preview 64 × 64 watchfaces for Divoom PIXOO64 devices. The desktop editor follows AstroToo's three-panel layout and uses PIXOO64 firmware fonts, display elements, and image formats.

## Download

Get the installer for your platform from [GitHub Releases](https://github.com/DivoomDevelop/pixoo64_dial_tool/releases).

| Platform | Download |
| --- | --- |
| Windows x64 | `*-win-x64-setup.exe` |
| macOS with Apple silicon | `*-mac-arm64.dmg` |
| macOS with an Intel processor | `*-mac-x64.dmg` |

Open **PIXOO64 Watchface Editor** after installation. Use the release's `SHA256SUMS.txt` to verify your download. Test releases use an unsigned Windows installer and ad-hoc-signed macOS apps distributed without Apple notarization.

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
2. Select an element in the list or on the canvas. Drag it to change its position. The font selector shows the characters supported by the selected firmware font. Image elements show their applicable asset limits. Dynamic weather, network, and sensor elements use sample values or existing local images in the editor.
3. In **About**, set the ClockId and export the configuration or a ZIP package. The CFG uses the device's native comma-separated `ItemList` records. The ZIP includes the configuration and its assets and can be reimported into the editor.
4. For firmware integration, map the package's `clock/<ClockId>.cfg`, `divoom/8/<ClockId>.bin`, and `divoom/22/<imageId>.bin` to the firmware's writable resource directories. New watchfaces with images use a ClockId greater than 1103. Register the watchface using the corresponding firmware project's watchface list workflow.

## Preview on a PIXOO64

Refresh the LAN device list and select a PIXOO64. Discovery accepts hardware versions 90 through 99. Hardware 90 and 92 select watchfaces through `/post`, with an optional DeviceToken for selection. Hardware 96 and 97 use `:9000/divoom_api`. The app checks other versions with a read-only command before selecting a route. After switching, it reads back the device's active ClockId.

**Send Preview to Device** sends the current 64 × 64 canvas to the selected device through `Draw/SendHttpGif`. For hardware 90 and 92, enter a DeviceToken in device settings if needed for preview. The preview sends the canvas as an image. Install an editable watchface using its configuration and resources.

## Create, update, and share online

- Refresh LAN devices and select a PIXOO64 that reports a DeviceId.
- **Create New Watchface** saves the first online version and asks the selected device to switch to it. Online ClockIds use the 60001–69999 range. When necessary, the editor allocates an available ID after confirmation. A new watchface is private by default. Select the sharing option to submit it for review.
- **Update Online Watchface** uploads edits to a watchface that already has an online version and accepts a note describing the changes. If the device is displaying that watchface, the editor requests a reload. **Apply Watchface Configuration** updates the configuration and switches the device. Both actions are disabled when the editor detects no changes since the last upload. **Review History** shows review status and comments from Divoom.
- The editor uses the current canvas as the app preview by default. A custom preview must be square and at most 500 × 500 pixels. The editor generates a 60 × 60 JPG for the device and reports any elements that are missing a required image before allowing creation or upload.
- The editor uploads PIXOO64 resources in the device's native 64 × 64 BIN format and reads back the saved cloud configuration. Automated tests use simulated services.

## External data sources

In **Watchface Description**, set the request URL and interval. The description is saved in both `DescCn` and `DescEn`.

- An HTTP or HTTPS URL configures firmware application type 33. The minimum request interval is 10 seconds.
- Enter `localrequest` to configure firmware application type 32 and accept LAN data from the `ScreenList[0].DispData` string array in `Device/UpdatePCParaInfo`.

The editor's request help shows the supported elements and payload examples. The CFG, ZIP, and online upload all carry the request settings.

## Firmware resources

`public/firmware/` contains the bundled templates, images, fonts, and element catalog. To regenerate them from a PIXOO64 Anyka SDK checkout, run:

```sh
npm run sync:firmware -- "/path/to/sdk/thirdlib/divoom"
```

The script generates the catalog from `divoom_disp_clock.h`, `divoom_clock_manage.c`, and the SDK resource directories.

## Anyka hardware regression tests

1. Run `node scripts/pixoo64-device-fixtures.mjs out/device-qa 9881 <test-data-url>` to generate test CFG and BIN files in a new directory. Point the URL at a LAN test service that serves the six legacy request channels at `/1` through `/6`.
2. On the hardware 96 test device, open a watchface and run `python scripts/pixoo64-device-test.py <device-ip> out/device-qa`. Use a test device with FTP and TCP port 9000 enabled and with the fixture ClockId available. The script restores the original watchface and cleans up its temporary device files.
3. Review `device-results.json` for resource readback, switching, updates, LAN responses, and cleanup. Dynamic elements such as weather and sensor data need a corresponding data source. Check the physical display to verify rendering.
