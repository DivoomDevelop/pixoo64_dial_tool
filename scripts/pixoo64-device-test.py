"""Install and exercise scratch CFG/BIN files on an authorized Anyka PIXOO64."""

import argparse
import io
import ipaddress
import json
import re
import time
import urllib.request
import zipfile
from ftplib import FTP, error_perm
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("device", type=ipaddress.IPv4Address)
    parser.add_argument("fixtures", type=Path)
    args = parser.parse_args()
    if not args.device.is_private or args.device.is_loopback:
        parser.error("Provide the IPv4 address of the PIXOO64 on your LAN.")
    manifest = json.loads((args.fixtures / "manifest.json").read_text(encoding="utf-8"))
    report_file = args.fixtures / "device-results.json"
    if report_file.exists():
        parser.error("Use a fresh fixtures directory for each run.")
    url = f"http://{args.device}:9000/divoom_api"
    local_http = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def command(name, **fields):
        body = json.dumps({"Command": name, **fields}).encode()
        request = urllib.request.Request(url, body, {"Content-Type": "application/json"})
        with local_http.open(request, timeout=9) as response:
            return json.load(response)

    def select(clock_id):
        ack = command("Channel/SetClockSelectId", ClockId=clock_id)
        if ack.get("ReturnCode") != 0 and ack.get("ReturnMessage") != "command timeout":
            raise RuntimeError(f"Device rejected ClockId {clock_id}: {ack.get('ReturnMessage')}")
        for _ in range(5):
            current = command("Channel/GetClockInfo")
            if current.get("ReturnCode") == 0 and current.get("ClockId") == clock_id:
                return {"ack": ack.get("ReturnCode"), "clock_id": clock_id}
            time.sleep(0.35)
        raise RuntimeError(f"Requested ClockId {clock_id}, got {current.get('ClockId')}")

    def read(ftp, path):
        output = io.BytesIO()
        ftp.retrbinary("RETR " + path, output.write)
        return output.getvalue()

    def validate_path(name, clock_id):
        if name in (f"clock/{clock_id}.cfg", f"divoom/8/{clock_id}.bin"):
            return
        image = re.fullmatch(r"divoom/22/(\d+)\.bin", name)
        if not image or int(image[1]) // 128 != clock_id:
            raise ValueError(f"Asset outside the scratch clock: {name}")

    original = command("Channel/GetClockInfo")
    channel = command("Channel/GetIndex")
    original_id = original.get("ClockId")
    if original.get("ReturnCode") != 0 or not original_id or channel.get("SelectIndex") != 0:
        raise RuntimeError("Start this test while the device is displaying a watchface.")
    owned = set()
    stages = set()
    results = {"original_clock": original_id, "groups": [], "update": {}, "restored": False, "cleanup_errors": []}
    token = str(time.time_ns())

    with FTP(str(args.device), timeout=12) as ftp:
        ftp.login("root", "")
        directories = ("clock", "divoom/8", "divoom/22")
        existing = {
            f"{mount}/{directory}/{Path(name).name}"
            for mount in ("/mnt/write", "/mnt/read")
            for directory in directories
            for name in ftp.nlst(f"{mount}/{directory}")
        }
        for run in manifest["runs"]:
            clock_id = run["id"]
            if not 1103 < clock_id < 10000 or clock_id == original_id:
                raise ValueError(f"Unsafe test ClockId {clock_id}")
            for name in run["assets"]:
                validate_path(name, clock_id)
                if f"/mnt/write/{name}" in existing or f"/mnt/read/{name}" in existing:
                    raise FileExistsError(f"Existing device file: {name}")

        def copy(run, update=False):
            with zipfile.ZipFile(args.fixtures / run["file"]) as bundle:
                for name in sorted(run["assets"], key=lambda path: path.startswith("clock/")):
                    validate_path(name, run["id"])
                    dst = "/mnt/write/" + name
                    if update != (dst in owned):
                        raise RuntimeError(f"Unexpected ownership of {dst}")
                    data = bundle.read(name)
                    stage = dst + ".qa-" + token
                    stages.add(stage)
                    ftp.storbinary("STOR " + stage, io.BytesIO(data))
                    ftp.rename(stage, dst)
                    stages.remove(stage)
                    owned.add(dst)
                    if read(ftp, dst) != data:
                        raise RuntimeError(f"Readback did not match {dst}")

        def clock_log(clock_id):
            logs = read(ftp, "/tmp/divoom_debug.txt").decode("utf-8", "replace")
            return [
                line for line in logs.splitlines()
                if re.search(rf"(?:this clock disp num!:{clock_id},|clock id: \d+, {clock_id}\b)", line)
            ][-4:]

        try:
            for run in manifest["runs"]:
                copy(run)
                row = {"types": run["types"], "assets_readback": len(run["assets"])}
                row.update(select(run["id"]))
                time.sleep(1.25)
                if command("Channel/GetClockInfo").get("ClockId") != run["id"]:
                    raise RuntimeError(f"Device did not stay on test clock {run['id']}")
                row["firmware_log"] = clock_log(run["id"])
                if run.get("lanPush"):
                    sent = command("Device/UpdatePCParaInfo", ScreenList=[{
                        "LcdId": 0, "DispData": ["17", "29", "43", "58", "71", "89"]
                    }])
                    row["lan_push_ack"] = sent.get("ReturnCode")
                    row["lan_push_note"] = sent.get("ReturnMessage")
                results["groups"].append(row)
                print(json.dumps(row, ensure_ascii=False), flush=True)
            update = manifest["update"]
            copy(update, update=True)
            updated = results["update"]
            updated.update(select(update["id"]))
            updated["assets_readback"] = len(update["assets"])
            updated["firmware_log"] = clock_log(update["id"])
            print("Updated:", json.dumps(updated), flush=True)
        finally:
            try:
                select(original_id)
                results["restored"] = True
            except Exception as error:
                for path in tuple(owned):
                    if "/clock/" not in path:
                        continue
                    try:
                        parked = path + ".qa-" + token
                        ftp.rename(path, parked)
                        owned.remove(path)
                        stages.add(parked)
                    except (OSError, EOFError, error_perm) as quarantine_error:
                        results["cleanup_errors"].append(f"{path}: {quarantine_error}")
                for _ in range(8):
                    try:
                        select(original_id)
                        results["restored"] = True
                        break
                    except Exception:
                        time.sleep(2)
                if not results["restored"]:
                    results["cleanup_errors"].append(f"Original clock {original_id}: {error}")
            if results["restored"]:
                for path in sorted(owned | stages, key=lambda name: "/clock/" not in name):
                    try:
                        ftp.delete(path)
                    except error_perm as error:
                        results["cleanup_errors"].append(f"{path}: {error}")
            with report_file.open("x", encoding="utf-8") as file:
                json.dump(results, file, ensure_ascii=False, indent=2)
            print(f"Restored: {results['restored']}, cleanup errors: {len(results['cleanup_errors'])}", flush=True)
    if not results["restored"] or results["cleanup_errors"]:
        raise RuntimeError("Device cleanup needs attention; see " + str(report_file))


if __name__ == "__main__":
    main()
