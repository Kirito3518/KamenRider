import { integer, machineApi, segment } from "@/lib/machine-api";

export function POST(
  r: Request,
  { params }: { params: Promise<{ machineId: string }> },
) {
  return machineApi(r, true, async (_, call) => {
    const { machineId } = await params;
    const body = (await r.json()) as { expectedRevision?: unknown };
    return call(`/internal/machines/${segment(machineId)}/restore`, {
      method: "POST",
      body: JSON.stringify({ expectedRevision: integer(body.expectedRevision) }),
    });
  });
}
