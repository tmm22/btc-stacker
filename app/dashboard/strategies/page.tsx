import StrategiesClient from "./strategies-client";
import { requirePageUser } from "@/lib/auth";

export default async function StrategiesPage() {
  await requirePageUser();
  return <StrategiesClient />;
}
