#!/usr/bin/env python3
"""PreToolUse guard: keep browser tools from taking the user's window focus.

On macOS, a browser call that opens a foreground tab or brings a tab forward
activates Chrome and takes the keyboard from whatever the user is typing in.
The browser-access skill says which calls do that; this hook enforces it.

- playwright-cli tab-new / tab-select: deny (ask in the -s=real session,
  which by the skill's convention is the user's own Chrome, used only while
  the user is there).
- playwright-cli --headed, or attach to the user's own Chrome (port 9222,
  --cdp=chrome, --extension): ask.
- agent-chrome login, agent-chrome start --headed: ask. Both open a window.
- Chrome DevTools MCP new_page without background: true, select_page with
  bringToFront: true: deny.
- Playwright MCP tools: deny. They open a visible window by default.

Best effort, like the git guard: reads tool input only, never runs anything.
Unparseable input is allowed, since this guards focus, not security.
Skipped on Linux without a display, where no window can take focus.
"""

import json
import os
import re
import shlex
import sys

SESSION_OPTIONS = ('-s', '--session')
OWN_CHROME_SESSION = 'real'
FOCUS_TAB_COMMANDS = ('tab-new', 'tab-select')

TAB_REASON = (
    'playwright-cli {cmd} brings the browser window to the front on macOS and '
    "takes the user's keyboard. Work in the session's current tab with goto "
    '(end with goto about:blank). For another tab, use Chrome DevTools MCP '
    'new_page with background: true, or a second playwright-cli session '
    '(-s=<other name>), or run-code: open it with Target.createTarget '
    '{{url, background: true}} and act on it through page.context().pages() '
    '(recipe in the browser-access skill, Playwright CLI tips).'
)
OWN_TAB_REASON = (
    "playwright-cli {cmd} in the user's own Chrome brings it to the front. "
    'Allow only if the user is at the computer and asked for this.'
)
HEADED_REASON = (
    'A headed playwright-cli browser opens a window that takes focus on macOS. '
    'Run headless (the default) and use playwright-cli show to watch. Allow '
    'only if the user asked for a visible window.'
)
OWN_CHROME_REASON = (
    "This attaches to the user's own Chrome, with every tab and login. Allow "
    'only if the user asked for their own Chrome and is at the computer.'
)
AGENT_CHROME_WINDOW_REASON = (
    'agent-chrome {cmd} opens a Chrome window in front of the user. Ask the '
    'user to run it (! agent-chrome login <url>) when they are at the '
    'computer; allow only if they asked for it.'
)
NEW_PAGE_REASON = (
    'new_page without background: true opens the tab in front and takes the '
    "user's keyboard. Call it again with background: true."
)
SELECT_PAGE_REASON = (
    "select_page with bringToFront: true takes the user's keyboard. Call it "
    'again without bringToFront; page tools work on a background tab.'
)
PLAYWRIGHT_MCP_REASON = (
    'Playwright MCP opens a visible browser window that takes focus. Use '
    'playwright-cli (headless by default, or attached to the agent Chrome) '
    'as the browser-access skill describes.'
)


def no_display():
    return sys.platform.startswith('linux') and not (
        os.environ.get('DISPLAY') or os.environ.get('WAYLAND_DISPLAY'))


def tokenize(command):
    lexer = shlex.shlex(command, posix=True, punctuation_chars=';&|()<>\n')
    lexer.whitespace_split = True
    return list(lexer)


def is_punct(token):
    return bool(token) and all(c in ';&|()<>\n' for c in token)


def is_playwright_cli(tokens, i):
    """True if tokens[i] starts a playwright-cli call (also via npx)."""
    name = os.path.basename(tokens[i])
    if name == 'playwright-cli':
        return True
    if name in ('npx', 'pnpx', 'bunx') or (name in ('pnpm', 'yarn') and tokens[i + 1:i + 2] == ['dlx']):
        rest = [t for t in tokens[i + 1:i + 4] if not t.startswith('-') and t != 'dlx']
        return bool(rest) and re.fullmatch(r'(@playwright/cli|playwright-cli)(@\S+)?', rest[0]) is not None
    return False


def check_playwright_cli(args):
    """args: tokens after the binary, up to the end of the shell segment."""
    session, command, i = None, None, 0
    while i < len(args):
        arg = args[i]
        if arg in SESSION_OPTIONS and i + 1 < len(args):
            session = args[i + 1]
            i += 2
            continue
        match = re.match(r'(?:-s|--session)=(.*)', arg)
        if match:
            session = match.group(1)
        elif not arg.startswith('-') and command is None and not re.fullmatch(r'(@playwright/cli|playwright-cli)(@\S+)?', arg):
            command = arg
        i += 1
    own = session == OWN_CHROME_SESSION
    if command in FOCUS_TAB_COMMANDS:
        if own:
            return 'ask', OWN_TAB_REASON.format(cmd=command)
        return 'deny', TAB_REASON.format(cmd=command)
    if command == 'attach':
        joined = ' '.join(args)
        if (re.search(r'--cdp[= ]chrome\b', joined) or '--extension' in args
                or re.search(r'(127\.0\.0\.1|localhost|\[::1\]):9222\b', joined)):
            return 'ask', OWN_CHROME_REASON
    if '--headed' in args or any(a.startswith('--headed=') and a != '--headed=false' for a in args):
        return 'ask', HEADED_REASON
    return None


def check_bash(command, depth=0):
    if depth > 4:
        return None
    tokens = tokenize(command)
    verdicts = []
    for i, token in enumerate(tokens):
        if os.path.basename(token) in ('bash', 'sh', 'zsh', 'dash'):
            for j in range(i + 1, min(i + 4, len(tokens) - 1)):
                if re.fullmatch(r'-[a-z]*c[a-z]*', tokens[j]):
                    verdicts.append(check_bash(tokens[j + 1], depth + 1))
                    break
            continue
        # Only a command position starts a call, so echo "playwright-cli
        # tab-new" passes. A leading VAR=x, env or exec still counts.
        at_command_position = i == 0 or is_punct(tokens[i - 1]) or re.fullmatch(r'\w+=.*', tokens[i - 1]) \
            or os.path.basename(tokens[i - 1]) in ('env', 'command', 'exec', 'time', 'nohup')
        if os.path.basename(token) in ('agent-chrome', 'agent-chrome.sh') and (
                at_command_position or os.path.basename(tokens[i - 1]) in ('bash', 'sh', 'zsh')):
            sub = tokens[i + 1:i + 3]
            if sub[:1] == ['login'] or sub == ['start', '--headed']:
                cmd = 'login' if sub[0] == 'login' else 'start --headed'
                verdicts.append(('ask', AGENT_CHROME_WINDOW_REASON.format(cmd=cmd)))
        if at_command_position and is_playwright_cli(tokens, i):
            end = next((j for j in range(i + 1, len(tokens)) if is_punct(tokens[j])), len(tokens))
            verdicts.append(check_playwright_cli(tokens[i + 1:end]))
    verdicts = [v for v in verdicts if v]
    deny = next((v for v in verdicts if v[0] == 'deny'), None)
    return deny or (verdicts[0] if verdicts else None)


def check_mcp(tool, tool_input):
    if re.match(r'mcp__.*playwright', tool, re.I):
        return 'deny', PLAYWRIGHT_MCP_REASON
    if re.match(r'mcp__.*chrome-devtools.*__new_page$', tool) and tool_input.get('background') is not True:
        return 'deny', NEW_PAGE_REASON
    if re.match(r'mcp__.*chrome-devtools.*__select_page$', tool) and tool_input.get('bringToFront') is True:
        return 'deny', SELECT_PAGE_REASON
    return None


def main():
    # Only unreadable input passes silently. A bug in the rules below raises,
    # so the tests catch it instead of the guard quietly allowing everything.
    try:
        data = json.load(sys.stdin)
        tool = str(data.get('tool_name', ''))
        tool_input = data.get('tool_input') or {}
        command = tool_input.get('command', '') if tool == 'Bash' else ''
    except (ValueError, AttributeError):
        return 0
    verdict = None
    if tool == 'Bash' and isinstance(command, str):
        try:
            verdict = check_bash(command)
        except ValueError:  # unbalanced quotes: shlex can't split it
            return 0
    elif tool.startswith('mcp__'):
        verdict = check_mcp(tool, tool_input)
    if not verdict or no_display():
        return 0
    decision, reason = verdict
    print(json.dumps({'hookSpecificOutput': {
        'hookEventName': 'PreToolUse',
        'permissionDecision': decision,
        'permissionDecisionReason': reason,
    }}))
    return 0


if __name__ == '__main__':
    sys.exit(main())
