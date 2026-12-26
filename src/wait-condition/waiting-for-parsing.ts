/**
 * The grammar of a `Waiting-for:` line and the waits it declares, read from a row or pull request body or a hold marker comment, outside every fenced code block.
 */
import type { NpmWait, TagWait, Wait, WaitReference } from "./waiting-for-parsing.types.ts";

const WAITING_FOR_LINE = /^[ \t]*#{0,6}[ \t]*Waiting-for:[ \t]*(.*?)[ \t]*$/;
const REFERENCE = /^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/;
const CLOSED_OR_MERGED = /^(closed|merged)[ \t]+(\S+)$/;
const LABEL_STATE = /^(labelled|unlabelled)[ \t]+(\S+)[ \t]+(\S+)$/;
const PUBLISHED = /^published[ \t]+(@[\w.-]+\/[\w.-]+|[\w.-]+)@([\w.-]+?)(?:[ \t]*>=[ \t]*(\d+\.\d+\.\d+))?$/;
const LATEST_IS_NEXT = /^(@[\w.-]+\/[\w.-]+|[\w.-]+)[ \t]+latest[ \t]*=[ \t]*next$/;
const TAGGED = /^tagged[ \t]+([\w.@/+-]+)$/;
const FENCE = /^[ \t]*(```|~~~)/;

/**
 * EVERY `Waiting-for:` THE TEXT DECLARES, in order, as parsed waits. A value outside the grammar is `unreadable` and is KEPT, not
 * dropped: `Waiting-for: soon` is a wait that says nothing, and silence about it is the defect (`wait-without-reason`).
 * Only a line at the start of the text, outside a code fence, declares a wait, so quoting the grammar in prose or in a fence declares nothing.
 * @param text a row or PR body, or a hold marker comment
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a body too (a row with none), and a default parameter covers only undefined
export function parseWaits(text: string | null | undefined): Wait[] {
  return linesOutsideFences(String(text ?? "")).flatMap((line) => {
    const match = WAITING_FOR_LINE.exec(line);
    return match && match[1] !== "" ? [waitOf(match[1])] : [];
  });
}

/** @param value the text after `Waiting-for:` @returns {Wait} */
function waitOf(value: string): Wait {
  if (value === "manual") return { state: "manual", text: value };
  const release = releaseWaitOf(value);
  if (release) return release;
  const plain = CLOSED_OR_MERGED.exec(value);
  const labelled = LABEL_STATE.exec(value);
  const ref = referenceOf(plain ? plain[2] : (labelled ? labelled[3] : ""));
  if (!ref) return { state: "unreadable", text: value };
  if (plain) return { state: (plain[1] as "closed" | "merged"), label: null, text: value, ...ref };
  return { state: (labelled?.[1] as "labelled" | "unlabelled"), label: labelled?.[2] ?? null, text: value, ...ref };
}

/**
 * @param ref the reference text, `#n` or `owner/repo#n`
 * @returns the reference's repo, number and key, or null when the text is not one
 */
function referenceOf(ref: string): WaitReference | null {
  const match = REFERENCE.exec(ref);
  if (!match) return null;
  return { repo: match[1] ?? null, number: Number(match[2]), key: `${match[1] ?? ""}#${match[2]}` };
}

/**
 * @param value the text after `Waiting-for:`
 * @returns the release wait the value names, or null when it names no release
 */
function releaseWaitOf(value: string): NpmWait | TagWait | null {
  const published = PUBLISHED.exec(value);
  if (published) return { state: "published", pkg: published[1], distTag: published[2], ...(published[3] && { floor: published[3] }), key: `npm:${published[1]}`, text: value };
  const caughtUp = LATEST_IS_NEXT.exec(value);
  if (caughtUp) return { state: "latest-next", pkg: caughtUp[1], distTag: "next", key: `npm:${caughtUp[1]}`, text: value };
  const tagged = TAGGED.exec(value);
  return tagged ? { state: "tagged", tag: tagged[1], key: `tag:${tagged[1]}`, text: value } : null;
}

/**
 * @param text the text to split into lines
 * @returns the lines outside every fenced code block
 */
export function linesOutsideFences(text: string): string[] {
  let isFenced = false;
  return text.split("\n").filter((line) => {
    if (FENCE.test(line)) {
      isFenced = !isFenced;
      return false;
    }
    return !isFenced;
  });
}
