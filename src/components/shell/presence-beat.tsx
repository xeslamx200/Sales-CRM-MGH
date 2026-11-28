"use client";
import { useEffect } from "react";
import { touchPresence } from "@/actions/presence";

const EVERY_MS = 60_000;
/** No mouse, key, touch or scroll for this long = the person is away; no more signals until they come back. */
const IDLE_MS = 4 * 60_000;

/** Tells the database when the CRM is really in use (tab visible and the person active), for the admins' daily activity report. */
export function PresenceBeat({ companyId }: { companyId: string }) {
  useEffect(() => {
    let lastInput = Date.now();
    let lastSent = 0;
    const beat = () => {
      const now = Date.now();
      if (document.visibilityState !== "visible" || now - lastInput > IDLE_MS || now - lastSent < EVERY_MS - 5_000) return;
      lastSent = now;
      touchPresence(companyId).catch(() => undefined);
    };
    const input = () => { const away = Date.now() - lastInput > IDLE_MS; lastInput = Date.now(); if (away) beat(); };
    const visible = () => { if (document.visibilityState === "visible") { lastInput = Date.now(); beat(); } };
    const events = ["pointerdown", "pointermove", "keydown", "scroll", "touchstart"] as const;
    for (const e of events) window.addEventListener(e, input, { passive: true, capture: true });
    document.addEventListener("visibilitychange", visible);
    beat();
    const timer = setInterval(beat, EVERY_MS);
    return () => {
      clearInterval(timer);
      for (const e of events) window.removeEventListener(e, input, { capture: true });
      document.removeEventListener("visibilitychange", visible);
    };
  }, [companyId]);
  return null;
}
