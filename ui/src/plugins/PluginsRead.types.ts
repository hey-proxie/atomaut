import type { Dispatch, ReactNode, SetStateAction } from "react";

import type { Answer } from "../api/answer.types.ts";
import type { Client } from "../api/client.ts";
import type { PluginsAnswer, ViewConnection } from "../api/types.ts";
import type { PollState, PollView } from "../api/use-poll.types.ts";
/** The plugins as the instance last answered them: `/api/plugins`, with `refresh` to read them again. The shape the shared lifecycle components take. */
export type PluginsReadValue = PollView<PluginsAnswer> & Readonly<{ refresh: () => void }>;

/** The plugins read as held for one client: its view, and how many reads in a row found nothing. */
export type Held = Readonly<{ client: Client; view: PollView<PluginsAnswer>; misses: number }>;

/** A read the page asks for: how many times it was asked, and whether the instance should run its checks again. */
export type Attempt = Readonly<{ count: number; check: boolean }>;

/** The props of the plugins read: the page it is provided to. */
export type PluginsReadProps = Readonly<{ children: ReactNode }>;

/** The props of the provider of an instance's plugins read: the page it is provided to. */
export type ReadOfInstanceProps = Readonly<{ children: ReactNode }>;

/** The inputs of the one read that is made when the page asks for it. */
export type AnswerReadArguments = Readonly<{ client: Client; connection: ViewConnection | null; attempt: Attempt; start: PollView<PluginsAnswer>; setHeld: Dispatch<SetStateAction<Held>> }>;

/** The inputs of the timer that reads the plugins again while they are waiting or being checked. */
export type ReadAgainTimerArguments = Readonly<{ waiting: boolean; checking: boolean; held: Held; setAttempt: Dispatch<SetStateAction<Attempt>> }>;

/** The inputs of the held view that an answer makes. */
export type HeldAfterArguments = Readonly<{ answer: Answer<PluginsAnswer>; client: Client; connection: ViewConnection | null; start: PollView<PluginsAnswer> }>;

/** A failed answer of the instance API. */
export type FailedAnswer = Extract<Answer<unknown>, { ok: false }>;

/** The state a failed read is in, as the shared lifecycle components name it. */
export type FailureState = PollState;
