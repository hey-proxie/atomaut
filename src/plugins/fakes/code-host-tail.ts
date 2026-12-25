// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import { pullworkOperations, emptyPullwork, type FakePullwork } from "./code-host-pullwork.ts";
import { auditOperations, emptyAudit } from "./code-host-audit.ts";
import type { FakeAudit } from "./code-host-audit.types.ts";
import { closingOperations, emptyClosing } from "./code-host-closing.ts";
import type { FakeClosing } from "./code-host-closing.types.ts";
import { classesOperations, emptyClasses } from "./code-host-classes.ts";
import type { FakeClasses } from "./code-host-classes.types.ts";
import { queueOperations, emptyQueue, type FakeQueue } from "./code-host-queue.ts";
import { readoutsOperations, emptyReadouts, type FakeReadouts } from "./code-host-readouts.ts";
import { plumbingOperations, emptyPlumbing, type FakePlumbing } from "./code-host-plumbing.ts";
import type { FakeRowsWorld } from "./code-host-rows.ts";

export type FakeTail = { pullwork: FakePullwork; audit: FakeAudit; closing: FakeClosing; classes: FakeClasses; queue: FakeQueue; readouts: FakeReadouts; plumbing: FakePlumbing };

export const emptyTail = (): FakeTail => ({ pullwork: emptyPullwork(), audit: emptyAudit(), closing: emptyClosing(), classes: emptyClasses(), queue: emptyQueue(), readouts: emptyReadouts(), plumbing: emptyPlumbing() });

export function tailOperations(world: FakeRowsWorld): Pick<CodeHostRows, never> & ReturnType<typeof pullworkOperations> & ReturnType<typeof auditOperations> & ReturnType<typeof closingOperations> & ReturnType<typeof classesOperations> & ReturnType<typeof queueOperations> & ReturnType<typeof readoutsOperations> & ReturnType<typeof plumbingOperations> {
  return { ...pullworkOperations(world), ...auditOperations(world), ...closingOperations(world), ...classesOperations(world), ...queueOperations(world), ...readoutsOperations(world), ...plumbingOperations(world) };
}
