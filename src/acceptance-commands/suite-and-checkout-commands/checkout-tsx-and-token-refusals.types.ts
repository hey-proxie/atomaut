/** The checkouts a `cd` refusal is measured against: the project's primary checkout, and the built-in checkout, `null` when it cannot be told. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the checkouts come from the host file and the row's tracker, where null is a read that failed (primaryCheckoutOfHost, builtInCheckoutOf) and an omitted checkout is the default read the caller did not ask for
export type CheckoutDependencies = { primaryCheckout?: string | null; builtInCheckout?: string | null; };
