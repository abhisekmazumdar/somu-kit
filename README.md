# somu-kit

"Somu" is what my childhood friends call me.

My Claude Code skills in 1 repo, in 3 layers.

| Layer | What | How it's installed |
|---|---|---|
| `core` | Skateboard planning, browser access, working principles | Claude Code plugin, user level, every laptop |
| `drupal` | Any Drupal project: coding standards, DDEV, impact map, PHPUnit | Claude Code plugin, on per workspace; npx for Codex |
| `drupal-contrib` | drupal.org + GitLab contribution: issues, MRs, reviews, agents | Claude Code plugin, on per workspace; npx for Codex |

Rule: a layer only uses layers below it. `drupal-contrib` → `drupal` → `core`. `core` never mentions Drupal.

## core

| Skill | Use |
|---|---|
| `somu` | Not sure which skill fits? `/core:somu <task>` names them and the order |
| `skateboard-mvp` | Plan a feature as thin usable slices |
| `reuse-first` | Check existing code, issues and MRs before building |
| `fix-root-causes` | Fix the fault, not the symptom |
| `long-term-maintainability` | Pick what the next maintainer can live with |
| `prove-it-works` | Verify the real thing, attach proof |
| `community-first` | Open source decisions |
| `browser-access` | Which browser tool, logged-in sessions, Chrome profiles |

Skills are namespaced by plugin: `/core:skateboard-mvp`.

The 5 working principles (`reuse-first` through `community-first`) are always on. `core/hooks/principles.py` adds their text to every session and every subagent at start (`SessionStart`, `SubagentStart`), about 650 tokens. As skills alone they loaded when you asked for advice but not when you handed over a task ("fix it"), which is when they matter. The skills stay the single source: the hook reads each `SKILL.md` at run time, and you can still load one by name.

`core` also ships `core/hooks/browser-focus-guard.py`. On macOS a browser call that opens a tab in front or selects one takes the keyboard from whatever you're typing in. The hook denies those calls (`playwright-cli tab-new`/`tab-select`, Playwright MCP, DevTools `new_page` without `background: true`) and asks before a headed window or attaching to your own Chrome. Needs `python3`.

## Install (once per laptop)

In Claude Code:

```
/plugin marketplace add abhisekmazumdar/somu-kit
/plugin install core@somu-kit
```

Then turn on auto-update: `/plugin` → Marketplaces → `somu-kit` → Enable auto-update. It's off by default for third-party marketplaces.


Or from a shell:

```sh
claude plugin marketplace add abhisekmazumdar/somu-kit
claude plugin install core@somu-kit --scope user
```

My writing-voice skill (`write-like-abhisek`) isn't in this repo. It's personal, so it lives in `~/.claude/skills/` on each laptop. `drupalorg-writing` and `somu` use it when it's installed and work without it.

## Drupal workspaces (drupal, drupal-contrib)

The plugins hold the skills and agents. The npx installer adds workspace instructions, a shared site table, permissions, command hooks, drupalorg-cli and tresbien MCP config, and everything for Codex.

Once per laptop, install both plugins and turn them off everywhere:

```sh
claude plugin install drupal-contrib@somu-kit --scope user   # also installs drupal
claude plugin disable drupal-contrib@somu-kit --scope user
claude plugin disable drupal@somu-kit --scope user
```

Then in each Drupal workspace:

```sh
claude plugin enable drupal@somu-kit --scope local
claude plugin enable drupal-contrib@somu-kit --scope local
npx github:abhisekmazumdar/somu-kit --plugins
```

`--scope local` writes to the git-ignored `.claude/settings.local.json`. `--plugins` removes the copied skills and agents and approves the plugins' scripts. The setting is remembered, so later runs need no flag. `--no-plugins` goes back to copies.

Use `--target codex` for Codex only. Use `--target both --plugins` for Claude Code plugins and Codex copies, or `--target both --no-plugins` for copies in both clients. `--target both` on its own keeps the workspace's previous Claude Code mode. See the [contribution toolkit README](drupal-contrib/README.md) for the full setup.

## Editing

1. Edit `<layer>/skills/<skill>/SKILL.md`.
2. Run `npm ci` in a fresh clone, then `claude plugin validate .` and `node --test tests/*.test.js installer/tests/*.test.js`.
3. Push. There's no `version` field, so every commit is an update. Laptops pick it up on the next auto-update, or `/plugin marketplace update somu-kit`. Copy-mode workspaces: re-run the npx command.

To test local changes before pushing: `claude --plugin-dir ./core --plugin-dir ./drupal --plugin-dir ./drupal-contrib`.

Paths to a plugin's own files use `${CLAUDE_PLUGIN_ROOT}` (unquoted, so permission rules match). The installer rewrites them for copies. `tests/skills.test.js` checks names, paths, layers and retired names.

## Evals: does the right skill fire?

`core/evals/` has 8 cases: 5 check that a realistic prompt loads the right skill, 3 check that unrelated prompts load none. Run them after changing a skill's description:

```sh
claude plugin eval ./core --trust-plugin --ablation none --no-publish -j 4 --max-cost-usd 5
```

Last run (2026-11-26, before the 2 voice cases moved out with `write-like-abhisek`): 10 of 10 cases passed, 2 runs each, $1.57. Results stay local in `core/evals/results/`.

Since the principles load through the hook, the 3 cases that expect a principle skill to fire (`bug-root-cause`, `verify-before-done`, `reuse-before-build`) no longer measure much: the model doesn't need to call a skill whose text it already has. `plan-feature` and `router` still matter, since `skateboard-mvp` and `somu` stay on-demand.

## Copies in other repos (cloud runs)

Cloud runs only see skills committed to their own repo. To give one a copy of a skill from here, and refresh it after a change:

```sh
scripts/sync-to-project.sh <plugin>/<skill> <path-to-project-repo>
```

## Credits

See [CREDITS.md](CREDITS.md).

## License

`core`, `drupal` and the installer: MIT ([LICENSE](LICENSE)). `drupal-contrib`: GPL-2.0-or-later ([drupal-contrib/LICENSE.txt](drupal-contrib/LICENSE.txt)), because it adapts GPL text from AI Best Practices for Drupal.
