/** The evaluator of a proposal as the host has it (HEY-642): `eval run` of the installed tool, never the candidate's own, over the throwaway clone. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Writer } from "../../ticket-eval/command.types.ts";
import { parseResults } from "../../ticket-eval/results.ts";
import { runCommand } from "../../ticket-eval/run/command.ts";
import type { RunHost } from "../../ticket-eval/run/run.types.ts";
import { wallRefusal } from "../../ticket-eval/run/wall.ts";
import type { Evaluated, EvaluationAsk, Evaluator, SandboxCheck } from "./evaluator.types.ts";

const CANCELLED = 130;

/** The evaluator over `host`, printing its report through `write`, on a machine where `noSandbox` says why no sandbox can be made. */
export const hostEvaluator = (host: RunHost, write: Writer, noSandbox: SandboxCheck = wallRefusal): Evaluator => ({
  refusal: (isLive) => noSandbox() ?? (isLive && !host.isLiveOn() ? "live runs are off: set tickets.evalLive to true in the host file" : null),
  run: async (ask) => {
    const code = await runCommand(evaluationWords(ask), () => Promise.resolve(host), write);
    return evaluatedIn(ask.folder, code);
  },
});

/** What the evaluation left in `folder`, having ended with the exit `code`. */
export const evaluatedIn = (folder: string, code: number): Evaluated =>
  ({ results: parseResults(readFileSync(join(folder, "results.json"), "utf8")), isCancelled: code === CANCELLED });

/** The words of `eval run` for one evaluation: its `repo`, `base`, `candidate`, `cases`, `hypothesis`, `plan`, `folder` and `maxUsd`. */
export function evaluationWords({ repo, base, candidate, cases, hypothesis, plan, folder, maxUsd }: EvaluationAsk): string[] {
  return [
    `--repo=${repo}`, `--baseline=${base}`, `--candidate=${candidate}`, `--hypothesis=${hypothesis}`, `--plan=${plan}`, `--out=${folder}`,
    ...cases.map((key) => `--case=${key}`), ...(maxUsd === null ? [] : ["--live", `--max-usd=${maxUsd}`]),
  ];
}
