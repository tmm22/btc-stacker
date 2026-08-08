import { describe, expect, test } from "bun:test";
import { resolve } from "path";

const projectRoot = resolve(import.meta.dir, "..");

async function read(relativePath: string): Promise<string> {
  return await Bun.file(resolve(projectRoot, relativePath)).text();
}

describe("migration UI lockdown", () => {
  test("browser credential removal cannot be mistaken for disabling cron", async () => {
    const source = await read("app/dashboard/settings/settings-client.tsx");

    expect(source).toContain("Remove browser credential");
    expect(source).toContain("does not stop automated purchases");
    expect(source).toContain("Credential saving locked");
    expect(source).not.toContain(">Disconnect<");
  });

  test("strategy editing, syncing, and manual execution are visibly locked", async () => {
    const page = await read(
      "app/dashboard/strategies/strategies-client.tsx"
    );
    const card = await read("components/dashboard/strategy-card.tsx");

    expect(page).toContain("Schedule changes locked");
    expect(page).toContain("locked");
    expect(card).toContain("<fieldset disabled={locked}");
    expect(card).toContain("disabled={locked || !config.enabled || isExecuting}");
  });

  test("quick-buy has no interactive order controls during migration", async () => {
    const source = await read("components/dashboard/quick-buy.tsx");

    expect(source).toContain("<Button disabled");
    expect(source).toContain("Quick Buy unavailable during security migration");
    expect(source).not.toContain("onClick");
    expect(source).not.toContain("/api/bitaroo/orders");
  });
});
