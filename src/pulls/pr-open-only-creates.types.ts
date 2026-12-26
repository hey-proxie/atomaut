/** A call the wrapper was asked, as the code host runner saw it: the request, and its arguments. */
export type Ask = { request: any; args: readonly string[] };

/** A check that runs with the wrapper's environment set. */
export type HostCheck = () => void;
