# Browser access: setup

Once per machine. The same steps work on Linux and macOS.

## 1. Install

```bash
npm install -g @playwright/cli@latest              # 0.1.25 or newer
<skill dir>/agent-chrome.sh install                # copies it to ~/.local/bin/agent-chrome
```

`~/.local/bin` must be on `PATH`. The copy keeps one fixed path, so the allow rules below keep matching after a plugin update; re-run `install` to pick up a new version of the script. Installing a Playwright browser (`npx playwright install`) downloads one: ask first.

## 2. Allow the commands

In `~/.claude/settings.json`, or Claude Code asks before every browser command and work stops while the user is away:

```json
"permissions": { "allow": ["Bash(agent-chrome *)", "Bash(playwright-cli *)", "mcp__chrome-devtools"] }
```

## 3. Add Chrome DevTools MCP

```bash
claude mcp add chrome-devtools --scope user -- npx -y chrome-devtools-mcp@latest \
  --browserUrl http://127.0.0.1:9223 --backgroundNewPages \
  --no-usage-statistics --no-performance-crux
```

Something else already on port 9223? Set `AGENT_CHROME_PORT` in your shell startup file (`~/.zshenv` for zsh, so non-interactive shells see it too) and use the same port here. The two `--no-` flags keep usage data and page URLs from going to Google. `--backgroundNewPages` (1.14.0 or newer) opens every new tab behind the user's windows. A project-scoped `chrome-devtools` entry overrides this one; one with `--autoConnect` drives the user's own Chrome.

## 4. Log in

`agent-chrome login <site url>`. It stops the headless agent Chrome and opens the same profile in a window. Log in to each site the agents need, then quit that Chrome (Cmd+Q on macOS, close its last window on Linux): it comes back headless with the logins. Logins stay until the site expires them. Google refuses sign-in from headless Chrome, so always log in this way.

Only log in to sites you'd let Claude use unsupervised: test and staging sites, low-privilege accounts. Never mail, banking, password managers or production admin accounts. The profile folder (`~/.cache/agent-chrome`) holds those logins: never copy it into a workspace or share it.

## How it works

`agent-chrome start` runs headless Chrome (`--headless`, the full browser without a window) with its own profile (`--user-data-dir=~/.cache/agent-chrome`) and a debugging port (`--remote-debugging-port=9223`) on 127.0.0.1 only. Chrome asks for Allow only on the user's own profile, so this one never prompts. The port has no password, so the script never opens it to the network. `stop` asks Chrome to close itself, which saves its cookies; a kill can lose the last 30 seconds of logins.

Headless and headed runs share the profile and the keychain key, so logins carry over; only one runs at a time. Headless Chrome sends "HeadlessChrome" in its user agent, so `start` passes the normal Chrome one for the installed version. `start --headed` is the old window mode (it starts with no window and opens its first tab in the background), for sites that refuse headless. `status` prints the mode.

Overrides: `AGENT_CHROME_PORT`, `AGENT_CHROME_DIR`, `AGENT_CHROME_BIN`.

Tested on Linux (Chrome 158, playwright-cli 0.1.25, chrome-devtools-mcp 1.14.0) on 2026-11-28. Tested on macOS 27.2 (Chrome 158, same tool versions) on 2026-12-01: start, DevTools MCP tabs, clicks and screenshots, and Playwright `goto`/click/screenshot left the user's app in front. Still brings the window forward: Playwright `tab-new`/`tab-select`, `select_page` with `bringToFront`. Not tested: print, download and permission dialogs. Headless by default since 2026-12-02 (macOS 27.2, Chrome 158): `start` and `stop` left the user's app in front, and two sites' logins (one a GitLab) made in the headed profile still worked headless.

## Your own Chrome

Only when the user asks and is there: every new connection shows an Allow dialog they must click. It sees every tab and login, mail included.

1. In Chrome, open `chrome://inspect/#remote-debugging` and turn remote debugging on.
2. `playwright-cli -s=real attach --cdp=ws://127.0.0.1:9222/devtools/browser`. The user clicks Allow.
3. The attach saves a snapshot of the user's current tab to `.playwright-cli/`. Delete it unread.
4. Open new tabs in the background (`run-code`, see the skill's Playwright CLI tips); `tab-new` and `tab-select` bring Chrome forward, so the hook asks first in the `-s=real` session. Never navigate a tab the user opened. End with `detach`, never `close` (it can quit their Chrome).
5. Tell the user remote debugging is still on; they turn it off on the same page.

Use this address, not `--cdp=chrome`: on macOS, `--cdp=chrome` reads Chrome's profile folder and fails with `EPERM` unless the terminal has Full Disk Access.

**A specific profile** (for example a client's): every profile's tabs show up in one list, and a new tab opens in whichever profile Chrome picks. Open the page from a tab already in that profile, since a popup opens in its opener's profile:

```bash
playwright-cli -s=real run-code "async page => { const p = page.context().pages(); \
  const t = await Promise.all(p.map(x => x.title())); \
  const i = t.findIndex(x => x.includes('<text only that profile shows>')); \
  if (i < 0) throw new Error('No open tab matches that profile'); \
  await p[i].evaluate(u => window.open(u, '_blank'), '<url>'); }"
```

Check the new tab's account before you act. If it throws, ask the user to open a tab in that profile.

## Safari MCP (macOS only)

Ships with Safari (`/usr/bin/safaridriver`); nothing to install. Add it once per Claude Code config (each `CLAUDE_CONFIG_DIR` needs its own):

```bash
claude mcp add safari-mcp --scope user -- /usr/bin/safaridriver --mcp
```

Restart Claude Code to load it. Allow it with `"mcp__safari-mcp"` in `permissions.allow` if it should run without asking.

Tested on macOS 27.2 with Safari 27.2 on 2026-11-29: opened a tab, read it, took a screenshot and closed it with no Allow dialog. Sessions started logged out (GitHub showed its sign-in link) and listed only their own tabs.
