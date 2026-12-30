/**
 * The sampler's command line.
 */

import { defaultStore } from "../../otel-receiver-program.ts";
import type { Arguments, FlagsAndCauses, WindowTimes } from "../triage-sample.types.ts";
import { DEFAULT_SIZE, MS_PER_DAY } from "./draw.ts";

const WEEK_DAYS = 7;

/** Flags that take no value; every other flag takes the next argument, and `--cause` may repeat */
const SWITCHES = new Set(["json", "prompt"]);

export function parseArguments(argv: string[]): Arguments {
  const { flags, causes } = flagsAndCausesOf(argv);
  const { from, to } = timesOf(flags);
  validFlags(flags, causes);
  return {
    seed: flags.get("seed") ?? "", size: flags.has("size") ? Number(flags.get("size")) : DEFAULT_SIZE, from, to,
    store: flags.get("store") ?? defaultStore(), json: flags.has("json"),
    score: flags.get("score") ?? null, labels: flags.get("labels") ?? null, causes, prompt: flags.has("prompt"),
  };
}

function flagsAndCausesOf(argv: string[]): FlagsAndCauses {
  const flags = new Map<string, string>();
  const causes: string[] = [];
  for (let argumentIndex = 0; argumentIndex < argv.length; argumentIndex++) {
    const name = flagName(argv[argumentIndex]);
    if (SWITCHES.has(name)) flags.set(name, "true");
    else if (name === "cause") causes.push(argv[++argumentIndex] ?? "");
    else flags.set(name, argv[++argumentIndex]);
  }
  return { flags, causes };
}

/**
 * The window's ends: --from and --to as ISO times, or the week ending at `to` when they are not named. A time that is not an ISO time is thrown.
 * @param flags the parsed command line
 * @returns the window's ends
 */
function timesOf(flags: Map<string, string>): WindowTimes {
  const to = flags.has("to") ? Date.parse(flags.get("to") ?? "") : Date.now();
  const from = flags.has("from") ? Date.parse(flags.get("from") ?? "") : to - WEEK_DAYS * MS_PER_DAY;
  if (Number.isNaN(to) || Number.isNaN(from)) throw new TypeError("--from and --to take an ISO time, e.g. 2026-10-01T08:40:00Z");
  return { from, to };
}

/**
 * The flags that must hold before a draw: every ask named, and --labels and --cause not asking for what --score alone cannot answer.
 * @param flags the parsed command line
 * @param causes the cause classes --cause named
 */
function validFlags(flags: Map<string, string>, causes: string[]): void {
  if (flags.has("score") && !flags.get("score")) throw new Error("--score takes a predictions file");
  if (flags.has("labels") && !flags.get("labels")) throw new Error("--labels takes a labels file");
  if (causes.includes("")) throw new Error("--cause takes a cause class name");
  if (flags.has("labels") && !flags.has("score")) throw new Error("--labels reads the labels a score is read against: it needs --score");
  if (causes.length > 0 && flags.has("score")) throw new Error("--cause restricts the draw: it has no meaning with --score");
}

function flagName(flag: string) {
  if (!flag.startsWith("--")) throw new Error(`unexpected argument ${flag}`);
  return flag.slice(2);
}
