import type { HerdrAnswerOptions } from "../../herdr-agents/herdr-runner.types.ts";
import type { OutsideClient } from "../outside-calls/outside-client.types.ts";
import type { ExecOptions, ExecResult } from "../../plugins/manifest.ts";
export type Herdr = (arguments_: string[], timeoutMs?: number) => string;

/** herdr without holding the loop: the one slow call, `agent start`, so a start does not stop the board answering, and (A11-282) the listings every pass of the tick makes. */
export type HerdrAsync = (arguments_: string[], timeoutMs: number, options?: PromptOptions) => Promise<string>;

/** What the sender of a prompt says of it: `resent`, that it sends the text again if herdr refuses it (HEY-426). */
export type PromptOptions = Pick<HerdrAnswerOptions, "resent">;

/** How a herdr call is run: the program, its arguments, and `exec`'s options. `realExecAsync` by default. */
export type ExecAsync = (file: string, arguments_: readonly string[], options: ExecOptions) => Promise<ExecResult>;

/** The herdr service of this machine, when it has one registered: the instance starts the unit and never spawns the server itself. */
export type HerdrService = Readonly<{ registered: () => boolean; start: () => void }>;

/** An error herdr refused, with the stderr it wrote. */
export type StderrError = Error & { stderr?: string };

/** A fake herdr: given its arguments, it returns the answer text. */
export type ArgumentsRun = (arguments_: string[]) => string;

/** An error that may carry the stderr herdr wrote. */
export type StderrCarrier = { stderr?: unknown };

/** How a herdr call is run through the board's outside client: the client, the exec seam, and whether refusals are echoed. */
export type HerdrThroughClientOptions = { outside?: OutsideClient; exec?: ExecAsync; echo?: boolean };

/** The herdr server's command: the program, and its arguments. */
export type HerdrServerCommand = { file: string; args: string[] };

/** What a herdr call returned: its exit status, and the output it wrote. */
export type HerdrExecResult = { status: number | null; stdout: string; stderr: string };
