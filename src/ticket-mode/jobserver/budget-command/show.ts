// @ts-check
/** `atomaut budget [--json]`: what may be used now and who holds or waits for it, in words or as JSON. */
import { attemptAsync } from "../../../lib/attempt.ts";
import { unleasedHolderWords } from "../../../suite-slots/unleased-holders.ts";
import { learntLineWords } from "../booking/learnt-cores.ts";
import { bookedLine } from "../booking/lease-memory.ts";
import { BYTES_PER_GB, gigabytes } from "../budget.ts";
import type { Answered } from "../budget-command.types.ts";
import type { BudgetRequest, CommandDependencies } from "../index.types.ts";
import { givingBackWords } from "../resizing/called-back.ts";
import { holderWords, smallWords } from "../resizing/elastic.ts";
import { heldBackWords } from "../resizing/held-back.ts";
import { idleCoresWords } from "../resizing/idle-cores.ts";
import { lentLineWords } from "../resizing/loans.ts";
import { NOT_ANSWERING, onConnection } from "../share/budget-share.ts";
import { parkedWords } from "../waiting/parking.ts";
import { waitingLine } from "../waiting/waiting.ts";

/** `atomaut budget`, over `dependencies`: the budget as the board gives it, or this machine's estimate, as `json` when that is asked. Its jobs are no more than a gigabyte of its memory each (HEY-246). */
export async function show(dependencies: CommandDependencies, { json }: BudgetRequest): Promise<number> {
  const asked = withoutHeld(await currentBudget(dependencies));
  const jobs = asked.jobs === 0 ? 0 : Math.max(1, Math.min(asked.jobs, Math.floor(asked.memoryBytes / BYTES_PER_GB)));
  const holders = dependencies.unleasedHolders?.() ?? [];
  const budget = { ...asked, jobs, ...(holders.length > 0 && { unleasedHolders: holders }) };
  dependencies.out(json ? JSON.stringify(budget) : budgetWords(budget));
  return 0;
}

/** `answer` without what is held, which the script that reads the host asks for and `budget --json` never printed. PURE. */
function withoutHeld(answer: Answered): Answered {
  const kept = Object.entries(answer).filter(([key]) => key !== "held");
  return Object.fromEntries(kept) as Answered;
}

/** The budget of the caller of `dependencies` as the board gives it, else this machine's estimate, noted as that. */
async function currentBudget(dependencies: CommandDependencies): Promise<Answered> {
  const asked = await attemptAsync(() => onConnection(dependencies, (client) => client.budget(dependencies.pid)));
  return asked.ok ? asked.value : { ...(await dependencies.local()), note: NOT_ANSWERING };
}

/** A budget's `jobs`, `memoryBytes` and `state` on one line, then its `reason`, a line for each `small` lease, each one `heldBack` by its CPU quota, of `learnt`, `lent`, `idleCores`, `parked` or `givingBack` cores, of `unleasedHolders` of a suite slot and each ask that is `waiting`, then its `note` when it has one. The `leases` say what each has booked and uses. PURE. */
function budgetWords({ jobs, memoryBytes, state, reason, note, small = [], waiting = [], heldBack = [], idleCores = [], parked = [], givingBack = [], leases = [], learnt = [], lent = [], unleasedHolders = [] }: Answered): string {
  const figures = `jobs=${jobs} memory=${gigabytes(memoryBytes).replace(" ", "")} state=${state ?? "unread"}`;
  const held = small.map((lease) => `${lease.name} (${holderWords(lease)}) ${smallWords(lease)}`);
  return [figures, reason, ...held, ...heldBack.map(heldBackWords), ...learnt.map(learntLineWords), ...lent.map(lentLineWords), ...idleCores.map(idleCoresWords), ...givingBack.map(givingBackWords), ...parked.map(parkedWords), ...unleasedHolders.map(unleasedHolderWords), ...leases.map(bookedLine), ...waiting.map(waitingLine), ...(note === undefined ? [] : [note])].join("\n");
}
