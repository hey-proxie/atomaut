// @ts-check
import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import { pullworkOperations, emptyPullwork } from "../pulls/code-host-pullwork.ts";
import { auditOperations, emptyAudit } from "./code-host-audit.ts";
import { closingOperations, emptyClosing } from "../pulls/code-host-closing.ts";
import { classesOperations, emptyClasses } from "../reports/code-host-classes.ts";
import { queueOperations, emptyQueue } from "../pulls/code-host-queue.ts";
import { readoutsOperations, emptyReadouts } from "../reports/code-host-readouts.ts";
import { plumbingOperations, emptyPlumbing } from "../repository/code-host-plumbing.ts";
import type { FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import type { FakeTail } from "./code-host-tail.types.ts";

export const emptyTail = (): FakeTail => ({ pullwork: emptyPullwork(), audit: emptyAudit(), closing: emptyClosing(), classes: emptyClasses(), queue: emptyQueue(), readouts: emptyReadouts(), plumbing: emptyPlumbing() });

export function tailOperations(world: FakeRowsWorld): Pick<CodeHostRows, never> & ReturnType<typeof pullworkOperations> & ReturnType<typeof auditOperations> & ReturnType<typeof closingOperations> & ReturnType<typeof classesOperations> & ReturnType<typeof queueOperations> & ReturnType<typeof readoutsOperations> & ReturnType<typeof plumbingOperations> {
  return { ...pullworkOperations(world), ...auditOperations(world), ...closingOperations(world), ...classesOperations(world), ...queueOperations(world), ...readoutsOperations(world), ...plumbingOperations(world) };
}
