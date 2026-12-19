import type { Metadata } from "next";
import { PromotionsManager } from "@/components/admin/promotions/promotions-manager";
import { requireAdminSession } from "@/lib/session";

export const instant = false;

export const metadata: Metadata = {
  title: "ตั้งค่าโปรโมชั่น | KamanRiderPlay",
  robots: { index: false, follow: false },
};

export default async function Page() {
  await requireAdminSession();
  return <PromotionsManager />;
}
