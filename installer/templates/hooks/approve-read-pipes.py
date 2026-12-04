#!/usr/bin/env python3
"""Approve read-only fetch-and-parse pipelines without a permission prompt.

Claude Code asks before any `python3 -c`, because Python can do anything, and
a pipeline like `glab api ... | python3 -c "import json,sys; ..."` asks every
time even though it only reads. This hook checks the whole command and
answers "allow" only when every part of it is a known read:

- `cd <dir>` inside the workspace
- GitLab reads on git.drupalcode.org: `glab api` without a write flag,
  `glab mr|issue|ci` reads; `--hostname` and `-R` may not name another host
- `drupalorg` read commands, local read-only `git` verbs, `curl` GETs to
  drupal.org
- `python3 -c <code>` whose code passes an AST allowlist: stdlib parsing
  modules only, no open/exec/eval/getattr, no dunder access, sys limited to
  its streams and argv. Approved Python runs with `-I`, so a planted json.py
  in the current directory is never imported.
- text filters: jq, head, tail, wc, cut, tr, sort, grep, column, cat, echo.
  A file they name must resolve (symlinks followed) inside the workspace and
  not look like a secret; no globs, variables or `~`, no recursive grep, and
  no jq program that reads the environment.

Anything else (redirection to a file, command substitution, a background
`&`, a subshell, an unknown command) gets no answer, and the normal
permission rules decide. An allow here never overrides an ask or deny rule:
Claude Code still checks those, and block-dangerous-git.sh still blocks.
"""

import ast
import fnmatch
import json
import os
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

# Local verbs only: ls-remote would reach any URL it is given.
GIT_READS = {'log', 'show', 'diff', 'status', 'rev-parse', 'merge-base', 'ls-files'}
GIT_BAD_FLAGS = ('-c', '--output', '--upload-pack', '-u', '--exec', '--ext-diff', '--no-index')

GITLAB_HOST = 'git.drupalcode.org'
GLAB_REPO = re.compile(r'^(?:git\.drupalcode\.org/)?[A-Za-z0-9_-][\w-]*(?:/[\w.-]+)+$')

# Same lists as check-command.py (tests/hooks.test.js keeps them in step).
SECRET_GLOBS = ('*.pem', '*.key', '*.pfx', '*.p12', 'id_rsa*', 'id_ed25519*', '.netrc', '.npmrc')
SECRET_DIR_NAMES = ('secrets', '.ssh', '.aws')
ENV_SAFE_SUFFIXES = ('.example', '.sample', '.dist', '.template', '.defaults', '.test')
# Shell expansion would change the path after this hook has checked it.
EXPANDING = set('$~*?[{')
JQ_ENV = re.compile(r'\$ENV\b|(?<![\w$.])env\b')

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


def is_secret_path(path):
    parts = re.split(r'[\\/]', path)
    base = parts[-1]
    if base == '.env' or (base.startswith('.env.') and not base.endswith(ENV_SAFE_SUFFIXES)):
        return True
    if any(fnmatch.fnmatch(base, pattern) for pattern in SECRET_GLOBS):
        return True
    return any(part in SECRET_DIR_NAMES for part in parts[:-1])


def resolve(token, cwd, root):
    """The real path of token, or None when it leaves root or may expand."""
    if not token or EXPANDING & set(token):
        return None
    path = os.path.realpath(os.path.join(cwd, token))
    if path != root and not path.startswith(root.rstrip(os.sep) + os.sep):
        return None
    return path


def safe_file(token, cwd, root):
    path = resolve(token, cwd, root)
    return path is not None and not is_secret_path(token) and not is_secret_path(path)


def safe_filter(cmd, args, cwd, root):
    if cmd in ('echo', 'tr'):
        return True  # no file arguments
    if cmd == 'sort' and any(flag_name(a) in ('-o', '--output') or a.startswith('-o') for a in args):
        return False
    flags = [a for a in args if a.startswith('-') and a != '-']
    files = [a for a in args if not a.startswith('-') or a == '-']
    if cmd in ('grep', 'egrep'):
        short = ''.join(f[1:] for f in flags if not f.startswith('--'))
        if 'r' in short or 'R' in short or any(flag_name(f) in ('--recursive', '--dereference-recursive', '--directories', '-d') for f in flags):
            return False
        if files and not any(flag_name(f) in ('-e', '-f', '--regexp', '--file') for f in flags):
            files = files[1:]  # the pattern
    if cmd == 'jq' and files:
        if JQ_ENV.search(files[0]):
            return False
        files = files[1:]  # the program
    # --file=PATH, --files0-from=PATH, --rawfile=... name a file too.
    files += [f.split('=', 1)[1] for f in flags if '=' in f and 'file' in flag_name(f)]
    return all(f == '-' or safe_file(f, cwd, root) for f in files)


def option_value(args, i, names):
    """(value, next index) for -R x, -R=x, -Rx, --repo x, --repo=x; else None."""
    a = args[i]
    for name in names:
        if a == name:
            return (args[i + 1] if i + 1 < len(args) else ''), i + 2
        if a.startswith(name + '='):
            return a[len(name) + 1:], i + 1
        if len(name) == 2 and a.startswith(name):
            return a[2:], i + 1
    return None


def safe_segment(words, state):
    cwd, root = state['cwd'], state['root']
    while words and '=' in words[0] and not words[0].startswith('-'):
        if words[0] not in ALLOWED_ENV:
            return False
        words = words[1:]
    if not words:
        return False
    cmd, args = words[0], words[1:]
    if cmd == 'cd':
        target = resolve(args[0], cwd, root) if len(args) == 1 else None
        if target is None:
            return False
        state['cwd'] = target
        return True
    if cmd in FILTERS:
        return safe_filter(cmd, args, cwd, root)
    if cmd in ('python3', 'python'):
        rest = [a for a in args if a != '-I']
        return len(rest) == 2 and rest[0] == '-c' and safe_python(rest[1])
    if cmd == 'glab':
        positional, i = [], 0
        while i < len(args):
            host = option_value(args, i, ('--hostname',))
            repo = option_value(args, i, ('-R', '--repo'))
            if host:
                if host[0] != GITLAB_HOST:
                    return False
                i = host[1]
                continue
            if repo:
                if not GLAB_REPO.match(repo[0]):
                    return False
                i = repo[1]
                continue
            if not args[i].startswith('-'):
                if '://' in args[i]:
                    return False  # a full URL can name any host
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
            if args[i] != '-C' or i + 1 >= len(args) or resolve(args[i + 1], cwd, root) is None:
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


def approve(command, cwd=None):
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
    start = os.path.realpath(cwd or os.getcwd())
    # The workspace is the project dir; fall back to where the command runs.
    root = os.path.realpath(os.environ.get('CLAUDE_PROJECT_DIR') or start)
    if start != root and not start.startswith(root.rstrip(os.sep) + os.sep):
        root = start
    state = {'cwd': start, 'root': root}
    return bool(segments) and all(safe_segment(s, state) for s in segments)


def main():
    try:
        event = json.load(sys.stdin)
        tool_input = event.get('tool_input') or {}
        command = tool_input.get('command')
        if event.get('tool_name', 'Bash') != 'Bash' or not isinstance(command, str):
            return 0
        if not approve(command, event.get('cwd')):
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
