import { describe, expect, test } from "bun:test";
import { resolve } from "path";

const projectRoot = resolve(import.meta.dir, "..");

async function read(relativePath: string): Promise<string> {
  return await Bun.file(resolve(projectRoot, relativePath)).text();
}

function convexModules(): string[] {
  return Array.from(new Bun.Glob("convex/**/*.ts").scanSync({ cwd: projectRoot }))
    .filter((p) => !p.includes("_generated"))
    .sort();
}

// The ESLint rule that forbids raw public Convex builders only fires when someone
// runs `bun run lint` by hand: there is no CI, and Next 16 no longer lints during
// `next build`. These tests are the enforcement that actually runs.
describe("Convex public function surface", () => {
  // convex/tenantAuth.ts is the ONE module allowed to touch the raw builders; it wraps
  // them in authenticated builders that resolve the tenant from ctx.auth.
  const rawBuilderExemptModules = ["convex/tenantAuth.ts"];

  test("no module outside tenantAuth builds a raw public Convex function", async () => {
    const offenders: string[] = [];

    for (const relativePath of convexModules()) {
      if (rawBuilderExemptModules.includes(relativePath)) continue;
      const source = await read(relativePath);

      // `query`/`mutation`/`action` from any spelling of _generated/server, including
      // the ESM-correct `.js` specifier which the ESLint glob does not match.
      const generated =
        /import\s*\{[^}]*\b(query|mutation|action)\b[^}]*\}\s*from\s*["'][^"']*_generated\/server(\.js)?["']/s;
      // `_generated/server` re-exports these verbatim, so importing them straight from
      // "convex/server" yields an identical PUBLIC function.
      const generic =
        /import\s*\{[^}]*\b(queryGeneric|mutationGeneric|actionGeneric)\b[^}]*\}\s*from\s*["']convex\/server["']/s;
      // Namespace import then `s.query(...)`.
      const namespaced =
        /import\s*\*\s*as\s+(\w+)\s*from\s*["'][^"']*_generated\/server(\.js)?["']/s;

      if (generated.test(source)) offenders.push(`${relativePath} (raw builder from _generated/server)`);
      if (generic.test(source)) offenders.push(`${relativePath} (generic builder from convex/server)`);

      const ns = source.match(namespaced);
      if (ns && new RegExp(`\\b${ns[1]}\\.(query|mutation|action)\\b`).test(source)) {
        offenders.push(`${relativePath} (namespaced raw builder)`);
      }
    }

    expect(offenders).toEqual([]);
  });

  test("every module that defines public functions is explicitly classified", async () => {
    // Modules permitted to expose a public (non-internal) Convex surface. Adding a module
    // here is a deliberate security decision: every public function must resolve its tenant
    // from ctx.auth and must not accept a client-supplied user id.
    const publicSurfaceModules = [
      "convex/tenantAuth.ts",
      "convex/tenantQueries.ts",
      "convex/credentialUseAudit.ts",
    ];

    const found: string[] = [];
    for (const relativePath of convexModules()) {
      const source = await read(relativePath);
      // authenticatedQuery/authenticatedMutation come from tenantAuth and are public-but-guarded.
      if (/\b(authenticatedQuery|authenticatedMutation|authenticatedAction)\s*\(/.test(source)) {
        found.push(relativePath);
      }
    }

    for (const module of found) {
      expect(publicSurfaceModules).toContain(module);
    }
  });

  test("no public Convex function accepts a caller-supplied user id", async () => {
    for (const relativePath of ["convex/tenantQueries.ts"]) {
      const source = await read(relativePath);
      // A public function taking v.id("users") would let a caller name another tenant.
      expect(source).not.toContain('v.id("users")');
    }
  });
});
