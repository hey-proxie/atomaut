# The lint rules

`npm run lint` checks `src/`, `scripts/`, `plugins/`, `ui/`, `package.json` and `eslint.config.ts` against `@hey-proxie/clean-code-lint`. No report is recorded as accepted: `eslint-suppressions.json` is empty and stays empty. `npm run lint:report` prints the current counts.

## The rules still to adopt

The rules that are off are named in `lint-rules-to-adopt.json`. A pull request that adopts one fixes its reports and takes it off the list. A test refuses a rule added to the list, except in a change that also moves the lint package to another version, because a new version brings rules the tree has never been held to.

| Rule | Reports | What it waits for |
|---|---|---|
| `clean-code/filename-matches-module` | 2 files | `jobserver/budget-host.ts` and `jobserver/budget-command/run-ask.ts`, in `src/ticket-mode/`, are renamed once HEY-614, which changes them, has merged. |
| `import-x/no-cycle` | 92, in 86 files | The two circles left, of the pool and of the row claims, each end in a pull request of their own. |
| `unicorn/custom-error-definition` | 122, in 71 files | An error's class is renamed to end in `Error`, and says its `name`. What reads an old name is looked for first. |
| `unicorn/no-process-exit` | 134, in 75 files | A module throws or returns, and only a script ends the process. It changes how programs end, so it goes a few programs at a time. |

`max-lines` is on as the package has it: 300 lines in a program file, and 500 in a test file.

To see a rule's reports: `npx eslint --rule '{"clean-code/filename-matches-module": "error"}' src scripts plugins ui`.

## When a rule looks wrong for a line

1. Read the rule's page. It says what the rule is for, and often shows the shape it wants.
2. Change the code to that shape.
3. If the rule has a setting for the case, set it in `eslint.config.ts`, with a comment that says why.
4. If it has no such setting, turn the rule off in `eslint.config.ts` for the files it is wrong for, named one by one, with a comment that says why.

No comment turns a rule off. `eslint-disable` does nothing here (`noInlineConfig`), and it is refused, as are `@ts-ignore`, `@ts-expect-error` and `@ts-nocheck`.

## Where two rules meet

- A type lives in the `.types.ts` file beside the code (`x.types.ts`), or in the folder's `index.types.ts` when several files share it.
- A function published in `package.json` under `exports` keeps its name and the order of its arguments, because other projects call it. `src/packaging/documentation/published-names.test.ts` holds this.
- A command is a script that starts it and a module that holds its code. The script is `src/commands/<folder>/<name>-cli.ts`, and `COMMAND_TABLE` in `src/commands.ts` names it and says what it does. A file that a host unit, a workflow or the `gh` wrapper starts by path keeps that path as the script, and its code is in `<name>-program.ts` beside it. A module passes its script's URL to `refuseUnknownFlags` as `entry`; with its own URL no flag would be refused.
- A name that is stored or read elsewhere, such as a file a host unit starts by path, keeps its spelling.
