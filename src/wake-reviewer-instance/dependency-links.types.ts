import type { deliver } from "../wake/fyi-queue/order-delivery.ts";
import type { world } from "./reviewer-instance-fixture.ts";

/** The scenes the unprepared-tree checks look at: the refused order, the existing instance and the control. */
export type UnpreparedTree = {
  scene: ReturnType<typeof world>;
  out: ReturnType<typeof deliver>;
  idle: ReturnType<typeof world>;
  again: ReturnType<typeof deliver>;
  control: ReturnType<typeof world>;
};

/** One named check over an unprepared tree: its title and its assertion. */
export type UnpreparedTreeCheck = { name: string; check: (tree: UnpreparedTree) => void };
