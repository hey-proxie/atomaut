/**
 * The vague phrases a `spec` block must not say in place of the thing itself.
 */
import type { SpecMap, SpecValue } from "./spec-block-parser.types.ts";
import { finding, isMap } from "./spec-findings.ts";
import type { SpecLintReport } from "./spec-findings.types.ts";
import type { VaguePhrase } from "./vague-text.types.ts";

/** `errors` and `examples` are VERBATIM output, so the vague-phrase scan leaves them alone: an `etc.` inside a pasted message is the message's. */
const VERBATIM_FIELDS = new Set(["errors", "examples"]);

/**
 * The phrases the row names. `handle edge cases` is allowed when it is followed by a colon and the cases, which is what "without a list" means; the other
 * three are never a spec, because each stands where the thing itself should be.
 */
const VAGUE_PHRASES: readonly VaguePhrase[] = Object.freeze([
  { name: "TBD", pattern: /\bTBD\b/i },
  { name: "etc.", pattern: /\betc\b\.?/i },
  { name: "as appropriate", pattern: /\bas appropriate\b/i },
  { name: "handle edge cases", pattern: /\bhandle (?:the |all )?edge[- ]cases?\b(?!\s*:\s*\S)/i },
]);

export function checkVague(spec: SpecMap, report: SpecLintReport): void {
  for (const [path, text] of stringsOf(spec, "")) {
    if (VERBATIM_FIELDS.has(path.split(/[.[]/, 1)[0])) continue;
    for (const { name } of vaguePhrasesIn(text)) {
      report.findings.push(finding(path, "vague", `says "${name}" and names nothing; list the items, or say what is out of scope`));
    }
  }
}

function vaguePhrasesIn(text: string) {
  return VAGUE_PHRASES.filter(({ pattern }) => pattern.test(text));
}

/**
 * Every string in the value with the dotted/indexed path that names it.
 *
 * @param value the value to walk
 * @param path the path to this value, `""` at the top
 */
function stringsOf(value: SpecValue | null, path: string): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((item, index) => stringsOf(item, `${path}[${index}]`));
  if (isMap(value)) return Object.entries(value).flatMap(([key, item]) => stringsOf(item, path === "" ? key : `${path}.${key}`));
  return [];
}
