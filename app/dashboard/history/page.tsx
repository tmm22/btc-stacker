import HistoryClient from "./history-client";
import { requirePageUser } from "@/lib/auth";

export default async function HistoryPage() {
  await requirePageUser();
  return <HistoryClient />;
}
