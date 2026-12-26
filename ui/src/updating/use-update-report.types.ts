import type { Client } from "../api/client.ts";
import type { ViewConnection } from "../api/types.ts";
import type { Page } from "../shell/routes.types.ts";
import type { UpdateView } from "./update-model.types.ts";

/** What the page needs to write down an update: the `page` it is, the `update` screen it shows, the `connection` it shows and the `client` that sends. */
export type Reporting = Readonly<{ page: Page; update: UpdateView; connection: ViewConnection | null; client: Pick<Client, "reportUpdate"> }>;

/** What the service answers a report with. A `Response` is its answer, and a function that throws is a board that is down. */
export type Answer = () => Response;

/** The answer the test's service gives, held in a box so a test can change it while the page is open. */
export type AnswerBox = { current: Answer };

/** One report the page sent to the service, as the test's service recorded it. */
export type SentReport = Readonly<{ report: unknown; init: RequestInit; at: number }>;
