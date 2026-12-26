import type { fakeGithub } from "./correct.test.ts";
import type { GithubWriter, RowRef } from "../answers.types.ts";
import type { carryOut, checkMessage, runCommand, stepsDone } from "../ledger/record-program.ts";
import type { Ledger } from "../ledger/record.types.ts";

/** What a plan is built from: the chairman's message, its reference and words, and the reason he gave. */
export type Said = { ref: string; at: string; words: string; text: string; reason: string | undefined; row: RowRef };

/** The writes a correction makes, as named steps, and the extra fields its ledger line keeps. */
export type CorrectionPlan = { steps: (github: GithubWriter) => [string, () => Promise<void>][]; extra: Record<string, unknown> };

/** The collaborators a corrector needs: the ledger, the GitHub writer, the clock and the reroute label. */
export type CorrectorDependencies = { ledger: Ledger; github: GithubWriter; now: () => number; rerouteLabel: string };

/** One correction: the row, the message it answers, the verb and, for `withdraw`, the reason. */
export type CorrectionRequest = { row: RowRef; ref: string; as: string; reason?: string; text: string };

/** A chairman message that passed the check. */
export type AcceptedMessage = Extract<ReturnType<typeof checkMessage>, { ok: true }>;

/** A correction ready to carry out: its row, its job, its steps and the verb it is done as. */
export type PlannedCorrection = { row: RowRef; job: Parameters<typeof stepsDone>[1] & Parameters<typeof carryOut>[0]["job"]; steps: ReturnType<CorrectionPlan["steps"]>; verb: string };

/** Builds a verb's plan from what was said and the reroute label. */
export type PlanBuilder = (said: Said, rerouteLabel: string) => CorrectionPlan;

/** The options of `main`: the runCommand dependencies, and a reroute label to use instead of the vocabulary's. */
export type CorrectMainDependencies = Partial<Parameters<typeof runCommand>[0]["deps"]> & { rerouteLabel?: string; };

/** The verb and the reason of a correction, as the check reads them. */
export type VerbInput = { as: string; reason?: string; };

/** A brief to check: the row it would be written on, its text and the clock. */
export type BriefCheck = { row: RowRef; brief: string; now: number; };

/** The options of a test corrector: the GitHub fake it runs over. */
export type CorrectorOptions = { github?: ReturnType<typeof fakeGithub>; };

/** The options of the GitHub fake: the labels its row starts with and the steps that fail once. */
export type FakeGithubOptions = { labels?: string[]; failOnce?: string[]; };
