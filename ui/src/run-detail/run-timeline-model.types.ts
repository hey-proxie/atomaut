/** The colour of a row's dot, as the boards give them: amber for what is under way or waits on a person, green for an approval, violet for a pull request and a publish, red for a failure, grey for the rest. */
export type DotTone = "amber" | "green" | "violet" | "red" | "grey";

/** One row of the Timeline: what happened, when and with what, and its dot. */
export type TimelineRow = Readonly<{ text: string; when: string; tone: DotTone }>;

/** What a row is worded against: the time now, when the run began (which a finish counts its length from), whether the event is the run's newest, and whether the run is still going. `canceled` is the tracker's word on the ticket, which ends the run. */
export type Context = Readonly<{ now: number; startedAt: number | undefined; newest: boolean; going: boolean; canceled: boolean; planned: boolean }>;
