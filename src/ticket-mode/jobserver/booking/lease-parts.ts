// @ts-check
/**
 * The scopes that are parts of a lease's own (HEY-501): a command that makes scopes of its own, as break-check does for its copies, names each after its lease's scope, so that what they use, cores and memory, is its lease's. PURE.
 *
 * A PART'S NAME is the lease's scope name without `.scope`, then digits, then `-break-check.scope` (`break-check/one-run/scope-name.ts`).
 */
/** The `--name` break-check gives the lease it takes for itself. */
export const BREAK_CHECK_LEASE = "break-check";

const PART = /^(.+-cmd-\d+)-break-check\.scope$/;
const DIGITS = /^\d+$/;

/** Whether `scope` is the lease's own, `leaseScope`, or a part of it. PURE. */
export const isOfLease = (scope: string, leaseScope: string | undefined): boolean => leaseScope !== undefined && (scope === leaseScope || isPartOfLease(scope, leaseScope));

/** Whether `scope` is a part of the lease whose own scope is `leaseScope`. PURE. */
export function isPartOfLease(scope: string, leaseScope: string): boolean {
  const base = PART.exec(scope)?.[1];
  const lease = leaseScope.slice(0, -".scope".length);
  return base !== undefined && base.startsWith(lease) && DIGITS.test(base.slice(lease.length));
}
