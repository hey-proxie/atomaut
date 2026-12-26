export interface Setup {
  host?: (root: string, checkout: string) => object;
  ticket?: string;
}

/** Breaks a copy of the fixture project, in the checkout it is given. */
export type CheckoutSpoiler = (checkout: string) => void;
