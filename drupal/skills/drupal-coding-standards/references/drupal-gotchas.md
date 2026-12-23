# Drupal gotchas

Facts about Drupal that change what the code should be, the kind PHPCS and
tests don't catch. One line each: the fact, then what to do. Read only the
section for the area a diff touches (see the parent `SKILL.md`).

Many come from Matt Glaman's [mstack](https://github.com/mglaman/mstack)
`drupal-engineer` skill (MIT), rewritten for this kit.

## Caching and access

- Missing cache tags or contexts on output that varies by data is a production bug, not a performance one: every render array or response that varies needs them.
- Cache contexts say how Drupal keys its own cache, not whether a response can be shared: a CDN or reverse proxy keys on the URL alone and runs no access check. A route that needs a permission varies by who asked, even with no contexts; never mark it `Cache-Control: public`.

## State, key-value and config

- State is a cache collector: the first `get()` in a request loads every cached State value, and later reads use that copy. A value that must reflect a save from another request in the same run (a revision a form compares) belongs in a key-value collection.
- Config import doesn't check schema constraints unless the config entity is `FullyValidatable`. A rule that must hold on import needs a `ConfigEvents::IMPORT_VALIDATE` subscriber.
- A config schema `sequence` may use named (string) keys: it's backed by `ItemList`. Don't flag it as a bug.

## Services and plugins

- Inject services; never call `\Drupal::service()` in a class that can take the service through its constructor.
- A service that needs an optional module: register it in the service provider's `register()`, only when `container.modules` has that module. Not in `services.yml` with an `alter()` that removes it (Symfony loads the class first), and not from a second YAML file.
- Plugin derivatives set their own label, as core's derivers do; never fall back to the base plugin's label.

## Logging

- Drupal has no log-level threshold: dblog and syslog write every severity, so lowering a message's level doesn't cut volume. Remove the log, or log only when the condition changes.

## Drush commands

- `name` is a reserved logger context key (it replaces the level label): use another key.
- After editing a command class, run `drush cr` before trusting a "no commands defined" error.
- A required prompt under a pipe fails with a bare "Required.": guard interact hooks with `stream_isatty(STDIN)`.

## Update hooks and releases

- No `hook_update_N` or post-update hooks before a module's first stable release: a pre-release schema can change without an upgrade path. New config keys ship in `config/install` or `config/optional` only, code reads a missing key as its default, and each new key goes in the release notes. Reviewing an alpha, beta or RC module, don't ask for an update hook.
- A removed service class breaks the stored container on update: logged-in requests return 500 with a false `ServiceCircularReferenceException` (a missing class throws `\Error`, which `Container::get()` doesn't reset on). `drush updb` and `update.php` flush the container; a hook run with `--no-cache-clear` or called directly needs `\Drupal::service('kernel')->invalidateContainer()`.
- Dropping a core major that's out of security support is fine in a patch release or RC: Composer keeps those sites on the last release they can install. Say so in the release notes; it isn't a semver break.
