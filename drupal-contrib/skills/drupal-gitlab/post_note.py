#!/usr/bin/env python3
"""
Post one live comment on git.drupalcode.org in the human's name, then print
its link so they can review it there. It's allow-listed: it posts without a
permission prompt, so the checks below are the guard.

Usage:
    python3 post_note.py new   <work-item-or-MR-URL> <body|->
    python3 post_note.py reply <comment-URL>         <body|-> [--mention <user>]...
    python3 post_note.py edit  <comment-URL>         <body|-> [--mention <user>]...

A body of `-` reads stdin; a path to a file reads that file (the saved draft).

- `new` starts a new top-level comment on a work item or an MR.
- `reply` answers inside the thread of the comment the URL points at
  (`.../-/work_items/<iid>#note_<id>`, `.../-/merge_requests/<iid>#note_<id>`,
  the link GitLab puts in a mention notification). It finds that comment's
  discussion and posts there, so the answer never lands as a new top-level
  comment. A comment with no thread yet becomes one.
- `edit` replaces the text of a comment that's already posted.

Then it reads the comment back, checks the text matches what was sent, and
prints the comment's link.

Refuses: a project outside `project/` (so never `security/` or `issue/`),
Drupal core (core's AGENTS.md leaves comment prose to the human), a body
without the AI disclosure, typography drupal.org mangles, and `@`-mentions
other than the ones passed with `--mention` (whom to pull in is the human's
call). Code in backticks is not checked for mentions.

Auth: uses `glab`, logged in to git.drupalcode.org.
"""

import argparse
import os
import re
import sys
import urllib.parse

sys.dont_write_bytecode = True  # no __pycache__ inside an installed skill
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mr_drafts import DISCLOSURE, HOST, api, body_problems, die  # noqa: E402

URL = re.compile(
    r"^https://git\.drupalcode\.org/(?P<project>[^/#?]+/[^/#?]+)/-/"
    r"(?P<kind>work_items|issues|merge_requests)/(?P<iid>\d+)/?"
    r"(?:\?[^#]*)?(?:#note_(?P<note>\d+))?$"
)
PROJECT = re.compile(r"^project/[a-z0-9_]+$")


def target(url, need_note):
    match = URL.match(url.strip())
    if not match:
        die(f"Not a git.drupalcode.org work item or MR URL: {url}")
    project = match["project"]
    if project == "project/drupal":
        die("Drupal core: core's AGENTS.md leaves comment prose to the human.")
    if not PROJECT.match(project):
        die(f"Only project/<name> on {HOST}, got {project} (never security/ or issue/ forks).")
    if need_note and not match["note"]:
        die("Pass the comment's own link, ending in #note_<id> (copy it from the comment's menu "
            "or the mention notification).")
    if not need_note and match["note"]:
        die("`new` starts a top-level comment: pass the work item or MR URL without #note_, "
            "or use `reply` to answer that comment in its thread.")
    kind = "merge_requests" if match["kind"] == "merge_requests" else "issues"
    page = "merge_requests" if kind == "merge_requests" else "work_items"
    return {
        "api": f"/projects/{urllib.parse.quote(project, safe='')}/{kind}/{match['iid']}",
        "web": f"https://{HOST}/{project}/-/{page}/{match['iid']}",
        "note": int(match["note"]) if match["note"] else None,
    }


def read_body(value, mentions):
    if value == "-":
        body = sys.stdin.read()
    elif os.path.isfile(value):
        with open(value, encoding="utf-8") as handle:
            body = handle.read()
    else:
        body = value
    if not body.strip():
        die("Empty body.")
    allowed = {f"@{name.lstrip('@')}".lower() for name in mentions}
    problems = [p for p in body_problems(body)
                if not any(p.lower().startswith(f"body: {m}:") for m in allowed)]
    if DISCLOSURE not in body:
        problems.append("body: no AI disclosure: append the GitLab block from drupalorg-writing.")
    if problems:
        die("Fix the body first:\n" + "\n".join(problems))
    return body


def discussion_of(base, note_id):
    for discussion in api(f"{base}/discussions?per_page=100", paginate=True) or []:
        if any(note.get("id") == note_id for note in discussion.get("notes") or []):
            return discussion["id"]
    die(f"No comment #note_{note_id} here: check the link.")


def main():
    parser = argparse.ArgumentParser(description="Post one comment on git.drupalcode.org.")
    parser.add_argument("command", choices=["new", "reply", "edit"])
    parser.add_argument("url")
    parser.add_argument("body", help="the text, a file path, or - for stdin")
    parser.add_argument("--mention", action="append", default=[],
                        help="a username the human asked to @-mention (repeatable)")
    args = parser.parse_args()

    where = target(args.url, need_note=args.command != "new")
    body = read_body(args.body, args.mention)
    base = where["api"]

    if args.command == "new":
        note = api(f"{base}/notes", method="POST", payload={"body": body}) or {}
    elif args.command == "reply":
        discussion = discussion_of(base, where["note"])
        note = api(f"{base}/discussions/{discussion}/notes", method="POST", payload={"body": body}) or {}
        if note.get("id") is None:
            die("GitLab returned no comment: check the thread on GitLab before retrying.")
    else:
        note = api(f"{base}/notes/{where['note']}", method="PUT", payload={"body": body}) or {}

    note_id = note.get("id") or where["note"]
    if note_id is None:
        die("GitLab returned no comment: check the page on GitLab before retrying.")
    posted = api(f"{base}/notes/{note_id}") or {}
    link = f"{where['web']}#note_{note_id}"
    if (posted.get("body") or "").strip() != body.strip():
        die(f"Posted, but the text on GitLab differs from the draft: {link}")
    action = {"new": "Posted", "reply": "Replied in the thread", "edit": "Edited"}[args.command]
    print(f"{action}: {link}")


if __name__ == "__main__":
    main()
