"use client";

import type { ReactNode } from "react";
import { Monitor } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { formatBalance } from "@/lib/money";
import type { Machine } from "@/lib/machine-contracts";
import {
  RENTAL_DAY_OPTIONS,
  RENTAL_DAY_PRESETS,
  RENTAL_TIME_PRESETS,
  daysMaskHas,
  formatBangkokMinute,
  formatDaysMask,
} from "@/lib/rental-promotion-types";

export type MachineScopeValue = {
  allMachines: boolean;
  machineIds: string[];
};

export function StepHeading({
  step,
  title,
  description,
}: {
  step: number;
  title: string;
  description?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
        {step}
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 className="text-sm font-semibold">{title}</h3>
        {description ? (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function machineStatus(machine: Machine): {
  label: string;
  tone: "available" | "busy" | "maintenance" | "secondary";
} {
  if (machine.deletedAtUtc) return { label: "ถูกลบ", tone: "secondary" };
  if (machine.approvalStatus !== "approved")
    return { label: "รออนุมัติ", tone: "busy" };
  if (machine.availability === "maintenance")
    return { label: "ซ่อม", tone: "maintenance" };
  if (machine.availability === "disabled")
    return { label: "ปิดใช้งาน", tone: "secondary" };
  if (machine.canRent) return { label: "พร้อมเช่า", tone: "available" };
  return { label: "ไม่พร้อม", tone: "maintenance" };
}

export function MachineNameRow({
  machine,
  compact = false,
}: {
  machine: Machine;
  compact?: boolean;
}) {
  const status = machineStatus(machine);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          status.tone === "available" && "bg-status-available",
          status.tone === "busy" && "bg-status-busy",
          status.tone === "maintenance" && "bg-status-maintenance",
          status.tone === "secondary" && "bg-muted-foreground",
        )}
        aria-hidden
      />
      <span className="truncate font-medium">
        {machine.displayName || machine.hostname || machine.machineId}
      </span>
      {!compact ? (
        <span className="shrink-0 text-xs text-muted-foreground">
          {status.label}
        </span>
      ) : null}
    </span>
  );
}

export function MachineScopePicker({
  machines,
  value,
  onChange,
  idPrefix,
  disabled = false,
}: {
  machines: Machine[];
  value: MachineScopeValue;
  onChange: (next: MachineScopeValue) => void;
  idPrefix: string;
  disabled?: boolean;
}) {
  const selected = new Set(value.machineIds);
  const activeMachines = machines.filter((machine) => !machine.deletedAtUtc);

  function pickScope(allMachines: boolean) {
    onChange(
      allMachines
        ? { allMachines: true, machineIds: [] }
        : {
            allMachines: false,
            machineIds: value.machineIds.length > 0 ? value.machineIds : [],
          },
    );
  }

  return (
    <FieldSet>
      <FieldLegend variant="label">ใช้กับเครื่องไหน</FieldLegend>
      <FieldGroup className="gap-3">
        <ToggleGroup
          aria-label="ขอบเขตเครื่องที่ใช้โปรโมชั่น"
          className="grid w-full grid-cols-2"
          value={[value.allMachines ? "all" : "selected"]}
          onValueChange={(values) => {
            const next = values[0];
            if (next === "all" || next === "selected")
              pickScope(next === "all");
          }}
          disabled={disabled}
        >
          <ToggleGroupItem value="all" className="w-full">
            ทุกเครื่อง
          </ToggleGroupItem>
          <ToggleGroupItem value="selected" className="w-full">
            เลือกเครื่อง
          </ToggleGroupItem>
        </ToggleGroup>
        {value.allMachines ? (
          <FieldDescription>
            ใช้กับเครื่องที่พร้อมเช่าทุกเครื่อง รวมถึงเครื่องที่จะเพิ่มภายหลัง
          </FieldDescription>
        ) : (
          <>
            <Field>
              <FieldTitle>เลือกเครื่องที่ใช้ได้</FieldTitle>
              {activeMachines.length === 0 ? (
                <FieldDescription>ยังไม่มีเครื่องในระบบ</FieldDescription>
              ) : (
                <FieldGroup
                  data-slot="checkbox-group"
                  className="grid max-h-48 gap-2 overflow-y-auto rounded-2xl border bg-muted/30 p-3 sm:grid-cols-2"
                >
                  {activeMachines.map((machine) => {
                    const id = `${idPrefix}-machine-${machine.machineId}`;
                    return (
                      <Field key={machine.machineId} orientation="horizontal">
                        <Checkbox
                          id={id}
                          checked={selected.has(machine.machineId)}
                          disabled={disabled}
                          onCheckedChange={(checked) => {
                            const next = new Set(value.machineIds);
                            if (checked) next.add(machine.machineId);
                            else next.delete(machine.machineId);
                            onChange({
                              allMachines: false,
                              machineIds: [...next],
                            });
                          }}
                        />
                        <FieldLabel htmlFor={id} className="min-w-0 flex-1">
                          <MachineNameRow machine={machine} />
                        </FieldLabel>
                      </Field>
                    );
                  })}
                </FieldGroup>
              )}
            </Field>
            <FieldDescription>
              ต้องเลือกอย่างน้อย 1 เครื่อง; เครื่องใหม่จะไม่ถูกเพิ่มให้อัตโนมัติ
            </FieldDescription>
          </>
        )}
      </FieldGroup>
    </FieldSet>
  );
}

export function DaySelector({
  daysMask,
  onChange,
  disabled = false,
}: {
  daysMask: number;
  onChange: (mask: number) => void;
  disabled?: boolean;
}) {
  const activePreset = RENTAL_DAY_PRESETS.find(
    (preset) => preset.mask === daysMask,
  );
  return (
    <FieldSet>
      <FieldLegend variant="label">วันที่ใช้ได้</FieldLegend>
      <FieldGroup className="gap-3">
        <ToggleGroup
          aria-label="เลือกวันในสัปดาห์"
          multiple
          className="flex flex-wrap gap-2"
          value={RENTAL_DAY_OPTIONS.filter((option) =>
            daysMaskHas(daysMask, option.value),
          ).map((option) => String(option.value))}
          onValueChange={(values) => {
            const nextMask = RENTAL_DAY_OPTIONS.filter((option) =>
              values.includes(String(option.value)),
            ).reduce((mask, option) => mask | option.value, 0);
            onChange(nextMask);
          }}
          disabled={disabled}
        >
          {RENTAL_DAY_OPTIONS.map((option) => (
            <ToggleGroupItem
              key={option.value}
              value={String(option.value)}
              aria-label={option.full}
              className="size-9 rounded-xl p-0"
            >
              {option.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <ToggleGroup
          aria-label="เลือกวันแบบสำเร็จรูป"
          className="flex flex-wrap gap-2"
          value={activePreset ? [String(activePreset.mask)] : []}
          onValueChange={(values) => {
            const next = Number(values[0]);
            if (Number.isInteger(next) && next > 0) onChange(next);
          }}
          disabled={disabled}
        >
          {RENTAL_DAY_PRESETS.map((preset) => (
            <ToggleGroupItem
              key={preset.mask}
              value={String(preset.mask)}
              size="sm"
              className="rounded-full px-3"
            >
              {preset.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <FieldDescription>
          {daysMask > 0 ? formatDaysMask(daysMask) : "ยังไม่ได้เลือกวัน"}
        </FieldDescription>
      </FieldGroup>
    </FieldSet>
  );
}

const HOURS = Array.from({ length: 24 }, (_, index) => index);
const END_HOURS = Array.from({ length: 25 }, (_, index) => index);
const MINUTES = Array.from({ length: 60 }, (_, index) => index);

function TimeUnitSelect({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  options: number[];
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <Select
      value={String(value)}
      onValueChange={(next) => {
        const parsed = Number(next);
        if (Number.isInteger(parsed)) onChange(parsed);
      }}
      disabled={disabled}
    >
      <SelectTrigger aria-label={label} className="h-10 w-20">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {options.map((option) => (
            <SelectItem key={option} value={String(option)}>
              {String(option).padStart(2, "0")}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

export function TimeWindowEditor({
  startMinute,
  endMinute,
  onChange,
  disabled = false,
}: {
  startMinute: number;
  endMinute: number;
  onChange: (next: { startMinute: number; endMinute: number }) => void;
  disabled?: boolean;
}) {
  const activePreset = RENTAL_TIME_PRESETS.find(
    (preset) =>
      preset.startMinute === startMinute && preset.endMinute === endMinute,
  );
  const valid = endMinute > startMinute;

  function setStart(nextStart: number) {
    onChange({ startMinute: Math.max(0, Math.min(nextStart, 1439)), endMinute });
  }
  function setEndHour(hour: number) {
    if (hour === 24) onChange({ startMinute, endMinute: 1_440 });
    else onChange({ startMinute, endMinute: hour * 60 + (endMinute % 60) });
  }
  function setEndMinute(minute: number) {
    onChange({ startMinute, endMinute: Math.min(1439, Math.floor(endMinute / 60) * 60 + minute) });
  }
  return (
    <FieldSet>
      <FieldLegend variant="label">ช่วงเวลาที่ใช้ได้ (เวลาไทย)</FieldLegend>
      <FieldGroup className="gap-4">
        <ToggleGroup
          aria-label="ช่วงเวลาสำเร็จรูป"
          className="flex flex-wrap gap-2"
          value={activePreset ? [activePreset.label] : []}
          onValueChange={(values) => {
            const next = RENTAL_TIME_PRESETS.find(
              (preset) => preset.label === values[0],
            );
            if (next)
              onChange({
                startMinute: next.startMinute,
                endMinute: next.endMinute,
              });
          }}
          disabled={disabled}
        >
          {RENTAL_TIME_PRESETS.map((preset) => (
            <ToggleGroupItem
              key={preset.label}
              value={preset.label}
              size="sm"
              className="rounded-full px-3"
            >
              {preset.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs text-muted-foreground">เริ่ม</span>
            <div className="flex items-center gap-1.5">
              <TimeUnitSelect
                label="ชั่วโมงเริ่ม"
                value={Math.floor(startMinute / 60)}
                options={HOURS}
                onChange={(hour) => setStart(hour * 60 + (startMinute % 60))}
                disabled={disabled}
              />
              <span className="text-muted-foreground">:</span>
              <TimeUnitSelect
                label="นาทีเริ่ม"
                value={startMinute % 60}
                options={MINUTES}
                onChange={(minute) =>
                  setStart(Math.floor(startMinute / 60) * 60 + minute)
                }
                disabled={disabled}
              />
            </div>
          </div>
          <span className="pb-2.5 text-muted-foreground">ถึง</span>
          <div className="flex flex-col gap-1.5">
            <span className="text-xs text-muted-foreground">สิ้นสุด</span>
            <div className="flex items-center gap-1.5">
              <TimeUnitSelect
                label="ชั่วโมงสิ้นสุด"
                value={Math.floor(endMinute / 60)}
                options={END_HOURS}
                onChange={setEndHour}
                disabled={disabled}
              />
              <span className="text-muted-foreground">:</span>
              <TimeUnitSelect
                label="นาทีสิ้นสุด"
                value={endMinute === 1_440 ? 0 : endMinute % 60}
                options={MINUTES}
                onChange={setEndMinute}
                disabled={disabled || endMinute === 1_440}
              />
            </div>
          </div>
        </div>

        <Slider
          aria-label="เลื่อนช่วงเวลาเริ่มและสิ้นสุด"
          className="py-2"
          value={[Math.min(startMinute, 1_439), endMinute]}
          min={0}
          max={1_440}
          step={15}
          minStepsBetweenValues={15}
          onValueChange={(next) => {
            if (!Array.isArray(next) || next.length !== 2) return;
            onChange({
              startMinute: next[0],
              endMinute: next[1],
            });
          }}
          disabled={disabled}
        />

        <FieldDescription>
          {valid
            ? `ใช้ได้ ${formatBangkokMinute(startMinute)}–${formatBangkokMinute(endMinute)} น. · ${((endMinute - startMinute) / 60).toFixed(1).replace(/\.0$/, "")} ชม. · นอกช่วงเวลานี้คิดราคาปกติ`
            : "เวลาสิ้นสุดต้องมากกว่าเวลาเริ่ม และไม่ข้ามเที่ยงคืน"}
        </FieldDescription>
      </FieldGroup>
    </FieldSet>
  );
}

export function PromotionPreviewCard({
  title,
  subtitle,
  machine,
  badges,
  priceLine,
  originalPrice,
  footer,
  children,
}: {
  title: string;
  subtitle: string;
  machine: Machine | null;
  badges: ReactNode;
  priceLine: ReactNode;
  originalPrice?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Card size="sm" className="rounded-3xl border shadow-none">
      <CardHeader>
        <CardDescription>ลูกค้าจะเห็นแบบนี้</CardDescription>
        <CardTitle className="flex items-start gap-2">{title}</CardTitle>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {subtitle}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 rounded-2xl border bg-muted/35 p-3">
          <div className="flex items-center gap-2">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Monitor aria-hidden className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">
                {machine
                  ? machine.displayName || machine.hostname || machine.machineId
                  : "ยังไม่ได้เลือกเครื่อง"}
              </p>
              <p className="text-xs text-muted-foreground">
                {machine ? "เครื่องตัวอย่าง" : "เลือกเครื่องเพื่อดูตัวอย่าง"}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-x-2 gap-y-1">
            <span className="text-xl font-bold tracking-tight text-primary">
              {priceLine}
            </span>
            {originalPrice ? (
              <span className="pb-0.5 text-xs text-muted-foreground line-through">
                {originalPrice}
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-1.5">{badges}</div>
        </div>
        {children}
        {footer}
      </CardContent>
    </Card>
  );
}

export function RefundPolicyBadge({
  policy,
}: {
  policy: "prorated" | "none";
}) {
  return (
    <Badge variant={policy === "prorated" ? "available" : "outline"}>
      {policy === "prorated" ? "คืนตามเวลาที่เหลือ" : "ไม่คืนเมื่อเริ่มใช้"}
    </Badge>
  );
}

export function PreviewDiscountPrice({
  regularSatang,
  percent,
  suffix,
}: {
  regularSatang: number;
  percent: number;
  suffix: string;
}) {
  const finalSatang = Math.round((regularSatang * (100 - percent)) / 100);
  return (
    <span className="tabular-nums">
      {formatBalance(finalSatang)}
      <span className="ml-1 text-xs font-normal text-muted-foreground">
        {suffix}
      </span>
    </span>
  );
}
