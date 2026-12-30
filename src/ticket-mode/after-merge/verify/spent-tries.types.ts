import type { CheckRecord } from "../checks.ts";

/** A check parked on a capability that a runner has. */
export type RoutedCheck = CheckRecord & Readonly<{ needs: NonNullable<CheckRecord["needs"]> & Readonly<{ routedTo: string }> }>;
