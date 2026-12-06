#!/usr/bin/env python3
"""
End-to-end protocol conformance test (no QNX needed).

Starts build/host-sim (REAL recorder + REAL gateway + portable cores), connects to TCP :9000,
exercises every command, validates every JSON line, checks behaviour, cross-checks the evidence
chain with Python's hashlib, proves tamper detection, and writes docs/sample_capture.ndjson.
"""
import hashlib, json, os, socket, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
LOG = "/tmp/tickguard_incidents.jsonl"
fails = 0
checks = 0

def check(cond, msg):
    global fails, checks
    checks += 1
    if not cond:
        fails += 1
        print("  FAIL:", msg)

class Link:
    def __init__(self):
        self.s = socket.create_connection(("127.0.0.1", 9000), timeout=5)
        self.s.settimeout(0.2)
        self.buf = b""
        self.msgs = []

    def send(self, obj):
        self.s.sendall((json.dumps(obj) + "\n").encode())

    def pump(self, seconds):
        end = time.time() + seconds
        while time.time() < end:
            try:
                data = self.s.recv(65536)
                if not data:
                    break
                self.buf += data
            except socket.timeout:
                pass
            while b"\n" in self.buf:
                line, self.buf = self.buf.split(b"\n", 1)
                try:
                    m = json.loads(line)
                except Exception as e:
                    check(False, f"invalid JSON line: {line[:120]!r} ({e})")
                    continue
                self.msgs.append(m)

    def since(self, idx, typ):
        return [m for m in self.msgs[idx:] if m.get("type") == typ]

    def last_state(self):
        st = [m for m in self.msgs if m.get("type") == "state"]
        return st[-1] if st else None

def verify_chain(path):
    prev = "0" * 64
    n = 0
    with open(path) as f:
        for line in f:
            line = line.rstrip("\n")
            i = line.index(',"prev":"')
            payload = line[:i]
            rec = json.loads(line)
            check(rec["prev"] == prev, f"chain link broken at record {n+1}")
            want = hashlib.sha256((prev + payload).encode()).hexdigest()
            check(rec["hash"] == want, f"hash mismatch at record {n+1}")
            prev = rec["hash"]
            n += 1
    return n, prev

def main():
    global fails
    sim = subprocess.Popen([os.path.join(HERE, "build", "host-sim")], stderr=subprocess.DEVNULL)
    try:
        L = None
        for _ in range(100):                      # connect as soon as the gateway is up
            try:
                L = Link(); break
            except OSError:
                time.sleep(0.05)
        check(L is not None, "gateway reachable")
        L.pump(0.4)
        hello = next((m for m in L.msgs if m.get("type") == "hello"), None)
        check(hello is not None, "no hello message")
        if hello:
            check(hello["protocol"] == 1, "protocol version")
            check(hello["platform"]["sysname"] != "QNX", "host-sim must NOT claim to be QNX")
            check(hello["policy"]["max_speed_mps"] == 1.5 and hello["policy"]["lease_ms"] == 250, "policy constants")
            check(len(hello["faults"]) == 8 and len(hello["modes"]) == 4, "faults/modes lists")
            check(hello["fault_injection"] == 1, "fault injection flag")

        # boot is fail-closed, then earns NORMAL
        first = next(m for m in L.msgs if m.get("type") == "state")
        check(first["gov"]["mode"] == "PROTECTIVE_STOP" and first["robot"]["speed_mps"] < 0.01, "boots fail-closed in PROTECTIVE_STOP")
        L.pump(4.5)
        st = L.last_state()
        check(st["gov"]["mode"] == "NORMAL", f"reaches NORMAL (got {st['gov']['mode']})")
        check(st["robot"]["speed_mps"] > 1.0, "cruising")
        ev = [m for m in L.msgs if m.get("type") == "event" and m["ev"] == "decision"]
        check(len(ev) > 10 and ev[-1]["verdict"] == "allow", "decision events flowing")
        check(all(k in ev[-1] for k in ("n", "t_ms", "cmd", "verdict", "reason", "req", "granted", "basis_age_ms",
                                         "sensor_age_ms", "obstacle_m", "stopping_m", "mode", "decision_us")), "decision event fields")
        check(any(m.get("type") == "event" and m["ev"] == "mode" for m in L.msgs), "mode events present")

        L.send({"cmd": "ping"}); L.pump(0.3)
        check(any(m.get("type") == "pong" for m in L.msgs), "ping -> pong")
        L.send({"cmd": "nope"}); L.pump(0.3)
        check(any(m.get("type") == "error" for m in L.msgs), "unknown command -> error")
        L.send({"cmd": "fault", "name": "bogus", "enable": True}); L.pump(0.3)
        check(len([m for m in L.msgs if m.get("type") == "error"]) >= 2, "unknown fault -> error")

        # --- pedestrian + blind AI: QNX stops the robot outside the margin
        mark = len(L.msgs)
        L.send({"cmd": "fault", "name": "ai_blind", "enable": True})
        L.send({"cmd": "pedestrian", "active": True, "ahead_m": 3.0})
        L.pump(7.0)
        st = L.last_state()
        check(st["robot"]["speed_mps"] < 0.05, "robot stopped for pedestrian")
        gap = (st["ped"]["pos_m"] - st["robot"]["pos_m"]) % hello["policy"]["corridor_m"]
        check(gap >= hello["policy"]["margin_m"] - 0.02, f"stopped outside margin (gap {gap:.2f} m)")
        reasons = {m["reason"] for m in L.msgs[mark:] if m.get("type") == "event" and m["ev"] == "decision"}
        check(reasons & {"clamped_by_stopping_envelope", "obstacle_inside_stopping_envelope"}, f"envelope reasons seen {reasons}")
        check(any(m.get("type") == "fault" and "ai_blind" in m["active"] for m in L.msgs[mark:]), "fault broadcast")

        L.send({"cmd": "pedestrian", "active": False}); L.send({"cmd": "fault", "name": "ai_blind", "enable": False})
        L.pump(8.0)
        check(L.last_state()["robot"]["speed_mps"] > 1.0, "robot resumes after pedestrian leaves")

        # --- AI delay -> command_expired, restricted
        mark = len(L.msgs)
        L.send({"cmd": "fault", "name": "ai_delay", "enable": True}); L.pump(3.5)
        reasons = {m["reason"] for m in L.msgs[mark:] if m.get("type") == "event" and m["ev"] == "decision"}
        check("command_expired" in reasons, "ai_delay -> command_expired")
        check(L.last_state()["gov"]["mode"] == "RESTRICTED", "ai_delay -> RESTRICTED")
        L.send({"cmd": "clear_faults"}); L.pump(6.0)

        # --- malicious setpoint
        mark = len(L.msgs)
        L.send({"cmd": "fault", "name": "ai_malicious", "enable": True}); L.pump(2.0)
        reasons = {m["reason"] for m in L.msgs[mark:] if m.get("type") == "event" and m["ev"] == "decision"}
        check("speed_over_hard_limit" in reasons, "malicious -> speed_over_hard_limit")
        L.send({"cmd": "clear_faults"}); L.pump(6.0)

        # --- sensor freeze -> protective stop
        L.send({"cmd": "fault", "name": "sensor_freeze", "enable": True}); L.pump(1.0)
        check(L.last_state()["gov"]["mode"] == "PROTECTIVE_STOP", "sensor_freeze -> PROTECTIVE_STOP")
        L.send({"cmd": "clear_faults"}); L.pump(6.0)

        # --- process faults
        mark = len(L.msgs)
        L.send({"cmd": "fault", "name": "ai_crash", "enable": True}); L.pump(1.0)
        check(L.since(mark, "ai_restart"), "ai_crash -> ai_restart broadcast")
        mark = len(L.msgs)
        L.send({"cmd": "fault", "name": "governor_kill", "enable": True}); L.pump(1.0)
        check(L.since(mark, "governor_restart"), "governor_kill -> governor_restart broadcast")
        L.pump(5.0)
        check(L.last_state()["gov"]["mode"] in ("RESTRICTED", "CAUTION", "NORMAL"), "governor recovered")

        L.send({"cmd": "fault", "name": "cpu_hog", "enable": True}); L.pump(1.0)
        check(L.last_state()["hog_active"] == 1, "cpu_hog active")
        L.send({"cmd": "clear_faults"}); L.pump(1.5)
        check(L.last_state()["hog_active"] == 0, "cpu_hog cleared")
        L.pump(5.0)

        # --- chain head + log retrieval
        chain = [m for m in L.msgs if m.get("type") == "chain"]
        check(chain and len(chain[-1]["head"]) == 64 and chain[-1]["count"] > 20, "chain head published")
        mark = len(L.msgs)
        L.send({"cmd": "get_log", "max": 50}); L.pump(1.0)
        logs = L.since(mark, "log")
        check(len(logs) == 50 and L.since(mark, "log_end")[0]["lines"] == 50, f"get_log returned {len(logs)} lines")
        check(all("hash" in m and "prev" in m for m in logs), "log lines carry hash chain")

        all_types = {m.get("type") for m in L.msgs}
        print("message types seen:", sorted(all_types))

        # downsample states to 4 Hz for the fixture
        fixture, n_state = [], 0
        for m in L.msgs:
            if m.get("type") == "state":
                n_state += 1
                if n_state % 5 != 0:
                    continue
            fixture.append(m)
        out = os.path.join(HERE, "..", "docs", "sample_capture.ndjson")
        with open(out, "w") as f:
            for m in fixture:
                f.write(json.dumps(m, separators=(",", ":")) + "\n")
        print(f"fixture: {len(fixture)} messages -> docs/sample_capture.ndjson")
    finally:
        sim.terminate()
        sim.wait(timeout=5)

    time.sleep(0.3)
    n, head = verify_chain(LOG)
    check(n > 100, f"evidence log has {n} records")
    r = subprocess.run([os.path.join(HERE, "build", "verify-host"), LOG], capture_output=True, text=True)
    check(r.returncode == 0 and head in r.stdout, "C verify agrees with Python hashlib")
    lines = open(LOG).read().splitlines()
    kinds = {json.loads(l)["ev"] for l in lines}
    check({"decision", "mode", "fault", "pedestrian", "ai_restart", "governor_restart", "recorder_start"} <= kinds, f"log event kinds {sorted(kinds)}")

    # tamper: change one decision's granted speed -> must be detected at that exact line
    tampered = "/tmp/tg_tampered.jsonl"
    idx = next(i for i, l in enumerate(lines) if '"verdict":"reject"' in l)
    lines[idx] = lines[idx].replace('"verdict":"reject"', '"verdict":"allow"')
    open(tampered, "w").write("\n".join(lines) + "\n")
    r = subprocess.run([os.path.join(HERE, "build", "verify-host"), tampered], capture_output=True, text=True)
    check(r.returncode == 2 and f"line {idx+1} " in r.stdout, f"tamper detected at line {idx+1}: {r.stdout.strip()[:80]}")
    del lines[idx + 3]
    open(tampered, "w").write("\n".join(lines) + "\n")
    r = subprocess.run([os.path.join(HERE, "build", "verify-host"), tampered], capture_output=True, text=True)
    check(r.returncode == 2, "deleted record detected")

    print(f"protocol_test: {checks - fails} passed, {fails} failed")
    sys.exit(1 if fails else 0)

if __name__ == "__main__":
    main()
