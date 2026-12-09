#!/usr/bin/env python3
"""
Run the scriptable part of the pre-push preflight on a module checkout and,
when it passes, stamp the checked commit so the push guard lets it out.

Usage:
    python3 preflight.py --repo <module-dir> --base origin/<target-branch>

Checks, all on what the push sends (<base>...HEAD):
- check_text.py --commits <base>..HEAD: no AI credit trailer, plain ASCII.
- No debug calls added: dump(), dpm(), dsm(), kint(), ksm(), var_dump().
- No TODO or FIXME added (Drupal's own `@todo` with an issue link is fine).
- No conflict with <base> (git merge-tree; skipped on Git older than 2.38).

PHPCS, PHPStan, tests and ci_lint.py run in DDEV and stay model steps in the
agent's checklist. This script covers what a script can decide on its own.

On a pass it writes HEAD's SHA to <git-dir>/somu-preflight. The push guard
(check-command.py) refuses a push to an issue fork whose pushed commit isn't
that SHA, so amending or rebasing after the preflight means running it again.

Exit 0 passed (stamp written), 1 problems found (one line each), 2 usage or
git error.
"""

import argparse
import os
import re
import subprocess
import sys

STAMP = 'somu-preflight'
CODE_EXT = ('.php', '.module', '.inc', '.install', '.theme', '.profile', '.engine', '.js', '.twig')
DEBUG = re.compile(r'(?<![\w>:$\\])(dump|dpm|dsm|kint|ksm|var_dump)\s*\(')
LEFTOVER = re.compile(r'\b(TODO|FIXME)\b')


def git(repo, *args, check=True):
    result = subprocess.run(['git', '-C', repo, '-c', 'core.fsmonitor=false', *args],
                            capture_output=True, text=True)
    if check and result.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)}: {result.stderr.strip()}")
    return result


def added_lines(repo, base):
    """(file, line number, text) for every line the push adds to a code file."""
    diff = git(repo, 'diff', '--no-color', '--no-ext-diff', '-U0', f'{base}...HEAD').stdout
    path, number = None, 0
    for line in diff.splitlines():
        if line.startswith('+++ '):
            path = line[6:] if line.startswith('+++ b/') else None
        elif line.startswith('@@'):
            match = re.search(r'\+(\d+)', line)
            number = int(match.group(1)) if match else 0
        elif line.startswith('+') and path:
            if path.endswith(CODE_EXT):
                yield path, number, line[1:]
            number += 1


def problems(repo, base):
    found = []
    here = os.path.dirname(os.path.abspath(__file__))
    text = subprocess.run([sys.executable, '-I', os.path.join(here, 'check_text.py'),
                           '--commits', f'{base}..HEAD', '--repo', repo],
                          capture_output=True, text=True)
    if text.returncode == 2:
        raise RuntimeError('check_text.py: ' + (text.stderr or text.stdout).strip())
    if text.returncode != 0:
        found += [f'commit message: {line}' for line in text.stdout.splitlines() if line.strip()]
    for path, number, line in added_lines(repo, base):
        if DEBUG.search(line):
            found.append(f'{path}:{number}: debug call added: {line.strip()}')
        if LEFTOVER.search(line):
            found.append(f'{path}:{number}: TODO/FIXME added: {line.strip()}')
    merge = git(repo, 'merge-tree', '--write-tree', '--name-only', '--no-messages', base, 'HEAD', check=False)
    if merge.returncode == 1:
        files = merge.stdout.splitlines()[1:]
        found.append(f"conflicts with {base} in: {', '.join(files) or '(unknown files)'}; reroll first")
    elif merge.returncode != 0:
        print(f'note: conflict check skipped (git merge-tree needs Git 2.38+): {merge.stderr.strip()}', file=sys.stderr)
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--repo', required=True, help='module checkout')
    parser.add_argument('--base', required=True, help='target branch, e.g. origin/2.0.x')
    args = parser.parse_args()
    try:
        head = git(args.repo, 'rev-parse', 'HEAD').stdout.strip()
        git(args.repo, 'rev-parse', '--verify', '--quiet', args.base + '^{commit}')
        found = problems(args.repo, args.base)
        stamp = git(args.repo, 'rev-parse', '--git-path', STAMP).stdout.strip()
    except RuntimeError as error:
        print(f'error: {error}', file=sys.stderr)
        return 2
    stamp = stamp if os.path.isabs(stamp) else os.path.join(args.repo, stamp)
    if found:
        try:
            os.remove(stamp)
        except OSError:
            pass
        print('\n'.join(found))
        return 1
    with open(stamp, 'w', encoding='utf-8') as f:
        f.write(head + '\n')
    print(f'preflight passed for {head[:12]}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
