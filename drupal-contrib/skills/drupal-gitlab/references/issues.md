# Issues & Work Items

Drupal.org is transitioning all projects from its proprietary issue queue to GitLab work items. **Work items is the current, preferred method.** Not all projects have migrated — if `glab issue list` returns nothing, inform the user and continue without a work item.

Issue URLs use `/-/work_items/<id>` (not `/-/issues/<id>`). The iid (last URL segment) is used in all API calls.

---

## Common operations

```bash
# List issues
glab issue list -R project/<repo>

# View an issue
glab issue view <id> -R project/<repo>

# A bare /do: command (-m is required; --body is not valid)
glab issue comment <id> -m "/do:label ~state::rtbc" -R project/<repo>
```

**Comments and replies go through `post_note.py`** (SKILL.md, "Post a comment"):
`glab issue comment`/`note` always start a new top-level comment, so a reply to
someone's comment lands outside their thread. `post_note.py reply <comment-link>`
posts in the thread and prints the new comment's link.

**Do not add `create` as a subcommand to `glab issue note` or `glab issue comment`** — the correct form is `glab issue comment <id>`, not `glab issue comment create <id>`.

---

## Creating a work item

Check available labels before creating:
```bash
glab label list -R project/<repo>
```

Look up issue templates:
```bash
ls .gitlab/issue_templates/
cat ".gitlab/issue_templates/<TemplateName>.md"
```

End `/tmp/issue_body.md` with the collapsible AI disclosure, after a blank line (or fill the template's AI disclosure section if it has one) — same format as MR bodies (see [merge-requests.md](merge-requests.md)).

Create:
```bash
glab issue create \
  --title "Short descriptive title" \
  --description "$(cat /tmp/issue_body.md)" \
  --label "<label1>,<label2>" \
  --assignee "{username}" \
  -R project/<repo>
```

---

## Issue state — scoped labels

Issue workflow state is tracked via **scoped labels**. Apply them via a `/do:label` comment or the GitLab label UI.

| State | Label | When to apply |
|-------|-------|---------------|
| Changes requested | `state::needsWork` | Reviewer left feedback; MR in Draft state |
| Awaiting review | `state::needsReview` | Author addressed feedback; MR in Ready state |
| Reviewed and tested | `state::rtbc` | CI green, no open threads, ready to merge |

```bash
# Apply via comment command
glab issue comment <id> \
  -m "/do:label ~state::rtbc" -R project/<repo>
```

**Work item status widget is separate from scoped labels.** Issue status ("To do" / "In progress" / "Done") is a work item widget, not the scoped-label state above, and it doesn't follow the labels (checked 2026-12-23: `state::rtbc` items showing To do; only closing sets Done). Take the state from the label, never from the widget. It requires a GraphQL query/mutation:

```bash
# Read current status
glab api graphql --hostname git.drupalcode.org -f query='
{
  project(fullPath: "<namespace>/<repo>") {
    workItems(iid: "<issue-iid>") {
      nodes {
        id
        widgets {
          ... on WorkItemWidgetStatus {
            type
            status { id name iconName }
          }
        }
      }
    }
  }
}'
```

System-defined status GIDs follow the pattern `gid://gitlab/WorkItems::Statuses::SystemDefined::Status/<n>` — query the current status first to confirm available IDs before attempting an update via the `workItemUpdate` mutation. If permissions are insufficient, inform the user and let them set status manually in the UI.

---

## `/do:` commands

These comment commands are unique to git.drupalcode.org (full reference: `https://new.drupal.org/drupalorg/gitlab-custom-commands`):

| Command | Effect |
|---------|--------|
| `/do:fork` | Provisions the issue fork and initial branch |
| `/do:access` | Grants your account push access to an existing fork |
| `/do:label ~label1 ~label2` | Adds labels to the work item |
| `/do:unlabel ~label1` | Removes a label |
| `/do:relabel ~label1 ~label2` | Replaces all labels |
| `/do:assign @username` | Adds an assignee |
| `/do:unassign @username` | Removes an assignee |
| `/do:reassign @username` | Replaces all assignees |

Post these as comments on the work item — they are processed by the Drupal.org GitLab integration.

---

## Gotchas

- **Not all projects have GitLab work items** — some still use the legacy Drupal.org issue queue; check before assuming `glab issue list` is exhaustive
- **`glab issue comment` never replies in a thread**: use `post_note.py reply` for an answer to a comment
- **`-m` is required for `glab issue comment`**, not `--body`
- **`note` is an alias for `comment`** — both work; do not add `create` as a subcommand
- **Labels are project-configurable** — run `glab label list` to confirm the exact names before applying
