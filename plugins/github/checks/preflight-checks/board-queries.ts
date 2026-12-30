import type { AsyncGh } from "../../index.types.ts";
import type { Board, Owner, Reach } from "../preflight-checks.types.ts";
import type { BoardNodeAnswer, OwnerAnswer } from "./board-queries.types.ts";
import { reasonOf } from "./rows.ts";

const NO_SUCH_BOARD = /could not resolve to a projectv2 with the number/i;

/** The field a query reaches an owner of this `kind` by. */
export const rootOf = ({ kind }: Owner): "organization" | "user" => (kind === "User" ? "user" : "organization");

/** Whether the `owner` reached through `access` holds the board of `number` that the declaration gives `login`. THROWS when GitHub answers neither way. */
export async function hasBoard({ owner, access }: Reach, { owner: login, number }: Board): Promise<boolean> {
  try {
    const data = await graphql<BoardNodeAnswer>(access.gh, `query($login:String!,$number:Int!){ ${rootOf(owner)}(login:$login){ projectV2(number:$number){ id } } }`, { login, number });
    return data[rootOf(owner)].projectV2 !== null;
  } catch (error) {
    if (NO_SUCH_BOARD.test(reasonOf(error))) return false;
    throw error;
  }
}

/** The `data` of one GraphQL document `query` with its `variables` (a number is sent typed), asked through `gh`. */
export async function graphql<Data>(gh: AsyncGh, query: string, variables: Readonly<Record<string, string | number>>): Promise<Data> {
  const fields = Object.entries(variables).flatMap(([name, value]) => [typeof value === "number" ? "-F" : "-f", `${name}=${value}`]);
  return JSON.parse(await gh(["api", "graphql", "-f", `query=${query}`, ...fields])).data;
}

/** The owner `login` names, asked through `gh`. THROWS when GitHub has none. */
export async function ownerNamed(gh: AsyncGh, login: string): Promise<Owner> {
  const response = await graphql<OwnerAnswer>(gh, "query($login:String!){ repositoryOwner(login:$login){ __typename id } }", { login });
  const found = response.repositoryOwner;
  if (found === null) throw new Error(`GitHub has no organisation or user named ${login}`);
  return { id: found.id, kind: found.__typename };
}
