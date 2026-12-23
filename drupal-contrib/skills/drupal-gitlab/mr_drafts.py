#!/usr/bin/env python3
"""
Leave a review on a git.drupalcode.org MR as pending draft notes. Drafts are
visible only to the human until they read them on GitLab and click "Submit
review"; this script never publishes, so it can be allow-listed on its own.

Usage:
    python3 mr_drafts.py --project project/<name> note   <mr-iid> <body|->
    python3 mr_drafts.py --project project/<name> inline <mr-iid> <path> <line> <body|->
    python3 mr_drafts.py --project project/<name> reply  <mr-iid> <discussion-id> <body|->
    python3 mr_drafts.py --project project/<name> list   <mr-iid>
    python3 mr_drafts.py --project project/<name> delete <mr-iid> <draft-id>

A body of `-` reads stdin (use a quoted heredoc for Markdown).

`note` is the review's summary and must end with the AI disclosure: write it
first. `inline` and `reply` refuse until a pending draft holds it, so the
review the human submits always carries the disclosure once.

`inline` takes the line number in the new file and anchors it in the MR diff:
an added line gets `new_line`, an unchanged line inside a hunk gets both
`old_line` and `new_line` (GitLab drops the comment's position otherwise). A
line outside every hunk can't be anchored: the script refuses it and lists the
nearest lines that can. It sends the position as a JSON body, because
`glab api -f "position[new_line]=..."` doesn't nest on every glab version and
the comment lands with no line.

Refuses: a project outside `project/`, Drupal core (`project/drupal`: core's
AGENTS.md leaves comment prose to the human), typography drupal.org mangles,
and `@`-mentions (whom to pull in is the human's call; they add one when they
edit the draft). Code in backticks is not checked for mentions.

Auth: uses `glab`, logged in to git.drupalcode.org.
"""

import argparse
import json
import os
import re
import subprocess
import sys
import urllib.parse

sys.dont_write_bytecode = True  # no __pycache__ inside an installed skill
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from check_text import typography_problems  # noqa: E402

HOST = "git.drupalcode.org"
DISCLOSURE = "AI disclosure"
PROJECT = re.compile(r"^project/[a-z0-9_]+$")
HUNK = re.compile(r"^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@")
CODE = re.compile(r"```.*?```|`[^`\n]*`", re.DOTALL)
MENTION = re.compile(r"(?<![\w@./`-])@[A-Za-z0-9](?:[\w.-]*[\w-])?")  # a username never ends in "."


def die(msg):
    print(f"ERROR: {msg}", file=sys.stderr)
    sys.exit(1)


def api(endpoint, method="GET", payload=None, paginate=False):
    cmd = ["glab", "api", "--hostname", HOST, "--method", method, endpoint]
    if paginate:
        cmd.append("--paginate")
    stdin = None
    if payload is not None:
        cmd += ["--input", "-", "-H", "Content-Type: application/json"]
        stdin = json.dumps(payload)
    try:
        result = subprocess.run(cmd, input=stdin, capture_output=True, text=True)
    except FileNotFoundError:
        die("glab not found: install it and run `glab auth login -h git.drupalcode.org`.")
    if result.returncode != 0:
        die(f"glab api {method} {endpoint} failed: {(result.stderr or result.stdout).strip()[:300]}")
    return parse(result.stdout)


def parse(text):
    """One JSON value, or the pages `--paginate` prints back to back, joined."""
    text = text.strip()
    if not text:
        return None
    decoder = json.JSONDecoder(strict=False)  # GitLab output can hold raw control characters
    values, index = [], 0
    while index < len(text):
        value, index = decoder.raw_decode(text, index)
        values.append(value)
        while index < len(text) and text[index].isspace():
            index += 1
    if len(values) == 1:
        return values[0]
    return [item for page in values for item in page]


def body_problems(body):
    problems = typography_problems(body, "body")
    prose = CODE.sub("", body)
    for mention in sorted(set(MENTION.findall(prose))):
        problems.append(
            f"body: {mention}: no @-mentions (the human adds one if they want it); "
            "put code such as `@group` in backticks"
        )
    return problems


def read_body(value):
    body = sys.stdin.read() if value == "-" else value
    if not body.strip():
        die("Empty body.")
    problems = body_problems(body)
    if problems:
        die("Fix the body first:\n" + "\n".join(problems))
    return body


def anchor(diff, line):
    """(old_line, new_line) for new-file `line` in a unified diff, or None.
    Also returns the new-file lines that can be anchored."""
    found, anchorable = None, []
    old = new = 0
    for row in diff.splitlines():
        hunk = HUNK.match(row)
        if hunk:
            old, new = int(hunk.group(1)), int(hunk.group(2))
            continue
        if row.startswith("+"):
            anchorable.append(new)
            if new == line:
                found = (None, new)
            new += 1
        elif row.startswith(" ") or row == "":
            anchorable.append(new)
            if new == line:
                found = (old, new)
            old += 1
            new += 1
        elif row.startswith("-"):
            old += 1
    return found, anchorable


def has_disclosure(drafts):
    return any(DISCLOSURE in (draft.get("note") or "") for draft in drafts)


def main():
    parser = argparse.ArgumentParser(description="Pending draft notes on a git.drupalcode.org MR.")
    parser.add_argument("--project", required=True, help="project/<name>")
    sub = parser.add_subparsers(dest="command", required=True)
    note = sub.add_parser("note", help="the review summary; must hold the AI disclosure")
    note.add_argument("mr", type=int)
    note.add_argument("body")
    inline = sub.add_parser("inline", help="a draft on one line of the diff")
    inline.add_argument("mr", type=int)
    inline.add_argument("path")
    inline.add_argument("line", type=int)
    inline.add_argument("body")
    reply = sub.add_parser("reply", help="a draft reply in an existing thread")
    reply.add_argument("mr", type=int)
    reply.add_argument("discussion")
    reply.add_argument("body")
    listing = sub.add_parser("list", help="your pending drafts")
    listing.add_argument("mr", type=int)
    delete = sub.add_parser("delete", help="remove one of your pending drafts")
    delete.add_argument("mr", type=int)
    delete.add_argument("draft", type=int)
    args = parser.parse_args()

    project = args.project.rstrip("/")
    if project == "project/drupal":
        die("Drupal core: core's AGENTS.md leaves comment prose to the human. Write the fact sheet instead.")
    if not PROJECT.match(project):
        die(f"--project must be project/<name> on {HOST}, got {args.project}")
    base = f"/projects/{urllib.parse.quote(project, safe='')}/merge_requests/{args.mr}"
    drafts_url = f"{base}/draft_notes"
    review_url = f"https://{HOST}/{project}/-/merge_requests/{args.mr}"

    if args.command == "list":
        for draft in api(drafts_url, paginate=True) or []:
            position = draft.get("position") or {}
            where = f"{position.get('new_path')}:{position.get('new_line') or position.get('old_line')}" if position else "general"
            first = (draft.get("note") or "").strip().splitlines()[:1]
            print(f"{draft['id']}  {where}  {first[0][:70] if first else ''}")
        return
    if args.command == "delete":
        api(f"{drafts_url}/{args.draft}", method="DELETE")
        print(f"Deleted draft {args.draft}")
        return

    body = read_body(args.body)
    if args.command == "note":
        if DISCLOSURE not in body:
            die("The summary note has no AI disclosure: append the GitLab block from drupalorg-writing.")
        payload = {"note": body}
    else:
        if not has_disclosure(api(drafts_url, paginate=True) or []):
            die("Write the summary `note` with the AI disclosure first; inline drafts and replies go out with it.")
        if args.command == "reply":
            payload = {"note": body, "in_reply_to_discussion_id": args.discussion}
        else:
            versions = api(f"{base}/versions")
            if not versions:
                die(f"MR !{args.mr} has no diff versions yet.")
            refs = versions[0]
            files = api(f"{base}/diffs?per_page=100", paginate=True) or []
            match = next((f for f in files if f.get("new_path") == args.path), None)
            if match is None:
                die(f"{args.path} is not in MR !{args.mr}'s diff. Changed files: "
                    + ", ".join(f.get("new_path", "?") for f in files))
            if match.get("deleted_file"):
                die(f"{args.path} is deleted in this MR: anchor on the line that replaces it.")
            found, anchorable = anchor(match.get("diff") or "", args.line)
            if found is None:
                nearest = sorted(anchorable, key=lambda n: abs(n - args.line))[:6]
                die(f"{args.path}:{args.line} is outside every hunk, so GitLab can't anchor it. "
                    f"Nearest lines that can: {', '.join(map(str, sorted(nearest))) or 'none'}")
            old_line, new_line = found
            position = {
                "position_type": "text",
                "base_sha": refs["base_commit_sha"],
                "start_sha": refs["start_commit_sha"],
                "head_sha": refs["head_commit_sha"],
                "old_path": match.get("old_path") or args.path,
                "new_path": args.path,
                "new_line": new_line,
            }
            if old_line is not None:
                position["old_line"] = old_line
            payload = {"note": body, "position": position}

    draft = api(drafts_url, method="POST", payload=payload) or {}
    where = f" {args.path}:{args.line}" if args.command == "inline" else ""
    print(f"OK draft_id={draft.get('id')}{where}")
    print(f"Pending until you submit: {review_url}")


if __name__ == "__main__":
    main()
