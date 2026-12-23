---
name: drupalorg-writing
description: >
  Write any text that will be posted on drupal.org or git.drupalcode.org: issue comments, review replies, new issues, issue summaries, proposed resolutions, MR descriptions and MR inline replies. Picks the right markup (classic Drupal.org HTML or GitLab Markdown), adds the AI disclosure, applies the voice rules and leaves a draft: an MR review as pending drafts on the MR, everything else in issues/<nid>/drafts/. Use when drafting, formatting or rewriting anything for a Drupal issue queue or merge request. Not for commit messages (drupal-gitlab) or posts outside drupal.org such as LinkedIn or blogs (write-like-abhisek).
---

# Writing for drupal.org

Everything posted on drupal.org or its GitLab goes through this skill. It
writes the draft, checks it, posts it, and gives the human the link to
review it on GitLab (see "Posting" below). A delegated agent only drafts; the
main session posts what it drafted.

## What are you writing?

| Text | Markup | Structure |
|---|---|---|
| Comment on a classic issue | Drupal.org HTML: `references/classic-html.md` | Comments and replies, below |
| Comment on a migrated issue | GitLab Markdown | Comments and replies, below |
| New issue or issue summary | HTML (classic) or Markdown (migrated) | `references/issue-summary.md`, content patterns in `references/issue-queue-conventions.md` |
| MR description | GitLab Markdown | The project's MR template; `drupal-gitlab` opens the MR |
| MR inline reply | GitLab Markdown | 1 point per reply, 1-3 sentences |
| Anything in the Drupal core queue | Whatever core's `AGENTS.md` allows | See "Drupal core issues" below |

Every row ends with the AI disclosure and follows the voice rules.

**Classic or migrated?** Migrated when the URL has `/work_items/` or the body
says "Migrated from Drupal.org". Migrated queues and all MRs use GitLab
Markdown: fenced code blocks, `**bold**`, `- ` lists, `## ` headings, `>`
quotes, `#NID` for issues and `!NID` for MRs.

## Drupal core issues: core's AGENTS.md wins

Drupal core ships its own `core/AGENTS.md` (a trial since mid 2026; a
pending MR may move it to the repo root) with rules for AI-assisted
contributions. For any issue in the core queue (project `drupal`), read it
from the core checkout (`core/AGENTS.md`, else `AGENTS.md`) before drafting,
and follow it over this skill.

- If it says not to use an LLM to write drupal.org comments, issues or MR
  text: don't draft prose. Save a **fact sheet** to the drafts folder
  instead: findings, commands run and their output, `file:line` references,
  the verdict and links. The human writes the post from it.
- If it requires a fixed disclosure line, a word limit or other wording, use
  those instead of the ones below.
- If you can't find or read it, say so and produce the fact sheet.

Contrib queues follow this skill as written.

## AI disclosure — every issue, MR, and comment

Follows Drupal.org's [AI policy disclosure rules](https://www.drupal.org/docs/develop/issues/issue-procedures-and-etiquette/policy-on-the-use-of-ai-when-contributing-to-drupal#s-disclosure): if the project's issue or MR template has a designated AI disclosure section, put the statement there; otherwise append it to the end of the issue summary, comment, or MR description, after a blank line. A footnote, not a section: on GitLab it collapses under a visible "AI disclosure" toggle so it doesn't take space; on classic Drupal.org it stays one italic line (`<details>` isn't verified to survive Drupal.org's text filter). The policy link sits in the text, never in `<summary>` — clicking there toggles instead of following it; the wording after it mirrors the policy's own example ("Used … to help generate …").

Markdown (migrated queues, MR descriptions) — keep the blank lines inside `<details>`, or GitLab renders the italics and link as raw text:
```
<details><summary>AI disclosure</summary>

_Used AI to help with <uses> (<what it did>). The reasoning and positions are my own, and I reviewed everything before posting. ([Drupal.org AI policy](https://www.drupal.org/docs/develop/issues/issue-procedures-and-etiquette/policy-on-the-use-of-ai-when-contributing-to-drupal#s-disclosure))_

</details>
```

HTML (non-migrated queues):
```
<em><a href="https://www.drupal.org/docs/develop/issues/issue-procedures-and-etiquette/policy-on-the-use-of-ai-when-contributing-to-drupal#s-disclosure">AI disclosure</a>: Used AI to help with <uses> (<what it did>). The reasoning and positions are my own, and I reviewed everything before posting.</em>
```

- `<uses>` — only the ones that apply, always in this order: `research` (reading code, diffs, or threads; finding a root cause; analysing tests), `writing` (drafting this text or the issue/MR body), `code` (writing or changing code, tests, or patches). Join as "research and writing" or "research, writing and code".
- `<what it did>` — up to three concrete actions as gerunds, e.g. "reviewing the MR diff, analysing the tests, summarising the thread". Count AI work recorded earlier in `issues/<nid>/` if it shaped this post.
- Never name a tool, model, or vendor — always just "AI".
- Never repeat or expand the statement into a paragraph.
- Disclose on every post, even for minor AI help. The policy only requires it for a "significant portion" of the code or text; this toolkit is deliberately stricter.
- The policy asks for a "clear, human-written statement": the line is part of a draft the human reads and edits, like the rest of the post. Never publish it.
- An MR review left as pending drafts carries it once, at the end of its summary draft: the human submits the summary and the inline drafts together as one review (`drupal-gitlab`'s `mr_drafts.py` enforces this).

Example (review comment, migrated queue):
```
<details><summary>AI disclosure</summary>

_Used AI to help with research and writing (reviewing the MR diff, analysing the tests, summarising the thread). The reasoning and positions are my own, and I reviewed everything before posting. ([Drupal.org AI policy](https://www.drupal.org/docs/develop/issues/issue-procedures-and-etiquette/policy-on-the-use-of-ai-when-contributing-to-drupal#s-disclosure))_

</details>
```

## Voice and Tone

When the `write-like-abhisek` skill is available, all drupal.org text follows
its technical register: it's the canonical source, so apply it rather than
restating its rules. Constraints specific to issue-queue content:

- No greeting, no opener — start with the fact, status, or problem.
- Status updates are one line: "The MR functions correctly. I'm marking this as RTBC."
- When responding to reviewer feedback: be candid about position changes. If the reviewer was right, say so plainly. "You are right. I removed it." beats hedged corporate acknowledgement every time.
- A light, honest self-awareness is fine in informal review threads. "After a long back-and-forth with AI on it, I came around to agreeing with you" reads as human and direct. Don't sanitize it into bland acceptance. Mentioning AI is fine; naming a tool or model never is. The decision stays the human's ("I came around").
- No em dashes (—) anywhere in a draft. Plain ASCII punctuation in general:
  no en dashes, curly quotes, or ellipsis characters either. Use a period,
  comma or colon, straight quotes and `...`.
  Readers spot dashes as AI text, and drupal.org renders all of these as
  `â€”`-style junk. `check_text.py` (below) catches them.
- No `@`-mentions, and no asking a named person to review, unless the human
  named them. Whom to involve is their call.
- Never claim a check that didn't run. If tests, manual steps or a browser
  check weren't done, the draft says so ("Not checked: ..."). Claiming
  testing that didn't happen is on drupal.org's list of credit abuse.

## Comments and replies

For any comment, MR reply or review (for a review or status change, read
`references/issue-queue-conventions.md` section B: how reviewers phrased asks,
set status and split follow-ups):

1. Be concise and specific. Reference the relevant code, function, or line.
2. Cross-reference issues the queue's way: `[#NID]` on classic queues (see `references/classic-html.md`), `#NID` and `!MR` on GitLab. Refer to an earlier comment by its number ("the patch in #13", "per #96"); on GitLab, link the note. Never link a work item as `drupal.org/i/<iid>`: work item numbers share the node sequence, so that URL opens an unrelated node. Use `https://git.drupalcode.org/project/<project>/-/work_items/<iid>`.
3. Code goes in code markup for that surface (`<code>`/`<pre><code>` or backticks).
4. Quote an earlier comment as a blockquote instead of pasting it.
5. Bold sparingly.
6. State clearly what action you are taking or recommending.
7. If attaching a patch or MR, mention it explicitly at the end.
8. Write for any reader of the queue, not just the issue author — plain,
   high-level language, not internal jargon or a raw diff-review dump. No
   internal tracker IDs (a client's Jira ticket, an internal spec item):
   state the ask in public terms.
9. **If code changes were made, say what changed and why** — not just a list
   of fixes. Surface any non-obvious reasoning or tradeoff a reviewer would
   otherwise have to reconstruct from the diff (e.g. "used a Kernel test
   instead of Unit here because the fix touches the entity storage layer").
10. **The recommendation says what backs it.** Needs Work / RTBC / Looks
    good to me comes with what was checked, in plain words, and any doubt
    said the way a person says it. Never a confidence label ("high
    confidence", "moderate confidence"). E.g. "Tested on 11.1 with Claro,
    the pipeline is green and the summary is current. RTBC." or "The fix
    works for the reported case, but I haven't tried empty input. I think
    that needs a test before this is ready."
11. **Keep it short.** A comment is 1-4 sentences, about 80 words, unless
    it's a review list. An MR description says what changed, why, and how
    to test it: minor choices get 1 line each or wait for the review
    thread, and "Not checked" names only the checks that matter.

## Before saving: cut and scan

Check the draft against rules 8 and 11 and the Voice and Tone rules: short
sentences, concrete claims, no filler.

Then run the typography check on the saved file and fix what it reports:
```bash
python3 ${CLAUDE_PLUGIN_ROOT}/skills/drupal-gitlab/check_text.py issues/<nid>/drafts/<file>.md
```

**If `write-like-abhisek` is available:** follow its "Applying This Skill"
steps on the draft: cut it by about a third, then run its `scan.py` and fix
every error. That skill is the only style authority; don't also suggest the
external writing skills below.

**Otherwise,** add 1 line below the draft reminding the human of the 2
writing skills they can run before posting: `technical-writing` (structure,
a plain register any queue reader can follow) and `unslop` (leftover AI
writing patterns):

> **You run:** `/technical-writing` then `/unslop` on this draft before posting (Codex: `$technical-writing`, `$unslop`).

Both are reserved for explicit user invocation: never run them, read their
files, or imitate them yourself.

---

## Where the draft goes, no chat preview

- **A review of an MR on git.drupalcode.org** (findings, replies to its
  threads): pending drafts on the MR, through `drupal-gitlab`'s
  "Review an MR: pending drafts". The human reads and edits them in place,
  then clicks Submit review. Same text rules as below, in GitLab Markdown.
- **Everything else** (an issue comment, issue summary, MR description,
  a core fact sheet, anything for a security issue): a file in the issue
  directory, as below.

Do not also print a preview, rendered version, or HTML snippet in chat. The
drafts are the deliverable.

```
issues/<nid>/drafts/YYYY-MM-DD-HHmmss-<label>.md
```

- Create the directory if it does not exist: `mkdir -p issues/<nid>/drafts`
- `<label>`: a 2-4 word slug for the purpose, e.g. `review-feedback`, `issue-summary`, `mr-description`, `rtbc`
- **A reply to a comment** (the human was tagged in it, or asked to answer
  it): label it `reply-note-<id>`, from the comment's `#note_<id>` link, so
  the post later lands in that comment's thread. Find the id as in
  `drupal-gitlab`'s "Reading comments" when the human didn't give the link.
- File always uses `.md` extension
- GitLab (migrated) queues: file content is GitLab Flavored Markdown, pasted as-is.
- Drupal.org (non-migrated) queues: file content is the HTML source, pasted as-is.

Then post it (below). For text that stays a file (core, security, classic
drupal.org), tell the user only:
```
Draft saved to issues/<nid>/drafts/<filename>.md
```

## Posting

Once the draft is saved and passes the checks above, post it straight away:
no permission prompt and no waiting for "post it". The human reviews it on
GitLab through the link and edits it there, or asks for a change (`edit`). A
delegated agent (`drupal-issue-agent`) only drafts; the main session posts its
drafts the same way when its report comes back.

- **A comment on a GitLab work item or MR** (no draft state on GitLab): post
  the saved file as is with `drupal-gitlab`'s `post_note.py`. It checks the
  posted text matches the file and prints the comment's link.
  - **A reply** (a `reply-note-<id>` draft, or any answer to a comment, such
    as one the human was tagged in) goes in that comment's thread, never as a
    new comment:
    ```bash
    python3 ${CLAUDE_PLUGIN_ROOT}/skills/drupal-gitlab/post_note.py reply "<work item or MR URL>#note_<id>" issues/<nid>/drafts/<file>.md
    ```
  - **A new comment** (nothing to answer): `post_note.py new "<work item or MR URL>" <file>`.
  - **Editing a posted comment**: `post_note.py edit "<comment link>" <file>`
    after updating the draft file.
  Never `glab issue comment`/`note` or a raw `glab api` POST for these: they
  start a new top-level comment, which is how replies ended up outside their
  thread.
- **MR review:** stays pending drafts (`drupal-gitlab`'s `mr_drafts.py`); the
  human clicks Submit review. A live MR comment (`post_note.py new` on the MR
  URL) only when they ask for one instead of a review.
- **Classic drupal.org issue:** no write API. The human pastes the HTML; copy
  it with `pbcopy < <file>` when asked, and give the issue's link
  (`https://www.drupal.org/project/<project>/issues/<nid>`) to paste it at.
- **Never** in Drupal core (core's `AGENTS.md`) or for a security issue: those
  stay files (`post_note.py` refuses both).

Say in 1 line which comment you are posting and where (for a reply, the
comment it answers), then make the call.

**Always give the link.** After anything goes out, end with its link: the
`#note_<id>` link `post_note.py` prints, the MR URL for pending drafts or a
new MR. A post with no link in the reply to the human isn't finished.
