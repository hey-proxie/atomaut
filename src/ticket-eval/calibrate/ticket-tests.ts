/**
 * Whether a set-aside test belongs to the case's own ticket: its file is one the merged work changed, and the test is new there or its source differs from the pre-work version. The two versions are
 * read with TypeScript, and the calls that carry the test's title are compared. A title that cannot be found in both counts as the ticket's. PURE.
 */
import ts from "typescript";

import type { SetAside } from "../run/scoring/scoring.types.ts";
import { keyOf } from "../run/scoring/test-report.ts";
import type { TicketSources } from "./calibrate.types.ts";

/** The first of `setAside` that `sources` show to be the ticket's, or null. */
export function ticketTestAmong(setAside: readonly SetAside[], sources: TicketSources): SetAside | null {
  return setAside.find((test) => sources.heldOutFiles.includes(test.file) && isChanged(test, sources)) ?? null;
}

function isChanged(test: SetAside, { names, before, after }: TicketSources): boolean {
  const name = names.get(keyOf(test))?.name;
  if (name === undefined || test.title === "") return true;
  const was = callsTitled(before(test.file), name);
  return was === "" || callsTitled(after(test.file), name) !== was;
}

/** The text of every call in `source` whose first argument is the string `title`, or "" when there is none. */
function callsTitled(source: string | null, title: string): string {
  if (source === null) return "";
  const file = ts.createSourceFile("test.ts", source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isTitle(node.arguments[0], title)) found.push(node.getText(file));
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found.join("\n");
}

const isTitle = (argument: ts.Expression | undefined, title: string): boolean => argument !== undefined && ts.isStringLiteralLike(argument) && argument.text === title;
