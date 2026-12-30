import { readStore } from "../store.ts";
import type { Arguments } from "./triage-sample.types.ts";
import { parseArguments } from "./triage-sample-program/arguments.ts";
import { drawTriageSample } from "./triage-sample-program/draw.ts";
import { scored } from "./triage-sample-program/score.ts";
import { renderPrompt, renderProvenance, renderSheet } from "./triage-sample-program/sheet.ts";
import { loadLabels } from "./triage-sample-program/wake-labels.ts";

const USAGE = `usage: node src/trace/triage/triage-sample.ts --seed <text> [--size 100] [--from <iso>] [--to <iso>] [--store <path>] [--cause <class>]... [--json]
       node src/trace/triage/triage-sample.ts --score <predictions.json> [--labels <labels.json>] [--json]   (no --labels: the frozen #4074 sheet; never draws)
       node src/trace/triage/triage-sample.ts --prompt   (what a model is shown)
`;

export async function main(argv: string[] = process.argv.slice(2)) {
  try {
    const commandArguments = parseArguments(argv);
    if (commandArguments.prompt) process.stdout.write(renderPrompt(loadLabels()));
    else process.stdout.write(commandArguments.score === null ? sampled(commandArguments) : scored({ predictionsPath: commandArguments.score, labelsPath: commandArguments.labels, json: commandArguments.json }));
  } catch (error) {
    process.stderr.write(`triage-sample: ${Error.isError(error) ? error.message : String(error)}\n${USAGE}`);
    process.exitCode = 1;
  }
}

/**
 * @param commandArguments the parsed command line
 * @returns the sampler's output: it is the only mode that reads the store
 */
function sampled(commandArguments: Arguments): string {
  const sample = drawTriageSample({ events: readStore(commandArguments.store), seed: commandArguments.seed, size: commandArguments.size, from: commandArguments.from, to: commandArguments.to, causes: commandArguments.causes });
  return commandArguments.json ? `${JSON.stringify(sample, null, 2)}\n` : `${renderProvenance(sample, commandArguments)}\n\n${renderSheet(sample)}`;
}

export { allocate } from "./triage-allocation.ts";
