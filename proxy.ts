import { authkitProxy } from "@workos-inc/authkit-nextjs";

export default authkitProxy({
  middlewareAuth: {
    enabled: true,
    unauthenticatedPaths: [
      "/callback",
      "/sign-in",
      "/sign-out",
      // API routes enforce their own response-appropriate authentication:
      // JSON 401/403 for enabled human routes, bearer auth for cron, and a
      // deterministic 405 for the Phase 0 locked write routes.
      "/api/:path*",
    ],
  },
});

export const config = {
  // Cron and health must remain independent of AuthKit configuration. In
  // particular, a bad cookie password must never prevent the bearer-authenticated
  // scheduler from reaching its handler.
  matcher: [
    "/((?!api/(?:cron|health)(?:/|$)|_next/static|_next/image|favicon.ico).*)",
  ],
};
