/** A point on the page, in SVG units. */
export type Point = { x: number; y: number };

/** The page's position of each node, by its id. */
export type Positions = Map<string, Point>;

/** A box on the page: where it sits, its lines of text, its classes and its id. */
export type NodeBox = { spot: Point; lines: string[]; classes: string; id: string };

/** The part of a step edge that is the same for a neighbouring step: its opening tag, stroke and label. */
export type EdgeOpening = { opening: string; stroke: string; label: string };

/** A step between two neighbouring columns, with its columns apart, signed. */
export type NeighbourEdge = { from: Point; to: Point; columns: number };
