import type { Request } from 'express';
import type { Types } from 'mongoose';

import type { MembershipRole, MembershipStatus } from '../core/core.enums';

export interface AuthenticatedUserView {
  id: string;
  displayName: string;
  email: string;
  emailVerifiedAt: string;
}

export interface AuthenticatedMembershipView {
  id: string;
  businessId: string;
  businessName: string;
  businessSlug: string;
  roles: MembershipRole[];
  status: MembershipStatus;
}

export interface AuthenticatedSessionView {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

export interface AuthenticatedContext {
  userId: Types.ObjectId;
  businessId: Types.ObjectId;
  membershipId: Types.ObjectId;
  roles: MembershipRole[];
  user: AuthenticatedUserView;
  currentMembership: AuthenticatedMembershipView;
  activeMemberships: AuthenticatedMembershipView[];
  session: AuthenticatedSessionView;
}

export interface AuthenticatedRequest extends Request {
  auth?: AuthenticatedContext;
}
