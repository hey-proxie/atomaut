// @ts-check
/**
 * The scopes that are parts of a lease's own (HEY-501): a command that makes scopes of its own, as break-check does for its copies, names each after its lease's scope, so that what they use is its lease's. PURE.
 *
 * A PART'S NAME is the lease's scope name without `.scope`, then digits, then `-break-check.scope` (`break-check/scope-name.ts`).
 */
const PART = /^(.+-cmd-\d+)-break-check\.scope$/;
const DIGITS = /^\d+$/;

/** Whether `scope` is a part of the lease whose own scope is `leaseScope`. PURE. */
export function isPartOfLease(scope: string, leaseScope: string): boolean {
  const base = PART.exec(scope)?.[1];
  const lease = leaseScope.slice(0, -".scope".length);
  return base !== undefined && base.startsWith(lease) && DIGITS.test(base.slice(lease.length));
}
