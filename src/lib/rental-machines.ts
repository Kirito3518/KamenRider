export type MachineStatus =
  | "available"
  | "awaitingPower"
  | "booting"
  | "busy"
  | "clearing"
  | "maintenance"
  | "onlineIdle"
  | "notReady"
  | "unknown"
  | "unreachable"
  | "ready"
  | "preparing"
  | "pending"
  | "ending";
export type MachineFilter = "all" | "available" | "unavailable";
export type MachineSort = "name" | "price-asc" | "price-desc";

export type RentalMachine = {
  id: string;
  /** Agent-reported display name (the Agent hostname by default). */
  name: string;
  cpu: string;
  gpu: string;
  /** RAM in whole GiB (legacy public-machine field). */
  ram: number;
  /** Agent-reported RAM bytes from `/api/machines`. */
  ramBytes: number;
  storage: string;
  /** Hourly price in satang; always a positive whole-baht amount. */
  priceSatang: number;
  status: MachineStatus;
  game: string;
  /** Admin-set display image URL (http/https only); square-cropped on render. */
  imageUrl?: string | null;
  /** Held-lease expiry (ISO) when the machine is busy; drives the live countdown. */
  leaseExpiresAtUtc?: string | null;
};

export const machineStatusLabels: Record<MachineStatus, string> = {
  notReady: "ยังไม่พร้อม",
  unknown: "ยังไม่ยืนยันความพร้อม",
  unreachable: "ติดต่อไม่ได้",
  ready: "พร้อม",
  preparing: "กำลังเตรียม",
  pending: "รออนุมัติ",
  ending: "กำลังสิ้นสุด",
  available: "ว่าง",
  awaitingPower: "รอเปิดเครื่อง",
  booting: "กำลังเปิดเครื่อง",
  busy: "กำลังใช้งาน",
  clearing: "กำลังเคลียร์",
  onlineIdle: "ออนไลน์แต่ไม่ว่าง",
  maintenance: "ซ่อม",
};

/**
 * Badge tone per rental status. Mirrors the shadcn `Badge` variants and the
 * `--status-*` palette: green for rentable, amber for activity, red for
 * maintenance, gray for unusable/unknown states.
 */
export type RentalStatusTone =
  | "available"
  | "busy"
  | "maintenance"
  | "secondary"
  | "outline";

export function rentalStatusTone(status: MachineStatus): RentalStatusTone {
  switch (status) {
    case "available":
    case "ready":
      return "available";
    case "busy":
    case "booting":
    case "awaitingPower":
    case "preparing":
    case "clearing":
    case "ending":
      return "busy";
    case "maintenance":
      return "maintenance";
    case "unreachable":
    case "notReady":
    case "unknown":
    case "pending":
      return "outline";
    default:
      return "secondary";
  }
}

/**
 * `1:02:03` above an hour, `02:03` below; never negative and floor-rounded so
 * the ticker reaches `00:00` exactly when the lease expires.
 */
export function formatCountdown(remainingMs: number): string {
  const total = Math.max(0, Math.floor(remainingMs / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function filterMachines(
  machines: RentalMachine[],
  filter: MachineFilter,
  sort: MachineSort,
) {
  return machines
    .filter((machine) => {
      const matchesStatus =
        filter === "all" ||
        (filter === "available"
          ? machine.status === "available"
          : machine.status !== "available");
      return matchesStatus;
    })
    .sort((a, b) =>
      sort === "price-asc"
        ? a.priceSatang - b.priceSatang
        : sort === "price-desc"
          ? b.priceSatang - a.priceSatang
          : a.id.localeCompare(b.id),
    );
}
