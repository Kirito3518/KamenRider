"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CircleAlert,
  Clock3,
  Pencil,
  Plus,
  RefreshCw,
  TicketPercent,
  Trash2,
} from "lucide-react";
import toast from "react-hot-toast";
import {
  AdminPage,
  AdminPageHeader,
} from "@/components/admin/admin-page";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  DiscountPromotionDialog,
  type DiscountTemplate,
} from "@/components/admin/promotions/discount-promotion-dialog";
import {
  PackagePromotionDialog,
  type PackageTemplate,
} from "@/components/admin/promotions/package-promotion-dialog";
import {
  RefundPolicyBadge,
  machineStatus,
} from "@/components/admin/promotions/promotion-form-controls";
import {
  deleteDiscount,
  deletePackage,
  loadAdminPromotions,
  loadPromotionMachines,
  promotionErrorMessage,
  toggleDiscount,
  togglePackage,
} from "@/components/admin/promotions/promotion-api";
import { formatBalance } from "@/lib/money";
import type { Machine } from "@/lib/machine-contracts";
import {
  RENTAL_DISCOUNT_TEMPLATES,
  RENTAL_PACKAGE_TEMPLATES,
  formatWeeklyWindow,
  type RentalDiscountRule,
  type RentalPackageRule,
} from "@/lib/rental-promotion-types";

type DiscountEditor = {
  rule?: RentalDiscountRule;
  template?: DiscountTemplate;
};

type PackageEditor = {
  rule?: RentalPackageRule;
  template?: PackageTemplate;
};

type DeleteTarget = {
  kind: "discount" | "package";
  id: string;
  name: string;
};

function sortDiscounts(rules: RentalDiscountRule[]) {
  return [...rules].sort(
    (left, right) =>
      Number(right.enabled) - Number(left.enabled) ||
      right.updatedAt - left.updatedAt ||
      left.id.localeCompare(right.id),
  );
}

function sortPackages(rules: RentalPackageRule[]) {
  return [...rules].sort(
    (left, right) =>
      Number(right.enabled) - Number(left.enabled) ||
      left.displayOrder - right.displayOrder ||
      right.updatedAt - left.updatedAt ||
      left.id.localeCompare(right.id),
  );
}

function machineNamesFor(
  rule: { allMachines: boolean; machineIds: string[] },
  machineById: Map<string, Machine>,
) {
  if (rule.allMachines) return "ทุกเครื่อง";
  const names = rule.machineIds.map(
    (id) =>
      machineById.get(id)?.displayName ||
      machineById.get(id)?.hostname ||
      id,
  );
  if (names.length <= 2) return names.join(", ");
  return `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
}

function ScheduleBadge({
  daysMask,
  startMinute,
  endMinute,
}: {
  daysMask: number;
  startMinute: number;
  endMinute: number;
}) {
  return (
    <Badge variant="outline" className="font-normal">
      <Clock3 aria-hidden className="size-3" />
      {formatWeeklyWindow(daysMask, startMinute, endMinute)}
    </Badge>
  );
}

export function PromotionsManager() {
  const [discounts, setDiscounts] = useState<RentalDiscountRule[]>([]);
  const [packages, setPackages] = useState<RentalPackageRule[]>([]);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [machineError, setMachineError] = useState("");
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [discountEditor, setDiscountEditor] = useState<DiscountEditor | null>(
    null,
  );
  const [packageEditor, setPackageEditor] = useState<PackageEditor | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async (background = false) => {
    if (background) setRefreshing(true);
    else setLoading(true);
    const [promotionResult, machineResult] = await Promise.allSettled([
      loadAdminPromotions(),
      loadPromotionMachines(),
    ]);
    if (promotionResult.status === "fulfilled") {
      setDiscounts(sortDiscounts(promotionResult.value.discounts));
      setPackages(sortPackages(promotionResult.value.packages));
      setLoadError("");
    } else {
      setLoadError(promotionErrorMessage(promotionResult.reason));
    }
    if (machineResult.status === "fulfilled") {
      setMachines(machineResult.value.filter((machine) => !machine.deletedAtUtc));
      setMachineError("");
    } else {
      setMachineError(promotionErrorMessage(machineResult.reason));
    }
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const machineById = new Map(
    machines.map((machine) => [machine.machineId, machine]),
  );
  const activeMachineCount = machines.filter((machine) => machine.canRent).length;

  async function toggleDiscountEnabled(rule: RentalDiscountRule, enabled: boolean) {
    setTogglingId(`discount:${rule.id}`);
    try {
      const saved = await toggleDiscount(rule.id, enabled);
      setDiscounts((current) =>
        sortDiscounts(
          current.map((item) => (item.id === saved.id ? saved : item)),
        ),
      );
      toast.success(enabled ? "เปิดใช้ส่วนลดแล้ว" : "ปิดส่วนลดแล้ว");
    } catch (error) {
      toast.error(promotionErrorMessage(error));
    } finally {
      setTogglingId(null);
    }
  }

  async function togglePackageEnabled(rule: RentalPackageRule, enabled: boolean) {
    setTogglingId(`package:${rule.id}`);
    try {
      const saved = await togglePackage(rule.id, enabled);
      setPackages((current) =>
        sortPackages(
          current.map((item) => (item.id === saved.id ? saved : item)),
        ),
      );
      toast.success(enabled ? "เปิดใช้แพ็กเกจแล้ว" : "ปิดแพ็กเกจแล้ว");
    } catch (error) {
      toast.error(promotionErrorMessage(error));
    } finally {
      setTogglingId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      if (deleteTarget.kind === "discount") {
        await deleteDiscount(deleteTarget.id);
        setDiscounts((current) =>
          current.filter((item) => item.id !== deleteTarget.id),
        );
      } else {
        await deletePackage(deleteTarget.id);
        setPackages((current) =>
          current.filter((item) => item.id !== deleteTarget.id),
        );
      }
      toast.success(`ลบ "${deleteTarget.name}" แล้ว`);
      setDeleteTarget(null);
    } catch (error) {
      toast.error(promotionErrorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  const machineControlsDisabled = Boolean(machineError) || loading;

  return (
    <AdminPage>
      <AdminPageHeader
        icon={TicketPercent}
        title="โปรโมชั่น"
        description="ส่วนลดรายชั่วโมงและแพ็กเกจเหมา · เปิด-ปิดมีผลทันทีกับราคาที่ลูกค้าเห็นและการคิดเงินจริง"
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void load(true)}
            disabled={refreshing || loading}
          >
            {refreshing ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <RefreshCw data-icon="inline-start" />
            )}
            รีเฟรช
          </Button>
        }
      />

      {loadError ? (
        <Alert variant="destructive">
          <CircleAlert aria-hidden />
          <AlertTitle>โหลดโปรโมชั่นไม่สำเร็จ</AlertTitle>
          <AlertDescription>
            <p>{loadError}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={() => void load()}
            >
              ลองใหม่
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {machineError ? (
        <Alert>
          <CircleAlert aria-hidden />
          <AlertTitle>ตรวจสอบรายการเครื่องไม่ได้</AlertTitle>
          <AlertDescription>
            <p>{machineError}</p>
            <p className="mt-1">
              ยังเปิด-ปิดโปรโมชั่นเดิมได้ แต่การเพิ่ม/แก้ไขที่ต้องตรวจเครื่องจะใช้ไม่ได้จนโหลดรายการเครื่องสำเร็จ
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={() => void load(true)}
            >
              ลองโหลดใหม่
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 rounded-2xl border bg-card px-4 py-3 text-sm">
        <span className="font-medium">
          {loading ? "กำลังโหลดเครื่อง…" : `ทั้งหมด ${machines.length} เครื่อง`}
        </span>
        {loading
          ? Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-4 w-24" />
            ))
          : machines.map((machine) => {
              const status = machineStatus(machine);
              return (
                <Badge
                  key={machine.machineId}
                  variant={status.tone === "secondary" ? "outline" : status.tone}
                  className="max-w-52 gap-1.5"
                  title={`${machine.machineId} · ${status.label}`}
                >
                  <span className="truncate">
                    {machine.displayName || machine.hostname || machine.machineId}
                  </span>
                </Badge>
              );
            })}
        {!loading && machines.length > 0 ? (
          <span className="text-xs text-muted-foreground">
            พร้อมเช่า {activeMachineCount} เครื่อง
          </span>
        ) : null}
      </div>

      <section className="flex flex-col gap-3">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Clock3 aria-hidden className="size-5 text-primary" />
              ส่วนลดรายชั่วโมง
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              ลดเฉพาะช่วงเวลาตามวันที่กำหนด · มีหลายรายการทับกันได้ ใช้ส่วนลดสูงสุดโดยไม่สะสม
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={machineControlsDisabled}
            onClick={() => setDiscountEditor({})}
          >
            <Plus data-icon="inline-start" />
            เพิ่มส่วนลด
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">สำเร็จรูป</span>
          {RENTAL_DISCOUNT_TEMPLATES.map((template) => (
            <Button
              key={template.label}
              type="button"
              size="sm"
              variant="outline"
              className="rounded-full"
              disabled={machineControlsDisabled}
              onClick={() =>
                setDiscountEditor({
                  template: {
                    name: template.name,
                    daysMask: template.daysMask,
                    startMinute: template.startMinute,
                    endMinute: template.endMinute,
                    discountPercent: template.discountPercent,
                  },
                })
              }
            >
              {template.label}
            </Button>
          ))}
        </div>

        {loading ? (
          <div className="grid gap-4 lg:grid-cols-2">
            {Array.from({ length: 2 }).map((_, index) => (
              <Skeleton key={index} className="h-44 rounded-3xl" />
            ))}
          </div>
        ) : discounts.length === 0 ? (
          <Empty className="rounded-3xl border bg-card py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Clock3 aria-hidden />
              </EmptyMedia>
              <EmptyTitle>ยังไม่มีส่วนลดรายชั่วโมง</EmptyTitle>
              <EmptyDescription>
                สร้างส่วนลดตามวันและช่วงเวลา เช่น ดึกทุกวันลด 40% หรือสุดสัปดาห์ทั้งวันลด 20%
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {discounts.map((rule) => (
              <Card
                key={rule.id}
                size="sm"
                className="rounded-3xl border bg-card shadow-none"
              >
                <CardHeader>
                  <div className="flex items-start gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <Clock3 aria-hidden className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <CardTitle className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 break-words">{rule.name}</span>
                        <Badge>ลด {rule.discountPercent}%</Badge>
                      </CardTitle>
                      <CardDescription className="mt-1">
                        {formatWeeklyWindow(
                          rule.daysMask,
                          rule.startMinute,
                          rule.endMinute,
                        )}{" "}
                        น.
                      </CardDescription>
                    </div>
                  </div>
                  <CardAction>
                    <Switch
                      aria-label={`${rule.enabled ? "ปิด" : "เปิด"}ใช้งาน ${rule.name}`}
                      checked={rule.enabled}
                      disabled={togglingId === `discount:${rule.id}`}
                      onCheckedChange={(checked) =>
                        void toggleDiscountEnabled(rule, checked)
                      }
                    />
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <div className="flex flex-wrap gap-2">
                    <ScheduleBadge
                      daysMask={rule.daysMask}
                      startMinute={rule.startMinute}
                      endMinute={rule.endMinute}
                    />
                    <Badge variant="secondary">
                      {machineNamesFor(rule, machineById)}
                    </Badge>
                    {!rule.enabled ? (
                      <Badge variant="outline">ปิดใช้งาน</Badge>
                    ) : null}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      แก้ไขล่าสุด {new Date(rule.updatedAt).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={machineControlsDisabled}
                        onClick={() => setDiscountEditor({ rule })}
                      >
                        <Pencil data-icon="inline-start" />
                        แก้ไข
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`ลบ ${rule.name}`}
                        title="ลบ"
                        onClick={() =>
                          setDeleteTarget({
                            kind: "discount",
                            id: rule.id,
                            name: rule.name,
                          })
                        }
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <TicketPercent aria-hidden className="size-5 text-primary" />
              ราคาเหมา / แพ็กเกจเหมา
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              ราคาคงที่สำหรับชุดชั่วโมงที่กำหนด · ลูกค้าเลือกใช้แพ็กเกจแทนราคาปกติได้เมื่ออยู่ในช่วงเวลาที่ซื้อ
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={machineControlsDisabled}
            onClick={() => setPackageEditor({})}
          >
            <Plus data-icon="inline-start" />
            เพิ่มแพ็กเกจ
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">สำเร็จรูป</span>
          {RENTAL_PACKAGE_TEMPLATES.map((template) => (
            <Button
              key={template.label}
              type="button"
              size="sm"
              variant="outline"
              className="rounded-full"
              disabled={machineControlsDisabled}
              onClick={() =>
                setPackageEditor({
                  template: {
                    name: template.name,
                    hours: template.hours,
                    daysMask: template.daysMask,
                    startMinute: template.startMinute,
                    endMinute: template.endMinute,
                  },
                })
              }
            >
              {template.label}
            </Button>
          ))}
        </div>

        {loading ? (
          <div className="grid gap-4 lg:grid-cols-2">
            {Array.from({ length: 2 }).map((_, index) => (
              <Skeleton key={index} className="h-48 rounded-3xl" />
            ))}
          </div>
        ) : packages.length === 0 ? (
          <Empty className="rounded-3xl border bg-card py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <TicketPercent aria-hidden />
              </EmptyMedia>
              <EmptyTitle>ยังไม่มีแพ็กเกจเหมา</EmptyTitle>
              <EmptyDescription>
                ตั้งราคาเหมาเป็นชุดชั่วโมง เลือกช่วงเวลาที่ลูกค้าซื้อได้ และเลือกว่าจะคืนเงินเมื่อเลิกก่อนเวลาหรือไม่
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {packages.map((rule) => (
              <Card
                key={rule.id}
                size="sm"
                className="rounded-3xl border bg-card shadow-none"
              >
                <CardHeader>
                  <div className="flex items-start gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <TicketPercent aria-hidden className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <CardTitle className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 break-words">{rule.name}</span>
                        <Badge>{rule.hours} ชม.</Badge>
                        <Badge variant="secondary">
                          {formatBalance(rule.priceSatang)}
                        </Badge>
                      </CardTitle>
                      <CardDescription className="mt-1">
                        {formatWeeklyWindow(
                          rule.daysMask,
                          rule.startMinute,
                          rule.endMinute,
                        )}{" "}
                        น.
                      </CardDescription>
                    </div>
                  </div>
                  <CardAction>
                    <Switch
                      aria-label={`${rule.enabled ? "ปิด" : "เปิด"}ใช้งาน ${rule.name}`}
                      checked={rule.enabled}
                      disabled={togglingId === `package:${rule.id}`}
                      onCheckedChange={(checked) =>
                        void togglePackageEnabled(rule, checked)
                      }
                    />
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <div className="flex flex-wrap gap-2">
                    <RefundPolicyBadge policy={rule.refundPolicy} />
                    <Badge variant="secondary">
                      {machineNamesFor(rule, machineById)}
                    </Badge>
                    <Badge variant="outline">
                      ลำดับ {rule.displayOrder}
                    </Badge>
                    {!rule.enabled ? (
                      <Badge variant="outline">ปิดใช้งาน</Badge>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    เฉลี่ย{" "}
                    {formatBalance(
                      Math.round(rule.priceSatang / rule.hours),
                    )}{" "}
                    / ชม. · แก้ไขล่าสุด{" "}
                    {new Date(rule.updatedAt).toLocaleString("th-TH", {
                      timeZone: "Asia/Bangkok",
                    })}
                  </p>
                  <div className="flex items-center justify-end gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={machineControlsDisabled}
                      onClick={() => setPackageEditor({ rule })}
                    >
                      <Pencil data-icon="inline-start" />
                      แก้ไข
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`ลบ ${rule.name}`}
                      title="ลบ"
                      onClick={() =>
                        setDeleteTarget({
                          kind: "package",
                          id: rule.id,
                          name: rule.name,
                        })
                      }
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <Trash2 aria-hidden />
            </AlertDialogMedia>
            <AlertDialogTitle>ลบโปรโมชั่นนี้?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget
                ? `"${deleteTarget.name}" จะถูกนำออกจากตัวเลือกของลูกค้า รายการเช่าที่ซื้อไปแล้วยังเก็บราคาและเงื่อนไขเดิมไว้`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>ยกเลิก</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => void confirmDelete()}
            >
              {deleting ? <Spinner data-icon="inline-start" /> : null}
              {deleting ? "กำลังลบ…" : "ลบ"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {discountEditor ? (
        <DiscountPromotionDialog
          key={discountEditor.rule?.id ?? discountEditor.template?.name ?? "new-discount"}
          open
          initial={discountEditor.rule ?? null}
          template={discountEditor.template ?? null}
          machines={machines}
          onOpenChange={(open) => {
            if (!open) setDiscountEditor(null);
          }}
          onSaved={(saved) =>
            setDiscounts((current) =>
              sortDiscounts([
                ...current.filter((item) => item.id !== saved.id),
                saved,
              ]),
            )
          }
        />
      ) : null}
      {packageEditor ? (
        <PackagePromotionDialog
          key={packageEditor.rule?.id ?? packageEditor.template?.name ?? "new-package"}
          open
          initial={packageEditor.rule ?? null}
          template={packageEditor.template ?? null}
          machines={machines}
          onOpenChange={(open) => {
            if (!open) setPackageEditor(null);
          }}
          onSaved={(saved) =>
            setPackages((current) =>
              sortPackages([
                ...current.filter((item) => item.id !== saved.id),
                saved,
              ]),
            )
          }
        />
      ) : null}
    </AdminPage>
  );
}
