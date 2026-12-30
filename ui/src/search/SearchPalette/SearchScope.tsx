import type { ScopeProps } from "./SearchScope.types.ts";

/**
 * The line that says what is searched, and how many rows there are.
 * @param props the scope line's props
 * @param props.count the count's text
 */
export function SearchScope({ count }: ScopeProps) {
  return (
    <div className="search-scope">
      <span>Searching every project and everyone's tickets</span>
      <span className="search-spacer" />
      <span role="status">{count}</span>
    </div>
  );
}
