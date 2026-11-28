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
