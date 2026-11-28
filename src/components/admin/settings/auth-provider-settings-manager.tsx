"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { IconBrandDiscordFilled } from "@tabler/icons-react";
import { Check, Copy, RefreshCw, TriangleAlert, Zap } from "lucide-react";
import toast from "react-hot-toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import type {
  AdminAuthProviderView,
  AuthProviderId,
  AuthProviderSettingsResponse,
} from "@/lib/auth-provider-types";

const ENDPOINT = "/api/admin/auth-providers";

const PROVIDER_LABELS: Record<AuthProviderId, string> = {
  google: "Google",
  discord: "Discord",
};

export type ProviderUpdatePayload = {
  enabled: boolean;
  clientId?: string;
  clientSecret?: string;
  clearSecret?: boolean;
};

type ProviderDraft = {
  enabled: boolean;
  clientId: string;
  clientSecret: string;
  clearSecret: boolean;
};

type FieldErrors = { clientId?: string; clientSecret?: string; form?: string };

function ProviderIcon({ provider }: { provider: AuthProviderId }) {
  if (provider === "google") {
    return <Image src="/auth/google.svg" alt="" width={22} height={22} />;
  }
  return <IconBrandDiscordFilled aria-hidden className="size-[22px] text-[#5865F2]" />;
}

function RedirectUriRow({ redirectUri }: { redirectUri: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(redirectUri);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("คัดลอกไม่สำเร็จ กรุณาคัดลอกด้วยตนเอง");
    }
  }
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-xl bg-muted/50 px-3 py-2 text-xs">
      <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">
        {redirectUri}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-7 shrink-0"
        aria-label="คัดลอกลิงก์ Callback"
        onClick={() => void copy()}
      >
        {copied ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}
      </Button>
    </div>
  );
}

function ProviderCard({
  provider,
  view,
  saving,
  onSave,
}: {
  provider: AuthProviderId;
  view: AdminAuthProviderView;
  saving: boolean;
  onSave: (provider: AuthProviderId, payload: ProviderUpdatePayload) => Promise<void>;
}) {
  const [draft, setDraft] = useState<ProviderDraft>({
    enabled: view.enabled,
    clientId: "",
    clientSecret: "",
    clearSecret: false,
  });
  const [submitted, setSubmitted] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});

  const sourceLabel =
    view.source === "database"
      ? "ตั้งค่าในหน้าแอดมิน"
      : view.source === "environment"
        ? "Environment (.env)"
        : "ยังไม่เปิดใช้งาน";

  function validate(next: ProviderDraft): FieldErrors {
    const result: FieldErrors = {};
    const clientId = next.clientId.trim();
    const clientSecret = next.clientSecret.trim();
    if (next.enabled && !clientId && !view.configured) {
      result.clientId = "กรุณากรอก Client ID ก่อนเปิดใช้งาน";
    }
    if (next.enabled && !clientSecret && !view.secretSet && !next.clearSecret) {
      result.clientSecret = "กรุณากรอก Client Secret ก่อนเปิดใช้งาน";
    }
    if (next.clearSecret && clientSecret) {
      result.form = "เลือกได้อย่างเดียวระหว่างกรอก Client Secret ใหม่หรือล้างค่าเดิม";
    }
    if (next.enabled && next.clearSecret && !clientSecret) {
      result.form = "เปิดใช้งานต้องมี Client Secret — ยกเลิกการล้างค่าหรือกรอกค่าใหม่";
    }
    return result;
  }

  function patch(next: Partial<ProviderDraft>) {
    setDraft((current) => {
      const merged = { ...current, ...next };
      setErrors(validate(merged));
      return merged;
    });
  }

  async function save() {
    setSubmitted(true);
    const nextErrors = validate(draft);
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) return;
    const payload: ProviderUpdatePayload = { enabled: draft.enabled };
    const clientId = draft.clientId.trim();
    const clientSecret = draft.clientSecret.trim();
    if (clientId) payload.clientId = clientId;
    if (clientSecret) payload.clientSecret = clientSecret;
    if (draft.clearSecret) payload.clearSecret = true;
    await onSave(provider, payload);
  }

  return (
    <Card className="gap-4">
      <CardHeader>
        <div className="flex w-full items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted">
              <ProviderIcon provider={provider} />
            </span>
            <div className="min-w-0">
              <CardTitle>{PROVIDER_LABELS[provider]}</CardTitle>
              <CardDescription>
                {view.enabled
                  ? `เปิดใช้งานผ่าน ${sourceLabel}`
                  : `ปิดใช้งาน · ค่าเดิมจาก ${sourceLabel}`}
              </CardDescription>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Badge variant="outline">{sourceLabel}</Badge>
            <Badge variant={view.enabled ? "available" : "outline"}>
              {view.enabled ? "เปิด" : "ปิด"}
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Field>
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-col gap-1">
              <FieldLabel htmlFor={`${provider}-enabled`}>
                เปิดให้เข้าสู่ระบบด้วย {PROVIDER_LABELS[provider]}
              </FieldLabel>
              <FieldDescription>
                มีผลทันทีหลังบันทึก ไม่ต้องรีสตาร์ทเซิร์ฟเวอร์
              </FieldDescription>
            </div>
            <Switch
              id={`${provider}-enabled`}
              checked={draft.enabled}
              disabled={saving}
              onCheckedChange={(checked) => patch({ enabled: Boolean(checked) })}
            />
          </div>
        </Field>

        <Field data-invalid={submitted && Boolean(errors.clientId)}>
          <FieldLabel htmlFor={`${provider}-client-id`}>Client ID</FieldLabel>
          <Input
            id={`${provider}-client-id`}
            value={draft.clientId}
            maxLength={256}
            placeholder={
              view.maskedClientId
                ? `ค่าเดิม: ${view.maskedClientId}`
                : provider === "google"
                  ? "1234567890-xxxx.apps.googleusercontent.com"
                  : "Application ID ของแอป Discord"
            }
            aria-invalid={submitted && Boolean(errors.clientId)}
            disabled={saving}
            onChange={(event) => patch({ clientId: event.currentTarget.value })}
          />
          {submitted && errors.clientId ? (
            <p className="text-xs text-destructive">{errors.clientId}</p>
          ) : (
            <FieldDescription>เว้นว่างเพื่อคงค่าเดิมไว้</FieldDescription>
          )}
        </Field>

        <Field data-invalid={submitted && Boolean(errors.clientSecret)}>
          <FieldLabel htmlFor={`${provider}-client-secret`}>Client Secret</FieldLabel>
          <Input
            id={`${provider}-client-secret`}
            type="password"
            autoComplete="new-password"
            value={draft.clientSecret}
            maxLength={512}
            placeholder={view.secretSet ? "ตั้งค่าไว้แล้ว — กรอกเฉพาะเมื่อต้องการเปลี่ยน" : "ยังไม่ได้ตั้งค่า"}
            aria-invalid={submitted && Boolean(errors.clientSecret)}
            disabled={saving}
            onChange={(event) => patch({ clientSecret: event.currentTarget.value })}
          />
          {submitted && errors.clientSecret ? (
            <p className="text-xs text-destructive">{errors.clientSecret}</p>
          ) : (
            <FieldDescription>
              ระบบเก็บค่าแบบเข้ารหัสและไม่แสดงค่าเดิมกลับมา
            </FieldDescription>
          )}
        </Field>

        {view.secretSet && !draft.enabled ? (
          <label className="flex items-start gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              className="mt-0.5 size-4"
              checked={draft.clearSecret}
              disabled={saving}
              onChange={(event) => patch({ clearSecret: event.currentTarget.checked })}
            />
            ล้าง Client Secret ที่เก็บไว้
          </label>
        ) : null}

        {errors.form ? (
          <Alert variant="destructive">
            <AlertTitle>ตรวจสอบข้อมูลก่อนบันทึก</AlertTitle>
            <AlertDescription>{errors.form}</AlertDescription>
          </Alert>
        ) : null}

        <div className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-3">
          <p className="text-xs font-medium">Callback URL ที่ต้องกรอกในคอนโซลผู้ให้บริการ</p>
          <RedirectUriRow redirectUri={view.redirectUri} />
        </div>

        <div className="flex items-center justify-end gap-2 border-t pt-4">
          {view.updatedByName ? (
            <span className="mr-auto text-xs text-muted-foreground">
              แก้ไขล่าสุดโดย {view.updatedByName}
            </span>
          ) : null}
          <Button type="button" disabled={saving} onClick={() => void save()}>
            {saving ? <Spinner data-icon="inline-start" /> : <Zap data-icon="inline-start" />}
            {saving ? "กำลังบันทึก…" : "บันทึก"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function AuthProviderSettingsManager() {
  const [data, setData] = useState<AuthProviderSettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState<AuthProviderId | null>(null);

  const load = useCallback(async (background = false) => {
    if (!background) setLoading(true);
    else setRefreshing(true);
    try {
      const response = await fetch(ENDPOINT, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const payload = (await response.json()) as AuthProviderSettingsResponse;
      setData(payload);
      setConflict(false);
      setLoadError("");
    } catch {
      setLoadError("โหลดการตั้งค่าไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(initial);
  }, [load]);

  async function save(provider: AuthProviderId, payload: ProviderUpdatePayload) {
    if (!data || saving) return;
    setSaving(provider);
    setConflict(false);
    try {
      const response = await fetch(ENDPOINT, {
        method: "PUT",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedUpdatedAt: data.updatedAt, [provider]: payload }),
      });
      let body: { error?: string } | AuthProviderSettingsResponse | null = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (!response.ok) {
        if (response.status === 409) {
          setConflict(true);
          toast.error("ข้อมูลถูกแก้ไขจากที่อื่น กรุณารีเฟรชแล้วลองใหม่");
        } else if (body && "error" in body && typeof body.error === "string") {
          toast.error(body.error);
        } else {
          toast.error("บันทึกการตั้งค่าไม่สำเร็จ");
        }
        return;
      }
      setData(body as AuthProviderSettingsResponse);
      toast.success(`บันทึกการตั้งค่า ${PROVIDER_LABELS[provider]} แล้ว — มีผลทันที`);
    } catch {
      toast.error("เชื่อมต่อไม่ได้ กรุณาลองใหม่");
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">ตั้งค่าการเข้าสู่ระบบ</h1>
          <p className="text-sm text-muted-foreground">
            ตั้งค่า Google และ Discord ได้จากหน้านี้ โดยไม่ต้องแก้ env และไม่ต้องรีสตาร์ทเซิร์ฟเวอร์
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={refreshing || loading}
          onClick={() => void load(true)}
        >
          {refreshing ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <RefreshCw data-icon="inline-start" />
          )}
          รีเฟรช
        </Button>
      </div>

      <Alert>
        <Zap aria-hidden />
        <AlertTitle>การตั้งค่ามีผลทันที</AlertTitle>
        <AlertDescription>
          หลังกดบันทึก ปุ่มเข้าสู่ระบบ Google/Discord บนหน้าเข้าสู่ระบบจะเปิดหรือปิดตามที่ตั้งค่าไว้ทันที
          หากเคยตั้งค่าผ่าน env (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, DISCORD_CLIENT_ID,
          DISCORD_CLIENT_SECRET) ระบบจะใช้ค่า env ก่อน จนกว่าคุณจะบันทึกค่าในหน้านี้
        </AlertDescription>
      </Alert>

      {loading && !data ? (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="h-72 animate-pulse rounded-4xl bg-muted/40" />
          <div className="h-72 animate-pulse rounded-4xl bg-muted/40" />
        </div>
      ) : null}

      {loadError && !data ? (
        <Alert variant="destructive">
          <AlertTitle>โหลดการตั้งค่าไม่สำเร็จ</AlertTitle>
          <AlertDescription>
            <div className="flex flex-col gap-3">
              <p>{loadError}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-fit"
                onClick={() => void load()}
              >
                ลองใหม่
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      {conflict ? (
        <Alert variant="destructive">
          <TriangleAlert aria-hidden />
          <AlertTitle>ข้อมูลถูกแก้ไขจากที่อื่น กรุณารีเฟรช</AlertTitle>
          <AlertDescription>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <span>มีผู้ดูแลท่านอื่นบันทึกการตั้งค่าใหม่ ข้อมูลบนหน้านี้อาจไม่ใช่ค่าล่าสุด</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={refreshing}
                onClick={() => void load(true)}
              >
                {refreshing ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <RefreshCw data-icon="inline-start" />
                )}
                รีเฟรชข้อมูล
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      {data ? (
        <div className="grid items-start gap-4 md:grid-cols-2">
          {(["google", "discord"] as const).map((provider) => (
            <ProviderCard
              key={`${provider}:${data.providers[provider].updatedAt ?? 0}:${data.providers[provider].source ?? ""}`}
              provider={provider}
              view={data.providers[provider]}
              saving={saving === provider}
              onSave={save}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
