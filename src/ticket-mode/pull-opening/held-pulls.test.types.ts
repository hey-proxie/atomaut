import type { MainSeams } from "../../pulls/pr-open.types.ts";
import type { HeldPullView, HoldHost } from "./hold-pull.types.ts";

/** What a run of `pr:open` in `held-pulls.test.ts` is over: what the code host shows, the calls of it replaced, and the seams of `main` replaced. */
export type Scene = Readonly<{ shown?: HeldPullView; host?: Partial<HoldHost>; over?: MainSeams }>;
