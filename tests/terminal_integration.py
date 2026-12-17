"""Exercise a running ChronOS instance on a dedicated loopback test port."""
import base64
import json
import pathlib
import sys
import tempfile
import time
import urllib.error
import urllib.request

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8791
root = f"http://127.0.0.1:{PORT}/api"
key_file = pathlib.Path.home() / ".local" / "state" / "chronos" / f"terminal-{PORT}.key"
assert key_file.stat().st_mode & 0o777 == 0o600, "The terminal key must be user read/write only"
key = key_file.read_text().strip()

def request(path, payload=None, authenticated=True, origin=None):
    headers = {"Authorization": "Bearer " + key} if authenticated else {}
    if origin:
        headers["Origin"] = origin
    if payload is not None:
        headers["Content-Type"] = "application/json"
    body = None if payload is None else json.dumps(payload).encode()
    with urllib.request.urlopen(urllib.request.Request(root + path, data=body, headers=headers), timeout=5) as response:
        return json.load(response)

def until(check, description):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        result = check()
        if result:
            return result
        time.sleep(0.06)
    raise AssertionError(description)

def rejected(expected, **arguments):
    try:
        request("/terminal/sessions", **arguments)
    except urllib.error.HTTPError as error:
        assert error.code == expected, error.code
    else:
        raise AssertionError(f"Expected HTTP {expected}")

def session(label, archive=False, profile="chronos"):
    return request("/terminal/sessions", {"name": label, "archive": archive, "profile": profile})

def send(shell, data):
    return request(f"/terminal/sessions/{shell['id']}/input", {"bytes": base64.b64encode(data.encode()).decode()})

def commands(shell):
    return request(f"/terminal/sessions/{shell['id']}/commands")

def seen(shell, command, status="completed"):
    return until(lambda: next((record for record in commands(shell)
        if record["command"].startswith(command) and record["status"] == status), None),
        f"Could not observe {command} with status {status}. Records: {commands(shell)}")

def output(shell, text, minimum=1):
    collected = bytearray()
    path = f"{root}/terminal/sessions/{shell['id']}/stream"
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(urllib.request.Request(path, headers={"Authorization": "Bearer " + key}), timeout=4) as response:
                while time.monotonic() < deadline:
                    row = response.readline()
                    if not row:
                        break
                    frame = json.loads(row)
                    for chunk in frame["chunks"]:
                        collected.extend(base64.b64decode(chunk["data"]))
                    if collected.count(text.encode()) >= minimum:
                        return collected
        except urllib.error.HTTPError as error:
            if error.code != 409:
                raise
            time.sleep(.15)
    raise AssertionError(f"No PTY output for {text!r}; received {collected[-600:]!r}")

rejected(401, authenticated=False)
rejected(403, origin="http://127.0.0.1:1")
opened = []
try:
    first = session("PTY verification", archive=True)
    second = session("Independent private shell")
    native = session("Native verification", profile="bash")
    opened = [first, second, native]
    output(first, "chronos:")
    output(native, "bash")
    with tempfile.TemporaryDirectory(prefix="chronos-terminal-") as directory:
        send(first, f"cd '{directory}'\n")
        seen(first, "cd ")
        send(first, "pwd\n")
        seen(first, "pwd")
        assert (directory + "\r\n").encode() in output(first, directory + "\r\n")
        send(second, "pwd\n")
        assert seen(second, "pwd")["cwd"] != directory
        send(first, "printf '%s\\n' 'alpha one' 'zulu two' 'alpha three' | grep alpha | sort > result.txt\n")
        pipeline = seen(first, "printf ")
        assert len(pipeline["stages"]) == 3 and pipeline["exitCode"] == 0
        first_stage, middle, final = pipeline["stages"]
        assert len({stage["pid"] for stage in pipeline["stages"]}) == 3
        assert all(stage["parent"] == first["pid"] for stage in pipeline["stages"])
        assert first_stage["files"]["1"] == {"kind": "pipe", "stage": 1}
        assert middle["files"]["0"] == {"kind": "pipe", "stage": 0}
        assert final["files"]["1"]["access"] == "truncate"
        path = pathlib.Path(directory) / "result.txt"
        assert path.read_text() == "alpha one\nalpha three\n"
        send(first, "printf '%s\\n' 'alpha four' >> result.txt\n")
        until(lambda: path.read_text().endswith("alpha four\n"), "Append redirection failed")
        send(first, "wc -l < result.txt\n")
        seen(first, "wc -l ")
        output(first, "3\r\n")
        send(first, "export CHRONOS_QA_SECRET='masked-example'\n")
        assert "masked-example" not in seen(first, "export")["command"]
        send(first, "alias say='printf %s'\nsay example\n")
        seen(first, "say example")
        script = pathlib.Path(directory) / "example.chronos"
        script.write_text("printf 'script line\\n'\n")
        send(first, "source example.chronos\n")
        seen(first, "source example.chronos")
        output(first, "script line\r\n")
        request(f"/terminal/sessions/{first['id']}/resize", {"rows": 35, "cols": 92})
        send(first, "stty size\n")
        output(first, "35 92\r\n")
        send(first, "cat\n")
        cat = seen(first, "cat", "running")
        sample = request(f"/terminal/sessions/{first['id']}/inspect", {"pid": cat["stages"][0]["pid"]})
        assert sample["available"] and "Threads" in sample["status"]
        send(first, "interactive marker\n")
        output(first, "interactive marker\r\n", 2)
        send(first, "\x04")
        seen(first, "cat")
        send(first, "sleep 30 &\n")
        job = seen(first, "sleep 30 &", "running")
        assert job["background"]
        send(first, f"fg %{job['id']}\n")
        until(lambda: any(row["id"] == job["id"] and not row["background"] for row in commands(first)), "Foreground job was not attached")
        send(first, "\x1a")
        seen(first, "sleep 30 &", "stopped")
        send(first, f"bg %{job['id']}\n")
        assert seen(first, "sleep 30 &", "running")["background"]
        send(first, f"fg %{job['id']}\n")
        until(lambda: any(row["id"] == job["id"] and not row["background"] for row in commands(first)), "Resumed job was not attached")
        send(first, "\x03")
        assert seen(first, "sleep 30 &")["exitCode"] == 130
        send(native, "printf '%s\\n' 'native profile works'\n")
        output(native, "\rnative profile works\r\n")
        assert not commands(native)
        draft = request("/terminal/history/workload", {"session": first["id"], "command": pipeline["id"]})
        assert len(draft["processes"]) == 3 and len(draft["dependencies"]) == 2
        assert draft["processes"][0]["evidence"]["pid"] == first_stage["pid"]
        history = request("/terminal/history")["records"]
        assert any(record["session"] == first["id"] and record["id"] == pipeline["id"] for record in history)
        assert not any(record["session"] == second["id"] for record in history)
        request(f"/terminal/sessions/{first['id']}/close", {})
        reopened = request("/terminal/history/workload", {"session": first["id"], "command": pipeline["id"]})
        assert reopened["commandId"] == draft["commandId"]
        send(second, "sleep 105 &\n")
        managed = seen(second, "sleep 105 &", "running")["stages"][0]["pid"]
        request(f"/terminal/sessions/{second['id']}/close", {})
        until(lambda: not pathlib.Path(f"/proc/{managed}").exists(), "Closing the terminal left a background process")
finally:
    for item in opened:
        try:
            request(f"/terminal/sessions/{item['id']}/close", {})
        except urllib.error.HTTPError as error:
            if error.code != 422:
                raise
print("Verified authenticated PTY, pipeline telemetry, jobs, redirection, interactive input, resize, archive, and workload conversion.")
