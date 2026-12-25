// @ts-check
/** The types of `tailscale-serve.test.ts`: the answers a fake `tailscale` gives, and the body of a check run with a stand-in on the PATH. */
import type { RunResult } from "./index.types.ts";

/** What a fake `tailscale` answers to each call: its status, the serve config it reads, and the outcome of each change it is asked for. */
export type TailnetAnswers = { status?: RunResult; serve?: string; put?: RunResult; remove?: RunResult };

/** A check that runs while a stand-in directory is first on the PATH. */
export type CheckBody = () => void;
