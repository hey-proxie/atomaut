/** One way of spawning npm or npx (or a bare pnpm) that the guard looks for: what to call it and the text that matches it. */
export type SpawnShape = { name: string; pattern: RegExp };

/** A spawn found in a file: its line, the command it names, and the shape it has. */
export type Hit = { line: number; spelling: string; shape: string };
