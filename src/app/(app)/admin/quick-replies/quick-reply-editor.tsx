"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { FileText, Loader2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/components/i18n-provider";
import { createBrowserSupabase } from "@/client/supabase";
import { ACCEPT, prepareFile } from "@/components/inbox/media-and-templates";
import { QuickReplyPreview } from "@/components/quick-replies/preview";
import { prepareQuickReplyUpload, saveQuickReply } from "@/actions/quick-replies";
import { fmt } from "@/i18n";
import { QUICK_REPLY_MAX_FILES, TEXT_POSITIONS, asTextPosition, type QuickReplyFile, type TextPosition } from "@/lib/quick-replies.ts";

export type EditableReply = { id: string; companyId: string; title: string; body: string; isActive: boolean; files: QuickReplyFile[]; textPosition: TextPosition };
type Item =
  | { key: string; kind: "stored"; file: QuickReplyFile; url: string }
  | { key: string; kind: "new"; file: File; url: string };

/** Create or edit a ready message: the form on one side, the phone preview on the other. Files go straight to private Storage only on "Save". */
export function QuickReplyDialog({ companies, reply, trigger }: { companies: { value: string; label: string }[]; reply?: EditableReply; trigger: React.ReactNode }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-4xl" data-testid="quick-reply-dialog">
        <DialogHeader>
          <DialogTitle>{reply ? t.quickReplies.editReply : t.quickReplies.newReply}</DialogTitle>
          <DialogDescription>{t.quickReplies.hint}</DialogDescription>
        </DialogHeader>
        {open && <Editor companies={companies} reply={reply} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function Editor({ companies, reply, onDone }: { companies: { value: string; label: string }[]; reply?: EditableReply; onDone: () => void }) {
  const { t } = useI18n();
  const picker = useRef<HTMLInputElement>(null);
  const [companyId, setCompanyId] = useState(reply?.companyId ?? companies[0]?.value ?? "");
  const [title, setTitle] = useState(reply?.title ?? "");
  const [body, setBody] = useState(reply?.body ?? "");
  const [textPosition, setTextPosition] = useState<TextPosition>(reply?.textPosition ?? "caption");
  const [isActive, setIsActive] = useState(reply?.isActive ?? true);
  const [items, setItems] = useState<Item[]>(() => (reply?.files ?? []).map((file, i) => ({ key: `s${i}`, kind: "stored", file, url: `/api/quick-replies/${reply!.id}/${i}` })));
  const [preparing, setPreparing] = useState(false);
  const [saving, start] = useTransition();
  const live = useRef<Item[]>(items);
  useEffect(() => { live.current = items; }, [items]);
  useEffect(() => () => { for (const i of live.current) if (i.kind === "new") URL.revokeObjectURL(i.url); }, []);

  const pick = async (picked: File[]) => {
    const room = QUICK_REPLY_MAX_FILES - items.length;
    if (picked.length > room) toast.error(fmt(t.quickReplies.tooManyFiles, { max: QUICK_REPLY_MAX_FILES }));
    setPreparing(true);
    try {
      const added: Item[] = [];
      for (const f of picked.slice(0, Math.max(0, room))) {
        const file = await prepareFile(f);   // large or WebP/HEIC pictures become JPEG, as for a typed reply
        added.push({ key: crypto.randomUUID(), kind: "new", file, url: URL.createObjectURL(file) });
      }
      setItems((cur) => [...cur, ...added]);
    } finally {
      setPreparing(false);
    }
  };
  const remove = (key: string) => setItems((cur) => {
    const gone = cur.find((i) => i.key === key);
    if (gone?.kind === "new") URL.revokeObjectURL(gone.url);
    return cur.filter((i) => i.key !== key);
  });

  const save = () => start(async () => {
    const files: QuickReplyFile[] = [];
    const storage = (await createBrowserSupabase()).storage.from("whatsapp-media");
    for (const item of items) {
      if (item.kind === "stored") { files.push(item.file); continue; }
      const prep = await prepareQuickReplyUpload({ companyId, filename: item.file.name, mimeType: item.file.type, size: item.file.size });
      if (!prep.ok) { toast.error(`${item.file.name}: ${prep.error}`); return; }
      const { error } = await storage.uploadToSignedUrl(prep.data.path, prep.data.token, item.file, { contentType: item.file.type });
      if (error) { console.error("[upload]", error); toast.error(`${t.inbox.uploadFailed} (${error.message})`); return; }
      files.push({ path: prep.data.path, mimeType: item.file.type, filename: item.file.name, size: item.file.size });
    }
    const res = await saveQuickReply({ id: reply?.id ?? null, companyId, title, body, files, textPosition, isActive });
    if (!res.ok) { toast.error(res.error); return; }
    toast.success(t.common.saved);
    onDone();
  });

  const canSave = title.trim() !== "" && (body.trim() !== "" || items.length > 0) && !saving && !preparing;
  return (
    <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_320px]">
      <div className="flex min-w-0 flex-col gap-3">
        {companies.length > 1 && !reply && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="qr-company">{t.common.company}</Label>
            <Select value={companyId} onValueChange={setCompanyId}>
              <SelectTrigger id="qr-company" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{companies.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="qr-title">{t.quickReplies.name}</Label>
          <Input id="qr-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} dir="auto" disabled={saving} />
          <p className="text-xs text-muted-foreground">{t.quickReplies.nameHint}</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="qr-body">{t.quickReplies.body}</Label>
          <Textarea id="qr-body" value={body} onChange={(e) => setBody(e.target.value)} rows={7} maxLength={4096} dir="auto" disabled={saving} />
          <p className="text-xs text-muted-foreground">{t.quickReplies.bodyHint}</p>
        </div>
        <div className="flex flex-col gap-2">
          <Label>{t.quickReplies.files}</Label>
          {items.length > 0 && (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {items.map((i) => {
                const mime = i.kind === "new" ? i.file.type : i.file.mimeType;
                const name = i.kind === "new" ? i.file.name : i.file.filename;
                return (
                  <li key={i.key} className="relative aspect-square overflow-hidden rounded-lg border bg-muted">
                    {mime.startsWith("image/") ? (
                      // eslint-disable-next-line @next/next/no-img-element -- local blob URL or a signed redirect
                      <img src={i.url} alt={name} className="size-full object-cover" />
                    ) : (
                      <div className="flex size-full flex-col items-center justify-center gap-1 p-1 text-center">
                        <FileText className="size-6 text-primary" />
                        <span className="line-clamp-2 break-all text-[10px]" dir="auto">{name}</span>
                      </div>
                    )}
                    {!saving && (
                      <button type="button" onClick={() => remove(i.key)} aria-label={t.quickReplies.removeFile} title={t.quickReplies.removeFile}
                        className="absolute end-1 top-1 inline-flex size-5 items-center justify-center rounded-full bg-background/90 shadow ring-1 ring-foreground/20 hover:bg-background">
                        <X className="size-3" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <input ref={picker} type="file" multiple accept={ACCEPT.join(",")} className="sr-only" aria-label={t.quickReplies.addFiles} data-testid="quick-reply-file-input"
            onChange={(e) => { const fs = Array.from(e.target.files ?? []); e.target.value = ""; if (fs.length) void pick(fs); }} />
          {items.length < QUICK_REPLY_MAX_FILES && (
            <Button type="button" variant="outline" size="sm" className="self-start" disabled={saving || preparing} onClick={() => picker.current?.click()}>
              {preparing ? <Loader2 className="animate-spin" /> : <Plus />}{t.quickReplies.addFiles}
            </Button>
          )}
          <p className="text-xs text-muted-foreground">{fmt(t.quickReplies.filesHint, { max: QUICK_REPLY_MAX_FILES })}</p>
        </div>
        {items.length > 0 && body.trim() !== "" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="qr-position">{t.quickReplies.textPosition}</Label>
            <Select value={textPosition} onValueChange={(v) => setTextPosition(asTextPosition(v))} disabled={saving}>
              <SelectTrigger id="qr-position" className="w-full" data-testid="quick-reply-text-position"><SelectValue /></SelectTrigger>
              <SelectContent>{TEXT_POSITIONS.map((p) => <SelectItem key={p} value={p}>{t.quickReplies.textPositions[p]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        <label className="flex items-start gap-2 text-sm">
          <Checkbox checked={isActive} onCheckedChange={(v) => setIsActive(v === true)} disabled={saving} className="mt-0.5" />
          <span><span className="font-medium">{t.quickReplies.active}</span><br /><span className="text-xs text-muted-foreground">{t.quickReplies.activeNote}</span></span>
        </label>
      </div>
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">{t.quickReplies.preview}</p>
        <QuickReplyPreview
          text={body}
          textPosition={textPosition}
          customerName={t.quickReplies.sampleName}
          contactLabel={t.quickReplies.sampleName}
          files={items.map((i) => i.kind === "new"
            ? { url: i.url, mimeType: i.file.type, filename: i.file.name, size: i.file.size }
            : { url: i.url, mimeType: i.file.mimeType, filename: i.file.filename, size: i.file.size })}
        />
        <p className="text-center text-xs text-muted-foreground">{t.quickReplies.previewHint}</p>
      </div>
      <DialogFooter className="md:col-span-2">
        {saving && items.some((i) => i.kind === "new") && <p className="me-auto self-center text-sm text-muted-foreground" role="status">{t.quickReplies.uploading}</p>}
        <Button type="button" onClick={save} disabled={!canSave} data-testid="quick-reply-save">
          {saving && <Loader2 className="animate-spin" />}{t.quickReplies.save}
        </Button>
      </DialogFooter>
    </div>
  );
}
