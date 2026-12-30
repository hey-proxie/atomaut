import type { Dispatch, SetStateAction } from "react";

import type { Listing } from "../ShellProvider.types.ts";

/** Sets the connections listing the shell holds. */
export type ListingSetter = Dispatch<SetStateAction<Listing | null>>;

/** Reads the connections file again. */
export type RetryRead = () => void;

/** What the connections read gives the shell: the listing, and the function that reads it again. */
export type ListingRead = Readonly<{ listing: Listing | null; retry: RetryRead }>;
