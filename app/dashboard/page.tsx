import DashboardClient from "./dashboard-client";
import { requirePageUser } from "@/lib/auth";

export default async function DashboardPage() {
  await requirePageUser();
  return <DashboardClient />;
}
