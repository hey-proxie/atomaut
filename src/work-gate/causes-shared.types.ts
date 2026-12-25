/** The day and the instant, in milliseconds, that waits and holds are judged against; each defaults to the present. */
export interface OfferClock {
  today?: string;
  nowMs?: number;
}
