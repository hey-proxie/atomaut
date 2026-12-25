/** One of the two things the code host is asked of a hold: whether it is to be `on`, and `what` a refusal says could not be done. */
export type Ask = Readonly<{ on: boolean; what: string }>;
