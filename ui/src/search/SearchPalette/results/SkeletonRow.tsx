import type { SkeletonRowProps } from "./SkeletonRow.types.ts";

/**
 * One grey block row, as the palette draws while it asks.
 * @param props the row's props
 * @param props.width the class of the row's title width
 */
export function SkeletonRow({ width }: SkeletonRowProps) {
  return (
    <li aria-hidden="true" className="search-row search-skeleton-row">
      <div className="sk sk-search-dot" />
      <div className="search-skeleton-lines"><div className={`sk sk-search-title ${width}`} /><div className="sk sk-search-meta" /></div>
      <div className="sk sk-search-status" />
    </li>
  );
}
