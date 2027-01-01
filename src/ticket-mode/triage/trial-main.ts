// @ts-check
/**
 * Triage over a folder of notes sorted by hand, with nothing filed (HEY-675): it has no tracker writer and no board client, and writes `run.json` and `comparison.md` into `--out`.
 *
 *   node src/ticket-mode/triage/trial-main.ts --notes=<folder> --goal=<file> --clones=<folder> --at=<time> --max-usd=<n> --out=<folder> [--open-tickets=<file>]
 *
 * With `--again` it words `comparison.md` once more from `run.json`, with no model asked.
 */
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { loadedCodeHost } from "../../plugins/activation/code-host-slot.ts";
import { realExecAsync } from "../../plugins/programs/real-seams.ts";
import { comparison } from "./comparison.ts";
import { runTriage } from "./run.ts";
import { confinedReader } from "./second-reader.ts";
import { claudeSessions } from "./sessions.ts";
import { fileAt, layOut } from "./snapshot.ts";
import type { Seams, TriageAsk, TriageResult } from "./triage.types.ts";
import { handSortingIn, mergedIn, notesIn, repositoriesIn } from "./trial-inputs.ts";
import type { Asked, TextOptions, TrialOptions } from "./trial-main.types.ts";

const OPTIONS = ["notes", "goal", "clones", "at", "max-usd", "out", "open-tickets"] as const;

/** The options of `commandArguments`; throws for a required one that is missing. */
function optionsOf(commandArguments: readonly string[]): TrialOptions {
  const { values } = parseArgs({ args: [...commandArguments], options: { ...textOptions(), again: { type: "boolean" } } });
  const missing = OPTIONS.filter((name) => name !== "open-tickets" && (values as Partial<TrialOptions>)[name] === undefined);
  if (missing.length > 0) throw new Error(`missing: ${missing.map((name) => `--${name}`).join(", ")}`);
  return values as unknown as TrialOptions;
}

async function runOf(options: TrialOptions): Promise<TriageResult> {
  await mkdir(options.out, { recursive: true });
  const result = await runTriage(await askOf(options), logged(hostSeams(), join(options.out, "sessions.jsonl")));
  const { out } = options;
  await writeFile(join(out, "run.json"), JSON.stringify(result, null, 1));
  return result;
}

const textOptions = (): TextOptions => Object.fromEntries(OPTIONS.map((name) => [name, { type: "string" }])) as TextOptions;

/** `seams` with every session's prompt and answer added to the file at `path`, so that a run that is cut loses none it paid for. */
function logged(seams: Seams, path: string): Seams {
  return {
    ...seams,
    judge: (prompt, folder, maxUsd) => kept(path, { stage: "judge", prompt }, seams.judge(prompt, folder, maxUsd)),
    group: (prompt, maxUsd) => kept(path, { stage: "group", prompt }, seams.group(prompt, maxUsd)),
    secondRead: (prompt, folder) => kept(path, { stage: "second", prompt }, seams.secondRead(prompt, folder)),
  };
}

/** Adds what was `asked` and the answer `reply` brings to the file at `path`, and gives the answer on. */
async function kept<Reply>(path: string, asked: Asked, reply: Promise<Reply>): Promise<Reply> {
  const answer = await reply;
  await appendFile(path, `${JSON.stringify({ ...asked, answer })}\n`);
  return answer;
}

/** What the run is asked, read from the files the `options` name. */
async function askOf(options: TrialOptions): Promise<TriageAsk> {
  const { goal, clones, at, notes } = options;
  const repositories = await repositoriesIn(clones, at);
  const merged = await readFile(join(notes, "merged.txt"), "utf8");
  const openTickets = options["open-tickets"] === undefined ? "[]" : await readFile(options["open-tickets"], "utf8");
  return {
    notes: await notesIn(notes), goal: await readFile(goal, "utf8"), repositories, mergedBefore: at, maxUsd: Number(options["max-usd"]),
    merged: mergedIn(merged, repositories, at), openTickets: JSON.parse(openTickets) as TriageAsk["openTickets"],
  };
}

/** The run's seams, on this host's sessions, code host and clones. */
function hostSeams(): Seams {
  return { ...claudeSessions(realExecAsync), layOut, fileAt, secondRead: confinedReader(), readPullMerge: async (url) => (await loadedCodeHost().readPullMerge?.(url)) ?? null };
}

const options = optionsOf(process.argv.slice(2));
const result = options.again === true ? JSON.parse(await readFile(join(options.out, "run.json"), "utf8")) as TriageResult : await runOf(options);
const words = comparison(await notesIn(options.notes), result, await handSortingIn(options.notes));
await writeFile(join(options.out, "comparison.md"), `${words}\n`);
process.stdout.write(`${words}\n`);
