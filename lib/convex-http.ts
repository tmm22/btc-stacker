export function getConvexHttpActionsUrl(): string | null {
  const rawUrl = process.env.CONVEX_URL ?? process.env.NEXT_PUBLIC_CONVEX_URL;

  if (!rawUrl) {
    return null;
  }

  const trimmed = rawUrl.trim().replace(/\/+$/, "");

  if (!trimmed) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname.endsWith(".convex.cloud")) {
      parsed.hostname = `${parsed.hostname.slice(0, -".convex.cloud".length)}.convex.site`;
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return trimmed.replace(/\.convex\.cloud(?=$|[/:?#])/, ".convex.site");
  }
}
