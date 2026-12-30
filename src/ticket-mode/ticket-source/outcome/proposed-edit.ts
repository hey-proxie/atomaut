// @ts-check
/** The edit a worker may propose for its ticket on its outcome (A11-91). */
import type { ProposedEdit } from "../../queue/queue-entries-and-outcomes.ts";
import type { EditField, ProposedText } from "./proposed-edit.types.ts";
import { isObject } from "./verdicts.ts";

/** The longest title a worker may propose for its ticket, in characters (A11-91). */
const TITLE_CHARS = 255;

/** The longest description a worker may propose for its ticket, in characters (A11-91). */
const DESCRIPTION_CHARS = 60_000;

/**
 * Whether a title is one line of 1 to {@link TITLE_CHARS} characters, as the board writes it (A11-91). PURE.
 * @param title the title the worker proposed
 */
const isFittingTitle = (title: unknown): title is string => typeof title === "string" && title.trim() !== "" && title.length <= TITLE_CHARS && !title.includes("\n");

/**
 * Whether a description is text of up to {@link DESCRIPTION_CHARS} characters (A11-91). PURE.
 * @param description the description the worker proposed
 */
const isFittingDescription = (description: unknown): description is string => typeof description === "string" && description.length <= DESCRIPTION_CHARS;

/**
 * The outcome field that carries a proposed edit, or nothing when the worker proposed none (A11-91). PURE.
 * @param edit the edit the worker proposed, or undefined
 */
export const editField = (edit: ProposedEdit | undefined): EditField => (edit === undefined ? {} : { edit });

/**
 * The edit a worker proposed on its outcome, read once: the title and description it proposes and why, or why it is not one the board can apply
 * (A11-91): an object with a `why`, and a title or a description, or both. PURE.
 * @param edit the edit the worker wrote on its outcome, as read from the file
 */
export function readEdit(edit: unknown): ProposedEdit | string {
  if (!isObject(edit)) return "is not an object";
  const { title, description, why } = edit;
  if (typeof why !== "string" || why.trim() === "") return "has no why";
  const text = proposedTextOf(title, description);
  if (typeof text === "string") return text;
  return text.title === undefined && text.description === undefined ? "proposes neither a title nor a description" : { why, ...text };
}

/**
 * The title and description an edit proposes, each only when it is given, or why one of them is not one the board can apply. PURE.
 * @param title the title the edit wrote, or undefined
 * @param description the description the edit wrote, or undefined
 */
function proposedTextOf(title: unknown, description: unknown): ProposedText | string {
  const proposed: ProposedText = {};
  if (title !== undefined) {
    if (!isFittingTitle(title)) return `proposes a title that is not one line of 1 to ${TITLE_CHARS} characters`;
    proposed.title = title;
  }
  if (description !== undefined) {
    if (!isFittingDescription(description)) return `proposes a description of more than ${DESCRIPTION_CHARS.toLocaleString("en-US")} characters`;
    proposed.description = description;
  }
  return proposed;
}
