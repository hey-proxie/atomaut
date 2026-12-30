/** The causes the tree declares, each with the files among the scanned ones that name it. */
import ts from "typescript";

import type { CauseEntry, DeclaredCause, FileEntry } from "./gh-call-inventory.types.ts";
import { isString, parse } from "./parsed-source.ts";
import { SOURCE_FILE, sourceFiles } from "./scanned-files.ts";

/** The folder whose modules declare the tool's causes. */
const CAUSE_DECLARATIONS = "src/failures/cause-declaration/";

export function causesOf(root: string, files: Record<string, FileEntry>): Record<string, CauseEntry> {
  const declared = declaredCauses(root);
  const causes: Record<string, CauseEntry> = {};
  const literals = new Map(Object.keys(files).filter((file) => SOURCE_FILE.test(file)).map((file) => [file, literalsOf(root, file)] as const));
  for (const { cause, group } of declared) {
    causes[cause] = {
      group,
      namedIn: Object.keys(files).filter((file) => !file.startsWith(CAUSE_DECLARATIONS) && literals.get(file)?.has(cause)),
    };
  }
  return causes;
}

/**
 * The causes the modules of {@link CAUSE_DECLARATIONS} declare, by name and group, read off their `declareCause("name", GROUPS.X, ...)` calls rather than by importing
 * them: `cause-declaration.ts`, which gathers them, reads `.agent-org/project.json` and loads a plugin when it is evaluated, which a scan must not do. A declaration carries no event
 * field, so the lookup is the files that name the cause.
 *
 * @param root the tree whose declarations are read
 */
function declaredCauses(root: string): DeclaredCause[] {
  const found: DeclaredCause[] = [];
  const declaring = sourceFiles(root).filter((file) => file.startsWith(CAUSE_DECLARATIONS));
  for (const file of declaring) collectDeclaredCauses(parse(root, file), found);
  return found;
}

function collectDeclaredCauses(node: ts.Node, found: DeclaredCause[]): void {
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "declareCause") {
    const declared = declaredCauseOf(node);
    if (declared !== null) found.push(declared);
  }
  ts.forEachChild(node, (child) => collectDeclaredCauses(child, found));
}

function declaredCauseOf(call: ts.CallExpression): DeclaredCause | null {
  const [name, group] = call.arguments;
  const isNamedAccess = name !== undefined && isString(name) && group !== undefined && ts.isPropertyAccessExpression(group);
  return isNamedAccess ? { cause: name.text, group: group.name.text } : null;
}

/**
 * Every string literal in a file, as a set, for "does this file name that cause".
 *
 * @param root the tree the file is in
 * @param file the file's path from `root`
 */
function literalsOf(root: string, file: string): Set<string> {
  const out = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (isString(node)) out.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(parse(root, file));
  return out;
}
