/** The port the tailnet mount proxies to. Not 8787 (the event receiver) nor 4318 (the OTel receiver). A file of its own, so that reading it does not load the server. */
export const TRACE_PAGES_PORT = 8788;
