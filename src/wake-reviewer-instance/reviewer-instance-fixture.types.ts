/** Every herdr and git call in the order it was made, so a test can say what happened BEFORE what. */
export type Events = string[];

/** What one fake checkout holds: its event log, the trees and refs it has made, and the failures asked for. */
export type CheckoutState = {
  events: Events;
  trees: Map<string, string>;
  gen: Map<number, number>;
  refs: Set<number>;
  failFetch: boolean;
  failRemove: boolean;
  failLink: boolean;
};

/** The checkout failures a test asks for, both off by default. */
export type CheckoutFailures = { failFetch?: boolean; failLink?: boolean };

/** The options of `fakeCheckout`: the event log to share, and the failures to inject, all off by default. */
export type FakeCheckoutOptions = { events?: Events; failFetch?: boolean; failRemove?: boolean; failLink?: boolean };

/** The request a dependency-link step makes: the path it links into. */
export type CheckoutLinkRequest = { path: string };
