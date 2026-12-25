/** A listed agent as the test fakes give it: its label and its status. */
export type LabelledAgent = { label: string; status: string };
/** The herdr command runner a delivery is given: it takes the command's arguments and returns what herdr printed. */
export type HerdrCommandRunner = (arguments_: string[]) => string;
