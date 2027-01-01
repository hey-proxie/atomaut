/**
 * The types of the check-in burst (HEY-660): the caller's clock (`burst.ts`), and what it hands to the host.
 */

/** What is asked over one SSH session of its own: the owner's `check_in`, one `ticket` read, or `/api/host` read directly. */
export type CallKind = "check_in" | "ticket" | "host-read";

/** How long after SSH was started the process was ready, the call was sent and it was answered, in ms; whether it was, and how many reads the answer said were late. */
export type Answered = Readonly<{ readyMs: number; sentMs: number; answeredMs: number; isOk: boolean; isGivenUp?: boolean; latePhrases: number }>;

/** One call of a burst, on the caller's clock: `startedAt` is when SSH was started (ms since the epoch). */
export type CallerCall = Answered & Readonly<{ id: string; kind: CallKind; startedAt: number }>;

/** One burst: its number, whether the board was profiled during it, whether the board's process changed during it, and its calls. */
export type Burst = Readonly<{ number: number; isProfiled: boolean; isVoid: boolean; calls: readonly CallerCall[] }>;

/** Where the run's things are on the host, and how they are started there. */
export type Settings = Readonly<{ host: string; isInspected: boolean; settleMs: number; ssh: string; node: string; tool: string; checkout: string; out: string; bursts: number; quietBursts: number; tickets: number; everyMs: number; keys: readonly string[]; unit: string; pid: string; inspectPort: string }>;

/** One answer of the recorder on the host: one JSON line. */
export type Reply = Readonly<{ folder?: string; pid?: number; keys?: readonly string[]; isClosed?: boolean; error?: string }>;

/** The recorder on the host, asked one command at a time. */
export type Recorder = Readonly<{ ask: (command: string) => Promise<Reply>; end: () => Promise<void> }>;

/** A process on the host, as the caller holds it: a line to write, the next line it wrote, and its end. */
export type Session = Readonly<{ say: (line: string) => void; line: () => Promise<string>; end: () => Promise<number>; kill: () => void }>;

/** What one burst is made of: the settings, the run's folder on the host, its number and the ticket keys it reads. */
export type BurstPlan = Readonly<{ settings: Settings; folder: string; number: number; keys: readonly string[] }>;

/** One call of a burst: what it is, its id, and the ticket it reads. */
export type Wanted = Readonly<{ kind: CallKind; id: string; key?: string }>;

/** What the bursts are made with: the settings, the recorder, the run's folder, the ticket keys and when the first burst started. */
export type Run = Readonly<{ settings: Settings; recorder: Recorder; folder: string; keys: readonly string[]; startedAt: number }>;

/** A run as it starts: what stays the same through it, and what is noted as it goes. */
export type Opened = Readonly<{ started: Run; progress: Progress }>;

/** How far the run is: the bursts made, the void ones among them, and the board's process now. It changes as bursts are made. */
export type Progress = { made: Burst[]; voids: number; pid: number };

/** What the tool is asked to do. */
export type ToolCall = Readonly<{ name: string; arguments: object }>;

/** An answer of the tool over MCP, as much of it as is read. */
export type McpAnswer = Readonly<{ id?: number; result?: { isError?: boolean; content?: readonly { text?: string }[] } }>;

/** The time since the call's SSH was started, in ms. */
export type Since = () => number;

/** When a call was ready and sent, noted as it goes, so a call given up on keeps what it reached. */
export type Marks = { readyMs?: number; sentMs?: number };

/** What a call is timed with, and where its times are noted. */
export type Clock = Readonly<{ since: Since; marks: Marks }>;
