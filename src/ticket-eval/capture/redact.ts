/**
 * Takes secrets out of a case before it is written, then scans what is left. The secrets are the tool's one list (`monitoring/secret-text.ts`); email addresses and the
 * project's leak patterns are added here. The scan reads each line with its white space collapsed, as the tracker's leak guard does, so a match spread wide enough to
 * slip past the replacement is still refused.
 */
import type { LeakPattern } from "../../lib/guards/generic-leak-patterns.types.ts";
import { secretLines, withSecretsReplaced } from "../../monitoring/secret-text.ts";
import type { Redacted, TextChange } from "./case.types.ts";

/** An address is a person's data, not a credential, so the one secret list holds none. */
export const EMAIL_ADDRESS: LeakPattern = { name: "email address", pattern: /\b[A-Za-z0-9._%+-]+@(?!example\.)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/ };

/** What stands where a match of `name` was. It starts with `<`, which no pattern of the secret list reads as a value. */
const stand = (name: string): string => `<redacted: ${name}>`;

/**
 * The text with every secret and every match of `patterns` replaced by the name of what was there. PURE but for the secret list's file.
 * @param text what is about to be written
 * @param patterns what is taken out beside the secrets
 */
export function redact(text: string, patterns: readonly LeakPattern[]): Redacted {
  let count = 0;
  const counted = (name: string): string => {
    count += 1;
    return stand(name);
  };
  const withoutSecrets = withSecretsReplaced(text, ({ pattern, kept }) => `${kept}${counted(pattern)}`);
  let redacted = withoutSecrets;
  for (const { name, pattern } of patterns) redacted = redacted.replaceAll(new RegExp(pattern.source, `${pattern.flags}g`), () => counted(name));
  return { text: redacted, count };
}

/**
 * The names of what still matches a line of `text`, its white space collapsed.
 * @param text a redacted text
 * @param patterns what must not be there beside the secrets
 */
export function leftoverNames(text: string, patterns: readonly LeakPattern[]): string[] {
  const lines = text.split("\n").map((line) => line.replaceAll(/\s+/g, " "));
  const secrets = secretLines(lines).includes(true) ? ["secret"] : [];
  return [...secrets, ...patterns.filter(({ pattern }) => lines.some((line) => pattern.test(line))).map(({ name }) => name)];
}

/**
 * `value` with every string in it, however deep, put through `change`. PURE but for `change`.
 * @param value a string, or what `JSON.stringify` takes
 * @param change what each string becomes
 */
export function mapStrings(value: unknown, change: TextChange): unknown {
  if (typeof value === "string") return change(value);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, change));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, mapStrings(item, change)]));
}
