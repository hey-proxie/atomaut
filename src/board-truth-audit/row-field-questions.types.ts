import type { RoadmapNode } from "./board-truth-shapes.types.ts";

/** The epic a row is held to on one Project, and the `Roadmap` value that epic holds there. */
export type RoadmapEpicValue = { epic: RoadmapNode; value: string; };
