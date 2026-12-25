import type { PullRouteDependencies } from "../pull-routes/index.types.ts";
import type { Following } from "./following.types.ts";

/** What a route answers: its status and its body. */
export type Answer = [number, unknown];

/** What the routes are given: how a reference is read, the board's repositories, and the pool's following, absent on a board whose pool has none. */
export type FollowRouteDependencies = PullRouteDependencies & Readonly<{ following?: Following }>;
