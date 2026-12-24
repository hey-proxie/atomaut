// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- registers tests only; nothing here reaches `gh`, `herdr` or `git`
/**
 * ONE TEST PER CASE, THE WAY `test.each` WRITES THEM.
 *
 * `node:test` has no `each`, and the node:test shim maps only `test`, `it`, `skip`, `todo` and `only`, so `test.each` is undefined in a test
 * file. This registers each case as its own `test`, titled `title: case name`, so a failing case names itself and the rest still run.
 *
 * The body gets only the case: it must not need the test context (`t.after`, `t.skip`), because a case is not a context of its own.
 * `skip` is passed to every case, so a table whose file cannot run here shows each case as skipped, as `test.each` would.
 *
 * `register` is the call that makes each test; it defaults to `test`, and a test of this helper passes a recorder to see what would be registered.
 */
import { test } from "node:test";

/**
 * The title of one case's test: the table's title, then the case's own name.
 * @param title the table's title
 * @param c the case whose name ends the title
 * @param c.name the case's name
 */
export const caseTitle = (title: string, c: { name: string }): string => `${title}: ${c.name}`;

type Register = (name: string, options: { skip: boolean | string }, run: () => void | Promise<void>) => void;

export function testEach<C extends { name: string }>(title: string, cases: readonly C[], body: (c: C) => void | Promise<void>): void {
  testEachWith({ title, cases, body });
}

export function testEachWith<C extends { name: string }>({ title, cases, body, skip = false, register = test }: { title: string; cases: readonly C[]; body: (c: C) => void | Promise<void>; skip?: boolean | string; register?: Register }): void {
  for (const c of cases) register(caseTitle(title, c), { skip }, () => body(c));
}
