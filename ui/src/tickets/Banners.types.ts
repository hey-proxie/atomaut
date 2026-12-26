import type { ReactNode } from "react";
import type { FromSearch } from "../search/use-from-search.types.ts";

/** The props of the status banner: the sentence it says, and a link or other control beside it, when there is one. */
export type StatusBannerProps = Readonly<{ children: ReactNode; action?: ReactNode }>;

/** What `tickets.preflight` holds: the check that failed and what it printed. `QueueView.held` is null while no run is held. */
export type Held = Readonly<{ name: string; reason: string }>;

/** The props of the held banner: the check that failed, or nothing when no run is held. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- an instance from before the field sends no `held` key, while this release's queue route writes null when no run is held
export type HeldBannerProps = Readonly<{ held: Held | null | undefined }>;

/** The props of the banner over a ticket opened from search: the search view the ticket was opened from. */
export type FromSearchBannerProps = Readonly<{ view: NonNullable<FromSearch> }>;
