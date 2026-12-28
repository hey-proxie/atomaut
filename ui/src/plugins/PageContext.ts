import { createContext, useContext } from "react";

import type { PageValue } from "./PageContext.types.ts";

const PageContext = createContext<PageValue | null>(null);

export const PageProvider = PageContext.Provider;

/** The page's values. Used only inside the page's tabs. */
export function usePage(): PageValue {
  const value = useContext(PageContext);
  if (value === null) throw new Error("usePage was used outside the Plugins page");
  return value;
}
