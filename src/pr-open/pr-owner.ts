/**
 * Who owns a pull request `pr-open` opens: the session the tree is stamped with, or else the session the row the body names carries.
 */
import { messageOf, flagAfter } from "./invocation-args.ts";
import { closesReferences, extractClosesDeclaration } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { REPO } from "../project/project-identity.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { worktreeOwner } from "../worktree/worktree-owner.ts";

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
export function ownerOfPr({ owner = ownerOfTree, rowLabels }: { owner?: () => string | null; rowLabels?: (number: number, repo: string) => string[]; }, { mode, body, rest, err }: { mode: string; body: string; rest: string[]; err: (line: string) => void; }): () => string | null {
  return () => {
    const stamped = owner();
    if (stamped !== null || mode !== "create" || rowLabels === undefined) return stamped;
    return rowOwnerOrNull({ body, rest, rowLabels, err });
  };
}

/**
 * The owner the named row carries, or null -- and the refusal to say why the owner is unknown, printed, when the row could not be read.
 * @param deps the pull request body, its args, the row labels reader, and the printer
 * @param deps.body the pull request body
 * @param deps.rest the args handed to `gh pr create`
 * @param deps.rowLabels reads one row's labels
 * @param deps.err prints a line
 */
function rowOwnerOrNull(deps: { body: string; rest: string[]; rowLabels: (number: number, repo: string) => string[]; err: (line: string) => void; }): string | null {
  try {
    return rowOwnerLabel(deps.body, deps.rest, deps.rowLabels);
  } catch (error) {
    deps.err(`pr-open: the tree has no ${SESSION_PREFIX}* stamp and the row it names could not be read -- ${messageOf(error)}\n`);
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
export function rowOwnerLabel(body: string, rest: string[], rowLabels: (number: number, repo: string) => string[]): string | null {
  const owners = new Set<string>();
  for (const { repo, number } of rowsNamed(body, rest)) {
    rowLabels(number, repo).forEach((label) => {
      if (label.startsWith(SESSION_PREFIX)) owners.add(label.slice(SESSION_PREFIX.length));
    });
  }
  return owners.size === 1 ? [...owners][0] : null;
}

/**
 * Every row the body's `Closes` line or the title's `owner/repo#N` names, once each. A bare `#N` is the default tracker's,
 * as in `readRegions`: a pull request in atomaut closes a row in the tracker, never an atomaut issue.
 * @param body the pull request body
 * @param rest the args handed to `gh pr <mode>`
 */
function rowsNamed(body: string, rest: string[]): { repo: string; number: number; }[] {
  const declaration = extractClosesDeclaration(body);
  const closed = declaration.kind === "closes" ? closesReferences(declaration) : [];
  const title = flagAfter(rest, "--title") ?? flagAfter(rest, "-t") ?? "";
  const titled = [...title.matchAll(/([\w.-]+\/[\w.-]+)#(\d+)/g)].map((m) => ({ repo: m[1], number: Number(m[2]) }));
  const all = [...closed.map((r) => ({ repo: r.repo ?? REPO, number: r.number })), ...titled];
  return all.filter((row, i) => all.findIndex((o) => o.repo === row.repo && o.number === row.number) === i);
}
