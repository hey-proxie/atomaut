/** One `Decisions` section: who wrote it, its day (both empty when the heading names none), the lines it spans (`from` up to, not including, `to`) and its text under the heading. */
export type DatedSection = Readonly<{ who: string; day: string; from: number; to: number; text: string }>;

/** A run's question and the person's answer, with the day it was recorded. */
export type QuestionAndAnswer = Readonly<{ question: string; answer: string; day: string }>;

/** An ask the person's session answered, as `tickets/session-answers.json` keeps it. */
export type SessionAnswer = Readonly<{ key: string; ask: string; at: number; result: string; answeredAt: number; escalation?: string }>;

/** A run's question as the record holds it: its ticket, its words, the person's answer, the day and time it was asked, and the item it named, when that was stored. */
export type RecordedQuestion = Readonly<{ key: string; question: string; answer: string; day: string; askedAt: string; escalation?: string }>;

/** A reviewer's ask as it is looked up: its ticket, its pull request and when it was posted, in ms. */
export type Asked = Readonly<{ ticket: string; url: string; at: number }>;

/** A posted `needs a decision`, with the verdict's text. */
export type PostedAsk = Asked & Readonly<{ verdict: string }>;

/** A person's answer and the day it was given. */
export type PastAnswer = Readonly<{ answer: string; day: string }>;

/** A bullet of a Decisions entry: its label and its whole text. */
export type Bullet = Readonly<{ label: string; words: string }>;

/** A bullet while its lines are gathered. */
export type OpenBullet = { label: string; lines: string[] };

/** The plan's decisions of a ticket, or null when it has none. */
export type PlanOf = (ticket: string) => string | null;

/** One edit of a pull request's description: its time in ms and the whole description it left. */
export type PullEdit = Readonly<{ at: number; body: string }>;

/** One review of a pull request, as the code host is read for the replay's set. */
export type PastReview = Readonly<{ body: string; submittedAt: string | null; author: Readonly<{ login: string }> | null }>;

/** One pull request with its reviews. */
export type PastPull = Readonly<{ url: string; headRefName: string; title: string; reviews: Readonly<{ nodes: readonly PastReview[] }> }>;

/** A pull request's description now, and the whole description each edit of it left. */
export type BodyRead = Readonly<{ body: string; edits: readonly PullEdit[] }>;
