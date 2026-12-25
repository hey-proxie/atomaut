/** How the proxy is broken for one test: the instance cannot be reached, forwarded to, its key refused, or its answer is not JSON. */
export type Break = "reach" | "forward" | "key" | "not-json";
