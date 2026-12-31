# The host file only gains settings, and a rename takes two releases

A run keeps the version it started on for hours (ADR 0004), while the board beside it moves on, and both read one `host.json`. A migration at update cannot serve both alone, because runs on the older version read the migrated file at once. So the release before the one that wrote the file must always be able to read it.

## Decision

1. **A release only adds to the file.** A new setting is optional. A command or a board that does not know a setting says so once, ignores it and goes on. `doctor` reports it, and `config` still refuses it.
2. **A rename or a removal takes two releases.** The first reads both forms and writes the new one. A later release moves the file. The old form goes only when no live run is on a version that reads only it.
3. **`formatVersion` counts the shapes.** Each change of shape is one numbered migration in `src/install/migration/`, run once at update by the new release's code, with the file before it kept. An added setting takes no number. A migration waits while a live run is on a version that cannot read the new form.
4. **A roll-back reads a newer file as it is.** It never refuses to start over a newer format, never lowers the number and never undoes a migration.
5. **A test holds the rule.** `src/install/migration/previous-release.e2e.test.ts` runs the previous release's readers over a file this one writes, and fails a pull request that would break the runs still on that release.

## Considered options

- **Raise `schema`**, which the file already has: every version that was tried refuses any value but 1, so the first raise would stop the live runs that read it. It stays 1.
- **A host file for each version**: a setting the person changes would reach some runs and not others.
- **Drain the live runs first**, as a `Breaking:` release does: a renamed setting is not worth the runs' work.

## Consequences

- A rename is slower: its new form ships at least one release before the migration that needs it.
- A run on a checkout is judged by the release the checkout holds when the migration runs, because its commands start from that path.
- Versions up to v0.468.0 still refuse a plugin setting they do not know. `config` names the live runs on such a version before it sets one.
