/**
 * Role capabilities come from the server (`/auth/me` returns the RBAC keys
 * for each membership), so this file never duplicates the matrix. The backend
 * still enforces every key - these helpers only decide what the UI shows.
 */

import type { Membership } from "../auth/AuthProvider";

export type Permission = string;

export const moneyPermissions = {
  cashflowRead: "money.cashflow.read",
  profitRead: "money.profit.read",
  expenseCreate: "money.expense.create_operating",
  ledgerRead: "money.ledger.read_operating",
  ledgerManage: "money.ledger.manage_operating",
  nonOperatingManage: "money.non_operating.manage",
} as const;

export function hasPermission(
  membership: Membership | null | undefined,
  permission: Permission,
): boolean {
  return Boolean(membership?.permissions?.includes(permission));
}

export function canAny(
  membership: Membership | null | undefined,
  permissions: readonly Permission[],
): boolean {
  return permissions.some((permission) => hasPermission(membership, permission));
}

/** Anyone who may record a money entry of some kind. */
export function canRecordMoney(membership: Membership | null | undefined): boolean {
  return canAny(membership, [
    moneyPermissions.expenseCreate,
    moneyPermissions.ledgerManage,
    moneyPermissions.nonOperatingManage,
  ]);
}
