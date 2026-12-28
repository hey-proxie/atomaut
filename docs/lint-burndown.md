# The lint rules

`npm run lint` checks `src/`, `scripts/`, `plugins/`, `ui/`, `package.json` and `eslint.config.ts` against `@hey-proxie/clean-code-lint`. No report is recorded as accepted: `eslint-suppressions.json` is empty and stays empty. `npm run lint:report` prints the current counts.

## The rules still to adopt

The rules that are off are named in `lint-rules-to-adopt.json`. A pull request that adopts one fixes its reports and takes it off the list. A test refuses a rule added to the list, except in a change that also moves the lint package to another version, because a new version brings rules the tree has never been held to.

| Rule | Reports | What it waits for |
|---|---|---|
| `simple-import-sort/imports`, `simple-import-sort/exports` | 6,118 | ESLint fixes them. |
| `unicorn/numeric-separators-style`, `consistent-conditional-object-spread`, `switch-case-braces`, `relative-url-style`, `prefer-type-literal-last`, `no-leading-empty-lines`, `escape-case`, `no-zero-fractions`, `consistent-json-file-read` | 3,404 | ESLint fixes all but 3. |
| `package-json-order/order-properties`, `package-json/sort-collections` | 19 | ESLint fixes them. |
| `@typescript-eslint/no-non-null-assertion` | 4,328 | Each `!` becomes a check, or a type that is never empty. 3,651 are in tests. |
| `unicorn/import-style` | 2,191 | `node:path` and its like are imported whole. |
| `@typescript-eslint/no-explicit-any` | 1,732 | Each `any` gets its real type. |
| `no-duplicate-imports`, `@typescript-eslint/consistent-type-imports` | 488 | Imports of one module are joined, and types are imported as types. |
| `unicorn/no-barrel-files` | 28 files | Each importer names the file that defines what it takes. |
| `@typescript-eslint/no-require-imports` | 4 | All in `src/ticket-mode/memory-folder/preload.ts`, which is installed as CommonJS and so needs `require`. |
| `no-regex-spaces` | 34 | ESLint fixes them. |
| `clean-code/max-files-per-directory` | 29 folders | The files of each folder are grouped into folders of their own. |
| `clean-code/filename-matches-module` | 21 files | Done with the folders, since both move files. |

`max-lines` is on at 500 lines, not the package's 200 (`LONGEST_FILE` in `eslint.config.ts`). 1,213 files are between the two. The limit comes down once they are split.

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
