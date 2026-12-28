import type { PullState } from "../../plugins/contracts/tracker-records.types.ts";
import type { ViewEntry } from "../board-view/view-types-and-filters.ts";
import type { Random } from "./index.types.ts";

/** The run, the state the tracker reads of each of its pull requests (absent: unread), and the ends the settle reached. */
export type World = { entry: ViewEntry; states: Record<string, PullState>; ends: Set<"merged" | "closed" | "needs-a-person"> };

/** The options of a finished review round: whether it also opened a pull request while it ran, and each pull request's state by URL. */
export type StartOptions = { opened?: boolean; states?: Record<string, PullState> };

/** Makes a start state of a run, fresh for each seed. */
export type WorldMaker = () => World;

/** What one random event is played on: the run, the random source, the pull requests it may happen to, and the place in the sequence for a failure. */
export type PlayInputs = { world: World; random: Random; pulls: string[]; where: string };
