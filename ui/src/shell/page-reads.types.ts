import type { ReactElement } from "react";

import type { Fetch } from "../api/request.types.ts";

/** A page opened for a test: its address, what answers its reads, and how it is drawn. */
export type OpenedPage = Readonly<{ path: string; fetch: Fetch; draw: (fetchWith: Fetch) => ReactElement }>;

/** Opens a page for a test, by its name. */
export type PageOpener = () => OpenedPage;

/** A read the test holds until it releases it: its path, and the release that answers it. */
export type HeldRequest = Readonly<{ path: string; release: () => void }>;
