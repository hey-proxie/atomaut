/**
 * Who owns a pull request `pr-open` opens: the session the tree is stamped with, or else the session the row the body names carries.
 */
import { messageOf, flagAfter } from "./invocation-arguments.ts";
import type { OwnerCall, OwnerSeams, RowLabelsReader, RowOwnerDependencies, RowRef, OwnerRead } from "./pr-owner.types.ts";
import { closesReferences, extractClosesDeclaration } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { REPO } from "../project/project-identity.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { worktreeOwner } from "../worktree/worktree-owner-program.ts";

/**
 * The owner `sendToGitHub` labels with: the tree's stamp when there is one (unchanged), else the named row's. Reading the
 * row costs an API call, so it is asked only of a tree with no stamp and only for a create, and a failure to read it is
 * PRINTED and leaves the PR unlabelled -- as it was before this -- rather than guessing from the rows that did answer.
 * @param deps the stamp reader and the row labels reader
 * @param deps.owner reads the tree's stamp, or null
 * @param deps.rowLabels reads one row's labels
 * @param call the create or edit being sent
 * @param call.mode `create` or `edit`
 * @param call.body the pull request body
 * @param call.rest the args handed to `gh pr <mode>`
 * @param call.err prints a line
 */
export function ownerOfPr({ owner = ownerOfTree, rowLabels }: OwnerSeams, { mode, body, rest, err }: OwnerCall): OwnerRead {
  return () => {
    const stamped = owner();
    if (stamped !== null || mode !== "create" || rowLabels === undefined) return stamped;
    return rowOwnerOrNull({ body, rest, rowLabels, err });
  };
}

/**
 * The owner the named row carries, or null -- and the refusal to say why the owner is unknown, printed, when the row could not be read.
 * @param dependencies the pull request body, its args, the row labels reader, and the printer
 * @param dependencies.body the pull request body
 * @param dependencies.rest the args handed to `gh pr create`
 * @param dependencies.rowLabels reads one row's labels
 * @param dependencies.err prints a line
 */
function rowOwnerOrNull(dependencies: RowOwnerDependencies): string | null {
  try {
    return rowOwnerLabel(dependencies.body, dependencies.rest, dependencies.rowLabels);
  } catch (error) {
    dependencies.err(`pr-open: the tree has no ${SESSION_PREFIX}* stamp and the row it names could not be read -- ${messageOf(error)}\n`);
    return null;
  }
}

/**
 * The session that stamped the tree this is running in, or null. Separated from `labelAfterCreate` so that
 * function stays pure and testable without a filesystem -- the same split `armAfterCreate` has.
 */
export function ownerOfTree(): string | null {
  try {
    return worktreeOwner(process.cwd());
  } catch {
    return null;
  }
}

/**
 * #3639: THE ROW A PULL REQUEST NAMES CARRIES ITS OWNER, for a tree nobody stamped.
 *
 * `.a11y-owner` is written by `row-claim` into the product repository's trees (260 of 278 stamped, measured
 * 2026-10-05) and by nobody into agent-org's, which are made by hand with `git worktree add` (5 of 207). The
 * fact is written down elsewhere, though: the PR's `Closes` line (or its title) names the row, and the row
 * carries `session:<owner>`. This reads it.
 *
 * NOTHING IS INVENTED, the same ruling as `labelAfterCreate`'s. The result is one owner or null: no row named, a row
 * with no `session:` label, or the rows between them naming two different sessions all yield null, because the wrong
 * session woken for a red check is worse than the unlabelled PR that already costs `product-manager` a turn.
 *
 * @param body the pull request body
 * @param rest the args handed to `gh pr create`; `--title` is read
 * @param rowLabels the labels of one row; a throw is the caller's
 */
export function rowOwnerLabel(body: string, rest: string[], rowLabels: RowLabelsReader): string | null {
  const owners = new Set<string>(rowsNamed(body, rest).flatMap(({ repo, number }) => rowLabels(number, repo))
    .filter((label) => label.startsWith(SESSION_PREFIX))
    .map((label) => label.slice(SESSION_PREFIX.length)));
  return owners.size === 1 ? [...owners][0] : null;
}

/**
 * Every row the body's `Closes` line or the title's `owner/repo#N` names, once each. A bare `#N` is the default tracker's,
 * as in `readRegions`: a pull request in atomaut closes a row in the tracker, never an atomaut issue.
 * @param body the pull request body
 * @param rest the args handed to `gh pr <mode>`
 */
function rowsNamed(body: string, rest: string[]): RowRef[] {
  const declaration = extractClosesDeclaration(body);
  const closed = declaration.kind === "closes" ? closesReferences(declaration) : [];
  const title = flagAfter(rest, "--title") ?? flagAfter(rest, "-t") ?? "";
  const titled = title.matchAll(/([\w.-]+\/[\w.-]+)#(\d+)/g).map((m) => ({ repo: m[1], number: Number(m[2]) })).toArray();
  const all = [...closed.map((r) => ({ repo: r.repo ?? REPO, number: r.number })), ...titled];
  return all.filter((row, i) => all.findIndex((o) => o.repo === row.repo && o.number === row.number) === i);
}
