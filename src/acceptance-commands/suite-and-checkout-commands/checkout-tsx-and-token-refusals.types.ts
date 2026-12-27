import type { Unreadable } from "../../lib/unreadable.types.ts";

/** The checkouts a `cd` refusal is measured against: the project's primary checkout, read from the host when left out and the failure when it cannot be told, and the built-in checkout, left out when there is none or it cannot be told. */
export type CheckoutDependencies = { primaryCheckout?: string | Unreadable; builtInCheckout?: string; };
