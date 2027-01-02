/** The one Herdr Core (`hc`) the board speaks to (HEY-698): its version, its protocol generation and every method that is called on it. */
export const HC_VERSION = "0.1.23";
export const HC_GENERATION = 1;

export const HC_METHODS = ["hello", "terminal.run", "terminal.list", "terminal.get", "terminal.read", "terminal.send", "terminal.keys", "terminal.kill", "terminal.rm"] as const;
