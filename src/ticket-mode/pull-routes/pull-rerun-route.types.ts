import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import type { FakePull } from "../../plugins/fakes/code-host.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { Body } from "./index.types.ts";

/** A request as the route reads it: its method, its path, and its JSON body. */
export type PullRerunRequest = Readonly<{ method: string; path: string; body: Body }>;

/** What a rerun answers: the pull request, the head it was rerun at, and the names of the failed required checks whose runs were rerun. */
export type Rerun = Readonly<{ url: string; head: string; checks: readonly string[] }>;

/** What a rebase answers: the pull request, the bot asked, and the comment posted. */
export type Rebase = Readonly<{ url: string; bot: "dependabot" | "renovate"; comment: string }>;

/** The feedback of a pull request, as the code host reads it. */
export type Feedback = NonNullable<Awaited<ReturnType<CodeHost["readPullFeedback"]>>>;

/** What a rerun of one pull request's head does: the head, the names of its failed required checks, and the addresses of the runs behind them. */
export type Plan = Readonly<{ head: string; names: readonly string[]; addresses: readonly string[] }>;

/** A code host a rebase can be asked through: it reads the pull request, and comments on it. */
export type RebasingHost = Offering<CodeHost, "readPullRecord" | "commentOnPull">;

/** The dependency bots a rebase is asked of. */
export type Bot = "dependabot" | "renovate";

/** What a test's board is built from: the pull request's fields in the fake host, and the record it holds. */
export type BoardOptions = { pull?: Partial<FakePull>; record?: Partial<PullRecord> };
