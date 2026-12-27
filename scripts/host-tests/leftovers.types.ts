/** One unit of `systemctl --user list-units --output=json`. */
export interface ListedUnit {
  unit: string;
  active: string;
}

/** What the host holds after a group ran. */
export interface Listings {
  units: readonly ListedUnit[];
  /** Each container and volume, as `<compose project> <name>`. */
  dockerObjects: readonly string[];
  /** The journal of the user manager since the group began, one JSON object a line. */
  journal: string;
}
