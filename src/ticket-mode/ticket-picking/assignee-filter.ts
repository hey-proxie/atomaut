// @ts-check
/**
 * It is sent to the browser as it is (`ui-server.ts` serves it with the types stripped), so it imports nothing and uses no Node API.
 */

/** A person in the tracker: the id that tells two people with one name apart, and the name shown. */
export type Person = Readonly<{ id: string; name: string }>;

/** The signed-in person, as `/api/config` names them: null when the tracker could not say. */
export type Viewer = Person | null;

/** The part of a ticket this module reads: its key, and its assignee, `null` for a ticket nobody has. Absent from a source that reads none. */
export type Owned = Readonly<{ key: string; assignee?: Person | null }>;

/** The sentence that names the setting widening the list, in the words the server's empty text and the page's empty text both use. */
export const PICK_SETTING = 'Set tickets.pick in the host file to { "team": "<key>" } or { "project": "<name>" } to list every open ticket of a team or project, whoever it is assigned to.';

/** The scope of the signed-in person's own tickets. */
export const YOU = "you";
/** The scope of every ticket the list holds. */
export const ANYONE = "anyone";
/** The scope of the tickets nobody has been given. */
export const UNASSIGNED = "unassigned";

/** Who holds the open tickets, as an instance counts them for an Assignee row whose list holds only the key's own. */
export type Held = Readonly<{ people: readonly Readonly<{ id: string; name: string; count: number }>[]; unassigned: number; total: number }>;

/**
 * The scope to ask an instance that reads scopes on demand for, or `null` when the page already holds it: the signed-in person's tickets are the first
 * list, Anyone covers every scope, and a scope read once is not read again. An instance that lists everything at once is never asked.
 * @param scope the scope the list was switched to
 * @param read the scopes the page already holds
 */
export function scopeToRead(scope: string, read: ReadonlySet<string>): string | null {
  return scope === YOU || read.has(scope) || read.has(ANYONE) ? null : scope;
}

/** One chip of the Assignee row: the scope it chooses, what it reads, how many listed tickets it matches, and whether it is chosen. */
export type ScopeChip = Readonly<{ scope: string; text: string; count: number; pressed: boolean }>;

/** What the Assignee row says when the tracker cannot say whose key the board reads with: why there is no chip for the person. */
export const NO_VIEWER = "The tracker could not say whose key this board reads with, so the list starts on Anyone and there is no chip for your own tickets.";

/**
 * The scope the list starts on: the setting's default, the signed-in person's tickets when the setting says so and the person is known, else Anyone.
 * @param pickDefault the setting's default scope
 * @param viewer the signed-in person, or null when the tracker could not say
 */
export function defaultScope(pickDefault: string, viewer: Viewer): string {
  return pickDefault === "you" && viewer !== null ? YOU : ANYONE;
}

/**
 * The chips of the Assignee row, in order: the signed-in person (with "(you)", when known), Anyone, Unassigned, then each other person with an open
 * ticket, by most tickets and then by name. Counts are over every listed ticket, as the Projects counts are. The chosen person keeps a chip at 0 when
 * `tickets` holds none of theirs, named by any ticket of `universe` (the wider list) that is theirs.
 * A person's id is never one of the three words, since Linear's ids are not those words.
 * @param tickets the tickets the list holds
 * @param scope the chosen scope
 * @param options the signed-in person, the instance's count of the open tickets and the wider list
 * @param options.viewer the signed-in person, or null when the tracker could not say
 * @param options.held who holds the open tickets, as an instance counts them, or null when the list holds every ticket
 * @param options.universe the wider list of tickets, which names a chosen person who holds none listed
 */
export function scopeChips(tickets: readonly Owned[], scope: string, options: { viewer: Viewer; held?: Held | null; universe?: readonly Owned[] }): ScopeChip[] {
  const { viewer, held = null, universe = tickets } = options;
  const count = (value: string) => tickets.filter((t) => inScope(t, value, viewer)).length;
  const people = held === null ? peopleOfTickets(tickets, viewer) : peopleOfHeld(held, viewer);
  const chosenPerson = universe.find((t) => t.assignee?.id === scope)?.assignee;
  if (chosenPerson && !people.has(scope)) people.set(scope, { name: chosenPerson.name, count: 0 });
  const chip =(value: string, text: string, n: number): ScopeChip => ({ scope: value, text, count: n, pressed: scope === value });
  const yours = held?.people.find((person) => person.id === viewer?.id)?.count ?? count(YOU);
  return [...(viewer === null ? [] : [chip(YOU, `${viewer.name} (you)`, yours)]), chip(ANYONE, "Anyone", held === null ? tickets.length : held.total), chip(UNASSIGNED, "Unassigned", held === null ? count(UNASSIGNED) : held.unassigned), ...othersOf(people, scope)];
}

/**
 * The people map the listed `tickets` hold themselves: every assignee beside `viewer`'s, with the number of listed tickets each holds.
 * @param tickets the tickets the list holds
 * @param viewer the signed-in person, or null when the tracker could not say
 */
function peopleOfTickets(tickets: readonly Owned[], viewer: Viewer): Map<string, { name: string; count: number }> {
  const people = new Map<string, { name: string; count: number }>();
  for (const { assignee } of tickets) {
    if (!assignee || assignee.id === viewer?.id) continue;
    people.set(assignee.id, { name: assignee.name, count: (people.get(assignee.id)?.count ?? 0) + 1 });
  }
  return people;
}

/**
 * The people map an instance's `held` count holds: every person beside `viewer`'s, with the count the instance gives.
 * @param held who holds the open tickets, as the instance counts them
 * @param viewer the signed-in person, or null when the tracker could not say
 */
function peopleOfHeld(held: Held, viewer: Viewer): Map<string, { name: string; count: number }> {
  const people = new Map<string, { name: string; count: number }>();
  for (const person of held.people) if (person.id !== viewer?.id) people.set(person.id, { name: person.name, count: person.count });
  return people;
}

/**
 * The chips of the other people with a ticket: the `people` map's entries by most tickets and then by name, each chip made by the factory, `scope` the chosen one.
 * @param people the other people, with the number of tickets each holds
 * @param scope the chosen scope
 */
function othersOf(people: Map<string, { name: string; count: number }>, scope: string): ScopeChip[] {
  const chip = (value: string, text: string, n: number): ScopeChip => ({ scope: value, text, count: n, pressed: scope === value });
  return [...people]
    .sort(([, a], [, b]) => b.count - a.count || a.name.localeCompare(b.name))
    .map(([id, person]) => chip(id, person.name, person.count));
}

/**
 * Whether the ticket is in the chosen scope. A scope of the signed-in person matches nothing when the person is not known.
 * A scope is a word or a person: "you", "anyone" and "unassigned" are the three words, and any other scope is the id of the person it shows, so a scope cannot be mistaken for a word, since Linear's ids are not those words.
 * @param ticket the ticket to test
 * @param scope the chosen scope
 * @param viewer the signed-in person, or null when the tracker could not say
 */
export function inScope(ticket: Owned, scope: string, viewer: Viewer): boolean {
  if (scope === ANYONE) return true;
  if (scope === UNASSIGNED) return !ticket.assignee;
  if (scope === YOU) return viewer !== null && ticket.assignee?.id === viewer.id;
  return ticket.assignee?.id === scope;
}

/**
 * What the counter says the tickets are, after "<n> of <m>": "assigned to you", "unassigned", "assigned to <name>", or, for Anyone, `open`, which is
 * "open" or the tickets.pick canary ("open in team A11") the instance names.
 * @param scope the chosen scope
 * @param chips the chips of the Assignee row
 * @param open the word for Anyone
 */
export function scopeWord(scope: string, chips: readonly ScopeChip[], open: string): string {
  if (scope === YOU) return "assigned to you";
  if (scope === UNASSIGNED) return "unassigned";
  const person = chips.find((chip) => chip.scope === scope);
  return scope === ANYONE || person === undefined ? open : `assigned to ${person.text}`;
}

/**
 * What the Pick view says when the chosen scope holds no ticket while the tracker holds others: who was asked for, where the other tickets are, and
 * the setting that widens the list. Null for Anyone, which holds every listed ticket, so only the other filters can empty it.
 * @param scope the chosen scope
 * @param viewer the signed-in person, or null when the tracker could not say
 */
export function scopeEmptyText(scope: string, viewer: Viewer): string | null {
  if (scope === YOU && viewer !== null) {
    return `No open tickets are assigned to ${viewer.name}, whose key this board reads the tracker with. The Assignee row shows Anyone and Unassigned, and each other person with an open ticket. ${PICK_SETTING}`;
  }
  if (scope === UNASSIGNED) return "No open ticket is unassigned. The Assignee row shows Anyone, and each person with an open ticket.";
  return scope === ANYONE ? null : "No open tickets are assigned to that person. The Assignee row shows Anyone, and the people who have one.";
}

/**
 * Whether a ticket's row names its owner: it does whenever the list is not the signed-in person's own, so no other person's ticket looks like the person's.
 * @param scope the chosen scope
 */
export const showsOwner = (scope: string): boolean => scope !== YOU;

/**
 * A ticket's owner as its row shows it: the person's name, or "Unassigned".
 * @param ticket the ticket whose owner is shown
 */
export const ownerName = (ticket: Owned): string => (ticket.assignee ? ticket.assignee.name : "Unassigned");
