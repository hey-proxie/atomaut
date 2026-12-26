/** One element that took the focus: what it is called, and whether it showed a focus ring (an outline or a shadow) while it had it. */
export type Stop = Readonly<{ name: string; ringed: boolean }>;

/** What the page says of the element that took the focus: what it could be called, what it is, and how its focus ring is drawn. */
export type Focused = Readonly<{
  words: string; tag: string; type: string | undefined; id: string; className: string;
  focusVisible: boolean; outlineStyle: string; outlineWidth: string; boxShadow: string;
}>;
