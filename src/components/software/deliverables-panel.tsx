"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ExternalLink, FileText, Link2, Plus, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/app/status-badge";
import { useI18n } from "@/components/i18n-provider";
import { addSoftwareDeliverable, deleteSoftwareDeliverable, setSoftwareDeliverable } from "@/actions/software";
import { fmt } from "@/i18n";
import { SOFTWARE_STAGES, progressOf, type SoftwareStage } from "@/lib/software.ts";

export type DeliverableRow = { id: string; stage: SoftwareStage; title: string | null; isDelivered: boolean; deliveredAt: string | null; note: string | null };

/** The project's fixed stages and the items under each, each delivered or not; the team can add its own items. */
export function DeliverablesPanel({ projectId, items, dateLabel, readOnly = false, files = [] }: { projectId: string; items: DeliverableRow[]; dateLabel: Record<string, string>; readOnly?: boolean; files?: { id: string; title: string; stage: SoftwareStage | null; isLink: boolean }[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [draft, setDraft] = useState<{ stage: SoftwareStage; title: string } | null>(null);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) => start(async () => {
    const res = await fn();
    if (!res.ok) { toast.error(res.error ?? t.common.errorTitle); return; }
    router.refresh();
  });
  const toggle = (i: DeliverableRow) => run(() => setSoftwareDeliverable({ id: i.id, projectId, delivered: !i.isDelivered, note: i.note ?? "" }));
  const addItem = () => {
    if (!draft || draft.title.trim() === "") return;
    const d = draft;
    run(async () => { const r = await addSoftwareDeliverable({ projectId, stage: d.stage, title: d.title }); if (r.ok) setDraft(null); return r; });
  };

  return (
    <div className="flex flex-col gap-4" data-testid="software-deliverables">
      {SOFTWARE_STAGES.map((stage) => {
        const rows = items.filter((i) => i.stage === stage);
        const p = progressOf(rows.map((r) => ({ is_delivered: r.isDelivered })));
        return (
          <div key={stage} className="rounded-lg border">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-3 py-2">
              <h3 className="text-sm font-semibold">{t.software.stages[stage]}</h3>
              <span className="text-xs text-muted-foreground tabular-nums">{fmt(t.software.deliveredCount, { delivered: p.delivered, total: p.total })}</span>
            </div>
            <ul className="divide-y">
              {rows.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  <StatusBadge tone={i.isDelivered ? "success" : "warning"}>{i.isDelivered ? t.software.delivered : t.software.notDelivered}</StatusBadge>
                  <span className="min-w-0 flex-1" dir="auto">{i.title ?? t.software.stages[stage]}</span>
                  {i.isDelivered && i.deliveredAt && <span className="text-xs text-muted-foreground">{fmt(t.software.deliveredOn, { date: dateLabel[i.id] ?? "" })}</span>}
                  {!readOnly && <Button size="sm" variant={i.isDelivered ? "ghost" : "outline"} disabled={pending} onClick={() => toggle(i)}>
                    {i.isDelivered ? <RotateCcw /> : <Check />}{i.isDelivered ? t.software.reopen : t.software.markDelivered}
                  </Button>}
                  {!readOnly && i.title !== null && (
                    <Button size="icon-sm" variant="ghost" disabled={pending} aria-label={t.software.removeItem} title={t.software.removeItem}
                      onClick={() => run(() => deleteSoftwareDeliverable({ id: i.id, projectId }))}><Trash2 /></Button>
                  )}
                </li>
              ))}
            </ul>
            {files.some((f) => f.stage === stage) && (
              <ul className="flex flex-col gap-1 border-t bg-muted/20 px-3 py-2" data-testid="stage-files">
                {files.filter((f) => f.stage === stage).map((f) => (
                  <li key={f.id} className="flex items-center gap-2 text-sm">
                    {f.isLink ? <Link2 className="size-4 text-primary" /> : <FileText className="size-4 text-primary" />}
                    <span className="min-w-0 flex-1 truncate" dir="auto" title={f.title}>{f.title}</span>
                    <a href={`/api/software/files/${f.id}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline"><ExternalLink className="size-3.5" />{t.software.open}</a>
                  </li>
                ))}
              </ul>
            )}
            {!readOnly && <div className="border-t px-3 py-2">
              {draft?.stage === stage ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Input value={draft.title} onChange={(e) => setDraft({ stage, title: e.target.value })} maxLength={200} dir="auto" autoFocus
                    placeholder={t.software.itemTitle} className="h-8 min-w-48 flex-1" onKeyDown={(e) => { if (e.key === "Enter") addItem(); }} />
                  <Button size="sm" disabled={pending || draft.title.trim() === ""} onClick={addItem}>{t.common.add}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>{t.common.cancel}</Button>
                </div>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => setDraft({ stage, title: "" })}><Plus />{t.software.addItem}</Button>
              )}
            </div>}
          </div>
        );
      })}
    </div>
  );
}
