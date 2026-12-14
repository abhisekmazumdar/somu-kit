# Handoff: using Herdr in somu-kit

Status: research done, no code written. Branch: `feature/herdr-handoff`.
Started on the Linux home server, to continue on macOS.

## What Herdr is on each machine

- **Linux server:** runs **Herdr Core** (`hc` 0.1.23, `~/.local/bin/herdr-core`,
  `hc` symlink) as a user service. The Herdr apps (Mac, iPhone, iPad) connect to
  it over SSH. A Claude session started from the app runs inside an `hc`
  terminal: `HC_TERMINAL_ID`, `HC_TERMINAL_SOCKET` and `HC_SCOPE` are set.
- The brew `herdr` 0.9.5 TUI is also installed there, but it's a different tool:
  its server is stopped and its agent skill (`herdr --skill`) only works inside
  its own panes (`HERDR_ENV=1`). Ignore it for this work.
- **macOS:** the Herdr desktop app. Its notes for agents are in
  `~/.config/herdr-app/AGENTS.md`. **Not read yet** (the server can't reach the Mac).
  Read it first on the Mac.

## `hc` features that matter here

From `hc --help` and `hc schema` (OpenRPC, 40 methods):

| Need | `hc` |
|---|---|
| Start a job in its own terminal | `hc run --bg --name <n> --label k=v --cwd <dir> -- <cmd>` |
| Keep it after the caller ends | `--outlive-parent`; `--keep` recovers a lost terminal in place |
| Wait for it | `hc wait <t>` (`--output X` for plain programs), `hc wait --children any\|all` |
| Read its output | `hc read <t> --lines N` |
| Talk to an agent in it | `hc send <t> <text>`, `hc keys <t> esc`, `hc interrupt <t>` |
| Status | `hc ls`/`hc get`: agent kind, `working`/blocked/idle, turn, labels |
| Follow changes | `hc events --label k=v` / `--children-of <t>` (JSON lines) |
| Shared state | `doc.get`/`doc.set`: versioned JSON documents, ≤1 MiB, emit events |
| Named roles | templates in `~/.config/herdr-core/templates` (`hc run reviewer "task"`); **file format not verified**, folder is empty |
| Other machines | `hc machine add`, `hc run --on <m>`, `hc exec --on <m>` |

The app's sidebar groups terminals by the `herdr.space` / `herdr.tab` labels.

## Already in somu-kit (the pattern to reuse)

`drupal-contrib/skills/drupal-gitlab/watch_pipeline.py --hc`:

- `hc()` (line ~136) calls `hc <cmd> --json ...` and parses JSON.
- `watch_in_hc()` (line ~146): no-op outside `hc`; otherwise names the terminal
  `ci-<project>-<mr>`, replaces an old one, copies the caller's `herdr.space`/`herdr.tab`
  labels, runs itself without `--hc` via `hc run --bg --outlive-parent --no-notify`,
  loops `hc wait`, prints `hc read`, removes the terminal, returns its exit code.
- Documented in `drupal-gitlab/SKILL.md` (~243) and `drupal-issue-start/SKILL.md` (~754).
- Tested with a fake `hc` in `installer/tests/watch-pipeline.test.js`.

## Plan, by level

1. **Long jobs in their own terminals (do first).** Move `hc()`/`watch_in_hc()` into
   a generic helper in `core` (nothing Drupal in it, so `core` may hold it). Use it
   for PHPUnit and Playwright runs (`drupal-e2e-tester`), `composer`/`ddev` installs
   and the recon clone (`drupal-repo-setup`). Each shows in the app, survives a dropped
   connection, `hc read <name>` from anywhere. Rule: outside `hc` it does nothing;
   somu-kit must never require Herdr (public repo, other users).
   Open: how a plugin script in `core` is called from `drupal-contrib` scripts, given
   "never point into another plugin" (CLAUDE.md, Paths). Options: a copy per plugin
   kept equal by a test, or a skill in `core` that skills use by name.
2. **Agents as terminals instead of subagents (try with Milo only).** Run
   `drupal-e2e-tester` as its own Claude (or Codex) process via `hc run`, caller waits
   with `hc wait --children`. A real separate process for "never verify your own
   work"; a question shows as blocked in the app and is answered there, so Milo no
   longer needs the pause-relay. Costs: ~400 MB+ RAM per agent on the 7 GB server
   (one at a time), no `skills:` preload. **Verify** that `claude --agent
   drupal-contrib:drupal-e2e-tester` works, and how permissions apply in that terminal.
   Later: a Codex second-opinion reviewer next to `drupal-issue-agent`.
3. **Contrib board on `hc` (outside this repo, in the server's notes repo).** The board
   runs headless Claude from a systemd timer, visible only via `contrib ls`. Run each
   issue as `hc run --keep --label board=contrib` so every run is live in the app;
   later move board state into `hc` documents.
4. **Jobs on other machines: skip for now.** `hc machine add` could send work to the
   Mac, but it sleeps.

## Next steps on the Mac

1. `git fetch && git switch feature/herdr-handoff`
2. Read `~/.config/herdr-app/AGENTS.md`; note anything that changes the plan above.
3. Find the `hc` template format (Herdr docs or app), since templates could replace
   hand-built `hc run` calls for level 2.
4. Start level 1: the shared helper plus tests (fake `hc`, as in
   `watch-pipeline.test.js`), then wire PHPUnit/Playwright runs. Run the CI checks
   from CLAUDE.md "Common commands".
5. Testing level 1 for real needs an `hc` terminal: from the Mac app, open one on the
   server and run Claude there.
