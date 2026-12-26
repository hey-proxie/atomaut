/** The one seam the promotion test adds to the absent-directory reads: the checkout each tracker key's files are read in. */
export type CheckoutSeam = { checkoutOf: (key: string) => string | null };
