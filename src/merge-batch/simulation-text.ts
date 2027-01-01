/**
 * A simulation's log as lines a person reads (HEY-643). PURE.
 */
import type { Candidate, Entry, ReturnedEntry, Simulation } from "./simulator.types.ts";

/** One line for each entry of the `log`, then what `landed`, what is `waiting` and what it cost: `runnerMinutes` over `minutes` of the clock. PURE. */
export function simulationText({ log, landed, waiting, runnerMinutes, minutes }: Simulation): string[] {
  return [
    ...log.map((entry) => `  ${String(entry.at).padStart(3)} min  ${lineOf(entry)}`),
    `  landed: ${landed.flatMap(({ members }) => members.map(({ number }) => `#${number}`)).join(" ") || "nothing"}`,
    ...waiting.map(({ number, why }) => `  waiting: #${number}, ${why}`),
    `  ${runnerMinutes} runner minutes over ${minutes} minutes`,
  ];
}

const named = ({ id, base, members }: Candidate): string => `${id} (${[base, ...members.map(({ number, head }) => `#${number}@${head}`)].join(" + ")})`;

function lineOf(entry: Entry): string {
  if (entry.kind === "run") return `run ${named(entry.candidate)} on ${entry.cells.map(({ check, platform }) => `${check}/${platform}`).join(", ")}`;
  if (entry.kind === "result") return `${entry.check}/${entry.platform} of ${entry.id}: ${entry.outcome.kind}`;
  if (entry.kind === "returned") return returnedLine(entry);
  if (entry.kind === "stopped") return `stopped ${named(entry.candidate)}: the runner failed twice, ${entry.cause}`;
  if (entry.kind === "refused") return `refused ${entry.id}: ${entry.reason}`;
  return entry.kind === "restarted" ? "restarted" : `${entry.kind} ${entry.id}`;
}

function returnedLine({ member, evidence }: ReturnedEntry): string {
  const { candidate, check, platform, test, with: others, repeat } = evidence;
  const blame = others.length === 0 ? "fails alone" : `fails only with ${others.map((other) => `#${other}`).join(" and ")}`;
  return `returned #${member.number}: ${blame}; ${check}/${platform} "${test}" on ${candidate.id}. Repeat: ${repeat}`;
}
