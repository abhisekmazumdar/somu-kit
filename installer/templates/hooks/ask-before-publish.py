#!/usr/bin/env python3
"""Ask the human before a command publishes something in their name on GitLab.

settings.json's ask rules already cover the usual spellings (`glab issue note`,
`glab api --method ...`), but a rule pattern matches text, so `--method=POST`,
a field flag that implies POST, `curl` with the token, or a `bash -c` wrapper
can slip past. This hook reads the whole command and answers "ask" when any
part of it would publish on git.drupalcode.org:

- `glab issue|mr note|comment`, `glab mr approve|merge|close|reopen`,
  `glab issue close|reopen`
- `glab api` with a write method (`-X`/`--method` other than GET, or a field
  flag `-f`/`-F`/`--field`/`--raw-field`/`--input`, which makes it a POST) on
  an endpoint that publishes: notes, discussions, draft_notes/bulk_publish,
  approve, merge, or an issue or MR itself (state, labels, description)
- `curl` with a write method or data to git.drupalcode.org's API

Writing pending MR drafts (`mr_drafts.py`, `.../draft_notes` without
bulk_publish) publishes nothing, so it gets no answer here.

"ask" shows the human a prompt even in auto mode, and an allow rule can't skip
it. Anything else gets no answer and the normal permission rules decide. Best
effort: reads the command text only, never runs it.
"""

import json
import os
import re
import shlex
import sys

PUBLISHING_ENDPOINT = re.compile(
    r'(/notes(/\d+)?|/discussions(/[^/\s]+)?(/notes(/\d+)?)?|/draft_notes/bulk_publish'
    r'|/approve|/unapprove|/merge|/(issues|merge_requests)/\d+)/?(\?|$)'
)
GLAB_PUBLISH_VERBS = {
    'issue': {'note', 'comment', 'close', 'reopen', 'update'},
    'mr': {'note', 'comment', 'approve', 'merge', 'close', 'reopen'},
}
FIELD_FLAGS = ('-f', '-F', '--field', '--raw-field', '--input')
REASON = (
    'This publishes on git.drupalcode.org in your name ({what}). Allow only if '
    'you asked for this post and have read its final text.'
)


def tokenize(command):
    lexer = shlex.shlex(command, posix=True, punctuation_chars=';&|()<>\n')
    lexer.whitespace_split = True
    try:
        return list(lexer)
    except ValueError:
        return command.split()


def segments(tokens):
    current = []
    for token in tokens:
        if token and all(c in ';&|()<>\n' for c in token):
            if current:
                yield current
            current = []
        else:
            current.append(token)
    if current:
        yield current


def write_method(args):
    """The HTTP method a glab api or curl call uses, or None for a GET."""
    method = None
    for i, arg in enumerate(args):
        if arg in ('-X', '--method', '--request') and i + 1 < len(args):
            method = args[i + 1]
        elif arg.startswith(('--method=', '--request=')):
            method = arg.split('=', 1)[1]
        elif arg.startswith('-X') and len(arg) > 2:
            method = arg[2:]
    if method and method.upper() != 'GET':
        return method.upper()
    if any(a in FIELD_FLAGS or a.startswith(tuple(f + '=' for f in FIELD_FLAGS if f.startswith('--')))
           for a in args):
        return 'POST'
    return None


API_VALUE_FLAGS = {'-X', '--method', '-f', '-F', '--field', '--raw-field', '--input',
                   '-H', '--header', '--hostname', '-R', '--repo', '--jq', '-q', '--template', '-t'}


def api_endpoint(args):
    """The endpoint of a `glab api` call: its first argument that isn't a flag or a flag's value."""
    skip = False
    for arg in args:
        if skip:
            skip = False
            continue
        if arg in API_VALUE_FLAGS:
            skip = True
            continue
        if arg.startswith('-'):
            continue
        return arg.split('?')[0]
    return None


def check_glab(args):
    # Skip global options like -R/--repo and --hostname with their values.
    words = []
    skip = False
    for arg in args:
        if skip:
            skip = False
            continue
        if arg in ('-R', '--repo', '--hostname', '-h'):
            skip = True
            continue
        if not arg.startswith('-'):
            words.append(arg)
    if not words:
        return None
    if words[0] in GLAB_PUBLISH_VERBS and len(words) > 1 and words[1] in GLAB_PUBLISH_VERBS[words[0]]:
        if words[1] == 'note' and len(words) > 2 and words[2] == 'list':
            return None
        return f'glab {words[0]} {words[1]}'
    if words[0] == 'api':
        endpoint = api_endpoint(args[args.index('api') + 1:])
        if endpoint is None:
            return None
        if 'draft_notes' in endpoint and 'bulk_publish' not in endpoint:
            return None
        method = write_method(args)
        if method and PUBLISHING_ENDPOINT.search(endpoint):
            return f'glab api {method} {endpoint}'
    return None


def check_curl(args):
    if not any('git.drupalcode.org/api' in a for a in args):
        return None
    method = write_method(args)
    if method is None and any(a in ('-d', '--data', '--data-raw', '--data-binary', '--json') or
                              a.startswith(('--data', '--json')) for a in args):
        method = 'POST'
    if method:
        return f'curl {method} to the GitLab API'
    return None


def check(command, depth=0):
    if depth > 4:
        return None
    for segment in segments(tokenize(command)):
        words = [t for t in segment if not re.match(r'^[A-Za-z_][A-Za-z0-9_]*=', t)]
        if words and words[0] == 'env':
            words = [t for t in words[1:] if not re.match(r'^[A-Za-z_][A-Za-z0-9_]*=', t)]
        if not words:
            continue
        binary = os.path.basename(words[0])
        if binary in ('bash', 'sh', 'zsh', 'dash'):
            for i, word in enumerate(words[1:-1], start=1):
                if word.startswith('-') and not word.startswith('--') and 'c' in word[1:]:
                    found = check(words[i + 1], depth + 1)
                    if found:
                        return found
                    break
            continue
        if binary == 'glab':
            found = check_glab(words[1:])
        elif binary == 'curl':
            found = check_curl(words[1:])
        else:
            found = None
        if found:
            return found
    return None


def main():
    try:
        event = json.load(sys.stdin)
        command = event.get('tool_input', {}).get('command')
    except (ValueError, AttributeError):
        return 0
    if not isinstance(command, str):
        return 0
    what = check(command)
    if what:
        print(json.dumps({'hookSpecificOutput': {
            'hookEventName': 'PreToolUse',
            'permissionDecision': 'ask',
            'permissionDecisionReason': REASON.format(what=what),
        }}))
    return 0


if __name__ == '__main__':
    sys.exit(main())
