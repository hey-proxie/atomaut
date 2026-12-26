import { isQueueEmpty, isTicketsPageEmpty, areWritersEmpty } from "./emptiness.ts";
import type { QueueView, TicketsPageView, WritersView } from "./types.ts";

/**
 * The answers' other fields are not what emptiness reads, so the fixtures carry only the parts it does.
 * @param entries the queue's entries
 */
const queueOf = (entries: unknown[]) => ({ entries }) as unknown as QueueView;
const writersOf = (runs: unknown[]) => ({ runs }) as unknown as WritersView;
const pageOf = (tickets: unknown[]) => ({ tickets, next: null }) as unknown as TicketsPageView;

describe("emptiness", () => {
  it("calls a queue with no entries empty and one with an entry not", () => {
    expect(isQueueEmpty(queueOf([]))).toBe(true);
    expect(isQueueEmpty(queueOf([{}]))).toBe(false);
  });

  it("calls an answer with no new-ticket runs empty and one with a run not", () => {
    expect(areWritersEmpty(writersOf([]))).toBe(true);
    expect(areWritersEmpty(writersOf([{}]))).toBe(false);
  });

  it("calls a page with no tickets empty and one with a ticket not", () => {
    expect(isTicketsPageEmpty(pageOf([]))).toBe(true);
    expect(isTicketsPageEmpty(pageOf([{}]))).toBe(false);
  });
});
