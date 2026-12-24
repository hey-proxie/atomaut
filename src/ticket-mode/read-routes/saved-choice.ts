/**
 * The saved choice: the model and effort a ticket is queued with, planned with and written with, read from the choice file and kept to what the board offers.
 */
import { existsSync, readFileSync } from "node:fs";
import type { RunChoice } from "../queue/queue-entries-and-outcomes.ts";
import { EFFORTS, MODELS } from "../settings-view/settings-read.ts";

/**
 * The settings' choices: the model and effort a ticket queued from now on runs with, those a ticket planned first is planned with, and those a
 * new-ticket request is written with. The writer's are absent until one is chosen, and the host file's are in force then.
 */
export type SavedChoice = RunChoice & Readonly<{ planModel: string; planEffort: string; writerModel?: string; writerEffort?: string }>;

/** The saved choice at `path`. A saved value the board no longer offers falls back, so queueing with the settings is never refused. */
export function readChoice(path: string): SavedChoice {
  const fallback: SavedChoice = { model: "opus", effort: "high", planModel: "opus", planEffort: "high" };
  return existsSync(path) ? savedChoiceOf(path, fallback) : fallback;
}

/** The choice the file at `path` saves, or `fallback` when it cannot be read or parsed. Planning is the harder job, so the fallback starts on the most capable model; the person changes either in Settings. */
function savedChoiceOf(path: string, fallback: SavedChoice): SavedChoice {
  try {
    return choiceFrom(JSON.parse(readFileSync(path, "utf8")) as Partial<SavedChoice>, fallback);
  } catch {
    return fallback;
  }
}

/** The choice `saved` names, each part kept only where the board offers it and `fallback` otherwise. A writer part is kept only while the board offers it, and is left out when nothing is chosen, so the choice names no value of its own. */
function choiceFrom(saved: Partial<SavedChoice>, fallback: SavedChoice): SavedChoice {
  const valid = (part: Exclude<keyof SavedChoice, "writerModel" | "writerEffort">, allowed: readonly string[]) => (allowed.includes(String(saved[part])) ? String(saved[part]) : fallback[part]);
  const writerModel = String(saved.writerModel);
  const writerEffort = String(saved.writerEffort);
  return { model: valid("model", MODELS), effort: valid("effort", EFFORTS), planModel: valid("planModel", MODELS), planEffort: valid("planEffort", EFFORTS),
    ...(MODELS.includes(writerModel) ? { writerModel } : {}), ...(EFFORTS.includes(writerEffort) ? { writerEffort } : {}) };
}
