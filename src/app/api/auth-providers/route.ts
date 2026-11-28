import { enabledProviderFlags, getAuth } from "@/lib/auth";
import { connection } from "next/server";

export async function GET() {
  await connection();
  const auth = await getAuth();
  return Response.json(enabledProviderFlags(auth), { headers: { "Cache-Control": "no-store" } });
}
