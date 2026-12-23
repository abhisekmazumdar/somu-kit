# Scratch sites: update paths and optional dependencies

Read this only when a test harness can't show the behavior: an update path,
an uninstall, or a module that must work with another one switched off. The
workspace site stays untouched; build a throwaway one and delete it after.

Adapted from Matt Glaman's [mstack](https://github.com/mglaman/mstack)
`drupal-engineer` skill (MIT).

## Build one

With PHP and Composer on the host, SQLite is the lightest:

```bash
composer create-project drupal/recommended-project <tmp>/site
cd <tmp>/site && composer require drush/drush
vendor/bin/drush site:install minimal -y --db-url=sqlite://localhost/sites/default/files/.ht.sqlite
```

Without them, use a throwaway DDEV project (`ddev-expert`'s new-site steps)
and `ddev delete -Oy` it afterwards. Either way it's a full Composer install:
slow on a small machine, so say so before starting.

- Run `vendor/bin/drush` directly: `php vendor/bin/drush` prints the shell wrapper and exits 0 without doing anything.
- Get one site working, with `settings.php` present, before building a second.
- Keep the SQLite path relative: an absolute temp path can pass the 128-character database name limit.
- Start `php -S` with an absolute router path: a relative one runs the first request from the wrong directory, discovery finds nothing, and the empty plugin list stays cached until the next rebuild.

## Prove a dependency is optional

Install with the other module off, rebuild caches, enable it, uninstall it,
rebuild again. Each step must work without errors.

## Run an update path

Before you doubt a failure someone reports from an upgrade, reproduce it:

1. Install the old release, then swap in the new code (`git archive <sha> | tar -x -C <module-dir>`).
2. Copy the database file between scenarios so each starts clean.
3. Log in before the swap: anonymous requests hide container failures. Add a cache-busting query string.
4. Run `drush updb`.
