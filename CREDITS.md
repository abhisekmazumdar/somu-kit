# Credits

What somu-kit borrows from other work. Text adapted from a source keeps its
copyright; ideas reworded in my own words are credited too.

## Adapted text

| Skill | Source | License |
|---|---|---|
| `core/fix-root-causes` | [cursor/plugins `pstack`](https://github.com/cursor/plugins/tree/main/pstack) `principle-fix-root-causes`, adapted | MIT, Copyright (c) 2026 Lauren Tan |
| `core/prove-it-works` | [cursor/plugins `pstack`](https://github.com/cursor/plugins/tree/main/pstack) `principle-prove-it-works`, adapted | MIT, Copyright (c) 2026 Lauren Tan |
| `drupal-contrib/drupal-gitlab` (`SKILL.md`, `references/`) | [AI Best Practices for Drupal](https://www.drupal.org/project/ai_best_practices) `skills/drupal-gitlab` (Christoph Breidert, Angie Byron and contributors), adapted | GPL-2.0-or-later. This is why `drupal-contrib` is GPL-2.0-or-later |

## Ideas, reworded

| Where | Idea | Source | License |
|---|---|---|---|
| `core/` principle skills | 1 rule per short skill | pstack (Lauren Tan) | MIT |
| `core/skateboard-mvp` | Making sense of MVP: skateboard, bicycle, car | [Henrik Kniberg](https://blog.crisp.se/2016/01/25/henrikkniberg/making-sense-of-mvp) | n/a (no text copied) |
| `core/skateboard-mvp` ticket hand-off | Thin end-to-end tickets with "Blocked by", shown for approval before publishing | [mattpocock/skills](https://github.com/mattpocock/skills) `to-tickets` (Matt Pocock) | MIT |
| `drupal-contrib/drupal-issue-plan` Step 2 | 1 numbered round of questions, each with a recommended answer | mattpocock/skills `grilling` | MIT |
| `drupal-contrib/agents/drupal-issue-agent` A7 | Review on 2 separate axes | mattpocock/skills `code-review` | MIT |
| `drupal-issue-agent` A7, `prove-it-works` | Evidence before claims; no proof means not done | [obra/superpowers](https://github.com/obra/superpowers) `verification-before-completion` (Jesse Vincent) | MIT |
| `core/somu` | A router that maps a task to skills and their order | pstack `poteto-mode` | MIT |
| `drupal-contrib` MR rules | Draft MR = Needs work, ready = Needs review; never `@`-mention unprompted; merge only when asked | ai_best_practices `drupal-gitlab`, #3588947 | GPL-2.0-or-later |
| `drupal-gitlab` commit messages | Take credit from the contribution record, don't guess `By:` lines | ai_best_practices #3583245 | GPL-2.0-or-later |
| `check_text.py`, `drupalorg-writing` | Plain ASCII on drupal.org, checked by a script | ai_best_practices #3582978 | GPL-2.0-or-later |
| `security-issues.md` | Commit messages that don't disclose; verify Security Team claims | ai_best_practices #3589012 | GPL-2.0-or-later |
| `drupal-issue-start`, `drupal-issue-agent` | No code on an issue assigned to someone else, closed or waiting for a decision; read earlier attempts; maintainers agree to a rewrite first; tie each hunk to the issue; extend existing tests; run core's test-only job | [tresbientech/agent-plugins](https://github.com/tresbientech/agent-plugins) `drupal-contrib` 1.0.3 (Très Bien Tech) | MIT |
| `drupal-gitlab/mr_drafts.py`, A11 | A review left as pending GitLab draft notes, anchored to diff lines, sent as a JSON body | [mglaman/mstack](https://github.com/mglaman/mstack) `drupalorg-mr-review` (Matt Glaman) | MIT |
| `drupal-coding-standards/references/drupal-gotchas.md`, `drupal-phpunit` (`references/scratch-site.md`), `php-changes.md` previous-major notes | Drupal facts no linter catches; scratch sites for update paths and optional dependencies | mstack `drupal-engineer` | MIT |
| `drupal-gitlab` references, `drupal-repo-setup`, `drupalorg-writing` | Fork membership as the push check, drupalbot's issue branch, stale merge status, CI job variables, work item links | mstack `drupalorg-workflow`, `drupalorg-writing` | MIT |
