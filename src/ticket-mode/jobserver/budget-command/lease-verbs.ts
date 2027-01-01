// @ts-check
/** `budget acquire`, `budget release` and `budget share`: the verbs that take, give back or resize a lease and run no command. */
import { attemptAsync } from "../../../lib/attempt.ts";
import type { Ask, BudgetRequest, CommandDependencies, Share } from "../index.types.ts";
import { LOCAL_LEASE, onConnection, shareOf } from "../share/budget-share.ts";
import { isUnderRun, shareVerb } from "../share/budget-share-verb.ts";
import { askOf, namedWait } from "./lease-ask.ts";
import { refused, usage } from "./replies.ts";
import { givesBackWords, shareWords } from "./share-words.ts";

/** `budget acquire`, over `dependencies`: a lease that outlives this process, its id on stdout, for what `request` names. */
export async function acquire(dependencies: CommandDependencies, request: BudgetRequest): Promise<number> {
  const { name, wait } = request;
  if (name === undefined || name === "") return usage(dependencies, "acquire needs --name=<what>");
  const refusal = refusedFlag(request);
  if (refusal !== null) return usage(dependencies, refusal);
  const ask = { ...askOf(dependencies, request, name), wait, detached: true };
  const share = await namedWait(dependencies, () => shareOf(dependencies, ask));
  if ("refused" in share) return refused(dependencies, share.refused);
  handOver(dependencies, share, ask);
  return 0;
}

/** Say on the stderr of `dependencies` what the `share` granted for `ask` is, and that it is kept until release; give its lease id on stdout, and leave it standing. */
function handOver(dependencies: CommandDependencies, share: Share, ask: Ask): void {
  dependencies.err(shareWords(share, ask));
  const kind = givesBackWords(ask);
  if (kind !== null) dependencies.err(kind);
  dependencies.out(share.lease);
  share.close();
}

/** Why `acquire` does not take one of the flags `elastic`, `suite` and `wide`, or null. PURE. */
function refusedFlag({ elastic, wide, suite }: BudgetRequest): string | null {
  if (elastic) return "acquire takes no --elastic: no process of it stays to ask again";
  if (suite === true) return "acquire takes no --suite: it is for a command that budget run runs";
  return wide === true ? "acquire takes no --wide: it has no scope whose quota could hold it" : null;
}

/** `budget release <lease>`, over `dependencies`, with the lease among `words`. A board that does not answer holds no lease any more. */
export async function release(dependencies: CommandDependencies, { words }: BudgetRequest): Promise<number> {
  const [, lease, ...more] = words;
  if (lease === undefined || more.length > 0) return usage(dependencies, "release needs one lease");
  if (lease === LOCAL_LEASE) return 0;
  const asked = await attemptAsync(() => onConnection(dependencies, (client) => client.release(lease)));
  if (asked.ok) return asked.value.ok ? 0 : refused(dependencies, asked.value.reason ?? `no lease ${lease}`);
  dependencies.err("budget: board not answering, so it holds no lease to release");
  return 0;
}

/** `budget share`, over `dependencies`, for what `request` names: the jobs an elastic command may have under way now. */
export async function share(dependencies: CommandDependencies, request: BudgetRequest): Promise<number> {
  const { running } = request;
  if (running === undefined) return usage(dependencies, "share needs --running=<n>");
  if (!isUnderRun(dependencies.env)) return refused(dependencies, "share is asked by a command inside budget run, and this is none");
  return shareVerb(dependencies, { ...request, running });
}
