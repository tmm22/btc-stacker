export function parseAllowedWorkosUserIds(value: string | undefined): Set<string> {
  return new Set(
    (value ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean)
  );
}

export function isAllowedWorkosUser(
  userId: string,
  configuredIds = process.env.WORKOS_ALLOWED_USER_IDS
): boolean {
  const ids = parseAllowedWorkosUserIds(configuredIds);
  // Until all user-facing Convex reads derive tenancy from ctx.auth, this is a
  // deliberately single-owner application. Multiple configured IDs would let a
  // second identity reach routes that still resolve the one legacy owner row.
  return ids.size === 1 && ids.has(userId);
}
