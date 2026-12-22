// @ts-check
/** A tracker that does not have the ticket, for the tests of what the board posts (HEY-272). */

/** A write that always refuses with the missing-ticket marker, and the keys it was called with. */
export function refusingWrite() {
  const calls: string[] = [];
  const write = async (key: string): Promise<never> => {
    calls.push(key);
    throw Object.assign(new Error("Entity not found: Issue"), { ticketMissing: true as const });
  };
  return { calls, write };
}
