// @ts-check
import { parseWaits } from "../holds/wait-condition.ts";
import { isItemWait } from "../wait-condition/declared-waits.ts";
import type { ParsedCheck } from "./ruling-check.types.ts";

/** The grace a ruling gets before a failing check is offered, in minutes: the ruling's own to override (`--grace=`). */
export const DEFAULT_GRACE_MINUTES = 20;
const ROW_BODY = "no-open-row-body-matches";
const PR_LABEL = "no-open-pr-label";
const ROW_LABEL = "no-open-row-label";
const EXCEPT = /\s+except\s+((?:#\d+(?:\s+|$))+)$/;

/**
 * ONE PREDICATE, PARSED, or the reason it is not in the vocabulary. The reason names the vocabulary, because a refusal that does not is a dead end.
 * The vocabulary is closed on purpose: a free-text check is a sentence a program cannot re-read.
 * The single-reference kinds are parsed by `wait-condition.ts` and not restated here.
 * A release state is not in the vocabulary: a check that could only ever read unknown would never resolve.
 * @param text the check as it was recorded
 * @returns the parsed check, or why it is refused
 */
export function parseCheck(text: string): ParsedCheck {
  const trimmed = text.trim();
  const [word = "", ...rest] = trimmed.split(/\s+/);
  const argument = trimmed.slice(word.length).trim();
  if (word === ROW_BODY) return rowBodyCheck(trimmed, argument);
  if (word === PR_LABEL && rest.length === 1) return { ok: true, check: { kind: "pr-label", text: trimmed, label: rest[0] } };
  if (word === ROW_LABEL) return rowLabelCheck(trimmed, argument);
  const [wait] = parseWaits(`Waiting-for: ${trimmed}`);
  if (wait && isItemWait(wait)) return { ok: true, check: { kind: "ref", text: trimmed, wait } };
  return { ok: false, why: `\`${trimmed}\` is not in the vocabulary: closed #n, merged #n, labelled|unlabelled <label> #n, ${ROW_BODY} <regex>, ${PR_LABEL} <label>, `
    + `${ROW_LABEL} <label> [except #n ...]` };
}

/**
 * The regex is MULTILINE: a row body is lines, and `^Not-before:` means a field at the start of a line, not a row that merely quotes it.
 * @param text the check as it was recorded
 * @param argument the regex text after the check's word
 * @returns the parsed check, or why it is refused
 */
function rowBodyCheck(text: string, argument: string): ParsedCheck {
  const source = argument.replace(/^(["'])(.*)\1$/, "$2");
  return source === "" ? { ok: false, why: `\`${ROW_BODY}\` needs a regex` } : compiledRowBodyCheck(text, source);
}

function compiledRowBodyCheck(text: string, source: string): ParsedCheck {
  try {
    return { ok: true, check: { kind: "row-body", text, pattern: new RegExp(source, "m") } };
  } catch (error) {
    return { ok: false, why: `\`${ROW_BODY}\`'s regex does not compile: ${(error as Error).message}` };
  }
}

/**
 * @param text the check as it was recorded
 * @param argument the text after the check's word
 * @returns the parsed check, or why it is refused
 */
function rowLabelCheck(text: string, argument: string): ParsedCheck {
  const except = EXCEPT.exec(argument);
  const label = (except ? argument.slice(0, except.index) : argument).trim();
  if (label === "" || /\s/.test(label)) return { ok: false, why: `\`${ROW_LABEL}\` needs one label, then optionally \`except #n ...\`` };
  const numbers = except ? except[1].matchAll(/#(\d+)/g).map((m) => Number(m[1])).toArray() : [];
  return { ok: true, check: { kind: "row-label", text, label, except: numbers } };
}
