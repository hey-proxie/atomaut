/** The checkouts a `cd` refusal is measured against: the project's primary checkout, and the built-in checkout, `null` when it cannot be told. */
export type CheckoutDependencies = { primaryCheckout?: string | null; builtInCheckout?: string | null; };
