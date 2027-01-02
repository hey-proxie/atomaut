import type { HerdrHost } from "./herdr-terminals.types.ts";
import type { OpenedPane, StartOrder } from "./index.types.ts";

/** What Claude is started with in an opened pane. */
export type HerdrLaunch = Readonly<{ host: HerdrHost; order: StartOrder; opened: OpenedPane }>;

/** The part of a herdr failure that carries its standard error. */
export type HerdrFailure = { stderr?: unknown };
