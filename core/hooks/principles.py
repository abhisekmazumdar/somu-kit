#!/usr/bin/env python3
"""Put core's working principles in front of the model at the start of every
session and every subagent.

The principle skills are short rules that should shape all work. As skills
they only load when the model decides to, and it decides to when asked for
advice, not when handed a task ("fix it"), which is when they matter. This
hook answers SessionStart and SubagentStart with their text as
additionalContext, so they apply without being picked.

The text comes from each skill's SKILL.md at run time: the skills stay the
single source, still loadable by name. A missing or unreadable skill is
skipped; the hook never fails a session.
"""

import json
import os
import sys

# Skills whose description starts with "Apply": rules for all work, not tasks.
# tests/principles.test.js keeps this list and those descriptions in step.
PRINCIPLES = ('reuse-first', 'fix-root-causes', 'long-term-maintainability', 'prove-it-works', 'community-first')
EVENTS = ('SessionStart', 'SubagentStart')
# Subagents that only search, read or plan: none of the principles changes
# what they return, so they start without the extra context.
READ_ONLY_AGENTS = ('Explore', 'Plan', 'claude-code-guide', 'statusline-setup', 'web-fetch')
HEADER = ("Working principles from the core plugin. Apply them throughout this task, "
          "whenever their situation comes up, without waiting to be asked. Each is also "
          "a skill of the same name with the same text.")


def body(path):
    """SKILL.md without its frontmatter, headings pushed down one level."""
    with open(path, encoding='utf-8') as f:
        text = f.read()
    if text.startswith('---\n'):
        end = text.find('\n---\n', 4)
        text = text[end + 5:] if end != -1 else ''
    lines = ['#' + line if line.startswith('#') else line for line in text.strip().splitlines()]
    return '\n'.join(lines).strip()


def principles_text(skills_dir):
    parts = []
    for name in PRINCIPLES:
        try:
            text = body(os.path.join(skills_dir, name, 'SKILL.md'))
        except OSError:
            continue
        if text:
            parts.append(text)
    return '\n\n'.join([HEADER] + parts) if parts else ''


def main():
    try:
        payload = json.load(sys.stdin)
        event = payload.get('hook_event_name', 'SessionStart')
        agent = payload.get('agent_type', '')
    except (ValueError, AttributeError):
        event, agent = 'SessionStart', ''
    if event not in EVENTS or (event == 'SubagentStart' and agent in READ_ONLY_AGENTS):
        return 0
    root = os.environ.get('CLAUDE_PLUGIN_ROOT') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    text = principles_text(os.path.join(root, 'skills'))
    if text:
        print(json.dumps({'hookSpecificOutput': {'hookEventName': event, 'additionalContext': text}}))
    return 0


if __name__ == '__main__':
    sys.exit(main())
