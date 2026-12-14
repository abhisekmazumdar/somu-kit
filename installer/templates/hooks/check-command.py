#!/usr/bin/env python3
"""Best-effort shell guard shared by Claude Code and Codex (not a sandbox).

Inspect commands without executing them. Recognizes Git global options,
compound shell commands, and explicit shell -c wrappers. Does not resolve
aliases, variable expansion, interactive stdin, or arbitrary script contents.

One check reads Git state (config and refs only, never a command that runs
repo code): a push to a Drupal issue fork needs a passing preflight.py stamp
for the pushed commit. A push it can't resolve (no repo, unknown remote, a
`cd` earlier in the command) is let through: it's a workflow gate, not a
security boundary.
"""

import fnmatch
import json
import os
import re
import shlex
import subprocess
import sys

# Binaries that dump file contents (to the transcript, another file, or a
# remote host). Checked against SECRET_GLOBS/SECRET_DIR_NAMES below. git is
# deliberately not included here — its own verb-based rules live separately,
# and "git show HEAD:.env"-style content access is out of scope for this
# best-effort guard.
READ_BINARIES = {
    'cat', 'less', 'more', 'tac', 'head', 'tail', 'grep', 'egrep', 'fgrep',
    'awk', 'sed', 'strings', 'xxd', 'hexdump', 'od', 'base64',
    'cp', 'scp', 'rsync', 'curl', 'vim', 'vi', 'nano', 'code', 'open', 'pbcopy',
}
# Binaries whose whole purpose is writing their input/args to a file. `cp`,
# `rsync`, etc. above already catch a secret *destination* argument (any
# token in the segment is checked, not just the source), so they aren't
# repeated here. This covers writers that take no filename argument at all —
# the destination only shows up via redirection, which the generic '>'/'>>'
# check below also catches, but `tee`/`dd` name their target directly.
WRITE_BINARIES = {'tee', 'dd', 'install'}
SECRET_GLOBS = ('*.pem', '*.key', '*.pfx', '*.p12', 'id_rsa*', 'id_ed25519*', '.netrc', '.npmrc')
SECRET_DIR_NAMES = ('secrets', '.ssh', '.aws')
# .env.example/.sample/.dist/.template/.defaults are common, non-secret
# checked-in documentation of required vars — don't flag those.
ENV_SAFE_SUFFIXES = ('.example', '.sample', '.dist', '.template', '.defaults', '.test')
# Issue forks on git.drupalcode.org (git.drupal.org is the SSH alias).
ISSUE_FORK = re.compile(r'git\.drupal(code)?\.org[:/]+issue/')
PREFLIGHT_STAMP = 'somu-preflight'
PUSH_VALUE_OPTIONS = {'-o', '--push-option', '--repo', '--receive-pack', '--exec'}
CWD = None


def is_secret_path(token):
    if token.startswith('-'):
        return False
    parts = re.split(r'[\\/]', token)
    base = parts[-1]
    if base == '.env' or (base.startswith('.env.') and not base.endswith(ENV_SAFE_SUFFIXES)):
        return True
    if any(fnmatch.fnmatch(base, pattern) for pattern in SECRET_GLOBS):
        return True
    return any(part in SECRET_DIR_NAMES for part in parts[:-1])


def segment_end(tokens, start):
    """Index of the next shell-punctuation token (;, &&, |, ...), or the end.

    shlex splits a redirection like 2>&1 into '2', '>&', '1': the file
    descriptor before a redirection operator belongs to the redirection, not
    to the command's arguments.
    """
    end = next((j for j in range(start, len(tokens))
                if tokens[j] and all(c in ';&|()<>\n' for c in tokens[j])), len(tokens))
    if start < end < len(tokens) and tokens[end][0] in '<>' and tokens[end - 1].isdigit():
        end -= 1
    return end


def arguments(tokens, start, value_options):
    """Skip global options before a subcommand."""
    i = start
    while i < len(tokens) and tokens[i].startswith('-'):
        option = tokens[i]
        i += 1
        if option in value_options:
            i += 1
    return i


def git_out(repo, *args):
    """stdout of a read-only git call, or None if it fails."""
    try:
        result = subprocess.run(['git', '-C', repo, '-c', 'core.fsmonitor=false', *args],
                                capture_output=True, text=True, timeout=5,
                                env={**os.environ, 'GIT_TERMINAL_PROMPT': '0'})
    except (OSError, subprocess.SubprocessError):
        return None
    return result.stdout.strip() if result.returncode == 0 else None


def unpreflighted_push(tokens, start, sub, end):
    """Reason to block a push to a Drupal issue fork that preflight.py didn't pass."""
    repo = CWD or os.getcwd()
    i = start
    while i < sub:
        if tokens[i] == '-C' and i + 1 < sub:
            repo = os.path.join(repo, os.path.expanduser(tokens[i + 1]))
            i += 1
        i += 1
    args, positional, i = tokens[sub + 1:end], [], 0
    while i < len(args):
        if args[i] in PUSH_VALUE_OPTIONS:
            i += 1
        elif not args[i].startswith('-'):
            positional.append(args[i])
        i += 1
    if {'-d', '--delete'} & set(args) or not os.path.isdir(repo):
        return None
    remote = positional[0] if positional else (git_out(repo, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{push}') or '').split('/')[0]
    if not remote:
        return None
    url = remote if ('/' in remote or ':' in remote) else (
        git_out(repo, 'config', '--get', f'remote.{remote}.pushurl') or git_out(repo, 'config', '--get', f'remote.{remote}.url') or '')
    if not ISSUE_FORK.search(url):
        return None
    sources = [spec.lstrip('+').split(':')[0] for spec in positional[1:]] or ['HEAD']
    stamp_path = git_out(repo, 'rev-parse', '--git-path', PREFLIGHT_STAMP)
    try:
        with open(os.path.join(repo, stamp_path), encoding='utf-8') as f:
            stamp = f.read().strip()
    except (OSError, TypeError):
        stamp = ''
    for source in sources:
        if source and git_out(repo, 'rev-parse', '--verify', '--quiet', source + '^{commit}') != stamp:
            return ('This push to an issue fork has no passing preflight for the pushed commit. Run '
                    'drupal-gitlab\'s preflight.py --repo <module-dir> --base origin/<target-branch>, '
                    'fix what it reports, and push again (amending or rebasing needs a new run).')
    return None


def blocked(command, depth=0):
    if depth > 8:
        return 'Shell wrapper nesting exceeds the command guard limit.'
    lexer = shlex.shlex(command, posix=True, punctuation_chars=';&|()<>\n')
    lexer.whitespace_split = True
    tokens = list(lexer)
    for index, token in enumerate(tokens):
        binary = os.path.basename(token)
        if binary in ('bash', 'sh', 'zsh', 'dash'):
            for j in range(index + 1, len(tokens) - 1):
                token = tokens[j]
                if token.startswith('--'):
                    # A long option (e.g. --norc) never carries the -c wrapper
                    # semantics; skip past it instead of matching on any 'c'
                    # in its name, and keep scanning for the real -c.
                    continue
                if token.startswith('-') and 'c' in token[1:]:
                    reason = blocked(tokens[j + 1], depth + 1)
                    if reason:
                        return reason
                    break
                if not token.startswith('-'):
                    break
        if binary in READ_BINARIES:
            end = segment_end(tokens, index + 1)
            if any(is_secret_path(t) for t in tokens[index + 1:end]):
                return 'Reading credentials, keys, or secrets is blocked; use a redacted excerpt instead.'
        if binary in WRITE_BINARIES:
            end = segment_end(tokens, index + 1)
            if any(is_secret_path(t) for t in tokens[index + 1:end]):
                return 'Writing credentials, keys, or secrets is blocked.'
        if token in ('>', '>>') and index + 1 < len(tokens) and is_secret_path(tokens[index + 1]):
            return 'Writing credentials, keys, or secrets is blocked.'
        if binary != 'git':
            continue
        end = segment_end(tokens, index + 1)
        sub = arguments(tokens, index + 1, {'-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env'})
        if sub >= end:
            continue
        verb, args = tokens[sub], tokens[sub + 1:end]
        flags = {a for a in args if a.startswith('-')}
        short = ''.join(a[1:] for a in flags if not a.startswith('--'))
        if verb == 'reset' and '--hard' in flags:
            return 'git reset --hard discards local work.'
        if verb == 'clean' and ('f' in short or '--force' in flags) and not ('n' in short or '--dry-run' in flags):
            return 'Forced git clean removes untracked files.'
        if verb == 'branch' and ('D' in short or (('d' in short or '--delete' in flags) and ('f' in short or '--force' in flags))):
            return 'Forced branch deletion may discard unmerged work.'
        if verb in ('checkout', 'restore') and any(a in ('.', './', ':/', ':') for a in args):
            return 'Bulk checkout/restore can discard local changes.'
        if verb == 'push' and ('f' in short or '--force' in flags):
            return 'Use an explicitly approved --force-with-lease push instead of --force.'
        if verb == 'push':
            reason = unpreflighted_push(tokens, index + 1, sub, end)
            if reason:
                return reason
    return None


def main():
    try:
        event = json.load(sys.stdin)
        global CWD
        CWD = event.get('cwd') if isinstance(event.get('cwd'), str) else None
        command = event.get('tool_input', {}).get('command')
        if not isinstance(command, str):
            raise ValueError('missing tool_input.command')
        reason = blocked(command)
    except (ValueError, TypeError, AttributeError) as error:
        reason = f'Cannot inspect hook input: {error}'
    if reason:
        # Do not echo command arguments: they can contain credentials.
        print('BLOCKED: ' + reason, file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
