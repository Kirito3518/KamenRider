import { machineApi } from "@/lib/machine-api";

export function GET(r: Request) {
  const deleted = new URL(r.url).searchParams.get("deleted") === "1";
  return machineApi(r, true, (_, call) =>
    call(deleted ? "/internal/machines/deleted" : "/internal/machines"),
  );
}
