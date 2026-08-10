import { describe, expect, test } from "bun:test";
import {
  acceptInviteAccess,
  approveInviteAccess,
  expireInviteAccess,
  revokeInviteAccess,
  type AccessGrant,
  type ExistingTenantState,
  type VendorInvitationSnapshot,
} from "@/lib/invite-access-policy";

const NOW = 2_000_000_000_000;
const EXPIRES_AT = NOW + 60_000;

function pendingInvitation(
  overrides: Partial<VendorInvitationSnapshot> = {}
): VendorInvitationSnapshot {
  return {
    id: "invitation_123",
    state: "pending",
    expiresAt: EXPIRES_AT,
    organizationId: null,
    roleSlug: null,
    acceptedUserId: null,
    acceptedAt: null,
    revokedAt: null,
    ...overrides,
  };
}

function approvedGrant() {
  return approveInviteAccess({
    now: NOW,
    expectedOwnerWorkosUserId: "user_owner",
    authenticatedOwnerWorkosUserId: "user_owner",
    ownerAuthenticatedAt: NOW - 300_000,
    invitation: pendingInvitation(),
    existingGrant: null,
  });
}

function acceptedInvitation(
  overrides: Partial<VendorInvitationSnapshot> = {}
): VendorInvitationSnapshot {
  return pendingInvitation({
    state: "accepted",
    acceptedUserId: "user_friend",
    acceptedAt: NOW + 1_000,
    ...overrides,
  });
}

const emptyTenant: ExistingTenantState = {
  tradingEnabled: false,
  legacyCredentialFieldsPresent: false,
  credentialCount: 0,
  strategyCount: 0,
  jobCount: 0,
  purchaseCount: 0,
};

describe("invite-only access policy", () => {
  test("exact owner approval accepts the inclusive recent-auth boundary", () => {
    const grant = approvedGrant();
    expect(grant).toEqual({
      state: "approved",
      invitationId: "invitation_123",
      invitationExpiresAt: EXPIRES_AT,
      invitationOrganizationId: null,
      invitationRoleSlug: null,
      approvedByWorkosUserId: "user_owner",
      ownerAuthenticatedAt: NOW - 300_000,
      approvedAt: NOW,
    });
  });

  test("approval rejects wrong, missing, stale, or future owner authentication", () => {
    const base = {
      now: NOW,
      expectedOwnerWorkosUserId: "user_owner",
      authenticatedOwnerWorkosUserId: "user_owner",
      ownerAuthenticatedAt: NOW,
      invitation: pendingInvitation(),
      existingGrant: null,
    };
    const invalid = [
      { ...base, expectedOwnerWorkosUserId: "" },
      { ...base, authenticatedOwnerWorkosUserId: "user_other" },
      { ...base, ownerAuthenticatedAt: 0 },
      { ...base, ownerAuthenticatedAt: NOW - 300_001 },
      { ...base, ownerAuthenticatedAt: NOW + 1 },
    ];
    for (const input of invalid) {
      expect(() => approveInviteAccess(input)).toThrow();
    }
  });

  test("approval rejects non-pending, inconsistent, expired, and duplicate invitations", () => {
    const base = {
      now: NOW,
      expectedOwnerWorkosUserId: "user_owner",
      authenticatedOwnerWorkosUserId: "user_owner",
      ownerAuthenticatedAt: NOW,
      invitation: pendingInvitation(),
      existingGrant: null as AccessGrant | null,
    };
    const invalid = [
      { ...base, invitation: pendingInvitation({ state: "accepted" }) },
      {
        ...base,
        invitation: pendingInvitation({ acceptedUserId: "user_friend" }),
      },
      { ...base, invitation: pendingInvitation({ acceptedAt: NOW }) },
      { ...base, invitation: pendingInvitation({ revokedAt: NOW }) },
      { ...base, invitation: pendingInvitation({ expiresAt: NOW }) },
      {
        ...base,
        invitation: pendingInvitation({ organizationId: "org_wrong" }),
      },
      { ...base, invitation: pendingInvitation({ roleSlug: "member" }) },
      { ...base, existingGrant: approvedGrant() },
    ];
    for (const input of invalid) {
      expect(() => approveInviteAccess(input)).toThrow();
    }
  });

  test("acceptance binds accepted_user_id and actual authenticated email", () => {
    const result = acceptInviteAccess({
      now: NOW + 2_000,
      grant: approvedGrant(),
      invitation: acceptedInvitation(),
      authenticatedWorkosUserId: "user_friend",
      authenticatedWorkosEmail: "actual-profile@example.com",
      acceptedUserAlreadyGranted: false,
      existingTenant: null,
    });

    expect(result.grant).toMatchObject({
      state: "accepted",
      acceptedUserId: "user_friend",
      acceptedAt: NOW + 1_000,
    });
    expect(result.provisioning).toEqual({
      workosUserId: "user_friend",
      email: "actual-profile@example.com",
      tradingEnabled: false,
    });
    expect(JSON.stringify(result)).not.toContain("accept_invitation_url");
    expect(JSON.stringify(result)).not.toContain("credential");
  });

  test("acceptance rejects identity, snapshot, state, and timestamp conflicts", () => {
    const grant = approvedGrant();
    const base = {
      now: NOW + 2_000,
      grant: grant as AccessGrant,
      invitation: acceptedInvitation(),
      authenticatedWorkosUserId: "user_friend",
      authenticatedWorkosEmail: "friend@example.com",
      acceptedUserAlreadyGranted: false,
      existingTenant: null,
    };
    const invalid = [
      { ...base, authenticatedWorkosUserId: "user_other" },
      { ...base, authenticatedWorkosUserId: "" },
      { ...base, authenticatedWorkosEmail: "" },
      { ...base, acceptedUserAlreadyGranted: true },
      {
        ...base,
        invitation: acceptedInvitation({ id: "invitation_changed" }),
      },
      {
        ...base,
        invitation: acceptedInvitation({ expiresAt: EXPIRES_AT + 1 }),
      },
      { ...base, invitation: pendingInvitation() },
      {
        ...base,
        invitation: acceptedInvitation({ acceptedUserId: null }),
      },
      {
        ...base,
        invitation: acceptedInvitation({ revokedAt: NOW + 1_000 }),
      },
      {
        ...base,
        invitation: acceptedInvitation({ acceptedAt: NOW - 1 }),
      },
      {
        ...base,
        invitation: acceptedInvitation({ acceptedAt: NOW }),
      },
      {
        ...base,
        invitation: acceptedInvitation({ acceptedAt: NOW + 3_000 }),
      },
      {
        ...base,
        invitation: acceptedInvitation({ acceptedAt: EXPIRES_AT }),
      },
      {
        ...base,
        invitation: acceptedInvitation({ organizationId: "org_wrong" }),
      },
    ];
    for (const input of invalid) {
      expect(() => acceptInviteAccess(input)).toThrow();
    }
  });

  test("terminal acceptance and revocation can be reconciled after expiry", () => {
    const grant = approvedGrant();
    expect(
      acceptInviteAccess({
        now: EXPIRES_AT + 10_000,
        grant,
        invitation: acceptedInvitation({ acceptedAt: EXPIRES_AT - 1 }),
        authenticatedWorkosUserId: "user_friend",
        authenticatedWorkosEmail: "friend@example.com",
        acceptedUserAlreadyGranted: false,
        existingTenant: null,
      }).grant.state
    ).toBe("accepted");
    expect(
      revokeInviteAccess({
        now: EXPIRES_AT + 10_000,
        grant,
        invitation: pendingInvitation({
          state: "revoked",
          revokedAt: EXPIRES_AT - 1,
        }),
      }).state
    ).toBe("revoked");
  });

  test("every terminal transition revalidates the persisted approval proof", () => {
    const grant = approvedGrant();
    const malformed = [
      { ...grant, invitationId: "" },
      { ...grant, approvedByWorkosUserId: "" },
      { ...grant, invitationExpiresAt: Number.POSITIVE_INFINITY },
      { ...grant, invitationOrganizationId: "org_wrong" },
      { ...grant, invitationRoleSlug: "member" },
      { ...grant, ownerAuthenticatedAt: Number.NaN },
      { ...grant, approvedAt: Number.NaN },
      { ...grant, ownerAuthenticatedAt: grant.approvedAt + 1 },
      {
        ...grant,
        ownerAuthenticatedAt:
          grant.approvedAt - 5 * 60 * 1000 - 1,
      },
      { ...grant, invitationExpiresAt: grant.approvedAt },
    ] as unknown as AccessGrant[];

    for (const invalid of malformed) {
      expect(() =>
        acceptInviteAccess({
          now: NOW + 2_000,
          grant: invalid,
          invitation: acceptedInvitation(),
          authenticatedWorkosUserId: "user_friend",
          authenticatedWorkosEmail: "friend@example.com",
          acceptedUserAlreadyGranted: false,
          existingTenant: null,
        })
      ).toThrow();
      expect(() =>
        revokeInviteAccess({
          now: NOW + 2_000,
          grant: invalid,
          invitation: pendingInvitation({
            state: "revoked",
            revokedAt: NOW + 1_000,
          }),
        })
      ).toThrow();
      expect(() =>
        expireInviteAccess({
          now: EXPIRES_AT,
          grant: invalid,
          invitation: pendingInvitation({ state: "expired" }),
        })
      ).toThrow();
    }
  });

  test("only an empty trading-disabled existing tenant may be linked", () => {
    expect(
      acceptInviteAccess({
        now: NOW + 2_000,
        grant: approvedGrant(),
        invitation: acceptedInvitation(),
        authenticatedWorkosUserId: "user_friend",
        authenticatedWorkosEmail: "friend@example.com",
        acceptedUserAlreadyGranted: false,
        existingTenant: emptyTenant,
      }).provisioning
    ).toMatchObject({ tradingEnabled: false });

    for (const patch of [
      { tradingEnabled: true },
      { legacyCredentialFieldsPresent: true },
      { credentialCount: 1 },
      { strategyCount: 1 },
      { jobCount: 1 },
      { purchaseCount: 1 },
    ]) {
      expect(() =>
        acceptInviteAccess({
          now: NOW + 2_000,
          grant: approvedGrant(),
          invitation: acceptedInvitation(),
          authenticatedWorkosUserId: "user_friend",
          authenticatedWorkosEmail: "friend@example.com",
          acceptedUserAlreadyGranted: false,
          existingTenant: { ...emptyTenant, ...patch },
        })
      ).toThrow("Accepted user already owns trading state");
    }

    for (const acceptedUserAlreadyGranted of [undefined, null, 0]) {
      expect(() =>
        acceptInviteAccess({
          now: NOW + 2_000,
          grant: approvedGrant(),
          invitation: acceptedInvitation(),
          authenticatedWorkosUserId: "user_friend",
          authenticatedWorkosEmail: "friend@example.com",
          acceptedUserAlreadyGranted,
          existingTenant: null,
        } as unknown as Parameters<typeof acceptInviteAccess>[0])
      ).toThrow("Accepted user already has an access grant");
    }
    for (const existingTenant of [
      undefined,
      false,
      0,
      { ...emptyTenant, legacyCredentialFieldsPresent: undefined },
      { ...emptyTenant, legacyCredentialFieldsPresent: null },
      { ...emptyTenant, legacyCredentialFieldsPresent: 0 },
    ]) {
      expect(() =>
        acceptInviteAccess({
          now: NOW + 2_000,
          grant: approvedGrant(),
          invitation: acceptedInvitation(),
          authenticatedWorkosUserId: "user_friend",
          authenticatedWorkosEmail: "friend@example.com",
          acceptedUserAlreadyGranted: false,
          existingTenant,
        } as unknown as Parameters<typeof acceptInviteAccess>[0])
      ).toThrow();
    }
  });

  test("revocation and expiry are one-way terminal transitions", () => {
    const grant = approvedGrant();
    const accepted = acceptInviteAccess({
      now: NOW + 2_000,
      grant,
      invitation: acceptedInvitation(),
      authenticatedWorkosUserId: "user_friend",
      authenticatedWorkosEmail: "friend@example.com",
      acceptedUserAlreadyGranted: false,
      existingTenant: null,
    }).grant;
    const revoked = revokeInviteAccess({
      now: NOW + 2_000,
      grant,
      invitation: pendingInvitation({
        state: "revoked",
        revokedAt: NOW + 1_000,
      }),
    });
    const expired = expireInviteAccess({
      now: EXPIRES_AT,
      grant,
      invitation: pendingInvitation({ state: "expired" }),
    });
    expect(revoked.state).toBe("revoked");
    expect(expired.state).toBe("expired");

    for (const terminal of [accepted, revoked, expired]) {
      expect(() =>
        expireInviteAccess({
          now: EXPIRES_AT,
          grant: terminal,
          invitation: pendingInvitation({ state: "expired" }),
        })
      ).toThrow("Access grant transition is not allowed");
      expect(() =>
        acceptInviteAccess({
          now: NOW + 2_000,
          grant: terminal,
          invitation: acceptedInvitation(),
          authenticatedWorkosUserId: "user_friend",
          authenticatedWorkosEmail: "friend@example.com",
          acceptedUserAlreadyGranted: false,
          existingTenant: null,
        })
      ).toThrow("Access grant transition is not allowed");
      expect(() =>
        revokeInviteAccess({
          now: NOW + 2_000,
          grant: terminal,
          invitation: pendingInvitation({
            state: "revoked",
            revokedAt: NOW + 1_000,
          }),
        })
      ).toThrow("Access grant transition is not allowed");
      expect(() =>
        approveInviteAccess({
          now: NOW,
          expectedOwnerWorkosUserId: "user_owner",
          authenticatedOwnerWorkosUserId: "user_owner",
          ownerAuthenticatedAt: NOW,
          invitation: pendingInvitation(),
          existingGrant: terminal,
        })
      ).toThrow("Invitation already has an access grant");
    }
  });

  test("revocation and expiry reject early, stale, or changed transitions", () => {
    const grant = approvedGrant();
    expect(() =>
      expireInviteAccess({
        now: EXPIRES_AT - 1,
        grant,
        invitation: pendingInvitation({ state: "expired" }),
      })
    ).toThrow();
    for (const invitation of [
      pendingInvitation({ state: "revoked", revokedAt: null }),
      pendingInvitation({ state: "revoked", revokedAt: NOW - 1 }),
      pendingInvitation({ state: "revoked", revokedAt: NOW + 3_000 }),
      pendingInvitation({
        state: "revoked",
        acceptedUserId: "user_friend",
        acceptedAt: NOW + 500,
        revokedAt: NOW + 1_000,
      }),
      pendingInvitation({
        id: "invitation_changed",
        state: "revoked",
        revokedAt: NOW + 1_000,
      }),
      pendingInvitation({
        organizationId: "org_wrong",
        state: "revoked",
        revokedAt: NOW + 1_000,
      }),
    ]) {
      expect(() =>
        revokeInviteAccess({
          now: invitation.revokedAt === EXPIRES_AT ? EXPIRES_AT : NOW + 2_000,
          grant,
          invitation,
        })
      ).toThrow();
    }
  });

  test("expiry requires a matching authoritative expired snapshot", () => {
    const grant = approvedGrant();
    for (const invitation of [
      pendingInvitation(),
      acceptedInvitation(),
      pendingInvitation({ state: "revoked", revokedAt: NOW + 1_000 }),
      pendingInvitation({ state: "expired", acceptedUserId: "user_friend" }),
      pendingInvitation({ state: "expired", id: "invitation_changed" }),
      pendingInvitation({ state: "expired", organizationId: "org_wrong" }),
    ]) {
      expect(() =>
        expireInviteAccess({ now: EXPIRES_AT, grant, invitation })
      ).toThrow();
    }
  });
});
