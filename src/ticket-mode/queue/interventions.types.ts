/**
 * What one day holds: the runs that went to Needs you, the fixes a chairman session recorded, and the stand-offs the board settled with no person (A11-290: a re-review that stayed not convinced at an unchanged head, routed to the planner and the worker,
 * and ended on a new head or an approval). The last is how the chairman sees that route work; it is not an intervention, so it is in no total, and a day that settled none holds no such field.
 * The questions answered that day are counted apart by who answered them (A11-438): `autoAnswers`, by the answerer from what is written down (`auto-answer.ts`), and `personAnswers`, by a person through the answer route
 * (`pool-answer.ts`). Neither is an intervention (the Needs-you card a person answered is counted already), so neither is in a total, and a day with none holds no such field.
 * Each run that reaches a person (a Needs-you card) and each fix a chairman session makes by hand is one intervention, and the target is none.
 */
export type DayCount = Readonly<{ needsYou: number; fixes: number; standoffs?: number; autoAnswers?: number; personAnswers?: number }>;

/** What one day can count. */
export type Counted = "needsYou" | "fixes" | "standoffs" | "autoAnswers" | "personAnswers";

/**
 * The tally by UTC day, `YYYY-MM-DD`. It is its own field of the queue, because the run log cannot hold a week of them (it keeps 50 ended tickets' logs), and it is kept for {@link DAYS_KEPT} days.
 */
export type Interventions = Readonly<Record<string, DayCount>>;

/**
 * One day as `/api/interventions` answers it: its date, each kind of intervention and their total, the stand-offs settled with no person that day (A11-290), and the questions answered automatically and by a person
 * (A11-438), which are in no total.
 */
export type DayView = Readonly<{ date: string; needsYou: number; fixes: number; total: number; standoffs: number; autoAnswers: number; personAnswers: number }>;

/** What `/api/interventions` answers: the last {@link DAYS_SHOWN} days, oldest first, and today's total. */
export type InterventionsView = Readonly<{ today: number; days: readonly DayView[] }>;
