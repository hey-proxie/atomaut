import type { Invocation } from "../../pulls/pr-open.types.ts";
import type { TicketContext } from "./pr-open-ticket.types.ts";

/** One pull request as `pr:open` reads it to hold it. */
export type HeldPullView = Readonly<{ url: string; headRefName: string; state: string; body: string }>;

/** What `pr:open` asks of the code host to hold a pull request: read one by number or branch, and make one a draft. Each throws when it cannot. */
export type HoldHost = Readonly<{
  view: (selector: string, repository: string) => HeldPullView;
  draft: (repository: string, number: number) => void;
}>;

/** The arguments of `pr:open` with `--hold` taken out, and the reason it gave; or why the reason is no reason. */
export type TakenHold = Readonly<{ argv: string[]; reason?: string }> | Readonly<{ refusal: string }>;

/** What a hold by `pr:open` is made over. */
export type HoldRun = Readonly<{ ticket: TicketContext; host: HoldHost; git: (arguments_: string[]) => string; slug: () => string | undefined; err: (line: string) => void }>;

/** A pull request `pr:open` is to hold, and why. */
export type HoldAsk = Readonly<{ view: HeldPullView; reason: string }>;

/** A held send: why, and the send through every check. */
export type HeldSend = Readonly<{ reason: string; send: SendAdding }>;

/** A pull request a create has just opened as a draft, to be recorded as held: why, the branch it was made from and the `--repo` given. */
export type OpenedHold = Readonly<{ reason: string; branch: string; repository: string | null }>;

/** What is added to an invocation that is sent. */
export type Adding = (invocation: Invocation) => Invocation;

/** The send of an invocation through every check of `pr:open`, with what `adding` adds. */
export type SendAdding = (adding: Adding) => number;

/** The edit of a pull request with `gh pr edit` and no check of its body. */
export type SendEdit = (rest: string[]) => number;

/** An `edit` that only holds: its arguments after `edit`, and why. */
export type HoldAlone = Readonly<{ rest: string[]; reason: string; edit: SendEdit }>;
