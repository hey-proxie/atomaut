/** The verdict read out of a reviewer's reply. */
import type { Label } from "./reply-verdict.types.ts";

/**
 * The verdict a review reply gives. THE LAST LINE decides, `VERDICT: convinced` or `VERDICT: not convinced` (what the prompt asks for), and `not convinced` is tested FIRST by
 * being matched whole: "not convinced" contains "convinced", so a substring test would read every refusal as an approval. The role file's own first line
 * (`**Review of #n at head, by reviewer: not convinced — ...**`) is the fallback when no last line says; two that disagree are `null`, not a pick. `null` is "no verdict".
 * @param reply the review's reply, whose last line or first line holds the verdict
 */
export function verdictOf(reply: string): Label | null {
  const lines = reply.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const shape = (text: string, pattern: RegExp): Label | null => {
    const found = pattern.exec(text.replaceAll(/[*_`]/g, ""));
    return found === null ? null : (found[1].toLowerCase() === "not convinced" ? "not convinced" : "convinced");
  };
  const last = lines.length === 0 ? null : shape(lines.at(-1) ?? "", /^VERDICT:\s*(not convinced|convinced)\b[^\n]*$/i);
  const first = lines.length === 0 ? null : shape(lines[0], /\bby reviewer:\s*(not convinced|convinced)\b/i);
  if (last !== null && first !== null && last !== first) return null;
  return last ?? first;
}
