"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchPublicRentalPromotions } from "@/components/rent/rental-promotion-client";
import type { RentalPromotionsResponse } from "@/lib/rental-promotion-types";

/**
 * Public weekly promotion schedules. Refreshes at the next schedule boundary,
 * at least every 30 seconds (admin edits), and when the page regains focus.
 */
export function useRentalPromotions(enabled = true) {
  const [data, setData] = useState<RentalPromotionsResponse | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState("");
  const activeAbort = useRef<AbortController | null>(null);

  const pull = useCallback(async () => {
    activeAbort.current?.abort();
    const controller = new AbortController();
    activeAbort.current = controller;
    setLoading(true);
    try {
      const response = await fetchPublicRentalPromotions(controller.signal);
      if (controller.signal.aborted) return null;
      setData(response);
      setError("");
      return response;
    } catch (cause) {
      if (controller.signal.aborted) return null;
      setError(cause instanceof Error ? cause.message : "โหลดโปรโมชั่นไม่สำเร็จ");
      return null;
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let timer: number | undefined;

    const schedule = (response: RentalPromotionsResponse | null) => {
      if (disposed) return;
      let delay = 30_000;
      if (response?.refreshAtUtc) {
        const refreshAt = Date.parse(response.refreshAtUtc);
        const serverNow = Date.parse(response.serverTimeUtc);
        if (Number.isFinite(refreshAt) && Number.isFinite(serverNow)) {
          delay = Math.min(
            delay,
            Math.max(1_000, refreshAt - serverNow + 750),
          );
        }
      }
      timer = window.setTimeout(() => {
        if (disposed) return;
        void pull().then((response) => schedule(response));
      }, delay);
    };

    const wake = () => {
      if (disposed) return;
      if (document.visibilityState !== "visible") return;
      window.clearTimeout(timer);
      void pull().then((response) => schedule(response));
    };

    const initial = window.setTimeout(() => {
      if (disposed) return;
      void pull().then((response) => schedule(response));
    }, 0);
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);

    return () => {
      disposed = true;
      window.clearTimeout(initial);
      window.clearTimeout(timer);
      activeAbort.current?.abort();
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [enabled, pull]);

  const reload = useCallback(async () => {
    await pull();
  }, [pull]);

  return { data, loading, error, reload };
}
