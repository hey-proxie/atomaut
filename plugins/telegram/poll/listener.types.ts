import type { ListenOptions } from "../../../src/messaging/providers/provider-contract.types.ts";
import type { LinePrinter } from "../index.types.ts";
import type { PollingProvider } from "../poll.types.ts";
import type { Chairman, ForwardHook, HandlerParts } from "./handle-batch.types.ts";
import type { Hearing } from "./hearing.types.ts";

/** The options of the listener's loop: the listener's own options and the provider it polls, with the clock it measures by. */
export type RunListenerOptions = ListenOptions & { provider: PollingProvider; now?: () => number; };

/** The options of the parts a listener's loop works with: the provider, the inbound handler, the chairman, the hook and the log. */
export type PartsOptions = {
  provider: PollingProvider; inbound: Polling["parts"]["inbound"]; chairman: Chairman; onForward: ForwardHook; log: LinePrinter;
};

/** The state of the listener's loop: the polling state, the offset it asks from, the log, the wait and the hearing. */
export type LoopState = { polling: Polling; cursor: Cursor; log: LinePrinter; sleep: ListenOptions["sleep"]; hearing: Hearing; };

/** The offset a poll asks from. */
export type Cursor = ReturnType<ListenOptions["offsets"]["read"]>;

/** What each turn of the listener's loop works with: the provider, the offset file, the handlers and the signal. */
export type Polling = { provider: PollingProvider; offsets: ListenOptions["offsets"]; parts: HandlerParts; signal: ListenOptions["signal"] };
