/** The checkouts a `cd` refusal is measured against: the project's primary checkout, and the built-in checkout, `null` when it cannot be told. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- a null primaryCheckout means it cannot be told (a test passes it) and a left-out one is read from the host; builtInCheckoutOf answers null for no separate clone or cannot tell, which leaving it out also means
export type CheckoutDependencies = { primaryCheckout?: string | null; builtInCheckout?: string | null; };
