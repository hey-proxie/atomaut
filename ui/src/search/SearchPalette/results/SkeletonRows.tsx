import { SkeletonRow } from "./SkeletonRow.tsx";

/** How many skeleton rows the palette draws while it searches, and how wide each one's title is, as the board draws them. */
const SKELETON_WIDTHS = ["sk-search-70", "sk-search-55", "sk-search-82", "sk-search-60"] as const;

/** The rows the palette draws while it asks: grey blocks, which do not shimmer for reduced motion (`.sk`). */
export function SkeletonRows() {
  return (
    <>
      {SKELETON_WIDTHS.map((width) => (
        <SkeletonRow key={width} width={width} />
      ))}
    </>
  );
}
