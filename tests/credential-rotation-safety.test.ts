import { describe, expect, test } from "bun:test";
import { resolve } from "path";
import { runBestEffortCredentialRotation } from "@/app/api/cron/route";

const cronRoutePath = resolve(
  import.meta.dir,
  "../app/api/cron/route.ts"
);
const convexHttpPath = resolve(import.meta.dir, "../convex/http.ts");

describe("credential rotation safety", () => {
  test("a rejected housekeeping rotation never escapes to the order path", async () => {
    let attempts = 0;

    await expect(
      runBestEffortCredentialRotation(async () => {
        attempts += 1;
        throw new Error("rotation unavailable");
      }, 10)
    ).resolves.toBeUndefined();

    expect(attempts).toBe(1);
  });

  test("a hanging rotation is aborted within its bounded timeout", async () => {
    let observedAbort = false;

    await expect(
      runBestEffortCredentialRotation(
        async (signal) =>
          await new Promise<void>((_resolve, reject) => {
            signal.addEventListener(
              "abort",
              () => {
                observedAbort = true;
                reject(new Error("aborted"));
              },
              { once: true }
            );
          }),
        5
      )
    ).resolves.toBeUndefined();

    expect(observedAbort).toBe(true);
  });

  test("execution and final reporting precede optional rotation", async () => {
    const source = await Bun.file(cronRoutePath).text();
    const execution = source.indexOf("const result = await executeJob");
    const finalReport = source.indexOf(
      "recorded = await recordExecution(convexUrl, cronSecret, payload)"
    );
    const rotation = source.indexOf(
      "await runBestEffortCredentialRotation(pendingCredentialRotation)"
    );

    expect(execution).toBeGreaterThan(-1);
    expect(finalReport).toBeGreaterThan(execution);
    expect(rotation).toBeGreaterThan(finalReport);
    expect(source.match(/const result = await executeJob/g)).toHaveLength(1);
    expect(source).toContain("dueJob.user.tradingEnabled === true");
    expect(source).not.toContain("dueJob.user.tradingEnabled !== false");
  });

  test("legacy rotation is explicit-user CAS and the rolling endpoint never selects getFirst", async () => {
    const route = await Bun.file(cronRoutePath).text();
    const convexHttp = await Bun.file(convexHttpPath).text();

    expect(route).toContain('fetch(`${convexUrl}/keys/rotate-legacy`');
    expect(route).toContain("expectedEncryptedApiKey: dueJob.user.encryptedApiKey");
    expect(route).toContain("expectedEncryptedApiSecret: dueJob.user.encryptedApiSecret");
    expect(route).not.toContain('fetch(`${convexUrl}/keys/upsert`');
    expect(convexHttp).toContain("internal.users.upsertLegacyApiKeys");
    expect(convexHttp).not.toContain(
      "const existing = await ctx.runQuery(internal.users.getFirst"
    );
  });
});
