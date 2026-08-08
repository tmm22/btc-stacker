import SettingsClient from "./settings-client";
import { requirePageUser } from "@/lib/auth";

export default async function SettingsPage() {
  await requirePageUser();
  return <SettingsClient />;
}
