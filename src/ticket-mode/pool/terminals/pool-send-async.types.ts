// @ts-check

/** What herdr answers to an asynchronous call, given the arguments it is called with. */
export type HerdrAnswer = (arguments_: string[]) => Promise<string>;
