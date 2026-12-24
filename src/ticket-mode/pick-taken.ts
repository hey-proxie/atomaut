/** The tracker's type for a state work has started in: In Progress and the states like it. */
const STARTED = "started";

/**
 * Whether the tracker shows the ticket in work another instance could hold: a state `takenStates` names, or one of the started type. A claim is read for such a ticket alone.
 * @param ticket the ticket as the tracker shows it, with its state and the type of that state
 * @param takenStates the state names that hold a ticket
 */
export const inWork = (ticket: Readonly<{ status: string; statusType?: string }>, takenStates: readonly string[]): boolean =>
  takenStates.includes(ticket.status) || ticket.statusType === STARTED;

/**
 * The state a ticket is taken in, or null when it is not taken: it is in no taken state, or its latest claim (`claimant`, undefined for a ticket with none) is not another
 * instance's. `self` is this instance's own claimant name. The caller answers first whether this instance holds a run for it, which makes it not taken whatever its state.
 * The state's name is what the page says, so a person sees which state holds the ticket.
 * A taken ticket cannot be selected, so two instances never start one ticket. A ticket this instance ran is never taken, so one left In Progress after a finished run can be queued again.
 * A ticket with no claim is not taken either: one moved to In Progress by hand has nobody to name, which is the cost of the rule.
 * @param ticket the ticket as the tracker shows it, with its state and the type of that state
 * @param options the state names that hold a ticket, the claimant and this instance's own name
 * @param options.takenStates the state names that hold a ticket
 * @param options.claimant the name a run writes on its ticket as it starts, undefined when the ticket has no claim
 * @param options.self this instance's own claimant name
 */
export function takenState(ticket: Readonly<{ status: string; statusType?: string }>, options: { takenStates: readonly string[]; claimant: string | undefined; self: string }): string | null {
  const { takenStates, claimant, self } = options;
  return inWork(ticket, takenStates) && claimant !== undefined && claimant !== self ? ticket.status : null;
}

/**
 * The sentence a queue route refuses a taken ticket with: the ticket, its state, who claimed it, and why it cannot be queued here.
 * @param key the ticket's key
 * @param state the name of the state the tracker shows the ticket in
 * @param claimant the instance that claimed the ticket
 */
export function takenRefusal(key: string, state: string, claimant: string): string {
  return `${key} is ${state} in the tracker and ${claimant} claimed it, so another instance holds it`;
}

/**
 * The states a machine takes as holding a ticket when `tickets.providers.tracker.takenStates` names none: the working state and the planned state it
 * sets, each where it sets one.
 * @param working the working state's name as configured, used only when it is a non-blank string
 * @param planned the planned state's name as configured, used only when it is a non-blank string
 */
export function defaultTakenStates(working: unknown, planned: unknown): readonly string[] {
  return [working, planned].flatMap((name) => (typeof name === "string" && name.trim() !== "" ? [name.trim()] : []));
}
