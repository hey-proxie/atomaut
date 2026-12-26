import type { loadClasses } from "../decision-run/registry.ts";
import type { serveOrdersByRun } from "./serve-by-run.ts";
import type { ServeByRunDependencies } from "./serve-by-run.types.ts";
import type { TicketItem, TicketPort } from "../ticket-port/port.types.ts";

/** What the stub port recorded: the posts it was asked to make and the changes it was asked to write. */
export type PortLog = { posts: unknown[]; changes: unknown[] };

/** The `exec` a serve test passes in: it runs a command and returns what it printed. */
export type Exec = NonNullable<Parameters<typeof serveOrdersByRun>[1]["exec"]>;

/** The dependencies a test scenario overrides for one tick of the serve. */
export type Scenario = {
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- left out takes the tick's default seats file and item, and `null` is a tick with no seats file or an unreadable item, which the tests pass
  seats?: string | null; apply?: ServeByRunDependencies["apply"]; item?: TicketItem | null; exec?: Exec; classes?: string; heldBy?: string;
};

/** The `servedBy` field a wake event carries when a run served it. */
export type ServedByField = { servedBy?: string };

/** One call the stub exec was asked to run: its arguments and the text it was sent on standard input. */
export type SeenCall = { argv: readonly string[]; stdin: string };

/** The answer a tier question gave: its value, whether the provider fell back, and what was asked. */
export type TierAnswer = { value: string; fellBack: boolean; asked?: string };

/** The inputs of a refusal test: its name, the seats file's content and the loaded classes. */
export type SeatRefusal = { name: string; seats: string; classes: Awaited<ReturnType<typeof loadClasses>> };

/** What a stubbed exec reply carries: the exec itself and the argument lists it was called with. */
export type ExecReply = { exec: Exec; calls: string[][] };

/** The port a test stubs, with the log of what it wrote. */
export type StubPortResult = { port: TicketPort; log: PortLog };

/** The source texts an untouched-check reads. */
export type UntouchedSources = { wake: string; runnerRule: string; workGate: string; acceptance: string };
