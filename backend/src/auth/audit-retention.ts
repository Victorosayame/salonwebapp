export const DEFAULT_AUTH_AUDIT_RETENTION_DAYS = 180;
export const DAY_MS = 86_400_000;

export function authAuditExpiry(
  occurredAt: Date,
  days = DEFAULT_AUTH_AUDIT_RETENTION_DAYS,
): Date {
  return new Date(occurredAt.getTime() + days * DAY_MS);
}
