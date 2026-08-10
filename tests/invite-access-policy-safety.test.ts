import { describe, expect, test } from "bun:test";
import { resolve } from "path";

const projectRoot = resolve(import.meta.dir, "..");

async function read(relativePath: string): Promise<string> {
  return await Bun.file(resolve(projectRoot, relativePath)).text();
}

describe("invite policy remains pure and unwired", () => {
  test("contains no runtime, secret, trading, or email-authorization dependency", async () => {
    const source = await read("lib/invite-access-policy.ts");
    expect(source).not.toMatch(/^import\s/m);
    expect(source).not.toContain("process.env");
    expect(source).not.toContain("Date.now");
    expect(source).not.toContain("fetch(");
    expect(source).not.toContain("Convex");
    expect(source).not.toContain("@workos-inc");
    expect(source).not.toContain("invitation.email");
    expect(source).not.toContain("accept_invitation_url");
    expect(source).not.toContain("encryptedApiKey");
    expect(source).not.toContain("sell");
    expect(source).not.toContain("withdraw");
  });

  test("is not imported by any runtime file", async () => {
    const runtimeFiles = [
      ...new Bun.Glob("app/**/*.{ts,tsx}").scanSync({ cwd: projectRoot }),
      ...new Bun.Glob("components/**/*.{ts,tsx}").scanSync({ cwd: projectRoot }),
      ...new Bun.Glob("convex/**/*.ts").scanSync({ cwd: projectRoot }),
      ...new Bun.Glob("lib/**/*.ts").scanSync({ cwd: projectRoot }),
      ...new Bun.Glob("scripts/**/*.ts").scanSync({ cwd: projectRoot }),
      ...new Bun.Glob("*.{ts,tsx}").scanSync({ cwd: projectRoot }),
    ];
    for (const path of runtimeFiles) {
      if (path === "lib/invite-access-policy.ts") continue;
      expect(await read(path)).not.toContain("invite-access-policy");
    }
  });

  test("provisioning output is structurally trading-disabled and empty", async () => {
    const source = await read("lib/invite-access-policy.ts");
    const provisioning = source.slice(
      source.indexOf("export interface TenantProvisioningPlan"),
      source.indexOf("function requireNonEmpty")
    );
    expect(provisioning).toContain("tradingEnabled: false");
    expect(provisioning).not.toContain("credential");
    expect(provisioning).not.toContain("strategy");
    expect(provisioning).not.toContain("job");
    expect(provisioning).not.toContain("purchase");
  });
});
