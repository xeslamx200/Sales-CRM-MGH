"use client";
import { useState, useTransition } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/components/i18n-provider";
import { tryAiAgent, type AiTryResult } from "@/actions/ai-agent";
import { fmt } from "@/i18n";

/** Try the agent with a typed customer message: shows its answer only, nothing is sent or saved. */
export function Playground({ companies, defaultCompanyId }: { companies: { value: string; label: string; items: number }[]; defaultCompanyId: string }) {
  const { t } = useI18n();
  const [companyId, setCompanyId] = useState(defaultCompanyId || companies[0]?.value || "");
  const selected = companies.find((c) => c.value === companyId);
  const [text, setText] = useState("");
  const [out, setOut] = useState<AiTryResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = () => start(async () => {
    setFailure(null);
    const res = await tryAiAgent({ companyId, text });
    if (!res.ok) { setOut(null); setFailure(res.error); return; }
    setOut(res.data);
  });
  return (
    <div className="flex flex-col gap-3">
      {companies.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <Label>{t.common.company}</Label>
          <Select value={companyId} onValueChange={setCompanyId}>
            <SelectTrigger className="w-full sm:w-64" aria-label={t.common.company}><SelectValue /></SelectTrigger>
            <SelectContent>{companies.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      )}
      {selected && selected.items === 0 && <p role="alert" className="text-sm text-amber-800">{fmt(t.aiAgent.noItemsForCompany, { company: selected.label })}</p>}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ai-try">{t.aiAgent.playground}</Label>
        <Textarea id="ai-try" value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={1000} dir="auto" placeholder={t.aiAgent.playgroundPlaceholder} disabled={pending} />
      </div>
      <Button className="self-start" onClick={run} disabled={pending || text.trim() === ""}>
        {pending ? <Loader2 className="animate-spin" /> : <Sparkles />}{pending ? t.aiAgent.trying : t.aiAgent.tryIt}
      </Button>
      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
      {out?.error && <p role="alert" className="text-sm text-destructive" dir="ltr">{fmt(t.aiAgent.tryError, { code: out.error })}{out.detail && <span className="block text-xs text-muted-foreground">{out.detail}</span>}</p>}
      {out && !out.error && (
        <div className="rounded-lg border bg-muted/40 p-3 text-sm" data-testid="ai-try-answer">
          <p className="mb-1 text-xs font-medium text-muted-foreground">{t.aiAgent.answer}{out.model && <span dir="ltr"> · {out.model} · {(out.ms / 1000).toFixed(1)}s</span>}</p>
          <p className="whitespace-pre-wrap" dir="auto">{out.reply || t.aiAgent.noReply}</p>
          {out.topics.length > 0 && <p className="mt-2 text-xs text-muted-foreground" dir="auto">{t.aiAgent.usedTopics}: {out.topics.join(" · ")}</p>}
          {out.detail && <p className="text-xs text-muted-foreground" dir="ltr">{out.detail}</p>}
          {out.ready.length > 0 && <p className="mt-2 text-muted-foreground">{t.aiAgent.readyNote} {out.ready.map((r) => `«${r.title}»`).join("، ")}</p>}
          {out.handoff && <p className="mt-2 text-amber-800">{t.aiAgent.handoffNote}{out.handoffReason ? `: ${out.handoffReason}` : ""}</p>}
        </div>
      )}
    </div>
  );
}
