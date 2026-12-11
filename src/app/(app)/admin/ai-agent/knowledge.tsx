"use client";
import { useState, useTransition } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog, FormDialog } from "@/components/app/dialogs";
import { useI18n } from "@/components/i18n-provider";
import { deleteAiKnowledge, saveAiKnowledge } from "@/actions/ai-agent";

export type KnowledgeItem = { id: string; companyId: string; title: string; content: string; kind: "info" | "rule"; isActive: boolean };

export function KnowledgeDialog({ companies, item, trigger }: { companies: { value: string; label: string }[]; item?: KnowledgeItem; trigger: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <FormDialog trigger={trigger} title={item ? t.aiAgent.editKnowledge : t.aiAgent.newKnowledge} description={t.aiAgent.knowledgeHint} className="sm:max-w-2xl">
      {(close) => <KnowledgeForm companies={companies} item={item} onDone={close} />}
    </FormDialog>
  );
}

function KnowledgeForm({ companies, item, onDone }: { companies: { value: string; label: string }[]; item?: KnowledgeItem; onDone: () => void }) {
  const { t } = useI18n();
  const [companyId, setCompanyId] = useState(item?.companyId ?? companies[0]?.value ?? "");
  const [title, setTitle] = useState(item?.title ?? "");
  const [content, setContent] = useState(item?.content ?? "");
  const [kind, setKind] = useState<"info" | "rule">(item?.kind ?? "info");
  const [isActive, setIsActive] = useState(item?.isActive ?? true);
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    const res = await saveAiKnowledge({ id: item?.id ?? null, companyId, title, content, kind, isActive });
    if (!res.ok) { toast.error(res.error); return; }
    toast.success(t.common.saved);
    onDone();
  });
  return (
    <div className="flex flex-col gap-3">
      {companies.length > 1 && !item && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ak-company">{t.common.company}</Label>
          <Select value={companyId} onValueChange={setCompanyId}>
            <SelectTrigger id="ak-company" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{companies.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ak-kind">{t.aiAgent.kindLabel}</Label>
        <Select value={kind} onValueChange={(v) => setKind(v === "rule" ? "rule" : "info")}>
          <SelectTrigger id="ak-kind" className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="info">{t.aiAgent.kindInfo}</SelectItem>
            <SelectItem value="rule">{t.aiAgent.kindRule}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">{kind === "info" ? t.aiAgent.kindInfoHint : t.aiAgent.kindRuleHint}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ak-title">{t.aiAgent.itemTitle}</Label>
        <Input id="ak-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} dir="auto" disabled={pending} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ak-content">{t.aiAgent.itemContent}</Label>
        <Textarea id="ak-content" value={content} onChange={(e) => setContent(e.target.value)} rows={10} maxLength={6000} dir="auto" disabled={pending} />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={isActive} onCheckedChange={(v) => setIsActive(v === true)} disabled={pending} />
        {t.quickReplies.active}
      </label>
      <div className="flex justify-end">
        <Button onClick={save} disabled={pending || title.trim() === "" || content.trim() === ""}>
          {pending && <Loader2 className="animate-spin" />}{t.common.save}
        </Button>
      </div>
    </div>
  );
}

export function DeleteKnowledge({ id, title }: { id: string; title: string }) {
  const { t } = useI18n();
  return (
    <ConfirmDialog
      trigger={<Button variant="ghost" size="icon-sm" aria-label={`${t.aiAgent.deleteKnowledge}: ${title}`}><Trash2 /></Button>}
      title={t.aiAgent.deleteKnowledgeTitle}
      description={`«${title}» — ${t.aiAgent.deleteKnowledgeBody}`}
      confirmLabel={t.aiAgent.deleteKnowledge}
      destructive
      successMessage={t.aiAgent.deletedKnowledge}
      onConfirm={() => deleteAiKnowledge({ id })}
    />
  );
}
