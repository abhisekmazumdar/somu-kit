#!/usr/bin/env python3
"""Layer 2: how somu-kit is actually used, from Claude Code session logs.

Reads every session log for the workspaces in installer/local.json (or the
ones given with --workspace), across all Claude config dirs, deduplicated by
session id. Reports:

- which toolkit skills, slash commands and agents ran, and which never did
- user interruptions and rejected tool calls, per session
- tokens per session (main thread and agents)
- approve-read-pipes.py replay: of the Bash commands the agents ran, how many
  the hook approves, split by whether the workspace's allow rules already
  covered them (an approximation of "would have prompted")

Read-only. Nothing leaves the machine. Writes the report to --out (markdown).

usage: python3 -I evals/usage/analyze.py [--workspace PATH ...] [--since YYYY-MM-DD] [--out FILE]
"""

import argparse
import collections
import datetime
import fnmatch
import glob
import importlib.util
import json
import os
import re
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HOOK = os.path.join(REPO, 'installer', 'templates', 'hooks', 'approve-read-pipes.py')
CONFIG_DIRS = sorted(glob.glob(os.path.expanduser('~/.claude')) + glob.glob(os.path.expanduser('~/.claude-*')))

REJECTED = "The user doesn't want to proceed"
INTERRUPTED = '[Request interrupted by user'
SEGMENT_SPLIT = re.compile(r'\s*(?:&&|\|\||;|\|)\s*')
# Commands Claude Code runs without asking (read-only builtins), approximated.
BUILTIN_READS = {'ls', 'pwd', 'echo', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'find', 'which', 'file',
                 'stat', 'date', 'true', 'sort', 'uniq', 'cut', 'tr', 'diff', 'basename', 'dirname', 'cd'}


def toolkit_inventory():
    skills = {}
    for layer in ('core', 'drupal', 'drupal-contrib'):
        for d in glob.glob(os.path.join(REPO, layer, 'skills', '*', 'SKILL.md')):
            skills[os.path.basename(os.path.dirname(d))] = layer
    agents = [os.path.basename(p)[:-3] for p in glob.glob(os.path.join(REPO, 'drupal-contrib', 'agents', '*.md'))]
    return skills, sorted(agents)


def project_key(path):
    return re.sub(r'[^A-Za-z0-9]', '-', path)


def load_hook():
    spec = importlib.util.spec_from_file_location('approve_read_pipes', HOOK)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def allow_rules(workspace):
    rules = []
    for name in ('settings.json', 'settings.local.json'):
        try:
            data = json.load(open(os.path.join(workspace, '.claude', name)))
        except (OSError, ValueError):
            continue
        for r in (data.get('permissions') or {}).get('allow') or []:
            m = re.fullmatch(r'Bash\((.*)\)', r, re.S)
            if m:
                rules.append(m.group(1).replace(':*', ' *').replace('\\(', '(').replace('\\)', ')'))
    return rules


def pre_allowed(command, rules):
    """Rough: every segment is a builtin read or matches an allow rule."""
    for seg in SEGMENT_SPLIT.split(command.strip()):
        seg = seg.strip()
        if not seg:
            continue
        first = seg.split()[0]
        if first in BUILTIN_READS:
            continue
        if not any(fnmatch.fnmatchcase(seg, r) or fnmatchcase_prefix(seg, r) for r in rules):
            return False
    return True


def fnmatchcase_prefix(seg, rule):
    return rule.endswith(' *') and (seg == rule[:-2] or seg.startswith(rule[:-1]))


def text_of(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return ' '.join(text_of(c.get('text') or c.get('content') or '') for c in content if isinstance(c, dict))
    return ''


class Session:
    def __init__(self, sid, workspace):
        self.sid, self.workspace = sid, workspace
        self.start = None
        self.skills = collections.Counter()
        self.commands = collections.Counter()
        self.agents = collections.Counter()
        self.rejected = 0
        self.interrupted = 0
        self.user_turns = 0
        self.tokens = {'main': 0, 'agents': 0, 'output': 0}
        self.bash = []  # (command, cwd)
        self.mode = None


def usage_total(u):
    return sum(u.get(k) or 0 for k in ('input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'))


def read_log(path, s, bucket):
    seen_msg = set()
    for line in open(path, errors='replace'):
        try:
            e = json.loads(line)
        except ValueError:
            continue
        t = e.get('type')
        if t == 'permission-mode' and bucket == 'main':
            s.mode = e.get('permissionMode') or e.get('mode') or s.mode
            continue
        if t not in ('user', 'assistant'):
            continue
        ts = e.get('timestamp')
        if ts and (s.start is None or ts < s.start):
            s.start = ts
        m = e.get('message') or {}
        content = m.get('content')
        if t == 'assistant':
            mid = m.get('id')
            if mid and mid not in seen_msg and m.get('usage'):
                seen_msg.add(mid)
                s.tokens[bucket] += usage_total(m['usage'])
                s.tokens['output'] += m['usage'].get('output_tokens') or 0
            for c in content if isinstance(content, list) else []:
                if not isinstance(c, dict) or c.get('type') != 'tool_use':
                    continue
                inp = c.get('input') or {}
                if c.get('name') == 'Skill':
                    s.skills[str(inp.get('skill', '')).split(':')[-1]] += 1
                elif c.get('name') in ('Agent', 'Task'):
                    s.agents[str(inp.get('subagent_type') or 'general-purpose').split(':')[-1]] += 1
                elif c.get('name') == 'Bash' and isinstance(inp.get('command'), str):
                    s.bash.append((inp['command'], e.get('cwd') or s.workspace))
        else:
            text = text_of(content)
            if bucket == 'main' and not e.get('isMeta') and isinstance(content, str):
                s.user_turns += 1
                for cmd in re.findall(r'<command-name>/?([^<]+)</command-name>', content):
                    s.commands[cmd.split(':')[-1]] += 1
            if REJECTED in text:
                s.rejected += 1
            if INTERRUPTED in text:
                s.interrupted += 1


def collect(workspaces, since):
    sessions = {}
    for ws in workspaces:
        key = project_key(ws)
        for cfg in CONFIG_DIRS:
            for path in glob.glob(os.path.join(cfg, 'projects', key, '*.jsonl')):
                sid = os.path.basename(path)[:-6]
                if sid in sessions:
                    continue
                s = Session(sid, ws)
                read_log(path, s, 'main')
                for sub in glob.glob(os.path.join(path[:-6], 'subagents', '*.jsonl')):
                    read_log(sub, s, 'agents')
                if s.start is None or (since and s.start[:10] < since):
                    continue
                sessions[sid] = s
    return list(sessions.values())


def pct(a, b):
    return f'{100 * a / b:.0f}%' if b else 'n/a'


def report(sessions, workspaces):
    skills, agents = toolkit_inventory()
    hook = load_hook()
    out = []
    w = out.append
    days = sorted(s.start[:10] for s in sessions)
    w(f'# somu-kit usage report ({datetime.date.today()})\n')
    w(f'{len(sessions)} sessions, {days[0] if days else "-"} to {days[-1] if days else "-"}, '
      f'across {len({s.workspace for s in sessions})} workspaces.\n')

    modes = collections.Counter(s.mode or 'unknown' for s in sessions)
    w('Permission modes: ' + ', '.join(f'{k} {v}' for k, v in modes.most_common()) + '.\n')
    w('## Sessions per workspace\n')
    w('| Workspace | Sessions | User turns | Rejected tool calls | Interruptions | Tokens (main / agents) |')
    w('|---|---|---|---|---|---|')
    for ws in workspaces:
        ss = [s for s in sessions if s.workspace == ws]
        if not ss:
            continue
        w(f'| {os.path.basename(ws)} | {len(ss)} | {sum(s.user_turns for s in ss)} | {sum(s.rejected for s in ss)} | '
          f'{sum(s.interrupted for s in ss)} | {sum(s.tokens["main"] for s in ss) / 1e6:.1f}M / {sum(s.tokens["agents"] for s in ss) / 1e6:.1f}M |')
    w('')

    sk = collections.Counter()
    sk_sessions = collections.Counter()
    for s in sessions:
        for name, n in list(s.skills.items()) + list(s.commands.items()):
            sk[name] += n
        for name in set(s.skills) | set(s.commands):
            sk_sessions[name] += 1
    w('## Toolkit skills\n')
    w('Runs = Skill tool calls plus slash commands. Agents preload skills through `skills:`, which does not show as a call, so a 0 here can still be in use inside an agent.\n')
    w('| Skill | Layer | Runs | Sessions |')
    w('|---|---|---|---|')
    for name, layer in sorted(skills.items(), key=lambda kv: (-sk[kv[0]], kv[0])):
        w(f'| {name} | {layer} | {sk[name]} | {sk_sessions[name]} |')
    w('')
    others = {k: v for k, v in sk.items() if k not in skills}
    if others:
        w('Other skills and commands used: ' + ', '.join(f'`{k}` {v}' for k, v in sorted(others.items(), key=lambda kv: -kv[1])[:20]) + '\n')

    ag = collections.Counter()
    for s in sessions:
        ag.update(s.agents)
    w('## Agents\n')
    w('| Agent | Runs |')
    w('|---|---|')
    for name in agents:
        w(f'| {name} | {ag[name]} |')
    rest = {k: v for k, v in ag.items() if k not in agents}
    w('')
    if rest:
        w('Other agents: ' + ', '.join(f'`{k}` {v}' for k, v in sorted(rest.items(), key=lambda kv: -kv[1])) + '\n')

    w('## approve-read-pipes replay\n')
    w('In default mode, a command the rules do not allow shows a prompt. In auto mode the classifier decides instead, so there an approval from the hook saves a classifier call, not a prompt.\n')
    total = approved = would_prompt = saved = 0
    still = collections.Counter()
    approved_examples = collections.Counter()
    rules_by_ws = {ws: allow_rules(ws) for ws in workspaces}
    for s in sessions:
        os.environ['CLAUDE_PROJECT_DIR'] = s.workspace
        rules = rules_by_ws.get(s.workspace, [])
        for cmd, cwd in s.bash:
            total += 1
            ok = hook.approve(cmd, cwd)
            pre = pre_allowed(cmd, rules)
            approved += ok
            if not pre:
                would_prompt += 1
                if ok:
                    saved += 1
                    approved_examples[cmd.split()[0] if cmd.split() else cmd] += 1
                else:
                    bad = next((g.strip() for g in SEGMENT_SPLIT.split(cmd.strip())
                                if g.strip() and not pre_allowed(g, rules)), cmd.strip())
                    first = re.sub(r'^(\w+=\S+\s+)+', '', bad).split()
                    still[' '.join(first[:2]) if first else '?'] += 1
    w(f'- Bash commands replayed: {total}')
    w(f'- Approved by the hook: {approved} ({pct(approved, total)})')
    w(f'- Not covered by current allow rules (would prompt, approximately): {would_prompt} ({pct(would_prompt, total)})')
    w(f'- Of those, approved by the hook (prompts saved): **{saved} ({pct(saved, would_prompt)})**\n')
    w('Not approved by the hook, top 20 by the first segment the rules miss:\n')
    w('| Command | Count |')
    w('|---|---|')
    for k, v in still.most_common(20):
        w(f'| `{k}` | {v} |')
    w('')
    w('"Would prompt" matches each segment against the workspace\'s current `allow` rules and a short list of read-only builtins. Claude Code\'s own matcher differs in details, so read these as estimates.\n')

    w('## Tokens per session\n')
    tot = sorted(s.tokens['main'] + s.tokens['agents'] for s in sessions)
    if tot:
        w(f'- Median: {tot[len(tot) // 2] / 1e6:.1f}M, 90th percentile: {tot[int(len(tot) * 0.9)] / 1e6:.1f}M, max: {tot[-1] / 1e6:.1f}M')
        w(f'- Output tokens, all sessions: {sum(s.tokens["output"] for s in sessions) / 1e6:.2f}M')
        w('- Totals include cache reads, which are most of the input and much cheaper than fresh input.\n')
    return '\n'.join(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--workspace', action='append')
    ap.add_argument('--since')
    ap.add_argument('--out')
    args = ap.parse_args()
    workspaces = args.workspace
    if not workspaces:
        local = json.load(open(os.path.join(REPO, 'installer', 'local.json')))
        workspaces = local.get('workspaces') or []
    workspaces = [os.path.realpath(w) for w in workspaces]
    text = report(collect(workspaces, args.since), workspaces)
    if args.out:
        os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
        open(args.out, 'w').write(text + '\n')
    print(text)


if __name__ == '__main__':
    sys.exit(main())
