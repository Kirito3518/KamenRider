"use client";

import { useState, type FormEvent } from "react";
import {
  Clock3,
  Coins,
  Info,
  RefreshCcw,
  Save,
  TicketPercent,
} from "lucide-react";
import toast from "react-hot-toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  DaySelector,
  MachineScopePicker,
  PromotionPreviewCard,
  RefundPolicyBadge,
  StepHeading,
  TimeWindowEditor,
  type MachineScopeValue,
} from "@/components/admin/promotions/promotion-form-controls";
import {
  createPackage,
  promotionErrorMessage,
  updatePackage,
} from "@/components/admin/promotions/promotion-api";
import { formatBalance } from "@/lib/money";
import type { Machine } from "@/lib/machine-contracts";
import {
  formatWeeklyWindow,
  packageHourlyPriceSatang,
  type RentalPackageInput,
  type RentalPackageRule,
  type RentalRefundPolicy,
} from "@/lib/rental-promotion-types";

export type PackageTemplate = {
  name: string;
  hours: number;
  daysMask: number;
  startMinute: number;
  endMinute: number;
};

type FieldErrors = {
  daysMask?: string;
  time?: string;
  hours?: string;
  price?: string;
  machines?: string;
  displayOrder?: string;
  name?: string;
};

const HOURS_PRESETS = [3, 5, 10, 12, 24] as const;

function defaultPackageName(hours: number, daysMask: number, startMinute: number, endMinute: number) {
  const base = `ราคาเหมา ${hours} ชม.`;
  if (daysMask === 127 && startMinute === 0 && endMinute === 1_440) return base;
  return `${base} · ${formatWeeklyWindow(daysMask, startMinute, endMinute)}`;
}

const REFUND_COPY: Record<RentalRefundPolicy, string> = {
  prorated:
    "คืนตามเวลาที่เหลือ — ถ้าเลิกก่อนเวลา ระบบคืนตามสัดส่วนวินาทีของราคาแพ็กเกจเต็มจำนวนที่ยังไม่ได้ใช้ (ไม่คิดจากราคาปกติรายชั่วโมง) · คืนเต็มถ้าเริ่มไม่สำเร็จ",
  none:
    "ไม่คืนเมื่อเริ่มใช้ — หลังเริ่มใช้งานแล้วไม่คืนค่าแพ็กเกจเมื่อเลิกก่อนเวลา แต่ยังคืนค่าต่อเวลาที่ไม่ได้ใช้ และคืนเต็มถ้าเครื่องไม่พร้อมเริ่มหรือระบบยกเลิกก่อนเริ่ม",
};

export function PackagePromotionDialog({
  open,
  initial,
  template,
  machines,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  initial?: RentalPackageRule | null;
  template?: PackageTemplate | null;
  machines: Machine[];
  onOpenChange: (open: boolean) => void;
  onSaved: (rule: RentalPackageRule) => void;
}) {
  const [name, setName] = useState(initial?.name ?? template?.name ?? "");
  const [hours, setHours] = useState(
    String(initial?.hours ?? template?.hours ?? 10),
  );
  const [priceBaht, setPriceBaht] = useState(
    initial ? String(initial.priceSatang / 100) : "",
  );
  const [refundPolicy, setRefundPolicy] = useState<RentalRefundPolicy>(
    initial?.refundPolicy ?? "prorated",
  );
  const [daysMask, setDaysMask] = useState(
    initial?.daysMask ?? template?.daysMask ?? 127,
  );
  const [startMinute, setStartMinute] = useState(
    initial?.startMinute ?? template?.startMinute ?? 0,
  );
  const [endMinute, setEndMinute] = useState(
    initial?.endMinute ?? template?.endMinute ?? 1_440,
  );
  const [scope, setScope] = useState<MachineScopeValue>({
    allMachines: initial?.allMachines ?? true,
    machineIds: (initial?.machineIds ?? []).filter((id) =>
      machines.some((machine) => machine.machineId === id),
    ),
  });
  const [displayOrder, setDisplayOrder] = useState(
    String(initial?.displayOrder ?? 0),
  );
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  const numericHours = Number(hours);
  const validHours =
    Number.isSafeInteger(numericHours) && numericHours >= 1 && numericHours <= 24;
  const numericPriceBaht = Number(priceBaht);
  const validPrice =
    priceBaht.trim() !== "" &&
    Number.isSafeInteger(numericPriceBaht) &&
    numericPriceBaht >= 1 &&
    numericPriceBaht <= 1_000_000;
  const priceSatang = validPrice ? numericPriceBaht * 100 : 0;
  const numericOrder = Number(displayOrder);
  const validOrder =
    Number.isSafeInteger(numericOrder) && numericOrder >= 0 && numericOrder <= 9_999;
  const validTime = endMinute > startMinute;
  const validForPreview = validHours && validPrice;
  const previewHours = validHours ? numericHours : 10;
  const previewName = name.trim() || defaultPackageName(previewHours, daysMask, startMinute, endMinute);
  const previewMachine =
    (scope.allMachines
      ? machines.find((machine) => machine.canRent && !machine.deletedAtUtc)
      : machines.find(
          (machine) =>
            scope.machineIds.includes(machine.machineId) && !machine.deletedAtUtc,
        )) ??
    machines.find((machine) => machine.canRent && !machine.deletedAtUtc) ??
    machines[0] ??
    null;

  function validate(): FieldErrors {
    const next: FieldErrors = {};
    if (daysMask === 0) next.daysMask = "กรุณาเลือกอย่างน้อย 1 วัน";
    if (!validTime) next.time = "เวลาสิ้นสุดต้องมากกว่าเวลาเริ่ม และไม่ข้ามเที่ยงคืน";
    if (!validHours) next.hours = "จำนวนชั่วโมงต้องเป็นจำนวนเต็ม 1–24 ชั่วโมง";
    if (!validPrice) next.price = "กรุณากรอกราคาเหมาเป็นจำนวนเต็มบาทตั้งแต่ 1 บาท";
    if (!scope.allMachines && scope.machineIds.length === 0)
      next.machines = "กรุณาเลือกอย่างน้อย 1 เครื่อง หรือเปลี่ยนเป็นทุกเครื่อง";
    if (!validOrder) next.displayOrder = "ลำดับการแสดงผลต้องเป็นจำนวนเต็ม 0–9999";
    if (name.trim().length > 80) next.name = "ชื่อแพ็กเกจต้องไม่เกิน 80 ตัวอักษร";
    return next;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const nextErrors = validate();
    setErrors(nextErrors);
    setFormError("");
    if (Object.keys(nextErrors).length > 0) return;

    const input: RentalPackageInput = {
      name: previewName,
      hours: numericHours,
      priceSatang,
      refundPolicy,
      daysMask,
      startMinute,
      endMinute,
      allMachines: scope.allMachines,
      machineIds: scope.allMachines ? [] : scope.machineIds,
      displayOrder: numericOrder,
      enabled,
    };
    setSaving(true);
    try {
      const saved = initial
        ? await updatePackage(initial.id, input)
        : await createPackage(input);
      toast.success(initial ? "บันทึกแพ็กเกจแล้ว" : "เพิ่มแพ็กเกจแล้ว");
      onSaved(saved);
      onOpenChange(false);
    } catch (error) {
      const message = promotionErrorMessage(error);
      setFormError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-5xl overflow-y-auto rounded-3xl sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <TicketPercent aria-hidden className="size-5 text-primary" />
            {initial ? "แก้ไขแพ็กเกจเหมา" : "เพิ่มแพ็กเกจเหมา"}
          </DialogTitle>
          <DialogDescription>
            ราคาเหมาสำหรับเวลาเป็นชุด · ใช้ได้ตามวันและเวลาที่ลูกค้าซื้อ ·
            ไม่นำส่วนลดรายชั่วโมงมาซ้อนราคาแพ็กเกจ
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => void submit(event)}
          noValidate
        >
          {formError ? (
            <Alert variant="destructive" role="alert">
              <AlertTitle>บันทึกไม่สำเร็จ</AlertTitle>
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}

          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="flex min-w-0 flex-col gap-5">
              <section className="flex flex-col gap-4 rounded-2xl border bg-card p-4">
                <StepHeading
                  step={1}
                  title="ชื่อแพ็กเกจ"
                  description="เว้นว่างไว้ได้ ระบบจะตั้งชื่อจากจำนวนชั่วโมงและช่วงเวลาให้"
                />
                <Field data-invalid={Boolean(errors.name)}>
                  <FieldLabel htmlFor="package-name">ชื่อแพ็กเกจ</FieldLabel>
                  <Input
                    id="package-name"
                    value={name}
                    maxLength={80}
                    placeholder={previewName}
                    aria-invalid={Boolean(errors.name)}
                    disabled={saving}
                    onChange={(event) => setName(event.currentTarget.value)}
                  />
                  {errors.name ? <FieldError>{errors.name}</FieldError> : null}
                </Field>
              </section>

              <section className="grid gap-5 rounded-2xl border bg-card p-4 sm:grid-cols-2">
                <div className="flex flex-col gap-4">
                  <StepHeading
                    step={2}
                    title="จำนวนชั่วโมง"
                    description="1–24 ชั่วโมงเต็ม"
                  />
                  <ToggleGroup
                    aria-label="เลือกจำนวนชั่วโมง"
                    className="flex flex-wrap gap-2"
                    value={
                      validHours && HOURS_PRESETS.includes(numericHours as (typeof HOURS_PRESETS)[number])
                        ? [String(numericHours)]
                        : []
                    }
                    onValueChange={(values) => {
                      if (values[0]) {
                        setHours(values[0]);
                        setErrors((current) => ({
                          ...current,
                          hours: undefined,
                        }));
                      }
                    }}
                    disabled={saving}
                  >
                    {HOURS_PRESETS.map((value) => (
                      <ToggleGroupItem
                        key={value}
                        value={String(value)}
                        className="rounded-full"
                      >
                        {value} ชม.
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                  <Field data-invalid={Boolean(errors.hours)}>
                    <FieldLabel htmlFor="package-hours">หรือใส่เอง (ชม.)</FieldLabel>
                    <Input
                      id="package-hours"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={24}
                      step={1}
                      value={hours}
                      aria-invalid={Boolean(errors.hours)}
                      disabled={saving}
                      onChange={(event) => {
                        setHours(event.currentTarget.value);
                        setErrors((current) => ({
                          ...current,
                          hours: undefined,
                        }));
                      }}
                      className="max-w-32 tabular-nums"
                    />
                    {errors.hours ? (
                      <FieldError>{errors.hours}</FieldError>
                    ) : null}
                  </Field>
                </div>

                <div className="flex flex-col gap-4">
                  <StepHeading
                    step={3}
                    title="ราคาเหมา"
                    description="จำนวนเต็มบาท · ราคาคงที่ ไม่คิดตามเวลาที่ใช้จริง"
                  />
                  <Field data-invalid={Boolean(errors.price)}>
                    <FieldLabel htmlFor="package-price">ราคาเหมา (บาท)</FieldLabel>
                    <InputGroup>
                      <InputGroupAddon>
                        <InputGroupText>฿</InputGroupText>
                      </InputGroupAddon>
                      <InputGroupInput
                        id="package-price"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={1_000_000}
                        step={1}
                        value={priceBaht}
                        placeholder="199"
                        aria-invalid={Boolean(errors.price)}
                        disabled={saving}
                        onChange={(event) => {
                          setPriceBaht(event.currentTarget.value);
                          setErrors((current) => ({
                            ...current,
                            price: undefined,
                          }));
                        }}
                        className="tabular-nums"
                      />
                    </InputGroup>
                    {errors.price ? (
                      <FieldError>{errors.price}</FieldError>
                    ) : (
                      <FieldDescription>
                        {validForPreview
                          ? `เฉลี่ย ${formatBalance(packageHourlyPriceSatang(priceSatang, numericHours))} / ชม.`
                          : "กรอกจำนวนเต็มบาทเพื่อดูราคาเฉลี่ยต่อชั่วโมง"}
                      </FieldDescription>
                    )}
                  </Field>
                </div>
              </section>

              <section className="flex flex-col gap-4 rounded-2xl border bg-card p-4">
                <StepHeading
                  step={4}
                  title="คืนเงินหรือไม่เมื่อเลิกก่อนเวลา"
                  description="เลือกนโยบายเฉพาะค่าแพ็กเกจ; ค่าต่อเวลามีกติกาคืนแยกต่างหาก"
                />
                <ToggleGroup
                  aria-label="นโยบายคืนเงินแพ็กเกจ"
                  className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2"
                  value={[refundPolicy]}
                  onValueChange={(values) => {
                    const next = values[0];
                    if (next === "prorated" || next === "none")
                      setRefundPolicy(next);
                  }}
                  disabled={saving}
                >
                  <ToggleGroupItem
                    value="prorated"
                    className="h-auto w-full justify-start rounded-2xl px-3 py-2.5 whitespace-normal"
                  >
                    <RefreshCcw aria-hidden className="size-4" />
                    <span className="flex flex-col items-start gap-0.5 text-left">
                      <span className="font-medium">คืนตามเวลาที่เหลือ</span>
                      <span className="text-xs font-normal text-muted-foreground">
                        คิดจากราคาแพ็กเกจตามสัดส่วนเวลา
                      </span>
                    </span>
                  </ToggleGroupItem>
                  <ToggleGroupItem
                    value="none"
                    className="h-auto w-full justify-start rounded-2xl px-3 py-2.5 whitespace-normal"
                  >
                    <Info aria-hidden className="size-4" />
                    <span className="flex flex-col items-start gap-0.5 text-left">
                      <span className="font-medium">ไม่คืนเมื่อเริ่มใช้</span>
                      <span className="text-xs font-normal text-muted-foreground">
                        ยังคืนเต็มถ้ายังเริ่มใช้งานไม่ได้
                      </span>
                    </span>
                  </ToggleGroupItem>
                </ToggleGroup>
                <div className="flex items-start gap-2 rounded-xl bg-muted/50 p-3 text-xs leading-relaxed text-muted-foreground">
                  <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
                  <p>{REFUND_COPY[refundPolicy]}</p>
                </div>
              </section>

              <section className="flex flex-col gap-4 rounded-2xl border bg-card p-4">
                <StepHeading
                  step={5}
                  title="ใช้กับเครื่องไหน"
                  description="เลือกใช้ได้ทุกเครื่องหรือเฉพาะเครื่อง"
                />
                <MachineScopePicker
                  machines={machines}
                  value={scope}
                  idPrefix="package"
                  onChange={(next) => {
                    setScope(next);
                    setErrors((current) => ({ ...current, machines: undefined }));
                  }}
                  disabled={saving}
                />
                {errors.machines ? (
                  <FieldError>{errors.machines}</FieldError>
                ) : null}
              </section>

              <section className="flex flex-col gap-4 rounded-2xl border bg-card p-4">
                <StepHeading
                  step={6}
                  title="วันและเวลาที่ลูกค้าซื้อได้"
                  description="เช็กเวลาที่ลูกค้ากดซื้อเท่านั้น หลังซื้อแล้วได้เวลาตามแพ็กเกจเต็มจำนวน"
                />
                <FieldGroup className="gap-5">
                  <DaySelector
                    daysMask={daysMask}
                    onChange={(mask) => {
                      setDaysMask(mask);
                      setErrors((current) => ({ ...current, daysMask: undefined }));
                    }}
                    disabled={saving}
                  />
                  {errors.daysMask ? (
                    <FieldError>{errors.daysMask}</FieldError>
                  ) : null}
                  <TimeWindowEditor
                    startMinute={startMinute}
                    endMinute={endMinute}
                    onChange={(next) => {
                      setStartMinute(next.startMinute);
                      setEndMinute(next.endMinute);
                      setErrors((current) => ({ ...current, time: undefined }));
                    }}
                    disabled={saving}
                  />
                  {errors.time ? <FieldError>{errors.time}</FieldError> : null}
                </FieldGroup>
              </section>

              <section className="grid gap-4 rounded-2xl border bg-card p-4 sm:grid-cols-[1fr_10rem]">
                <div className="flex items-start gap-3">
                  <StepHeading
                    step={7}
                    title="การแสดงผล"
                    description="ลำดับการ์ดแพ็กเกจในหน้าจ่ายเงิน (ค่าน้อยขึ้นก่อน) และสถานะเปิดใช้งาน"
                  />
                </div>
                <Field data-invalid={Boolean(errors.displayOrder)}>
                  <FieldLabel htmlFor="package-order">ลำดับการโชว์</FieldLabel>
                  <Input
                    id="package-order"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={9_999}
                    step={1}
                    value={displayOrder}
                    aria-invalid={Boolean(errors.displayOrder)}
                    disabled={saving}
                    onChange={(event) => {
                      setDisplayOrder(event.currentTarget.value);
                      setErrors((current) => ({
                        ...current,
                        displayOrder: undefined,
                      }));
                    }}
                    className="w-24 tabular-nums"
                  />
                  {errors.displayOrder ? (
                    <FieldError>{errors.displayOrder}</FieldError>
                  ) : null}
                </Field>
                <Field orientation="horizontal" className="items-center sm:col-span-2">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <FieldLabel htmlFor="package-enabled">
                      เปิดใช้งานทันที
                    </FieldLabel>
                    <p className="text-xs text-muted-foreground">
                      ปิดไว้เพื่อร่างก่อนได้; เปิดแล้วลูกค้าเลือกซื้อได้เมื่อถึงวันและเวลา
                    </p>
                  </div>
                  <Switch
                    id="package-enabled"
                    checked={enabled}
                    disabled={saving}
                    onCheckedChange={setEnabled}
                  />
                </Field>
              </section>
            </div>

            <aside className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-0">
              <PromotionPreviewCard
                title={previewName}
                subtitle="ตัวอย่างการ์ดแพ็กเกจที่ลูกค้าเลือกในหน้าจ่ายเงิน"
                machine={previewMachine}
                badges={
                  <>
                    <Badge>
                      {validHours ? `${previewHours} ชม.` : "— ชม."}
                    </Badge>
                    <Badge variant="outline">
                      {validPrice ? formatBalance(priceSatang) : "฿—"}
                    </Badge>
                    <RefundPolicyBadge policy={refundPolicy} />
                  </>
                }
                priceLine={
                  validForPreview ? (
                    <span className="tabular-nums">
                      {formatBalance(priceSatang)}
                      <span className="ml-1 text-xs font-normal text-muted-foreground">
                        / {numericHours} ชม.
                      </span>
                    </span>
                  ) : (
                    "฿—"
                  )
                }
              >
                <div className="flex flex-col gap-2 rounded-2xl border bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground">
                  <p className="flex items-center gap-1.5 font-medium text-foreground">
                    <Clock3 aria-hidden className="size-3.5" />
                    เงื่อนไขแพ็กเกจ
                  </p>
                  <p>
                    ซื้อได้ {formatWeeklyWindow(daysMask, startMinute, endMinute)}{" "}
                    น. · หลังซื้อใช้เวลาได้ {validHours ? `${previewHours} ชม.` : "— ชม."}{" "}
                    เต็มจำนวน
                  </p>
                  <p>
                    ราคาคงที่ ไม่นำส่วนลดรายชั่วโมงมาซ้อน และไม่ใช้ส่วนลดกับค่าต่อเวลา
                  </p>
                  {validForPreview ? (
                    <p className="flex items-center gap-1.5">
                      <Coins aria-hidden className="size-3.5" />
                      เฉลี่ย{" "}
                      {formatBalance(packageHourlyPriceSatang(priceSatang, numericHours))}{" "}
                      / ชม.
                    </p>
                  ) : null}
                </div>
              </PromotionPreviewCard>
            </aside>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              ยกเลิก
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Save data-icon="inline-start" />
              )}
              {saving ? "กำลังบันทึก…" : "บันทึก"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
