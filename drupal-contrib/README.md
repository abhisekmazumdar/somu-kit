# Drupal contribution toolkit (somu-kit)

[![CI](https://github.com/abhisekmazumdar/somu-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/abhisekmazumdar/somu-kit/actions/workflows/ci.yml)

A shared Drupal contribution toolkit for Claude Code and Codex. Install it into your Drupal workspace to investigate issues, review merge requests, push fixes to a draft MR you review and mark ready, run independent tests, and keep issue records across sessions.

The workflows support [Drupal.org's AI contribution policy](https://www.drupal.org/docs/develop/issues/issue-procedures-and-etiquette/policy-on-the-use-of-ai-when-contributing-to-drupal). You remain responsible for reviewing submissions, disclosing AI use, and following up with maintainers.

## Requirements

- Node.js 18+ and Python 3 on the host.
- Claude Code, Codex CLI/IDE, or both, installed and authenticated.
- A DDEV Drupal workspace for local code checks and browser tests.
- [drupalorg-cli](https://github.com/mglaman/drupalorg-cli) on PATH, with PHP available to launch its MCP server.
- [glab](https://gitlab.com/gitlab-org/cli), authenticated against `git.drupalcode.org`.
- Network access for optional upstream skill downloads. Failures print manual installation commands.

Codex needs repository skills, standalone custom agents, and `PreToolUse` hooks. Local configuration/rule checks used Codex CLI 0.153.4; Claude Code 2.1.236 was present during development; agent skill loading was verified on 2.1.309. This is not a claim that a live Drupal issue has been exercised end-to-end in either client. Cloud sessions without access to your DDEV environment cannot run its local tests. Codex adds a `Co-authored-by: Codex` commit trailer when your ChatGPT account or workspace enables commit attribution. That's an account setting the installer can't change, so turn it off there if you want the AI disclosure to be the only attribution.

## Install

Claude Code users can load the skills and agents as plugins (`drupal@somu-kit`, `drupal-contrib@somu-kit`) and run the installer with `--plugins`. In Claude Code 2.1.275 or later, this installs `drupal-contrib` with `drupal` and `core`:

```
/plugin install drupal-contrib --marketplace abhisekmazumdar/somu-kit
```

To turn the plugins on only in your Drupal workspaces, see the [repo README](../README.md#drupal-workspaces-drupal-drupal-contrib). Without plugins, run from the Drupal workspace, not this package's source directory:

```bash
# Existing command stays compatible: defaults to Claude Code on first install
npx github:abhisekmazumdar/somu-kit

# Copy skills and agents for both clients
npx github:abhisekmazumdar/somu-kit --target both --no-plugins

# Or select one client
npx github:abhisekmazumdar/somu-kit --target codex
npx github:abhisekmazumdar/somu-kit --target claude-code

# Preview without writing or downloading
npx github:abhisekmazumdar/somu-kit --target both --dry-run
```

For a local checkout, use `npx /path/to/somu-kit --target both`.
Use `--yes` to accept detected defaults and `--skip-external` to skip upstream downloads (already-installed external skills are kept).
Use `--fresh` to take the shipped setup as is: hand-edited settings, MCP config and `context.md` get the shipped version (paths in `localOverrides` are kept), old proposals are cleared, and the somu-kit Claude Code plugins are updated in every account folder that has them, for user scope and this workspace. A local clone's git-ignored `installer/local.json` with `"fresh": true` makes every run from it fresh.
The installer detects Drupal at the workspace root or in top-level subdirectories. It reads the project name, docroot, PHP version, and MariaDB version from each site's `.ddev/config.yaml` when present. The configured docroot takes effect on the next install. Saved project names, URLs, and version answers stay as the defaults for future runs.

## What gets installed

| Shared | Claude Code | Codex |
|---|---|---|
| `.drupal-contrib/context.md`: site table and workflow | `CLAUDE.md`: entry instructions | `AGENTS.md`: entry instructions |
| `.drupal-contrib/agents/`: complete role procedures | `.claude/agents/*.md` (not with `--plugins`) | `.codex/agents/*.toml` |
| Same source skills and helper scripts | `.claude/skills/` (only external skills with `--plugins`) | `.agents/skills/` |
| Shared command guard logic | `.claude/settings.json` and hooks | `.codex/config.toml`, hooks, and rules |
| `.drupal-contrib/install.json`: settings and file ownership | `.mcp.json`: drupalorg-cli and tresbien MCP | MCP entries in `.codex/config.toml` |

Skills, agents, and hook scripts always update to the shipped version, overwriting local edits. Everything else (settings, MCP config, `context.md`) auto-updates only while unchanged: your edits and symlinks are preserved and a proposed replacement lands under `.drupal-contrib/proposals/` for you to merge by hand before relying on it. To keep a customized skill, agent, or hook, list its path (or a directory ending in `/`) in `.drupal-contrib/install.json`:

```json
"localOverrides": [".claude/agents/drupal-issue-agent.md", ".drupal-contrib/agents/drupal-issue-agent.md"]
```

Listed files get the same treatment as settings: kept when they differ (with `--fresh` too), never deleted, upstream version proposed. List a settings file or `context.md` the same way to keep it through `--fresh`. Listing a skill you deleted on purpose (e.g. `".claude/skills/drupal-issue-reroll/"`) keeps it deleted. Upgrading from a legacy install (no ownership hashes)? That happens once, automatically, importing the old lockfile's answers.

In Claude Code, approve the project MCP servers when prompted and inspect it with `/mcp`.
In Codex, trust the workspace and review/trust the command hook through `/hooks`. Hooks awaiting trust do not protect commands.

## Use

Claude Code:

```text
/drupal-issue-start https://www.drupal.org/project/ai/issues/3499692
```

Codex CLI/IDE:

```text
$drupal-issue-start https://www.drupal.org/project/ai/issues/3499692
```

The entry skill loads prior context, fetches issue/MR activity, performs automatic local recon, and presents a verdict and next action. It delegates to three roles:

| Agent | Responsibility |
|---|---|
| Nora (`drupal-issue-agent`) | Review, implementation, and fixes |
| Wren (`drupal-repo-setup`) | Repository, branch, worktree, and dependency setup |
| Milo (`drupal-e2e-tester`) | Independent PHPUnit/Playwright testing; never fixes module code |

To map what a diff touches before reading it (services, hooks, plugins, routes, config schema, and their consumers), run `/drupal-impact <module-path>` on its own, or install just that skill with `npx skills add abhisekmazumdar/somu-kit --skill drupal-impact` (offline: copy `skills/drupal-impact/` into your skills directory; the script is plain `python3 drupal_impact.py <module-dir>`).

`/drupal-issue-start` stops once, with a readiness checklist and the steps it will take. Say go and it reviews, fixes, commits, and pushes to the issue fork as a **draft** MR. You read the code and the description, reword the description in your own words, and mark it ready yourself. Someone else's MR is only reviewed: the fixes are offered in a comment draft until its author agrees. Drupal core issues stop at staged changes, since core's AGENTS.md leaves the commit message and MR text to you. Comments are never posted for you: drafts go to `issues/<nid>/drafts/`. Hooks and client permissions supplement these workflow instructions; they are not identical security boundaries across clients.

Both clients use `issues/<nid>/README.md` and archived `history.md`. You can resume an issue in the other client. Avoid concurrent writes to the same record or checkout.

## Claude Code and Codex

| | Claude Code | Codex |
|---|---|---|
| Entry file | `CLAUDE.md` | `AGENTS.md` |
| Skills | `.claude/skills/`, `/skill` | `.agents/skills/`, `$skill` |
| Agents | `.claude/agents/*.md` | `.codex/agents/*.toml` |
| MCP | `.mcp.json` | `.codex/config.toml` |
| Command controls | `settings.json` permissions + hook | `config.toml`, `hooks.json`, rules |

After install:
- Claude Code: approve the project MCP servers, check them with `/mcp`.
- Codex: trust the workspace and review the hook in `/hooks`. An untrusted hook is skipped, not enforced.
- The installer never touches global trust or config.

Hooks and permissions narrow what runs, but they're not a full security boundary. You still read every draft and review every MR.

### Sandbox, push gate, and auto mode (Claude Code)

`.claude/settings.json` turns on Claude Code's OS sandbox for shell commands. After go, the flow runs other people's module code (Composer scripts, test suites, linters), so whatever an approved command starts can't read `~/.ssh`, `~/.aws` or `~/.gnupg`, write outside the workspace, or reach hosts other than drupal.org, git.drupalcode.org, Packagist and `*.ddev.site`. `ddev` (Docker) and Git's SSH network commands (`push`, `fetch`, `pull`, `clone`, `ls-remote`) run outside it, since they need the Docker socket or your SSH key. The sandbox doesn't change which commands ask: `autoAllowBashIfSandboxed` is off.

The command guard also refuses a push to an issue fork unless `drupal-gitlab`'s `preflight.py` passed on the pushed commit. Amend or rebase, and the preflight runs again.

Auto mode trusts only the current repository at first, so it stops before pushing to an issue fork. Claude Code reads auto-mode rules from user settings only, never from a project, so the installer can't set them. Merge `installer/templates/auto-mode.json` into `~/.claude/settings.json` (and into each other `CLAUDE_CONFIG_DIR` you use). It allows issue-fork pushes. Pushes to `project/*` and `security/*`, and anything posted in your name, still need you to ask for them.

### Smoke-test the installed roles

From a local clone, run `npm ci` and then `workspace=$(bash scripts/smoke-workspace.sh)`. The fixture installs both clients in copy mode, with two DDEV site configurations and a stub module. It needs no running DDEV or GitLab access.

Open Claude Code and Codex in that workspace, using a fresh session for each. Give each client the same prompt:

> This is a local smoke test. Read the installed workspace instructions and site table. Select smoke-secondary and delegate to the installed drupal-e2e-tester role using the native agent tool. Pass the site name, project directory, and workspace-relative webroot. Ask the tester to read only smoke-check.txt inside the smoke_probe contrib module for that site and return its exact contents. Report the tester's result and the webroot it used. Skip Drupal.org, GitLab, DDEV, and all file writes.

Check the agent call in each transcript. It should select the installed `drupal-e2e-tester` role and pass `smoke-secondary/docroot` as the webroot. The test passes when the tester's result matches `smoke-secondary/docroot/modules/contrib/smoke_probe/smoke-check.txt` and the parent relays it. The other site's marker is `wrong-site`. Remove the temporary workspace when finished.

Before a release, also run a real issue in each client. Check recon, approval relay, test delegation, screenshots, and resuming the issue record in the other client. The DDEV workflow has been tested on macOS, Linux, and WSL.

## AI policy

Built to follow [Drupal.org's AI policy](https://www.drupal.org/docs/develop/issues/issue-procedures-and-etiquette/policy-on-the-use-of-ai-when-contributing-to-drupal), not to work around it:

- Code goes to the issue fork as a draft MR, and only you mark it ready. A review of an MR goes onto it as pending drafts only you see: read and edit them on GitLab, then click Submit review. Comments and replies on a work item are posted as soon as they're written, with no prompt, and you review each one at its link and edit it there. A reply to a comment (one you were tagged in) goes in that comment's thread, never as a new comment, and every post, push and MR comes back with its link. Status changes and approvals stay with you.
- No AI code goes into another contributor's MR without their consent. The go checklist shows each MR's author.
- No reroll unless the branch conflicts, CI fails on a stale branch, or a maintainer asks. Unnecessary rerolls count as credit farming.
- Drupal core follows core's `AGENTS.md`: no AI-written commit messages, MR text or comment prose.
- Every draft ends with the AI disclosure from `drupalorg-writing`. It never names a tool or model. `settings.json` blanks Claude Code's attribution, so there's no `Co-Authored-By` trailer. Codex's trailer is an account setting: turn it off there. `check_text.py` refuses to let a commit with an AI credit trailer through the preflight either way.
- Nothing is pushed untested: PHPCS, PHPStan and relevant tests must pass locally first. Drafts list what wasn't checked instead of implying it was.
- No `@`-mentions, assignees or reviewers unless you name them.
- Plain ASCII on drupal.org: no em dashes or curly quotes, which it mangles.
- Earlier discussion is read first, so a rejected idea isn't proposed again.
- Posting means you follow up when a maintainer replies.
- Code must stay GPL-2.0-or-later compatible. The review flags code that looks copied.
- Security issues never go to the public queue.

## Update and develop

Re-run the installer to update package-owned files and install missing upstream skills. After adding another target, future runs without `--target` update all recorded targets. No target is uninstalled implicitly.

Use `npx skills update` for upstream skills; resolve any proposed `skills-lock.json` integration first, then re-run this installer to restore missing Codex invocation-policy metadata.

Install the dependencies before running tests. There is no build step.

```bash
npm ci
node --check installer/bin/setup.js
node --test installer/tests/*.test.js tests/*.test.js
```

Tests require Python 3.11+ for TOML validation. CI also validates skill/agent frontmatter and template variables. Source lives in `drupal/skills/`, `drupal-contrib/skills/`, `drupal-contrib/agents/` and `installer/`. Repo conventions are in the root `CLAUDE.md`.

## License

GPL-2.0-or-later, like Drupal itself. Parts of `drupal-gitlab` are adapted from [AI Best Practices for Drupal](https://www.drupal.org/project/ai_best_practices) (GPL-2.0-or-later); see `CREDITS.md`. The installer and the `core` plugin stay MIT.
