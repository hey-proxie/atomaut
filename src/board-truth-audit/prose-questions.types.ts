import type { BoardFacts, BoardRow, Finding, RowComment } from "./board-truth-shapes.types.ts";

/** An org account's comment of the last day that is old enough to judge, with the row it is on and its outside-fence text. */
export type JudgedComment = { row: BoardRow, comment: RowComment, author: string, at: number, text: string };

/** What a comment question needs to word one finding: the judged comment, the question, the field to fix and what disagrees. */
export type ProseFindingInput = { judged: JudgedComment; question: string; field: string; detail: string; };

/** One handoff sentence in a comment: the phrase that said it and the session it hands off to. */
export type HandoffMention = { phrase: string; session: string; };

/** The findings of the comment questions, and the questions that could not be asked because their facts were not read. */
export type ProseAuditResult = { findings: Finding[]; unread: string[]; };

/** Asks one comment question of the facts, giving its findings. */
export type ProseAsk = (facts: BoardFacts) => Finding[];

/** Says whether a comment question's facts were read. */
export type ProseReadCheck = (facts: BoardFacts) => boolean;

/** A comment question: its name, how it is asked, and how it is known to be read. */
export type ProseReader = [string, ProseAsk, ProseReadCheck];
