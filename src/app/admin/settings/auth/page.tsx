import type { Metadata } from "next";
import { AuthProviderSettingsManager } from "@/components/admin/settings/auth-provider-settings-manager";
import { requireAdminSession } from "@/lib/session";

export const instant = false;

export const metadata: Metadata = {
  title: "ตั้งค่าการเข้าสู่ระบบ | KamenRaiderPlay",
  robots: { index: false, follow: false },
};

export default async function Page() {
  await requireAdminSession();
  return <AuthProviderSettingsManager />;
}
