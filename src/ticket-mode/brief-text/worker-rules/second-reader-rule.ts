// @ts-check
/**
 * What a worker is told of the subagent that reads its diff (HEY-678): such a helper read far more than the diff, about 270,000 units a ticket, so it
 * gets the diff as a file and opens only what the diff cannot answer. A diff of records and docs alone changes no behaviour, and starts none.
 */
export const SECOND_READER_RULE = "Then, unless your diff changes only `.acceptance/`, `.changeset/` and markdown under `docs/`, start a subagent that has not seen your reasoning. Write your diff, new files included, to a file in your ticket's folder, give it that file and the diff's base, and ask it to find, read only, every behaviour your diff changes that you meant to keep. Tell it to read the diff first, then to open only the lines the diff cannot answer, such as the callers of what changed, never a whole file by habit, and to answer with its findings only.";
