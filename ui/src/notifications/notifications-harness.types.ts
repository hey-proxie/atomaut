import type { standFetch } from "../../test/fixtures.ts";
import type { Fetch } from "../api/request.types.ts";
import type { ConfigView } from "../api/types.ts";
import type { WriterMore } from "../new-ticket/new-ticket-fixtures.types.ts";
import type { Run } from "../new-ticket/use-writer-runs.types.ts";
import type { Page } from "../shell/routes.types.ts";

/** Stands between the page and its `fetch`, to hold or watch a call. */
export type Wrap = (base: ReturnType<typeof standFetch>) => Fetch;

/** The fields of a finished request: its run's fields, and how many minutes ago it finished. */
export type FinishedFields = Partial<Run> & Readonly<{ minutes?: number }>;

/** The options of the panel over a board: the page to open, the board's other answers, the wrap of its fetch, and the config. */
export type PanelOverOptions = Readonly<{ more?: WriterMore; page?: Page; wrap?: Wrap; config?: ConfigView }>;

/** The options of a page over a board: the board's other answers, the wrap of its fetch, and the config. */
export type PageInOptions = Readonly<{ more?: WriterMore; wrap?: Wrap; config?: ConfigView }>;

/** The body of a dismiss of finished requests: the ids of the requests it clears. */
export type DismissFinishedBody = { ids: string[] };
