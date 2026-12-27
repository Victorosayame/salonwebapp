import { mongo, Schema } from 'mongoose';

const id = (ref?: string) => ({
  type: Schema.Types.ObjectId,
  required: true,
  ...(ref ? { ref } : {}),
});
const nullableId = (ref?: string) => ({
  type: Schema.Types.ObjectId,
  default: null,
  ...(ref ? { ref } : {}),
});
const date = { type: Date, required: true };
const nullableDate = { type: Date, default: null };
const version = {
  type: Number,
  default: 1,
  required: true,
  min: 1,
  validate: Number.isInteger,
};
const count = {
  type: Number,
  required: true,
  min: 0,
  validate: Number.isInteger,
};
const text = { type: String, required: true, maxlength: 254 };
const selector = { type: String, required: true, match: /^[A-Za-z0-9_-]{22}$/ };
const binary = (bytes: number, required = true) => ({
  type: Buffer,
  required,
  select: false,
  validate: (value: Buffer | InstanceType<typeof mongo.BSON.Binary> | null) =>
    value == null ||
    (Buffer.isBuffer(value)
      ? value.length === bytes
      : value instanceof mongo.BSON.Binary && value.length() === bytes),
});
const choice = (values: string[]) => ({
  type: String,
  required: true,
  enum: values,
});
const opts = (collection: string) => ({
  collection,
  timestamps: true as const,
  strict: 'throw' as const,
  autoCreate: false,
  autoIndex: false,
});
const ttl = { expireAfterSeconds: 0 };
const unique = { unique: true };
const activeToken = { usedAt: null, revokedAt: null };
const userId = id('User');
const businessId = id('Business');
const membershipId = id('Membership');
const schemaVersion = version;
const token = { selector, verifierHash: binary(32), expiresAt: date };

export const AuthSessionSchema = new Schema(
  {
    selector,
    verifierHash: binary(32),
    businessId,
    membershipId,
    userId,
    schemaVersion,
    membershipHistoryEventId: nullableId(),
    authenticationMethods: {
      type: [String],
      required: true,
      enum: ['PASSWORD', 'TOTP', 'RECOVERY_CODE'],
      validate: (values: string[]) =>
        values.includes('PASSWORD') && new Set(values).size === values.length,
    },
    mfaVerifiedAt: nullableDate,
    reauthenticatedAt: nullableDate,
    revokedAt: nullableDate,
    lastSeenAt: date,
    idleExpiresAt: date,
    absoluteExpiresAt: date,
    revocationReasonCode: { type: String, maxlength: 80, default: null },
    replacedBySessionId: nullableId('AuthSession'),
  },
  opts('authSessions'),
);
AuthSessionSchema.index(
  { selector: 1 },
  { ...unique, name: 'auth_session_selector_unique' },
);
AuthSessionSchema.index(
  { businessId: 1, userId: 1, revokedAt: 1, absoluteExpiresAt: 1 },
  { name: 'auth_session_scoped_user' },
);
AuthSessionSchema.index(
  { businessId: 1, membershipId: 1, revokedAt: 1 },
  { name: 'auth_session_scoped_membership' },
);
AuthSessionSchema.index(
  { userId: 1, revokedAt: 1 },
  { name: 'auth_session_user_revocation' },
);
AuthSessionSchema.index(
  { absoluteExpiresAt: 1 },
  { ...ttl, name: 'auth_session_expiry_ttl' },
);

export const EmailVerificationTokenSchema = new Schema(
  {
    ...token,
    userId,
    businessId,
    membershipId,
    schemaVersion,
    invitationId: nullableId('AuthInvitation'),
    emailNormalizedSnapshot: { ...text, lowercase: true, trim: true },
    purpose: choice(['INVITATION_ACCEPTANCE', 'OWNER_BOOTSTRAP']),
    usedAt: nullableDate,
    revokedAt: nullableDate,
  },
  opts('emailVerificationTokens'),
);
EmailVerificationTokenSchema.pre('validate', function () {
  if (
    (this.purpose === 'INVITATION_ACCEPTANCE') !==
    (this.invitationId != null)
  ) {
    this.invalidate(
      'invitationId',
      'Invitation linkage must match verification purpose.',
    );
  }
});
EmailVerificationTokenSchema.index(
  { selector: 1 },
  { ...unique, name: 'auth_verify_selector_unique' },
);
EmailVerificationTokenSchema.index(
  { businessId: 1, invitationId: 1 },
  {
    ...unique,
    name: 'auth_verify_invitation_active_unique',
    partialFilterExpression: {
      purpose: 'INVITATION_ACCEPTANCE',
      ...activeToken,
    },
  },
);
EmailVerificationTokenSchema.index(
  { businessId: 1, membershipId: 1 },
  {
    ...unique,
    name: 'auth_verify_owner_active_unique',
    partialFilterExpression: { purpose: 'OWNER_BOOTSTRAP', ...activeToken },
  },
);
EmailVerificationTokenSchema.index(
  { expiresAt: 1 },
  { ...ttl, name: 'auth_verify_expiry_ttl' },
);

export const PasswordResetTokenSchema = new Schema(
  {
    ...token,
    userId,
    emailNormalizedSnapshot: { ...text, lowercase: true, trim: true },
    emailVerifiedAtSnapshot: date,
    usedAt: nullableDate,
    revokedAt: nullableDate,
    schemaVersion,
  },
  opts('passwordResetTokens'),
);
PasswordResetTokenSchema.index(
  { selector: 1 },
  { ...unique, name: 'auth_reset_selector_unique' },
);
PasswordResetTokenSchema.index(
  { userId: 1 },
  {
    ...unique,
    name: 'auth_reset_user_active_unique',
    partialFilterExpression: activeToken,
  },
);
PasswordResetTokenSchema.index(
  { expiresAt: 1 },
  { ...ttl, name: 'auth_reset_expiry_ttl' },
);

export const AuthInvitationSchema = new Schema(
  {
    ...token,
    businessId,
    membershipId,
    userId,
    schemaVersion,
    invitedByUserId: userId,
    revokedByUserId: nullableId('User'),
    emailNormalizedSnapshot: { ...text, lowercase: true, trim: true },
    displayNameSnapshot: { ...text, maxlength: 120 },
    rolesSnapshot: {
      type: [String],
      required: true,
      enum: ['MANAGER', 'RECEPTIONIST', 'STAFF'],
      validate: (values: string[]) =>
        values.length > 0 && new Set(values).size === values.length,
    },
    status: choice(['PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED']),
    acceptedAt: nullableDate,
    revokedAt: nullableDate,
    emailVerifiedAt: nullableDate,
    onboardingCompletedAt: nullableDate,
  },
  opts('authInvitations'),
);
AuthInvitationSchema.index(
  { businessId: 1, selector: 1 },
  { ...unique, name: 'auth_invitation_selector_unique' },
);
AuthInvitationSchema.index(
  { businessId: 1, membershipId: 1 },
  {
    ...unique,
    name: 'auth_invitation_pending_unique',
    partialFilterExpression: { status: 'PENDING' },
  },
);
AuthInvitationSchema.index(
  { businessId: 1, emailNormalizedSnapshot: 1, status: 1 },
  { name: 'auth_invitation_scoped_email_status' },
);
AuthInvitationSchema.index(
  { expiresAt: 1 },
  { ...ttl, name: 'auth_invitation_expiry_ttl' },
);

export const TotpCredentialSchema = new Schema(
  {
    userId,
    schemaVersion,
    status: choice(['PENDING', 'ACTIVE', 'REVOKED']),
    ciphertext: binary(20),
    iv: binary(12),
    authTag: binary(16),
    keyId: text,
    algorithm: { ...choice(['SHA1']), default: 'SHA1' },
    digits: { type: Number, enum: [6], default: 6, required: true },
    period: { type: Number, enum: [30], default: 30, required: true },
    lastAcceptedStep: {
      ...count,
      required: false,
      default: null,
      validate: (value: number | null) =>
        value === null || Number.isInteger(value),
    },
    failureCount: { ...count, default: 0 },
    blockedUntil: nullableDate,
    recentFailureTimes: {
      type: [Date],
      default: undefined,
      validate: (values: Date[]) => values.length <= 10,
    },
    activatedAt: nullableDate,
    revokedAt: nullableDate,
    replacedByCredentialId: nullableId('TotpCredential'),
    enrolmentChallengeId: nullableId('AuthChallenge'),
  },
  opts('totpCredentials'),
);
for (const status of ['PENDING', 'ACTIVE']) {
  TotpCredentialSchema.index(
    { userId: 1 },
    {
      ...unique,
      name: `auth_totp_${status.toLowerCase()}_user_unique`,
      partialFilterExpression: { status },
    },
  );
}
TotpCredentialSchema.index(
  { userId: 1, createdAt: -1 },
  { name: 'auth_totp_user_created' },
);

export const TotpRecoveryCodeSchema = new Schema(
  {
    userId,
    totpCredentialId: id('TotpCredential'),
    setId: id(),
    schemaVersion,
    codeHash: {
      type: String,
      required: true,
      select: false,
      match: /^\$argon2id\$/,
    },
    status: choice(['ACTIVE', 'USED', 'REVOKED']),
    usedAt: nullableDate,
    revokedAt: nullableDate,
  },
  opts('totpRecoveryCodes'),
);
TotpRecoveryCodeSchema.index(
  { userId: 1, setId: 1, status: 1 },
  { name: 'auth_recovery_user_set_status' },
);
TotpRecoveryCodeSchema.index(
  { totpCredentialId: 1, status: 1 },
  { name: 'auth_recovery_credential_status' },
);

export const AuthChallengeSchema = new Schema(
  {
    ...token,
    schemaVersion,
    userId: nullableId('User'),
    businessId: nullableId('Business'),
    membershipId: nullableId('Membership'),
    membershipHistoryEventId: nullableId(),
    replacesTotpCredentialId: nullableId('TotpCredential'),
    proofTotpCredentialId: nullableId('TotpCredential'),
    onboardingInvitationId: nullableId('AuthInvitation'),
    type: choice([
      'PRE_AUTH',
      'SECOND_FACTOR',
      'TOTP_ENROLMENT',
      'TOTP_REPLACEMENT',
    ]),
    passwordProofFingerprint: { ...binary(32, false), default: null },
    passwordVerifiedAt: nullableDate,
    attempts: { ...count, default: 0 },
    maxAttempts: { ...count, min: 1 },
    consumedAt: nullableDate,
    revokedAt: nullableDate,
  },
  opts('authChallenges'),
);
AuthChallengeSchema.pre('validate', function () {
  if (
    this.type !== 'PRE_AUTH' &&
    (!this.userId ||
      !this.businessId ||
      !this.membershipId ||
      !this.passwordVerifiedAt ||
      !this.passwordProofFingerprint)
  ) {
    this.invalidate(
      'type',
      'Password proof and scoped identity are required for this challenge.',
    );
  }
  if (
    (this.type === 'TOTP_REPLACEMENT') !==
    (this.replacesTotpCredentialId != null)
  ) {
    this.invalidate(
      'replacesTotpCredentialId',
      'Replacement linkage must match challenge type.',
    );
  }
});
AuthChallengeSchema.index(
  { selector: 1 },
  { ...unique, name: 'auth_challenge_selector_unique' },
);
AuthChallengeSchema.index(
  { userId: 1, type: 1, consumedAt: 1, revokedAt: 1 },
  { name: 'auth_challenge_user_type_state' },
);
AuthChallengeSchema.index(
  { expiresAt: 1 },
  { ...ttl, name: 'auth_challenge_expiry_ttl' },
);

export const AuthSecurityEventSchema = new Schema(
  {
    businessId: nullableId('Business'),
    membershipId: nullableId('Membership'),
    actorUserId: nullableId('User'),
    targetUserId: nullableId('User'),
    sessionId: nullableId('AuthSession'),
    eventType: { ...text, match: /^[A-Z][A-Z0-9_]{1,79}$/ },
    reasonCode: { ...text, match: /^[A-Z][A-Z0-9_]{1,79}$/ },
    outcome: choice(['SUCCESS', 'FAILURE', 'DENIED']),
    severity: choice(['INFO', 'WARN', 'ERROR']),
    requestId: { ...text, maxlength: 128 },
    ipHash: binary(32, false),
    userAgentHash: binary(32, false),
    occurredAt: date,
    expiresAt: date,
    schemaVersion,
  },
  { ...opts('authSecurityEvents'), timestamps: false },
);
AuthSecurityEventSchema.index(
  { businessId: 1, occurredAt: -1 },
  { name: 'auth_event_scoped_time' },
);
AuthSecurityEventSchema.index(
  { targetUserId: 1, occurredAt: -1 },
  { name: 'auth_event_target_time' },
);
AuthSecurityEventSchema.index(
  { eventType: 1, occurredAt: -1 },
  { name: 'auth_event_type_time' },
);
AuthSecurityEventSchema.index(
  { expiresAt: 1 },
  { ...ttl, name: 'auth_event_expiry_ttl' },
);

export const authModels = [
  { name: 'AuthSession', schema: AuthSessionSchema },
  { name: 'EmailVerificationToken', schema: EmailVerificationTokenSchema },
  { name: 'PasswordResetToken', schema: PasswordResetTokenSchema },
  { name: 'AuthInvitation', schema: AuthInvitationSchema },
  { name: 'TotpCredential', schema: TotpCredentialSchema },
  { name: 'TotpRecoveryCode', schema: TotpRecoveryCodeSchema },
  { name: 'AuthChallenge', schema: AuthChallengeSchema },
  { name: 'AuthSecurityEvent', schema: AuthSecurityEventSchema },
];
