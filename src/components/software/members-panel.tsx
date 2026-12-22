"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/app/status-badge";
import { useI18n } from "@/components/i18n-provider";
import { setSoftwareMember } from "@/actions/software";

export type MemberCompany = { id: string; name: string; candidates: { id: string; name: string }[]; listed: { id: string; name: string; team: boolean }[] };

/** The owner picks who may open the software section, per company, and whether each person is on the software team (files, stages) or sales (client details only). */
export function MembersPanel({ companies }: { companies: MemberCompany[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [kind, setKind] = useState<Record<string, "team" | "sales">>({});
  const set = (companyId: string, userId: string, enabled: boolean, team: boolean) => start(async () => {
    const res = await setSoftwareMember({ companyId, userId, enabled, team });
    if (!res.ok) { toast.error(res.error); return; }
    setChoice((c) => ({ ...c, [companyId]: "" }));
    router.refresh();
  });
  return (
    <div className="flex flex-col gap-4" data-testid="software-members">
      <p className="text-xs text-muted-foreground">{t.software.accessHint}</p>
      <p className="text-xs text-muted-foreground">{t.software.roleHint}</p>
      {companies.map((c) => (
        <div key={c.id} className="flex flex-col gap-2">
          {companies.length > 1 && <h3 className="text-sm font-semibold">{c.name}</h3>}
          {c.listed.length === 0 ? <p className="text-sm text-muted-foreground">{t.software.noPeople}</p> : (
            <ul className="flex flex-wrap gap-2">
              {c.listed.map((p) => (
                <li key={p.id} className="inline-flex items-center gap-1 rounded-full border bg-muted/40 py-1 ps-3 pe-1 text-sm">
                  <span dir="auto">{p.name}</span>
                  <button type="button" disabled={pending} title={t.software.roleLabel} onClick={() => set(c.id, p.id, true, !p.team)} className="rounded-full">
                    <StatusBadge tone={p.team ? "primary" : "neutral"}>{p.team ? t.software.roleTeam : t.software.roleSales}</StatusBadge>
                  </button>
                  <Button size="icon-xs" variant="ghost" disabled={pending} aria-label={`${t.software.removePerson}: ${p.name}`} onClick={() => set(c.id, p.id, false, false)}><X /></Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Select value={choice[c.id] ?? ""} onValueChange={(v) => setChoice((s) => ({ ...s, [c.id]: v }))}>
              <SelectTrigger className="w-64" aria-label={t.software.addPerson}><SelectValue placeholder={t.software.choosePerson} /></SelectTrigger>
              <SelectContent>{c.candidates.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={kind[c.id] ?? "sales"} onValueChange={(v) => setKind((s) => ({ ...s, [c.id]: v as "team" | "sales" }))}>
              <SelectTrigger className="w-44" aria-label={t.software.roleLabel}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="team">{t.software.roleTeam}</SelectItem>
                <SelectItem value="sales">{t.software.roleSales}</SelectItem>
              </SelectContent>
            </Select>
            <Button size="sm" disabled={pending || !choice[c.id]} onClick={() => set(c.id, choice[c.id]!, true, (kind[c.id] ?? "sales") === "team")}>{t.software.addPerson}</Button>
          </div>
        </div>
      ))}
    </div>
  );
}
