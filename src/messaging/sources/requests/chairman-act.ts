/** The act a brief names for the "Do it for me" button. */
import { briefText } from "./brief-lines.ts";

/**
 * **THE ACT A PRESS OF "DO IT FOR ME" WOULD OK (a11ign/a11ign#3982, D1 #3427).** One line of the brief, `Do it for me: <the act>`, named like the button it draws. It is optional and
 * never required: a brief that names no act draws no button, because a press would OK an act nobody stated. Its label is the button's words so a reader of the brief sees what the button says.
 */
export const ACT_LABEL = "Do it for me";

/**
 * The act a brief names for the "Do it for me" button, read as the other brief lines are (markup and control characters out, one line, the same cap).
 * `body`: the whole comment
 * Returns the act, or null when the brief names none (absent is not malformed: most briefs ask for an answer, not an act)
 */
export function parseChairmanAct(body: string): string | null {
  const act = briefText(body, ACT_LABEL);
  return act === "" ? null : act;
}
