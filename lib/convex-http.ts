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

export function getConvexClientUrl(): string | null {
  const rawUrl = process.env.NEXT_PUBLIC_CONVEX_URL ?? process.env.CONVEX_URL;

  if (!rawUrl) {
    return null;
  }

  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname.endsWith(".convex.site")) {
      parsed.hostname = `${parsed.hostname.slice(0, -".convex.site".length)}.convex.cloud`;
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return trimmed.replace(/\.convex\.site(?=$|[/:?#])/, ".convex.cloud");
  }
}

export function convexUrlsReferToSameDeployment(
  clientUrl: string,
  actionsUrl: string
): boolean {
  try {
    const client = new URL(clientUrl);
    const actions = new URL(actionsUrl);
    const clientSuffix = ".convex.cloud";
    const actionsSuffix = ".convex.site";
    const isRootUrl = (url: URL) =>
      url.pathname === "/" &&
      url.search === "" &&
      url.hash === "" &&
      url.username === "" &&
      url.password === "";

    if (
      client.hostname.endsWith(clientSuffix) &&
      actions.hostname.endsWith(actionsSuffix)
    ) {
      return (
        client.protocol === "https:" &&
        actions.protocol === "https:" &&
        client.port === "" &&
        actions.port === "" &&
        isRootUrl(client) &&
        isRootUrl(actions) &&
        client.hostname.slice(0, -clientSuffix.length) ===
        actions.hostname.slice(0, -actionsSuffix.length)
      );
    }

    const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
    return (
      localHosts.has(client.hostname) &&
      localHosts.has(actions.hostname) &&
      client.origin === actions.origin &&
      isRootUrl(client) &&
      isRootUrl(actions)
    );
  } catch {
    return false;
  }
}
