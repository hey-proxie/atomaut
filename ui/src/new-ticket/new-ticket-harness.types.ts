import type { standFetch } from "../../test/fixtures.ts";
import type { Fetch } from "../api/request.types.ts";

/** The options of the page over a stand: a wrap of its fetch, and whether the instance writes tickets. */
export type PageWithOptions = Readonly<{ wrap?: (base: ReturnType<typeof standFetch>) => Fetch; writes?: boolean }>;
