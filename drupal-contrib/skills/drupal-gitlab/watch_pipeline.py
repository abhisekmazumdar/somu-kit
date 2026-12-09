#!/usr/bin/env python3
"""
Wait for the pipeline of a merge request on git.drupalcode.org to finish, then
print its result with links to the failed jobs. Read-only.

Usage:
    python3 watch_pipeline.py --project project/<project> --mr <iid> \
        [--since <ISO time of the push>] [--timeout 3600] [--interval 30]
    python3 watch_pipeline.py --project project/<project> --branch <source-branch> ...

The pipeline is looked up from the MR (merge_requests/:iid/pipelines), never
from the pushed commit's SHA: merged-result and detached MR pipelines run on a
temporary merge commit whose SHA differs from the commit you pushed, so a
SHA match never sees them finish. The script takes the newest MR pipeline
created at or after --since (all of them if --since is left out), whatever its
SHA, source or ref. --since is moved back by --skew seconds (default 60), so a
local clock running a little ahead of GitLab's can't hide the new pipeline.

Once the first poll works, a failed `glab api` call is retried (--retries,
default 3) before giving up, so one network blip doesn't end a long watch.

Exit codes: 0 passed, 1 failed or canceled, 2 error, 3 timed out.

--hc: inside a herdr-core terminal ($HC_TERMINAL_ID set, `hc` on PATH), run
the watch in its own terminal, `ci-<project>-<mr>`, and wait on it. That
terminal outlives this process and the session that started it, shows in the
Herdr app next to the caller, and keeps its output for `hc read <name>`. This
script still prints the watch's output and exits with its code, then removes
the finished terminal. Outside hc, --hc is ignored and the watch runs here.

Auth: uses `glab`, logged in to git.drupalcode.org.
"""

import argparse
import datetime
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.parse

HOST = "git.drupalcode.org"
RUNNING = {"created", "waiting_for_resource", "preparing", "pending", "running", "scheduled"}
PASSED = {"success"}


class ApiError(Exception):
    pass


def die(msg):
    print(f"ERROR: {msg}", file=sys.stderr)
    sys.exit(2)


def api(endpoint):
    cmd = ["glab", "api", "--hostname", HOST, "--method", "GET", endpoint]
    try:
        result = subprocess.run(cmd, capture_output=True, text=True)
    except FileNotFoundError:
        die("glab not found — install it and run `glab auth login -h git.drupalcode.org`.")
    if result.returncode != 0:
        raise ApiError(f"glab api GET {endpoint} failed: {(result.stderr or result.stdout).strip()[:300]}")
    try:
        return json.loads(result.stdout)
    except ValueError:
        raise ApiError(f"glab api GET {endpoint} returned no JSON: {result.stdout.strip()[:300]}")


def fetch(endpoint, retries=0, wait=0):
    """api(), retried `retries` times `wait` seconds apart; exits 2 when out of tries."""
    for attempt in range(retries + 1):
        try:
            return api(endpoint)
        except ApiError as error:
            if attempt == retries:
                die(str(error))
            print(f"WARN: {error} (retry {attempt + 1}/{retries})", file=sys.stderr, flush=True)
            time.sleep(wait)


def encode(path):
    return urllib.parse.quote(path, safe="")


def parse_time(value):
    parsed = datetime.datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=datetime.timezone.utc)
    return parsed


def pick(pipelines, since):
    """The newest pipeline created at or after `since`, whatever its SHA."""
    candidates = [p for p in pipelines if since is None or parse_time(p["created_at"]) >= since]
    if not candidates:
        return None
    return max(candidates, key=lambda p: (parse_time(p["created_at"]), p["id"]))


def find_mr(project, branch):
    mrs = fetch(
        f"/projects/{encode(project)}/merge_requests"
        f"?state=opened&source_branch={urllib.parse.quote(branch, safe='')}"
    )
    if not mrs:
        die(f"No open MR on {project} from branch {branch}. Pass --mr, or check --project is project/<name>.")
    if len(mrs) > 1:
        urls = ", ".join(mr["web_url"] for mr in mrs)
        die(f"More than 1 open MR from branch {branch}: {urls}. Pass --mr.")
    return mrs[0]["iid"]


def report(pipeline, retries, wait):
    status = pipeline["status"]
    print(f"Pipeline #{pipeline['id']} {status} ({pipeline.get('source')}, {pipeline.get('ref')}, "
          f"sha {str(pipeline.get('sha'))[:8]}): {pipeline.get('web_url')}")
    jobs = fetch(f"/projects/{pipeline['project_id']}/pipelines/{pipeline['id']}/jobs"
                 "?scope%5B%5D=failed&per_page=100", retries, wait)
    blocking = [j for j in jobs if not j.get("allow_failure")]
    allowed = [j for j in jobs if j.get("allow_failure")]
    if blocking:
        print("Failed jobs:")
        for job in blocking:
            print(f"- {job['name']} ({job.get('stage')}): {job.get('web_url')}")
    if allowed:
        print("Failed, allowed to fail:")
        for job in allowed:
            print(f"- {job['name']} ({job.get('stage')}): {job.get('web_url')}")
    return 0 if status in PASSED else 1


def hc(command, *args):
    # --json goes before the arguments: after `hc run ... --` it would reach the inner program.
    result = subprocess.run(["hc", command, "--json", *args], capture_output=True, text=True)
    try:
        data = json.loads(result.stdout) if result.stdout.strip() else {}
    except ValueError:
        data = {}
    return result.returncode, data, result


def watch_in_hc(args, argv):
    """Run this watch in its own hc terminal and wait on it; None when not inside hc."""
    caller = os.environ.get("HC_TERMINAL_ID")
    if not caller or not shutil.which("hc"):
        return None
    target = args.mr if args.mr is not None else args.branch
    slug = re.sub(r"[^a-z0-9_-]+", "-", f"{args.project.rsplit('/', 1)[-1]}-{target}".lower())
    name = f"ci-{slug}"[:32].rstrip("-")

    # A terminal left by an earlier watch on this MR: a live one watches a push this one replaces.
    code, old, _ = hc("get", name)
    if code == 0 and old.get("address"):
        if old.get("state") == "live":
            hc("kill", name)
        hc("rm", name)

    labels = [f"where=CI {args.project} {'!' if args.mr is not None else ''}{target}"]
    _, me, _ = hc("get", caller)
    for key in ("herdr.space", "herdr.tab"):
        if (me.get("labels") or {}).get(key):
            labels.append(f"{key}={me['labels'][key]}")
    inner = [sys.executable, os.path.abspath(__file__)] + [a for a in argv if a != "--hc"]
    run = ["run", "--bg", "--name", name, "--outlive-parent", "--no-notify", "--cwd", os.getcwd()]
    for label in labels:
        run += ["--label", label]
    code, _, result = hc(*run, "--", *inner)
    if code != 0:
        die(f"hc run failed: {(result.stderr or result.stdout).strip()[:300]}")
    print(f"Watching in hc terminal {name} (hc read {name})", flush=True)

    while True:
        code, waited, result = hc("wait", name, "--timeout", "600")
        if code != 0:
            die(f"hc wait {name} failed: {(result.stderr or result.stdout).strip()[:300]}")
        if waited.get("reason") == "exit" or waited.get("ended"):
            break
    exit_code = waited.get("exit_code")
    output = subprocess.run(["hc", "read", name, "--lines", "200"], capture_output=True, text=True).stdout
    print(output.rstrip("\n"))
    hc("rm", name)
    return exit_code if isinstance(exit_code, int) else 2


def main():
    parser = argparse.ArgumentParser(description="Wait for an MR pipeline on git.drupalcode.org.")
    parser.add_argument("--project", required=True, help="project/<project>, where the MR is open")
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--mr", type=int, help="MR iid")
    target.add_argument("--branch", help="source branch of the open MR")
    parser.add_argument("--since", help="ISO time taken just before the push, e.g. 2026-12-01T10:00:00Z")
    parser.add_argument("--timeout", type=int, default=3600, help="seconds to wait (default 3600)")
    parser.add_argument("--interval", type=int, default=30, help="seconds between polls (default 30)")
    parser.add_argument("--skew", type=int, default=60,
                        help="seconds to move --since back, for clock skew (default 60)")
    parser.add_argument("--retries", type=int, default=3,
                        help="retries for a failed glab call once the first poll worked (default 3)")
    parser.add_argument("--hc", action="store_true",
                        help="inside a herdr-core terminal, watch in a terminal of its own (see above)")
    args = parser.parse_args()

    if args.hc:
        code = watch_in_hc(args, sys.argv[1:])
        if code is not None:
            sys.exit(code)

    try:
        since = parse_time(args.since) - datetime.timedelta(seconds=args.skew) if args.since else None
    except ValueError:
        die(f"--since is not an ISO time: {args.since}")
    iid = args.mr if args.mr is not None else find_mr(args.project, args.branch)
    endpoint = f"/projects/{encode(args.project)}/merge_requests/{iid}/pipelines?per_page=100"
    deadline = time.monotonic() + args.timeout
    last = None
    pipeline = None
    polled = False

    while True:
        pipeline = pick(fetch(endpoint, args.retries if polled else 0, args.interval), since)
        polled = True
        if pipeline:
            state = (pipeline["id"], pipeline["status"])
            if state != last:
                print(f"Pipeline #{pipeline['id']}: {pipeline['status']}", flush=True)
                last = state
            if pipeline["status"] not in RUNNING:
                sys.exit(report(pipeline, args.retries, args.interval))
        elif last is None:
            print(f"Waiting for a pipeline on MR !{iid}"
                  + (f" created after {args.since}" if since else ""), flush=True)
            last = ()
        if time.monotonic() >= deadline:
            where = f"pipeline #{pipeline['id']} still {pipeline['status']}" if pipeline else "no pipeline yet"
            print(f"Timed out after {args.timeout}s: {where}.", file=sys.stderr)
            sys.exit(3)
        time.sleep(args.interval)


if __name__ == "__main__":
    main()
