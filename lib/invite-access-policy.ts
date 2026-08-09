export const INVITE_OWNER_RECENT_AUTH_MAX_AGE_MS = 5 * 60 * 1000;

export type VendorInvitationState =
  | "pending"
  | "accepted"
  | "revoked"
  | "expired";

export interface VendorInvitationSnapshot {
  id: string;
  state: VendorInvitationState;
  expiresAt: number;
  organizationId: string | null;
  roleSlug: string | null;
  acceptedUserId: string | null;
  acceptedAt: number | null;
  revokedAt: number | null;
}

interface AccessGrantBase {
  invitationId: string;
  invitationExpiresAt: number;
  invitationOrganizationId: null;
  invitationRoleSlug: null;
  approvedByWorkosUserId: string;
  ownerAuthenticatedAt: number;
  approvedAt: number;
}

export interface ApprovedAccessGrant extends AccessGrantBase {
  state: "approved";
}

export interface AcceptedAccessGrant extends AccessGrantBase {
  state: "accepted";
  acceptedUserId: string;
  acceptedAt: number;
}

export interface RevokedAccessGrant extends AccessGrantBase {
  state: "revoked";
  revokedAt: number;
}

export interface ExpiredAccessGrant extends AccessGrantBase {
  state: "expired";
  expiredAt: number;
}

export type AccessGrant =
  | ApprovedAccessGrant
  | AcceptedAccessGrant
  | RevokedAccessGrant
  | ExpiredAccessGrant;

export interface ExistingTenantState {
  tradingEnabled: boolean;
  legacyCredentialFieldsPresent: boolean;
  credentialCount: number;
  strategyCount: number;
  jobCount: number;
  purchaseCount: number;
}

export interface TenantProvisioningPlan {
  workosUserId: string;
  email: string;
  tradingEnabled: false;
}

function requireNonEmpty(value: string, label: string): void {
  if (!value.trim()) {
    throw new Error(`${label} is required`);
  }
}

function requireTimestamp(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} is invalid`);
  }
}

function requireApproved(grant: AccessGrant): asserts grant is ApprovedAccessGrant {
  if (grant.state !== "approved") {
    throw new Error("Access grant transition is not allowed");
  }
  requireNonEmpty(grant.invitationId, "Approved invitation ID");
  requireNonEmpty(grant.approvedByWorkosUserId, "Approving owner");
  if (
    grant.invitationOrganizationId !== null ||
    grant.invitationRoleSlug !== null
  ) {
    throw new Error("Approved invitation scope is invalid");
  }
  requireTimestamp(grant.invitationExpiresAt, "Approved invitation expiry");
  requireTimestamp(grant.ownerAuthenticatedAt, "Approved owner authentication time");
  requireTimestamp(grant.approvedAt, "Approval time");
  const authAge = grant.approvedAt - grant.ownerAuthenticatedAt;
  if (
    authAge < 0 ||
    authAge > INVITE_OWNER_RECENT_AUTH_MAX_AGE_MS ||
    grant.approvedAt >= grant.invitationExpiresAt
  ) {
    throw new Error("Approved access grant is invalid");
  }
}

function requireApplicationInvitation(
  invitation: VendorInvitationSnapshot
): void {
  requireNonEmpty(invitation.id, "Invitation ID");
  requireTimestamp(invitation.expiresAt, "Invitation expiry");
  if (invitation.organizationId !== null || invitation.roleSlug !== null) {
    throw new Error("Application-wide invitation is required");
  }
}

function requireMatchingInvitation(
  grant: ApprovedAccessGrant,
  invitation: VendorInvitationSnapshot
): void {
  requireApplicationInvitation(invitation);
  if (
    invitation.id !== grant.invitationId ||
    invitation.expiresAt !== grant.invitationExpiresAt ||
    invitation.organizationId !== grant.invitationOrganizationId ||
    invitation.roleSlug !== grant.invitationRoleSlug
  ) {
    throw new Error("Invitation snapshot changed after approval");
  }
}

export function approveInviteAccess(input: {
  now: number;
  expectedOwnerWorkosUserId: string;
  authenticatedOwnerWorkosUserId: string;
  ownerAuthenticatedAt: number;
  invitation: VendorInvitationSnapshot;
  existingGrant: AccessGrant | null;
}): ApprovedAccessGrant {
  requireTimestamp(input.now, "Current time");
  requireNonEmpty(input.expectedOwnerWorkosUserId, "Configured owner");
  requireNonEmpty(input.authenticatedOwnerWorkosUserId, "Authenticated owner");
  if (
    input.authenticatedOwnerWorkosUserId !== input.expectedOwnerWorkosUserId
  ) {
    throw new Error("Exact owner authentication is required");
  }
  requireTimestamp(input.ownerAuthenticatedAt, "Owner authentication time");
  const authAge = input.now - input.ownerAuthenticatedAt;
  if (authAge < 0 || authAge > INVITE_OWNER_RECENT_AUTH_MAX_AGE_MS) {
    throw new Error("Recent owner authentication is required");
  }
  if (input.existingGrant !== null) {
    throw new Error("Invitation already has an access grant");
  }

  const invitation = input.invitation;
  requireApplicationInvitation(invitation);
  if (
    invitation.state !== "pending" ||
    invitation.acceptedUserId !== null ||
    invitation.acceptedAt !== null ||
    invitation.revokedAt !== null
  ) {
    throw new Error("Invitation is not pending");
  }
  if (invitation.expiresAt <= input.now) {
    throw new Error("Invitation has expired");
  }

  return {
    state: "approved",
    invitationId: invitation.id,
    invitationExpiresAt: invitation.expiresAt,
    invitationOrganizationId: null,
    invitationRoleSlug: null,
    approvedByWorkosUserId: input.authenticatedOwnerWorkosUserId,
    ownerAuthenticatedAt: input.ownerAuthenticatedAt,
    approvedAt: input.now,
  };
}

function requireEmptyExistingTenant(existing: ExistingTenantState | null): void {
  if (existing === null) {
    return;
  }
  if (
    existing.tradingEnabled !== false ||
    existing.legacyCredentialFieldsPresent !== false ||
    existing.credentialCount !== 0 ||
    existing.strategyCount !== 0 ||
    existing.jobCount !== 0 ||
    existing.purchaseCount !== 0
  ) {
    throw new Error("Accepted user already owns trading state");
  }
}

export function acceptInviteAccess(input: {
  now: number;
  grant: AccessGrant;
  invitation: VendorInvitationSnapshot;
  authenticatedWorkosUserId: string;
  authenticatedWorkosEmail: string;
  acceptedUserAlreadyGranted: boolean;
  existingTenant: ExistingTenantState | null;
}): {
  grant: AcceptedAccessGrant;
  provisioning: TenantProvisioningPlan;
} {
  requireTimestamp(input.now, "Current time");
  requireApproved(input.grant);
  requireNonEmpty(input.authenticatedWorkosUserId, "Accepted user");
  requireNonEmpty(input.authenticatedWorkosEmail, "Accepted user email");
  if (input.acceptedUserAlreadyGranted !== false) {
    throw new Error("Accepted user already has an access grant");
  }

  const invitation = input.invitation;
  requireMatchingInvitation(input.grant, invitation);
  if (
    invitation.state !== "accepted" ||
    invitation.revokedAt !== null ||
    !invitation.acceptedUserId ||
    invitation.acceptedAt === null
  ) {
    throw new Error("Invitation acceptance is invalid");
  }
  requireTimestamp(invitation.acceptedAt, "Invitation acceptance time");
  if (invitation.acceptedUserId !== input.authenticatedWorkosUserId) {
    throw new Error("Invitation accepted user does not match authentication");
  }
  if (
    invitation.acceptedAt <= input.grant.approvedAt ||
    invitation.acceptedAt > input.now ||
    invitation.acceptedAt >= input.grant.invitationExpiresAt
  ) {
    throw new Error("Invitation acceptance time is invalid");
  }
  requireEmptyExistingTenant(input.existingTenant);

  return {
    grant: {
      ...input.grant,
      state: "accepted",
      acceptedUserId: invitation.acceptedUserId,
      acceptedAt: invitation.acceptedAt,
    },
    provisioning: {
      workosUserId: invitation.acceptedUserId,
      // The authenticated WorkOS profile is authoritative. Invitation email is
      // deliberately absent because application invitations are not email-bound.
      email: input.authenticatedWorkosEmail,
      tradingEnabled: false,
    },
  };
}

export function revokeInviteAccess(input: {
  now: number;
  grant: AccessGrant;
  invitation: VendorInvitationSnapshot;
}): RevokedAccessGrant {
  requireTimestamp(input.now, "Current time");
  requireApproved(input.grant);
  requireMatchingInvitation(input.grant, input.invitation);
  if (
    input.invitation.state !== "revoked" ||
    input.invitation.revokedAt === null ||
    input.invitation.acceptedUserId !== null ||
    input.invitation.acceptedAt !== null
  ) {
    throw new Error("Invitation revocation is invalid");
  }
  requireTimestamp(input.invitation.revokedAt, "Invitation revocation time");
  if (
    input.invitation.revokedAt < input.grant.approvedAt ||
    input.invitation.revokedAt > input.now
  ) {
    throw new Error("Invitation revocation time is invalid");
  }
  return {
    ...input.grant,
    state: "revoked",
    revokedAt: input.invitation.revokedAt,
  };
}

export function expireInviteAccess(input: {
  now: number;
  grant: AccessGrant;
  invitation: VendorInvitationSnapshot;
}): ExpiredAccessGrant {
  requireTimestamp(input.now, "Current time");
  requireApproved(input.grant);
  requireMatchingInvitation(input.grant, input.invitation);
  if (
    input.invitation.state !== "expired" ||
    input.invitation.acceptedUserId !== null ||
    input.invitation.acceptedAt !== null ||
    input.invitation.revokedAt !== null
  ) {
    throw new Error("Invitation expiry is invalid");
  }
  if (input.now < input.grant.invitationExpiresAt) {
    throw new Error("Invitation has not expired");
  }
  return {
    ...input.grant,
    state: "expired",
    expiredAt: input.now,
  };
}
