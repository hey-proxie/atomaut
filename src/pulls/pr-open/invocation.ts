/** The invocation that is checked and sent: read from the arguments, and with the After-merge lines of a ticket run named in its body. */
import { editRepository } from "../../pr-open/edit-repository.ts";
import { EXIT_NOTHING_SENT } from "../../pr-open/exit-codes.ts";
import { defaultGit } from "../../pr-open/git-and-row-reads.ts";
import { bodyFromArguments, flagAfter, usage, withBody } from "../../pr-open/invocation-arguments.ts";
import { otherRepositoryOf } from "../../pr-open/tree-and-author-refusals/other-repository.ts";
import { withAfterMergePart } from "../../ticket-mode/after-merge/body-part.ts";
import type { TicketContext } from "../../ticket-mode/pull-opening/pr-open-ticket.types.ts";
import type { BodyAndRest, Invocation, InvocationDependencies, Refusal } from "../pr-open.types.ts";

/**
 * The invocation `main` checks and sends: the mode, the body, the args `gh` is handed, and the repository a row's
 * Region opens the pull request in (agent-org#753: a row whose Region names another repository opens its pull request
 * THERE, so the branch is asked of that repository), or the refusal to send it with: `create`/`edit` is the only mode,
 * and --body or --body-file is required -- this wrapper checks the body before gh sends it, and cannot check a body it
 * was never given. An `edit` also has its repository settled here (HEY-593).
 * @param argv the CLI's arguments
 * @param dependencies the readers the invocation is asked of
 */
export function invocationOf(argv: string[], dependencies: InvocationDependencies): Invocation | Refusal {
  const [mode, ...given] = argv;
  if (mode !== "create" && mode !== "edit") return { refusal: usage() };
  const body = bodyFromArguments(given);
  if (body === null) return { refusal: `pr-open ${mode}: --body or --body-file is required -- this wrapper checks the body before gh sends it, and cannot check a body it was never given. Use \`gh pr ${mode}\` directly, unguarded, for an interactive editor session.\n` };
  const placed = mode === "edit" ? editRepository(given, dependencies.git ?? defaultGit) : { rest: given };
  if ("refusal" in placed) return { refusal: `${placed.refusal}\n`, exitCode: EXIT_NOTHING_SENT };
  const crossRepository = otherRepositoryOf({ mode, rest: given, body, ...dependencies });
  return { mode, body, crossRepo: crossRepository, rest: crossRepository !== null && flagAfter(given, "--repo") === null ? [...placed.rest, "--repo", crossRepository] : placed.rest };
}

/**
 * The invocation with every After-merge line of a ticket run's ticket named in its body (HEY-343), before any check, so each reads the body that is sent. A changed body is sent as `--body`, and the
 * worker's file is not rewritten; an unchanged one leaves the args as they were.
 * The verify stamp alone is read against the body as given: it holds the hash of the body the worker verified, and the part added here is in no file the worker could verify.
 * @param invocation the invocation as given
 * @param ticket the ticket run's context, absent outside one
 */
export function namingAfterMerge<T extends BodyAndRest>(invocation: T, ticket: TicketContext | undefined): T | Refusal {
  if (ticket?.afterMerge === undefined) return invocation;
  const sent = withAfterMergePart(invocation.body, ticket.afterMerge, ticket.keywords);
  if ("refusal" in sent) return sent;
  if (sent.body === invocation.body) return invocation;
  return withBody(invocation, sent.body);
}
