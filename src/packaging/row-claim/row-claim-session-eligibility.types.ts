import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

/** The fake world the session-eligibility tests answer from: the code host's rows and pull requests. */
export type World = ReturnType<typeof createFakeCodeHost>["rowsWorld"];

/** A scene the eligibility tests set up: the session, the claimed body, the held rows, the blockers and the open pull requests. */
export type Scene = {
  session?: string; claimedBody?: string; held?: number[]; blockers?: { number: number; state: "OPEN" | "CLOSED" }[];
  pulls?: ScenePull[];
};

/** An open pull request a scene holds, with what it closes, changes and is reviewed as. */
export type ScenePull = { number: number; closes?: number[]; files?: string[]; merged?: boolean; headRefOid?: string; reviewDecision?: string | null; reviews?: object[] };

/** The options of the tooling scene: the reviews its pull request carries and the rows its session holds. */
export type ToolingOptions = { reviews?: object[]; held?: number[] };

/** A row a claim-world test puts in the code host. */
export type ClaimWorldRow = { number: number; labels?: string[]; body?: string; blockedBy?: number[] };

/** A pull request a claim-world test puts in the code host. */
export type ClaimWorldPull = { number: number; closes?: number[]; body?: string; files?: string[]; headRefName?: string };

/** The options of a claim world: its rows, its pull requests, and a setup that runs on the world. */
export type ClaimWorldOptions = { rows?: ClaimWorldRow[]; pulls?: ClaimWorldPull[]; setup?: (world: World) => void };

/** The adopted branch a claim may name, when it adopts one. */
export type AdoptedBranch = { adoptedBranch?: string };

/** The reason a claim was adopted with, when it carries one. */
export type AdoptedClaim = { reason?: string };
