// @ts-check
/** Types only: this file holds no runtime code. */

/** One source an automatic answer cites: its label (`the ticket`, `the parent ticket A11-1`, a file's name) and, when it has one, its address. */
export type AnswerSource = Readonly<{ label: string; url?: string }>;

/**
 * What the answerer answered on a run: the question as the board held it (the run's `needs-human` reason), the answer, how sure the model was (0 to 1), the sources it cited and when. `overruledAt`
 * is set when a person answered the same question through the answer route: the run carries on with the person's answer. `closedAt` is set when a person answered a later question of the run instead: the
 * automatic answer then stands, and can no longer be overruled. `pull` is set on an answer to a reviewer's `needs a decision` (HEY-52): the pull request and the head it was asked at.
 */
export type AutoAnswer = Readonly<{ question: string; answer: string; confidence: number; sources: readonly AnswerSource[]; at: number; overruledAt?: number; closedAt?: number; pull?: Readonly<{ url: string; head: string }> }>;
