import type { HostSample, ScopeSample } from "../../host-pressure/sample.types.ts";
import type { MadeDesk, World } from "../desk.test.support.types.ts";
import type { Lease } from "../index.types.ts";

/** A made-up desk with the lease under test on it. */
export type StartedIdle = MadeDesk & Readonly<{ lease: Lease }>;

/** What a test does before a look, told the time. */
export type BeforeLook = (now: number) => void;

/** What a made-up host's one scope is, and what the host has besides. */
export type Hosted = Partial<ScopeSample> & Readonly<{ over?: Partial<HostSample> }>;

/** The part of a world a test moves. */
export type MovedWorld = Pick<World, "sample" | "state" | "now">;

/** One lease as `atomaut budget --json` names it. */
export type Named = Readonly<{ name: string }>;

/** The time of a step since the calm began, and what the lease held then. */
export type Step = readonly [number, number];

/** What looks that note steps are told: the time they count from, what is done before each, and where the steps go. */
export type Stepping = Readonly<{ from: number; before: BeforeLook; steps: Step[] }>;
