import type { deliver as settlingDeliver } from "../../wake/fyi-queue/order-delivery.ts";
import type { clearThenPrompt as settlingClearThenPrompt } from "../../sessions/prompt-session-program.ts";

/** The arguments of one `deliver` call that the header tests make. */
export type DeliverCall = {
  orders: Parameters<typeof settlingDeliver>[0]; agents: Parameters<typeof settlingDeliver>[1]["agents"];
  roster: Parameters<typeof settlingDeliver>[1]["roster"]; deps: Parameters<typeof settlingDeliver>[2];
};

/** The arguments of one `clearThenPrompt` call that the header tests make. */
export type ClearThenPromptCall = {
  run: Parameters<typeof settlingClearThenPrompt>[0]; label: Parameters<typeof settlingClearThenPrompt>[1]["label"];
  text: Parameters<typeof settlingClearThenPrompt>[1]["text"]; options: Parameters<typeof settlingClearThenPrompt>[2];
};
