"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { StatusBadge } from "@/components/app/status-badge";
import { useI18n } from "@/components/i18n-provider";
import { setMcpMember } from "@/actions/company-settings";
import { fmt } from "@/i18n";

export type McpPerson = { userId: string; name: string; role: string; automatic: boolean; listed: boolean };

/** Company settings -> who reaches the company through the Claude connector: managers automatically, anyone else by a switch here. */
export function McpSection({ companyId, people }: { companyId: string; people: McpPerson[] }) {
  const { t } = useI18n();
  const c = t.companySettings;
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();
  const count = people.filter((p) => p.automatic || p.listed).length;

  const toggle = (p: McpPerson, enabled: boolean) => {
    setBusy(p.userId);
    start(async () => {
      const res = await setMcpMember({ companyId, userId: p.userId, enabled });
      setBusy(null);
      if (!res.ok) { toast.error(res.error); return; }
      toast.success(fmt(enabled ? c.mcpGranted : c.mcpRevoked, { name: p.name }));
      router.refresh();
    });
  };

  return (
    <div className="grid min-w-0 gap-3 p-4" data-testid="mcp-section">
      <p className="text-sm text-muted-foreground">{c.mcpHint}</p>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{fmt(c.mcpCount, { n: count, total: people.length })}</span>
        <span>{c.mcpHowTo}</span>
      </div>
      <div className="relative min-w-0 max-w-full overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-start font-medium">{t.common.name}</th>
              <th className="px-3 py-2 text-start font-medium">{t.common.role}</th>
              <th className="px-3 py-2 text-start font-medium">{c.mcpAccess}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {people.map((p) => (
              <tr key={p.userId}>
                <td className="px-3 py-2" dir="auto">{p.name}</td>
                <td className="px-3 py-2 text-muted-foreground">{p.role}</td>
                <td className="px-3 py-2">
                  {p.automatic ? <StatusBadge tone="success">{c.mcpAuto}</StatusBadge> : (
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <Switch checked={p.listed} disabled={busy !== null} onCheckedChange={(v) => toggle(p, v)} aria-label={`${c.mcpAccess}: ${p.name}`} />
                      <span className={p.listed ? "font-medium text-primary" : "text-muted-foreground"}>{p.listed ? c.mcpOn : c.mcpOff}</span>
                    </label>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
