#!/usr/bin/env python3
"""Approve read-only fetch-and-parse pipelines without a permission prompt.

Claude Code asks before any `python3 -c`, because Python can do anything, and
a pipeline like `glab api ... | python3 -c "import json,sys; ..."` asks every
time even though it only reads. This hook checks the whole command and
answers "allow" only when every part of it is a known read:

- `cd <dir>`
- GitLab reads: `glab api` without a write flag, `glab mr|issue|ci` reads
- `drupalorg` read commands, read-only `git` verbs, `curl` GETs to drupal.org
- `python3 -c <code>` whose code passes an AST allowlist: stdlib parsing
  modules only, no open/exec/eval/getattr, no dunder access, sys limited to
  its streams and argv. Approved Python runs with `-I`, so a planted json.py
  in the current directory is never imported.
- text filters: jq, head, tail, wc, cut, tr, sort, grep, column, cat, echo

Anything else (redirection to a file, command substitution, a background
`&`, a subshell, an unknown command) gets no answer, and the normal
permission rules decide. An allow here never overrides an ask or deny rule:
Claude Code still checks those, and block-dangerous-git.sh still blocks.
"""

import ast
import json
import re
import shlex
import sys

QUIET_REDIRECTS = re.compile(r'\s(?:[12]?>|&>)\s*/dev/null|\s2>&1')
DANGEROUS_TEXT = ('`', '$(', '<(', '>(', '<<')
SEPARATORS = {';', '&&', '||', '|', '\n'}
ALLOWED_ENV = {'GITLAB_HOST=git.drupalcode.org'}

FILTERS = {'jq', 'head', 'tail', 'wc', 'cut', 'tr', 'sort', 'grep', 'egrep', 'column', 'cat', 'echo'}

GLAB_WRITE_FLAGS = ('-X', '--method', '-f', '-F', '--field', '--raw-field', '--input', '-H', '--header')
GLAB_READS = {('mr', 'view'), ('mr', 'list'), ('mr', 'diff'), ('issue', 'view'), ('issue', 'list'),
              ('ci', 'status'), ('ci', 'list'), ('ci', 'get'), ('pipeline', 'list')}

DRUPALORG_READS = {'issue:show', 'issue:search', 'issue:get-fork', 'maintainer:issues',
                   'maintainer:release-notes', 'mr:diff', 'mr:files', 'mr:list', 'mr:logs',
                   'mr:status', 'project:issues', 'project:release-notes', 'project:releases',
                   'list', 'help'}

GIT_READS = {'log', 'show', 'diff', 'status', 'rev-parse', 'merge-base', 'ls-files', 'ls-remote'}
GIT_BAD_FLAGS = ('-c', '--output', '--upload-pack', '-u', '--exec', '--ext-diff')

CURL_HOSTS = ('https://www.drupal.org/', 'https://git.drupalcode.org/')
CURL_FLAGS = {'-s', '-S', '-L', '-f', '-sS', '-sL', '-fsSL', '-sSL', '-fsS', '--silent',
              '--show-error', '--location', '--fail', '--compressed'}
CURL_VALUE_FLAGS = {'-A', '--user-agent', '-H', '--header', '-m', '--max-time'}

PY_MODULES = {'json', 'sys', 're', 'collections', 'itertools', 'functools', 'textwrap', 'datetime',
              'math', 'html', 'base64', 'difflib', 'pprint', 'string', 'statistics'}
PY_BANNED_NAMES = {'open', 'exec', 'eval', 'compile', '__import__', 'getattr', 'setattr', 'delattr',
                   'globals', 'locals', 'vars', 'breakpoint', 'input', 'help', 'memoryview'}
SYS_ATTRS = {'stdin', 'stdout', 'stderr', 'argv', 'exit', 'maxsize'}


def safe_python(code):
    try:
        tree = ast.parse(code)
    except (SyntaxError, ValueError):
        return False
    sys_names = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name not in PY_MODULES:
                    return False
                if alias.name == 'sys':
                    sys_names.add(alias.asname or 'sys')
        elif isinstance(node, ast.ImportFrom):
            if node.level or node.module not in PY_MODULES or node.module == 'sys':
                return False
        elif isinstance(node, ast.Name):
            if node.id in PY_BANNED_NAMES or node.id.startswith('__'):
                return False
        elif isinstance(node, ast.Attribute):
            if node.attr.startswith('_'):
                return False
    # sys is limited to its streams and argv: no sys.modules, sys.path, ...
    for node in ast.walk(tree):
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) \
                and node.value.id in sys_names and node.attr not in SYS_ATTRS:
            return False
    return True


def flag_name(token):
    return token.split('=', 1)[0]


def safe_segment(words):
    while words and '=' in words[0] and not words[0].startswith('-'):
        if words[0] not in ALLOWED_ENV:
            return False
        words = words[1:]
    if not words:
        return False
    cmd, args = words[0], words[1:]
    if cmd == 'cd':
        return len(args) <= 1
    if cmd in FILTERS:
        return not (cmd == 'sort' and any(flag_name(a) in ('-o', '--output') or a.startswith('-o') for a in args))
    if cmd in ('python3', 'python'):
        rest = [a for a in args if a != '-I']
        return len(rest) == 2 and rest[0] == '-c' and safe_python(rest[1])
    if cmd == 'glab':
        positional, i = [], 0
        while i < len(args):
            if args[i] in ('-R', '--repo', '--hostname'):
                i += 2
                continue
            if not args[i].startswith('-'):
                positional.append(args[i])
            i += 1
        if positional[:1] == ['api']:
            return not any(a.startswith(GLAB_WRITE_FLAGS) for a in args)
        return tuple(positional[:2]) in GLAB_READS
    if cmd == 'drupalorg':
        return bool(args) and args[0] in DRUPALORG_READS
    if cmd == 'git':
        i = 0
        while i < len(args) and args[i].startswith('-'):
            if args[i] != '-C':
                return False
            i += 2
        if i >= len(args) or args[i] not in GIT_READS:
            return False
        return not any(flag_name(a) in GIT_BAD_FLAGS for a in args[i + 1:])
    if cmd == 'curl':
        urls, i = 0, 0
        while i < len(args):
            a = args[i]
            if a in CURL_VALUE_FLAGS:
                i += 2
                continue
            if a.startswith('-'):
                if a not in CURL_FLAGS:
                    return False
            elif a.startswith(CURL_HOSTS):
                urls += 1
            else:
                return False
            i += 1
        return urls > 0
    return False


def approve(command):
    if any(text in command for text in DANGEROUS_TEXT):
        return False
    stripped = QUIET_REDIRECTS.sub(' ', command)
    try:
        lexer = shlex.shlex(stripped, posix=True, punctuation_chars=';&|()<>\n')
        lexer.whitespace_split = True
        tokens = list(lexer)
    except ValueError:
        return False
    segment, segments = [], []
    for token in tokens:
        if token in SEPARATORS:
            segments.append(segment)
            segment = []
        elif token and all(c in ';&|()<>\n' for c in token):
            return False  # '&', '>', '(' and friends: not a plain read
        else:
            segment.append(token)
    segments.append(segment)
    segments = [s for s in segments if s]
    return bool(segments) and all(safe_segment(s) for s in segments)


def main():
    try:
        event = json.load(sys.stdin)
        tool_input = event.get('tool_input') or {}
        command = tool_input.get('command')
        if event.get('tool_name', 'Bash') != 'Bash' or not isinstance(command, str):
            return 0
        if not approve(command):
            return 0
    except (ValueError, TypeError, AttributeError):
        return 0
    isolated = re.sub(r'(^|[\s;&|])(python3?) -c(?=\s)', r'\1\2 -I -c', command)
    print(json.dumps({'hookSpecificOutput': {
        'hookEventName': 'PreToolUse',
        'permissionDecision': 'allow',
        'permissionDecisionReason': 'Read-only fetch-and-parse pipeline (approve-read-pipes.py).',
        'updatedInput': {**tool_input, 'command': isolated},
    }}))
    return 0


if __name__ == '__main__':
    sys.exit(main())
