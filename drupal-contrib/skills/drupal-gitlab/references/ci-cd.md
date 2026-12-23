# CI/CD

```bash
glab ci status          # pipeline status for current branch
glab ci view            # interactive pipeline view
glab ci trace <job>     # stream full log of a specific job
```

Bare `glab ci status` (no `-b`/`-R`) infers the repo from the checked-out
branch's git remote — correct when run from inside the module directory with
the branch tracking the issue fork remote. When checking status **without**
a local checkout, using `-b <branch> -R <repo>` explicitly, remember standard
contrib MRs are pushed to the issue fork (`issue/<project>-<nid>`), not
`project/<project>` — check the fork first, since `-R project/<project>`
404s unless no fork exists. A 404 there means "wrong repo checked", not "no
pipeline ran."

Use `glab ci trace <job-name>` as the **primary tool for debugging pipeline failures** — it streams the full job log. Fetching the GitLab job page directly won't work (requires JavaScript rendering).

---

## Waiting for an MR pipeline after a push

Use `watch_pipeline.py` (next to this skill's `SKILL.md`). Take the time just
before the push, push, then watch:

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
git push <project>-<issue-id> {branch-name}
python3 ${CLAUDE_PLUGIN_ROOT}/skills/drupal-gitlab/watch_pipeline.py --project project/<project> --mr <mr-iid> --since <time from date>
```

`--branch <source-branch>` finds the open MR instead of `--mr`. It polls
every 30 seconds (`--interval`) for up to an hour (`--timeout`), then prints
the pipeline URL and a link to each failed job, marking the ones allowed to
fail. Exit code: 0 passed, 1 failed or canceled, 2 error (bad repo, glab not
logged in, or a `glab api` call still failing after `--retries`, default 3,
once the first poll worked), 3 timed out. `--since` is moved back by
`--skew` seconds (default 60) in case the local clock runs ahead of GitLab's.
In the main session, run a long watch in the background (Claude Code's
`run_in_background`), so you're told when it ends instead of blocking on it.
A sub-agent can't wait on a background job: it runs the watcher in the
foreground with `--timeout 540` and hands a still-running pipeline back to
its caller. It only reads, so it runs without a permission prompt. Keep the
path unquoted.

**Never match a pipeline on the pushed commit's SHA.** Merged-result
pipelines run on a temporary merge commit of your branch into the target
branch, so their SHA is not the one you pushed, and a SHA-matching watcher
never sees them finish. The script reads the MR's own pipeline list
(`/projects/:id/merge_requests/:iid/pipelines`) and takes the newest one
created at or after `--since`, whatever its SHA, source or ref. It covers all
3 kinds an MR can get. The `ref` column is GitLab's usual value; it varies by
host and project setup, which is one more reason not to match on it:

| Kind | `source` | `ref` | SHA |
|---|---|---|---|
| Merged-result | `merge_request_event` | `refs/merge-requests/<iid>/merge` | a merge commit, not yours |
| Detached MR | `merge_request_event` | `refs/merge-requests/<iid>/head` | your commit |
| Branch | `push` | `<branch>` | your commit |

On git.drupalcode.org (checked 2026-12-02 on 3 `project/ai` MRs), MR
pipelines ran in the issue fork with `source` `merge_request_event`, `ref` the
plain branch name and the pushed SHA.

`--project` is `project/<project>`, where the MR is open; the list still
includes pipelines that ran in the issue fork. Without `--since` it takes the
newest MR pipeline, which may be the one from before the push.

---

## Re-running CI

**`glab ci run` is blocked on git.drupalcode.org** — pipeline triggers via the API are disabled infrastructure-wide. Re-run CI by pushing a new commit:

```bash
# Push a real change
git push <project>-<issue-id> {branch-name}

# Or push an empty commit to trigger CI without changing code
git commit --allow-empty -m "ci: re-run pipeline"
git push <project>-<issue-id> {branch-name}
```

---

## Fetching job logs via the API

If `glab ci trace` is unavailable, fetch the log through the API:

```bash
# Get job ID from pipeline
JOB_ID=$(glab api --hostname git.drupalcode.org \
  "/projects/project%2F<repo>/pipelines/<pipeline-id>/jobs" \
  | python3 -c 'import sys,json; jobs=json.load(sys.stdin); [print(j["id"], j["name"]) for j in jobs]')

# Fetch the trace
glab api --hostname git.drupalcode.org \
  "/projects/project%2F<repo>/jobs/<job-id>/trace"
```

---

## Gotchas

- **`glab ci run` does not work** — pipeline triggers are blocked; use an empty commit push instead
- **Previous-major jobs:** `OPT_IN_TEST_PREVIOUS_MAJOR` alone creates manual jobs that never run; `_AUTORUN_PREVIOUS_MAJOR` makes them run. Next-major jobs usually need a `.deprecation-ignore.txt` and `DRUPAL_DEPRECATION_FILTER_CONFIG`: copy how a sibling module set it up before turning one on.
- **Never WebFetch the GitLab job page** — it requires JavaScript and will return incomplete content; use `glab ci trace` or the API endpoint instead

---

## Diagnosing what a failure means

This file only covers fetching and streaming the log. Once you have the
trace text in hand, the lookup table at
`${CLAUDE_PLUGIN_ROOT}/skills/drupal-gitlab/references/ci-failure-patterns.md`
maps common failure strings (PHPCS, PHPStan, PHPUnit, Composer, CSpell) to
their diagnosis and fix.
