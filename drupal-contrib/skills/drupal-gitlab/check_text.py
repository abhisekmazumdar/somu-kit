#!/usr/bin/env python3
"""
Check text bound for drupal.org or git.drupalcode.org before it leaves the
machine. Deterministic, stdlib only, no network.

Usage:
    python3 check_text.py --commits <range> [--repo <dir>]   # commit messages
    python3 check_text.py <file> [<file> ...]               # drafts, MR bodies

Commit messages fail on an AI credit trailer (Co-authored-by, Assisted-by,
Signed-off-by, Generated-by and similar naming an AI tool, or a "Generated
with" footer). Core's AGENTS.md bans them and the AI disclosure is the only
attribution this toolkit uses. Human trailers pass.

Both modes fail on typography that drupal.org mangles (em and en dashes,
curly quotes, ellipsis, non-breaking space): it shows up as `â€”` in the
issue queue. Accented letters in names are fine.

Exit 0 clean, 1 problems found (one line each), 2 usage or git error.
"""

import argparse
import re
import subprocess
import sys

TYPOGRAPHY = {
    "—": "em dash",
    "–": "en dash",
    "“": "curly double quote",
    "”": "curly double quote",
    "‘": "curly single quote",
    "’": "curly single quote",
    "…": "ellipsis",
    " ": "non-breaking space",
}

AI_NAMES = (
    r"claude|anthropic|codex|openai|chatgpt|gpt-?\d|copilot|gemini|cursor"
    r"|windsurf|aider|devin|llm|\bai\b"
)
TRAILER = re.compile(
    r"^\s*(co-authored-by|co-developed-by|assisted-by|signed-off-by|generated-by"
    r"|helped-by|ai-assisted|ai-generated)\s*:(.*)$",
    re.IGNORECASE,
)
AI_IN_VALUE = re.compile(AI_NAMES, re.IGNORECASE)
FOOTER = re.compile(r"(generated (with|by)|created (with|by)).{0,40}(" + AI_NAMES + ")", re.IGNORECASE)


def typography_problems(text, where):
    problems = []
    for number, line in enumerate(text.splitlines(), 1):
        for char, name in TYPOGRAPHY.items():
            if char in line:
                problems.append(f"{where}:{number}: {name} ({line.strip()[:60]}); use plain ASCII")
    return problems


def trailer_problems(message, where):
    problems = []
    for line in message.splitlines():
        match = TRAILER.match(line)
        if match and AI_IN_VALUE.search(match.group(2)):
            problems.append(f"{where}: AI credit trailer: {line.strip()}")
        elif "\U0001f916" in line or FOOTER.search(line):
            problems.append(f"{where}: AI credit footer: {line.strip()}")
    return problems


def check_commits(rev_range, repo):
    cmd = ["git", "-C", repo, "log", "--format=%H%x00%B%x01", rev_range]
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        print(f"ERROR: git log {rev_range}: {result.stderr.strip()}", file=sys.stderr)
        sys.exit(2)
    problems = []
    for record in result.stdout.split("\x01"):
        if "\x00" not in record:
            continue
        sha, message = record.strip("\n").split("\x00", 1)
        where = f"commit {sha[:10]}"
        problems += trailer_problems(message, where)
        problems += typography_problems(message, where)
    return problems


def check_files(paths):
    problems = []
    for path in paths:
        try:
            with open(path, encoding="utf-8") as handle:
                problems += typography_problems(handle.read(), path)
        except OSError as error:
            print(f"ERROR: {path}: {error}", file=sys.stderr)
            sys.exit(2)
    return problems


def main():
    parser = argparse.ArgumentParser(description="Check commit messages and drafts for drupal.org.")
    parser.add_argument("--commits", metavar="RANGE", help="git revision range, e.g. origin/2.x..HEAD")
    parser.add_argument("--repo", default=".", help="git checkout (default: current directory)")
    parser.add_argument("files", nargs="*")
    args = parser.parse_args()
    if not args.commits and not args.files:
        parser.error("give --commits <range> or one or more files")

    problems = []
    if args.commits:
        problems += check_commits(args.commits, args.repo)
    problems += check_files(args.files)

    for problem in problems:
        print(problem)
    if problems:
        sys.exit(1)
    print("OK")


if __name__ == "__main__":
    main()
