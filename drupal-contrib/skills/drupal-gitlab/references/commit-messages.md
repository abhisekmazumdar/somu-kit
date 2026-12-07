# Commit Messages

Drupal uses the **Conventional Commits** specification. Every commit must follow this format exactly.

---

## Format

```
{type}: #{issue-id} Short summary of the change

Optional body — explain the why, not the what.
Wrap at ~72 characters.

By: drupal-username
By: other-contributor
```

---

## Types

| Type | When to use |
|------|-------------|
| `feat` | New feature or capability |
| `fix` | Bug fix |
| `docs` | Documentation only |
| `refactor` | Code restructure without behaviour change |
| `test` | Adding or updating tests |
| `ci` | CI/CD configuration changes |
| `perf` | Performance improvement |
| `task` | Maintenance, chores, dependency updates |
| `revert` | Reverts a previous commit |

---

## Rules

- **Issue ID**: the last segment of the issue URL (e.g. `3586461` from `/-/work_items/3586461`). The numeric ID is identical whether sourced from drupal.org or GitLab — no conversion needed.
- **Credit comes from the contribution record, not from you.** Every issue links its contribution record (issue sidebar, "Contribution record"); the maintainer ticks who gets credit there and copies the final squash commit message, `By:` lines included, from it at merge. So:
  - **Contributor commits on an issue-fork branch:** write the type, issue ID and summary. Add a `By:` line only for the human you're working for; never guess other people's usernames.
  - **A maintainer committing or merging:** open the contribution record first and copy the commit message it offers. If it can't be reached, say so and ask; don't build the `By:` list from the comment thread.
- **`By:` lines**: use **Drupal.org usernames**, not GitLab usernames, email addresses, or `@username` syntax.
- **No AI credit trailers.** No `Co-Authored-By:`, `Assisted-by:`, `Signed-off-by:` or "Generated with" lines naming an AI tool (core's AGENTS.md bans them; the AI disclosure in the MR is the only attribution). Human `Co-authored-by:`/`Reviewed-by:`/`Reported-by:` lines are fine for maintainers. `check_text.py --commits` enforces this.
- **Plain ASCII**: no em or en dashes, curly quotes or ellipsis characters; drupal.org shows them as `â€”`.
- **Summary line**: imperative mood, no trailing period, ≤72 characters including the type prefix.
- **GitLab squash-merges** use the MR title as the final commit message — ensure the MR title also follows this format.

---

## Example

```
feat: #3586461 Add standardized commit message format

Drupal projects previously had no enforced commit format, making
changelogs hard to generate and contributor attribution inconsistent.
This establishes Conventional Commits as the standard.

By: alice-drupal
By: bob-drupal
```
