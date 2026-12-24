// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker and the clock are all injected; nothing is spawned
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { herdrName, type Herdr } from "./pool.ts";
import type { PoolDeps } from "./pool-context.ts";
import { poolFixture } from "./pool-fixture.ts";
import type { Ticket, TicketSource } from "../ticket-source/source.ts";
import { ticketDir } from "../ticket-source/ticket-paths.ts";

const base = createFakeTracker();

/** The in-memory ticket the fixture's tracker holds. */
export type HeldTicket = { description: string; updatedAt: string };

/** `2026-10-25`, at noon local time, in milliseconds: the board's local date is the same in every time zone. */
export const NOON = new Date(2026, 9, 25, 12).getTime();

/**
 * What a test sets: the description the ticket holds, and the name the tracker gives the key's person. The answerer's tests also set the ticket's parent (its key and description), the host file's `tickets`
 * settings and the answerer the pool asks.
 */
export type AnswerFixtureOptions = Readonly<{
  description?: string; viewer?: string | null; withoutUpdate?: boolean;
  parent?: Readonly<{ key: string; description: string }>; tickets?: Readonly<Record<string, unknown>>; answerer?: PoolDeps["answerer"];
}>;

/**
 * Builds a pool over fakes with one run parked on a question. Each tracker write records how many herdr calls came before it, so a test can say the ticket was written before the run was told.
 * The step `endsOn` runs before settling lets a tracker fail only at that point.
 * @param options what the test sets, as `AnswerFixtureOptions` describes
 * @param options.description the description the ticket holds
 * @param options.viewer the name the tracker gives the key's person, or null for none
 * @param options.withoutUpdate leaves the tracker without a write
 * @param options.parent the ticket's parent, or none
 * @param options.tickets the host file's tickets settings
 * @param options.answerer the answerer the pool asks, instead of the default
 */
export function answerFixture({ description = "Fix the toast.", viewer = "Dana Beck", withoutUpdate = false, parent, tickets = {}, answerer }: AnswerFixtureOptions = {}) {
  const held: HeldTicket = { description, updatedAt: "2026-10-25T10:00:00.000Z" };
  const writes: Writes = [];
  const control = controlOf();
  const tracker = trackerOf({ held, writes, control, parent, viewer, withoutUpdate });
  const made = poolFixture({ keys: ["NBF-1"], max: 1, now: () => NOON, source: tracker, descriptions: { "NBF-1": description }, tickets });
  const pool = made.restart({ herdr: herdrOf(made, control), ...(answerer === undefined ? {} : { answerer }) });
  control.calls = () => made.herdr.calls.length;
  const dir = ticketDir(made.settings, "NBF-1");
  return { ...made, pool, held, writes, control, endsOn: (outcome: Record<string, unknown>, beforeSettle?: () => void) => endsOnRun({ pool, made, dir }, outcome, beforeSettle), dir, prompts: () => promptsOf(made) };
}

type Made = ReturnType<typeof poolFixture>;
type Writes = { description: string; herdrCallsBefore: number }[];
type FixtureControl = ReturnType<typeof controlOf>;

function controlOf() {
  const control = {
    refuseWrite: null as string | null, refuseMessage: null as string | null, refuseRead: null as string | null, missing: null as string | null, calls: () => 0,
    refuseReadsOf(key: string): void { control.refuseRead = key; },
    loseTicket(key: string): void { control.missing = key; },
  };
  return control;
}

function trackerOf({ held, writes, control, parent, viewer, withoutUpdate }: Readonly<{ held: HeldTicket; writes: Writes; control: FixtureControl; parent: AnswerFixtureOptions["parent"]; viewer: string | null; withoutUpdate: boolean }>): TicketSource {
  return {
    assigned: base.assigned, download: base.download, keywords: base.keywords,
    read: readerOf({ held, parent, control }),
    ...(viewer === null ? {} : { viewer: async () => viewer }),
    ...(withoutUpdate ? {} : writerOf({ held, writes, control })),
  };
}

function readerOf({ held, parent, control }: Readonly<{ held: HeldTicket; parent: AnswerFixtureOptions["parent"]; control: FixtureControl }>): TicketSource["read"] {
  return async (key) => (key === control.refuseRead ? Promise.reject(new Error("Linear timed out")) : key === control.missing ? null : {
    key, title: key, description: key === parent?.key ? parent.description : held.description, updatedAt: held.updatedAt, url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF",
    project: null, priority: 0, ...(parent === undefined || key === parent.key ? {} : { parent: parent.key }),
  } as Ticket);
}

function writerOf({ held, writes, control }: Readonly<{ held: HeldTicket; writes: Writes; control: FixtureControl }>): Pick<TicketSource, "updateTicketText"> {
  return {
    updateTicketText: async (_key, text) => {
      if (control.refuseWrite !== null) throw new Error(control.refuseWrite);
      writes.push({ description: text.description ?? "", herdrCallsBefore: control.calls() });
      Object.assign(held, { description: text.description ?? held.description });
    },
  };
}

function herdrOf(made: Made, control: FixtureControl): Herdr {
  return (args) => {
    if (control.refuseMessage !== null && args.includes("prompt")) throw Object.assign(new Error("herdr exited 1"), { stdout: JSON.stringify({ error: { message: control.refuseMessage } }) });
    return made.herdr.run(args);
  };
}

async function endsOnRun({ pool, made, dir }: Readonly<{ pool: Pick<ReturnType<Made["restart"]>, "tick">; made: Made; dir: string }>, outcome: Record<string, unknown>, beforeSettle: () => void = () => {}): Promise<void> {
  await pool.tick();
  made.status.set(herdrName("NBF-1"), "working");
  await pool.tick();
  beforeSettle();
  writeFileSync(join(dir, "outcome.json"), JSON.stringify(outcome));
  made.status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
}

function promptsOf(made: Made): string[][] {
  return made.herdr.calls.filter((args) => args.includes("agent") && args.includes("prompt"));
}
