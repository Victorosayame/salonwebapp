export enum BusinessStatus {
  Active = 'ACTIVE',
  Inactive = 'INACTIVE',
}

export enum UserStatus {
  Active = 'ACTIVE',
  Suspended = 'SUSPENDED',
  Deactivated = 'DEACTIVATED',
}

export enum MembershipStatus {
  Invited = 'INVITED',
  Active = 'ACTIVE',
  Suspended = 'SUSPENDED',
  Revoked = 'REVOKED',
}

export enum MembershipRole {
  Owner = 'OWNER',
  Manager = 'MANAGER',
  Receptionist = 'RECEPTIONIST',
  Staff = 'STAFF',
  Customer = 'CUSTOMER',
}

export enum ConfirmationMode {
  Manual = 'MANUAL',
  Automatic = 'AUTOMATIC',
}

export enum DepositPolicy {
  None = 'NONE',
  Optional = 'OPTIONAL',
  Required = 'REQUIRED',
}

export enum DepositAmountType {
  Fixed = 'FIXED',
  Percentage = 'PERCENTAGE',
}

export enum ManualPaymentMethod {
  Cash = 'CASH',
  BankTransfer = 'BANK_TRANSFER',
}
