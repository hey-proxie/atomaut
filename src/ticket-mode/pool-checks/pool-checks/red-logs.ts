// @ts-check
/** Answers red checks from their logs: an update from main, a hold, or the step the logs lead to. */
import type { FailingCheck } from "../../../plugins/contracts/code-host.ts";
import { withoutAnotherRerun } from "../../overrun/overrun-step.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { checkStep } from "../../pr-state-machine/red-check-transitions.ts";
import type { ReadCheck } from "../../pr-state-machine/red-check-transitions.types.ts";
import { readCheckWhenAnswered } from "../check-log-reading.ts";
import { notOursAnswer } from "../held-check-owners.ts";
import { checksToAnswer, updateHeld, updateOnFix } from "../held-pull-update.ts";
import type { HeadedWatch, PullAnswer } from "../pool-checks.types.ts";
import type { RedChecks } from "../pool-checks-red.types.ts";
import type { ForeignRedsRead } from "../pool-foreign-checks.types.ts";
import { withWhy } from "./head-records.ts";
import type { LogsRead } from "./red-logs.types.ts";
import { finish, perform,UNANSWERED } from "./step-answer.ts";

export async function answerRedLogs(watch: HeadedWatch): Promise<PullAnswer> {
  const { ctx: context, entry, pull, known, foreign } = watch;
  const reds = await foreign(entry, pull.url);
  const fixed = await updateOnFix({ ctx: context, entry, pull, known, reds });
  if (fixed !== null && "answer" in fixed) return fixed;
  const mended = await updateHeld({ ctx: context, entry, pull, known, reds });
  if (mended !== null) return mended;
  return answerFromLogs({ ...watch, reds, heldRecord: fixed?.held ?? known, why: fixed?.why });
}

async function answerFromLogs(given: LogsRead): Promise<PullAnswer> {
  const { ctx: context, pull: { read }, reds } = given;
  const answered = checksToAnswer(read);
  const outside = answered.filter(({ name }) => reds.names.has(name));
  const checks = await readChecksNotOutside(context, answered, reds);
  if (checks === null) return UNANSWERED;
  return answerFromRead(given, { outside, checks });
}

async function answerFromRead({ ctx: context, entry, pull, head, known, reds, heldRecord, why }: LogsRead, { outside, checks }: RedChecks): Promise<PullAnswer> {
  const own = checks.filter((check) => check.infrastructure === null);
  const infrastructure = checks.filter((check) => check.infrastructure !== null);
  const now = context.now();
  const { failedAt } = pull.read;
  const logged = checkStep(known, { on: "logs", head, reds: { own, infrastructure, outside: outside.length }, failedAt, now });
  const next = withoutAnotherRerun(logged, { known, head, answeredTo: failedAt ?? now });
  if (next.do === "hold") return { lines: [], answer: withWhy(await notOursAnswer({ ctx: context, entry, pull, head, outside, known: heldRecord, reds }), why) };
  return finish({ entry, url: pull.url, outside, step: await perform({ ctx: context, entry, known, step: next, failedAt }), previous: known });
}

export async function readChecksNotOutside(context: PoolContext, answered: readonly FailingCheck[], reds: ForeignRedsRead): Promise<ReadCheck[] | null> {
  const checks: (ReadCheck | null)[] = [];
  for (const check of answered) if (!reds.names.has(check.name)) checks.push(await readCheckWhenAnswered(context, check));
  return checks.includes(null) ? null : (checks as ReadCheck[]);
}
