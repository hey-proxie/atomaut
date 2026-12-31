/** Readers of one value of a host file: each returns the value, or its default, and refuses the host file by the name and place of the value when the value has the wrong shape. */
import { isAbsolute } from "node:path";

import type { BlockReport, Setting } from "../providers/setting-reads.types.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The `tickets` block of a host file's parsed JSON, or `{}` when it has none. It reads the host file raw, as `haiku-brief.ts` reads its key: `readHostConfig` ignores unknown keys, so `tickets` stays inert to every other reader.
 * @param host the host file's parsed JSON
 */
export const ticketsBlock = (host: unknown): Record<string, unknown> => (isObject(host) && isObject(host.tickets) ? host.tickets : {});

/**
 * A setting of a block by its name; one the block holds no key of has no value, at its own name.
 * @param report the block's report
 * @param name the setting's name
 */
export const settingOf = (report: BlockReport, name: string): Setting => report.settings[name] ?? { value: undefined, at: name };

export function positiveInteger(value: unknown, field: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || (value as number) < 1) throw new TicketSettingsRefusalError(field, `must be a whole number of 1 or more, not ${JSON.stringify(value)}`);
  return value as number;
}

export function absolutePath(value: unknown, field: string): string {
  if (typeof value !== "string" || !isAbsolute(value)) throw new TicketSettingsRefusalError(field, `must be an absolute path, not ${JSON.stringify(value)}`);
  return value;
}

/** Refuses `field` unless `pattern` compiles as a regular expression. */
export function refuseUnlessRegularExpression(pattern: string, field: string): void {
  try {
    new RegExp(pattern);
  } catch {
    throw new TicketSettingsRefusalError(field, `is not a regular expression: ${JSON.stringify(pattern)}`);
  }
}

/**
 * A state's name, without the spaces around it, which a state's name in the tracker never has; null when the host file names none.
 * @param value the setting as the host file holds it
 * @param field the setting's name, for the refusal
 */
export function stateName(value: unknown, field: string): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || value.trim() === "") throw new TicketSettingsRefusalError(field, "must be a state's name, such as \"In Progress\"");
  return value.trim();
}

/**
 * A model's or an effort's name: one word.
 * @param value the setting as the host file holds it
 * @param field the setting's name, for the refusal
 * @param fallback the word used when the host file names none
 */
export function word(value: unknown, field: string, fallback: string): string {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^[\w.-]+$/.test(value)) throw new TicketSettingsRefusalError(field, `must be one word, such as "${fallback}", not ${JSON.stringify(value)}`);
  return value;
}

/** A whole number of 0 or more read from the host file as `value`, named `field` when refused, or `fallback` when the key is absent: for a setting where 0 is "off". */
export function nonNegativeInteger(value: unknown, field: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new TicketSettingsRefusalError(field, `must be a whole number of 0 or more, not ${JSON.stringify(value)}`);
  return value as number;
}
