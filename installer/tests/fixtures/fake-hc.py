#!/usr/bin/env python3
# A fake `hc` for tests: logs each call to $FAKE_HC_STATE/hc.log, runs
# `hc run`'s inner command to completion at once, and answers wait/read/get
# from what that run left behind. FAKE_HC_DOWN=1 answers every call like a
# core the caller can't reach (Claude Code's sandbox).
import json, os, subprocess, sys
state = os.environ["FAKE_HC_STATE"]
argv = sys.argv[1:]
end = argv.index("--") if "--" in argv else len(argv)
args = [a for a in argv[:end] if a != "--json"] + argv[end:]
open(os.path.join(state, "hc.log"), "a").write(json.dumps(args) + "\n")
if os.environ.get("FAKE_HC_DOWN"):
    print(json.dumps({"error": {"kind": "unavailable", "message": "cannot open core start lock: Operation not permitted (os error 1)"}}))
    sys.exit(5)
cmd, rest = args[0], args[1:]
if cmd == "get":
    if rest[0] == os.environ["HC_TERMINAL_ID"]:
        print(json.dumps({"address": rest[0], "labels": {"herdr.space": "sp1", "herdr.tab": "tb1", "where": "x"}}))
    else:
        print(json.dumps({"error": {"kind": "not_found"}}), file=sys.stderr)
        sys.exit(3)
elif cmd == "run":
    inner = rest[rest.index("--") + 1:]
    r = subprocess.run(inner, capture_output=True, text=True)
    open(os.path.join(state, "hc.out"), "w").write(r.stdout + r.stderr)
    open(os.path.join(state, "hc.code"), "w").write(str(r.returncode))
    print(json.dumps({"address": "t9"}))
elif cmd == "wait":
    print(json.dumps({"reason": "exit", "ended": True, "exit_code": int(open(os.path.join(state, "hc.code")).read())}))
elif cmd == "read":
    print(open(os.path.join(state, "hc.out")).read())
elif cmd == "rm":
    print(json.dumps({"removed": rest[0]}))
