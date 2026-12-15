#!/usr/bin/env python3
"""
Run a long PHPUnit run in a herdr-core terminal of its own, when there is one.

Usage:
    python3 hc_job.py --cwd <site root> --name <name> [--where <text>] [--lines 200] -- \
        ddev exec [env SIMPLETEST_DB=... SIMPLETEST_BASE_URL=...] phpunit <args>

Inside a herdr-core terminal ($HC_TERMINAL_ID set, `hc` on PATH and its core
reachable) the command runs in a terminal called test-<name>: it shows in the
Herdr app next to the caller, outlives this process and the session that
started it, and keeps its output for `hc read test-<name>` from anywhere. This
script waits for it, prints the last --lines lines of its output, removes it,
and exits with the command's code. Anywhere else, including a sandboxed shell
that can't reach the core, the command runs right here: callers never need
Herdr.

Only `ddev exec [env VAR=value ...] phpunit ...` runs, with VAR one of the
PHPUnit variables in ENV_NAME: an allow rule for this script must not approve
more than `ddev exec phpunit *` already does. --cwd is the site's root, where
the command runs (DDEV has no project flag). Call the script from the workspace
root, so its path matches the allow rule and the sandbox exclusion.

Exit codes: the command's own, or 2 for a usage or hc error.

watch_pipeline.py --hc uses run_in_hc() from here too.
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys

ENV_NAME = re.compile(r"^(SIMPLETEST_[A-Z_]+|BROWSERTEST_[A-Z_]+|SYMFONY_DEPRECATIONS_HELPER|MINK_DRIVER_ARGS[A-Z_]*)=")


def die(message):
    print(f"ERROR: {message}", file=sys.stderr)
    sys.exit(2)


def hc(command, *args):
    # --json goes before the arguments: after `hc run ... --` it would reach the inner program.
    result = subprocess.run(["hc", command, "--json", *args], capture_output=True, text=True)
    try:
        data = json.loads(result.stdout) if result.stdout.strip() else {}
    except ValueError:
        data = {}
    return result.returncode, data, result


def terminal_name(prefix, *parts):
    """A valid hc terminal name of at most 32 characters, e.g. ci-ai-12."""
    slug = re.sub(r"[^a-z0-9_-]+", "-", "-".join(str(p) for p in parts).lower())
    return f"{prefix}-{slug}"[:32].rstrip("-")


def run_in_hc(name, argv, where, lines=200, cwd=None):
    """Run argv in an hc terminal called name, wait on it and print its output.

    Returns its exit code, or None when there is no reachable hc core: the
    caller then runs the job itself.
    """
    caller = os.environ.get("HC_TERMINAL_ID")
    if not caller or not shutil.which("hc"):
        return None
    # Inside Claude Code's sandbox the core's socket and lock are out of reach.
    code, me, result = hc("get", caller)
    if code != 0:
        reason = (me.get("error") or {}).get("message") or (result.stderr or result.stdout).strip()[:200]
        print(f"hc core not reachable ({reason}): running here instead.", file=sys.stderr, flush=True)
        return None

    # A terminal left by an earlier run under this name: the new run replaces it.
    code, old, _ = hc("get", name)
    if code == 0 and old.get("address"):
        if old.get("state") == "live":
            hc("kill", name)
        hc("rm", name)

    labels = [f"where={where}"]
    for key in ("herdr.space", "herdr.tab"):
        if (me.get("labels") or {}).get(key):
            labels.append(f"{key}={me['labels'][key]}")
    run = ["run", "--bg", "--name", name, "--outlive-parent", "--no-notify", "--cwd", cwd or os.getcwd()]
    for label in labels:
        run += ["--label", label]
    # The terminal gets the core's environment, not ours: without our PATH it
    # misses tools a shell profile adds (docker for ddev, glab). Only PATH:
    # the command line shows in `hc get`, so no other variables go on it.
    code, _, result = hc(*run, "--", "env", f"PATH={os.environ.get('PATH', '')}", *argv)
    if code != 0:
        die(f"hc run failed: {(result.stderr or result.stdout).strip()[:300]}")
    print(f"Running in hc terminal {name} (hc read {name})", flush=True)

    while True:
        code, waited, result = hc("wait", name, "--timeout", "600")
        if code != 0:
            die(f"hc wait {name} failed: {(result.stderr or result.stdout).strip()[:300]}")
        if waited.get("reason") == "exit" or waited.get("ended"):
            break
    exit_code = waited.get("exit_code")
    output = subprocess.run(["hc", "read", name, "--lines", str(lines)], capture_output=True, text=True).stdout
    print(output.rstrip("\n"))
    hc("rm", name)
    return exit_code if isinstance(exit_code, int) else 2


def phpunit_command(argv):
    """True for `ddev exec [env VAR=value ...] phpunit ...` with PHPUnit variables only."""
    if argv[:2] != ["ddev", "exec"]:
        return False
    rest = argv[2:]
    if rest[:1] == ["env"]:
        rest = rest[1:]
        while rest and "=" in rest[0]:
            if not ENV_NAME.match(rest[0]):
                return False
            rest = rest[1:]
    return rest[:1] == ["phpunit"]


def main():
    parser = argparse.ArgumentParser(description="Run a PHPUnit command in its own herdr-core terminal.")
    parser.add_argument("--cwd", default=".", help="the site's root, where ddev runs (default: here)")
    parser.add_argument("--name", required=True, help="what the run is, e.g. <project>-kernel")
    parser.add_argument("--where", help="what the Herdr app shows for it (default: the command)")
    parser.add_argument("--lines", type=int, default=200, help="output lines printed at the end (default 200)")
    parser.add_argument("command", nargs=argparse.REMAINDER, help="-- ddev exec ... phpunit ...")
    args = parser.parse_args()

    argv = args.command[1:] if args.command[:1] == ["--"] else args.command
    if not phpunit_command(argv):
        die("only runs `ddev exec [env SIMPLETEST_*=... ...] phpunit ...`, got: " + " ".join(argv)[:200])

    cwd = os.path.abspath(args.cwd)
    if not os.path.isdir(cwd):
        die(f"--cwd is not a folder: {args.cwd}")
    name = terminal_name("test", args.name.removeprefix("test-"))
    code = run_in_hc(name, argv, args.where or " ".join(argv)[:120], args.lines, cwd)
    if code is None:
        code = subprocess.run(argv, cwd=cwd).returncode
    sys.exit(code)


if __name__ == "__main__":
    main()
