/** The shapes of a batch with questions. */

import type { setup } from "../run-setup-fixture.test.support.ts";

/** Runs while the batch is working, before it is answered. */
export type WhileWorking = () => void;

/** A made world's root folder and its settings, where a batch session is saved. */
export type BatchSessionMade = { root: string; settings: ReturnType<typeof setup>["settings"] };
