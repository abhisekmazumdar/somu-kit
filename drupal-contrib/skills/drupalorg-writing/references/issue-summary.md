# Issue summary template

Drupal.org's standard issue template. Use it for a new issue and when rewriting an issue summary. Classic queues: HTML as below. Migrated queues: same headings as `## ` Markdown. Keep sections that don't apply with "None." so reviewers see they were considered.

```html
<h2>Problem/Motivation</h2>

Describe what is wrong or what is missing and why it matters.

<h2>Steps to reproduce</h2>

<ol>
  <li>Step one</li>
  <li>Step two</li>
</ol>

<h2>Proposed resolution</h2>

Describe the intended fix or approach.

<h2>Remaining tasks</h2>

<ul>
  <li>Task one</li>
</ul>

<h2>User interface changes</h2>

None. / Describe UI changes if any.

<h2>API changes</h2>

None. / Describe API changes if any.

<h2>Data model changes</h2>

None. / Describe schema/data changes if any.

<h2>Release notes snippet</h2>

None. / 1-2 sentences for the release notes, if the change needs one.
```

**Rewriting someone else's summary:** keep their text at the end under
`<h2>Original report by [username]</h2>`, unchanged, so the thread's early
comments still make sense. Credit stays with the reporter.
