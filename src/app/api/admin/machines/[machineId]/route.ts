import { machineApi, segment, integer, text, imageUrl as validateImageUrl } from "@/lib/machine-api";
import { publicMachineImageUrl } from "@/lib/public-machines";
export async function PATCH(
  r: Request,
  { params }: { params: Promise<{ machineId: string }> },
) {
  const { machineId } = await params;
  return machineApi(r, true, async (_, call) => {
    const b = await r.json();
    const revision = integer(b.expectedRevision);
    if (b.parsecEnabled !== undefined && typeof b.parsecEnabled !== "boolean")
      throw new TypeError("Invalid parsecEnabled");
    if (
      b.availability !== undefined &&
      !["rentable", "maintenance", "disabled"].includes(String(b.availability))
    )
      throw new TypeError("Invalid availability");
    const availability =
      b.availability === undefined ? undefined : String(b.availability);
    let vncLocalIp: string | null;
    let imageUrl: string | null;
    if (b.vncLocalIp === undefined || b.imageUrl === undefined) {
      const machines = await call<Array<{ machineId: string; vncLocalIp: string | null; imageUrl?: string | null }>>("/internal/machines");
      const current = machines.find((machine) => machine.machineId === machineId);
      vncLocalIp =
        b.vncLocalIp === undefined
          ? (current?.vncLocalIp ?? null)
          : b.vncLocalIp == null
            ? null
            : text(b.vncLocalIp);
      imageUrl =
        b.imageUrl === undefined
          ? publicMachineImageUrl(current?.imageUrl)
          : validateImageUrl(b.imageUrl);
    } else {
      vncLocalIp = b.vncLocalIp == null ? null : text(b.vncLocalIp);
      imageUrl = validateImageUrl(b.imageUrl);
    }
    const body = {
      displayName: text(b.displayName),
      hourlyPriceMinorUnits: integer(b.hourlyPriceMinorUnits, 1),
      moonlightPort: integer(b.moonlightPort, 1, 65535),
      sunshinePort: integer(b.sunshinePort, 1, 65535),
      vncLocalIp,
      imageUrl,
      ...(b.parsecEnabled === undefined ? {} : { parsecEnabled: b.parsecEnabled }),
      ...(availability === undefined ? {} : { availability }),
    };
    return call(
      `/internal/machines/${segment(machineId)}?expectedRevision=${revision}`,
      { method: "PATCH", body: JSON.stringify(body) },
    );
  });
}
