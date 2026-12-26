/** `Omit<T, K>` taken of each member of a union `T` on its own, so a discriminated union keeps its discriminant, as an object rest destructure does. */
export type WithoutKeys<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A union of a labelled circle and a labelled square, for the test of a union's members. */
export type ShapeWithLabel = { kind: "circle"; radius: number; label?: string } | { kind: "square"; side: number; label?: string };
