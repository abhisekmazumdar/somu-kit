# Issue queue conventions

How experienced Drupal contributors and committers open, scope, review and
close issues. Use it to shape contrib issues, review replies and the fact
sheet for a core post. Read it when writing a new issue, an issue summary, a
review or a status change. `issue-summary.md` gives the headings; this file
says what good content under them looks like.

**Scope.** This guide is for contrib queues. For the core queue, core's `AGENTS.md` still wins (see
"Drupal core issues" in `SKILL.md`): if it forbids drafted prose, these
patterns shape the fact sheet only, and the human writes the post.

**Sources.** The patterns come from the Drupal.org issue handbook and from
reading long-running core threads. Paraphrase them; never copy an issue body.
When citing an example issue in a draft, link it and say in 1 line what it
shows. Cite only issues you opened and checked: a wrong nid misleads.

- Issue summaries: https://www.drupal.org/issue-summaries
- Issue status values: https://www.drupal.org/docs/develop/issues/fields-and-other-parts-of-an-issue/issue-status-field
- Core gates (docs, tests, accessibility, performance, usability, frontend): https://www.drupal.org/core/gates

---

## A. Opening an issue

### Title

- Says the change or the fault, not the feeling. "Entity query ignores
  access check on revision tables" beats "Access bug".
- Bugs name the symptom and where it shows. Tasks and features start with a
  verb: "Add", "Remove", "Deprecate", "Convert", "Allow".
- A `[meta]` or `[PP-1]` prefix is part of the title. `[PP-n]` means
  "postponed on n other issues"; drop it when they land.
- Retitle when the scope changes. A title that no longer matches the
  proposed resolution misleads every reader after comment 30.

### Problem/Motivation

- 1 to 3 short paragraphs. What is wrong or missing, who it hurts, why it
  matters now. Facts first, no history of how the reporter found it.
- Points at code: class, method, file. A linked line on the main branch is
  better than a description of it.
- Separates the fault from the wish. "X throws on empty input" is the
  problem; "X should accept NULL" is a resolution.
- For a feature: the use case comes first, with a concrete site or module
  that needs it. Core pushed back on features with no named consumer.

### Steps to reproduce

- Numbered, from a clean standard install. Every step is one action. The
  last step is the wrong result, then the expected one.
- If it only reproduces with a contrib module, say which and the version.
  Reviewers asked "does this happen with core alone?" first.
- "None." or "See the failing test in the MR" is fine for tasks and for
  bugs proven by a test.

### Proposed resolution

- The approach, not the diff. Name the option chosen and, in 1 line each,
  the options rejected and why. Reviewers kept asking "why not X?" when
  this was missing.
- If there is no agreement yet, list the options as numbered choices and
  say which one the author prefers. Status stays Active or Needs review,
  tagged "Needs framework manager review" or similar when a decision is
  needed from a maintainer.
- Call out BC: what is deprecated, what changes for existing sites, whether
  an update path is needed. Core issues treat a missing update path as a
  blocker, not a nit.

### Remaining tasks

- A checklist that moves. Done items get struck or removed, new ones added
  as review finds them. A stale list was a common reason for a "Needs issue
  summary update" tag.
- Name the gates that apply: tests, change record, release note snippet,
  update path, documentation.

### API, UI and data model changes

- Write "None." when there are none. An empty heading reads as "not
  checked".
- API changes that need a change record get one drafted before RTBC, linked
  from the summary.

### Splitting and meta issues

- One issue, one reviewable change. When a thread grows past one concern,
  the usual reply is "let's split X into a follow-up" and a link to the new
  issue, posted in the same comment.
- A `[meta]` issue holds the goal, the plan and a list of child issues with
  their status. It has no code. Children link back with "Parent issue".
- Big changes went in stages: a plan issue to agree on direction, then
  small child issues that each pass tests alone. Each child's summary
  restates only its slice, not the whole plan.
- A child that waits on another is `[PP-1]` and Postponed, with the blocker
  linked in the first line of the summary.
- When a meta is done or abandoned, its summary says which children landed
  and which were closed, so it stays useful as history.

---

## B. Reviews and replies

### Tone

- Short, specific, in the writer's own voice. Criticism is about the code
  and the issue, never the person. First person is normal: "I think",
  "I tested", "I'm not sure this covers X". Thanks are for something
  specific ("thanks for the steps to reproduce") or absent.
- Doubt is stated where it exists, in plain words ("Maybe that's not
  allowed?", "I think we need to check if the reset does anything first").
  Never a scored confidence label.
- Earlier comments are referred to by number: "the patch in #13", "this
  addresses #78.1". On a migrated queue or an MR, link the note instead.
- A review of a specific line quotes the diff hunk (`+++ b/path` and the
  changed lines) in a code block and comments right under it.
- One line on how you got there is fine when it saves the reader work:
  "Did some git archaeology: the reset came in #NID."
- Testing comments name what was tested on: core version, browser and
  version, the module versions that matter.
- A review is a list of concrete points, each one a thing to change or a
  question with the reason behind it. "This needs a test" says what test:
  "a kernel test that saves a revision and checks the access result".
- Disagreement names the trade-off and the deciding factor, then stops. A
  committer who disagreed usually said which maintainer role would decide.
- Blocking points are correctness, security, coding standards, failing or
  missing tests, BC breaks and unanswered reviewer threads. Mark everything
  else "Nit:" or "Not a blocker:", so it never holds the issue back.

### Status changes

- **Needs work** comes with the reason in the same comment: the failing
  test, the missing piece or the review points. Never a bare status flip.
- **Needs review** means the author thinks it is done and tests pass. Set by
  the author or by whoever just addressed feedback.
- **RTBC** is set by someone other than the author, after reading the full
  diff and checking the summary is current. The comment says what was
  checked: tests, manual steps, the summary, the change record. Word it as
  rule 10 in `SKILL.md` says: verdict, then what was checked.
- A committer moving RTBC back to Needs work lists the points and often
  tags the issue ("Needs tests", "Needs change record", "Needs issue
  summary update"). The tag is the to-do; it comes off when done.
- **Postponed (maintainer needs more info)** asks 1 clear question. Issues
  left there with no answer get closed later as "Cannot reproduce" or
  "Outdated".

### Asks committers made again and again

- Update the issue summary so a new reader does not need the whole thread.
- Add a test that fails without the fix, and show the failure. On a GitLab
  MR, run the pipeline's manual test-only job, which runs the new tests
  without the fix; in the patch era this was a test-only patch.
- Add a change record for API or behaviour changes.
- Split out the unrelated cleanup into its own issue.
- Explain why the chosen approach beats the obvious alternative.
- Check the other places with the same pattern ("is this also broken in
  X?"), then either fix them here or open a follow-up.

### Follow-ups

- A follow-up is a new linked issue, not a promise in a comment. The reply
  links it: "Opened #NID for the views integration."
- Scope cut from an issue goes to a follow-up with enough summary to stand
  alone. The original issue's summary says what moved out.
- A committer would commit with "we can do X in the follow-up" only when the
  follow-up already existed.

### Committing and closing

- The commit comment names what was committed and to which branches, and
  credits the people who did the work, reviewing and testing included.
- Duplicates close as "Closed (duplicate)" with a link to the issue that
  stays open, and the useful bits of the duplicate are summarised there.
- "Closed (works as designed)" comes with the reason and, if the design is
  arguable, a pointer to where to argue it (usually a new feature request).

---

## Using this in a draft

- New contrib issue: write `issue-summary.md`'s headings with the rules in
  section A. Problem first, approach with the rejected options, BC called
  out, Remaining tasks as a live checklist.
- Review comment: section B. Points, each with a reason; blockers apart from
  nits; status in the last line with what was checked.
- Core queue: when prose is allowed, same rules. When it isn't, the fact
  sheet follows the same order (problem, reproduction, approach, rejected
  options, BC, tasks, verdict) so the human can write the post from it.

