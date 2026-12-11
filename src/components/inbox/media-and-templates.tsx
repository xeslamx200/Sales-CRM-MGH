"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { FileText, Loader2, Paperclip, Plus, Send, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fmt } from "@/i18n";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/components/i18n-provider";
import { createBrowserSupabase } from "@/client/supabase";
import { prepareMediaUpload, sendMedia, sendTemplate } from "@/actions/whatsapp";

export type MessageMediaInfo = {
  filename: string | null; mimeType: string | null; template: string | null; hasFile: boolean;
  /** image | video | audio | document | sticker when known (Kapso), else derived from the type */
  kind: string | null; voice: boolean; transcript: string | null;
};
export type TemplateOption = { name: string; language: string; body: string; params: number };

// Mirrors OUTBOUND_MEDIA in src/lib/whatsapp/graph.ts (the server re-checks).
export const ACCEPT = [
  "image/*", "video/mp4", "video/3gpp", "application/pdf", "text/plain", "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
];

const IMAGE_LIMIT = 4.5 * 1024 * 1024;   // WhatsApp takes JPEG/PNG up to 5 MB

/** Phone photos are often larger than WhatsApp allows, or WebP/HEIC: re-draw those as a JPEG (longest side 2048 px). Anything else is sent as it is. */
export async function prepareFile(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  if ((file.type === "image/jpeg" || file.type === "image/png") && file.size <= IMAGE_LIMIT) return file;
  try {
    const bitmap = await createImageBitmap(file);
    for (const side of [2048, 1600, 1200]) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;
      ctx.fillStyle = "#fff";   // transparency has no meaning in a JPEG
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
      if (blob && blob.size <= IMAGE_LIMIT) return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
    }
  } catch { /* undecodable here (e.g. HEIC outside Safari): the server explains what is supported */ }
  return file;
}

/**
 * The file of a message, shown IN the conversation: image, sticker, audio / voice note (player + transcript), video, or a download link for
 * documents. The URL is a server route that checks access (RLS) and redirects to a 60 s signed URL; nothing links to Kapso or Meta.
 */
export function MessageMedia({ messageId, media }: { messageId: string; media: MessageMediaInfo }) {
  const { t } = useI18n();
  if (!media.hasFile) return null;
  const href = `/api/whatsapp/media/${messageId}`;
  const kind = media.kind ?? (media.mimeType?.startsWith("image/") ? "image" : media.mimeType?.startsWith("audio/") ? "audio" : media.mimeType?.startsWith("video/") ? "video" : "document");
  if (kind === "sticker" || (kind === "image" && media.mimeType === "image/webp" && !media.filename?.match(/\.(jpe?g|png)$/i))) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className="mb-1 block" aria-label={t.inbox.sticker}>
        {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived URL; not optimizable */}
        <img src={href} alt={t.inbox.sticker} loading="lazy" className="max-h-40 w-auto object-contain" />
      </a>
    );
  }
  if (kind === "audio") {
    return (
      <div className="mb-1 flex flex-col gap-1">
        <audio controls preload="none" src={href} className="h-10 w-64 max-w-full" aria-label={media.voice ? t.inbox.voiceNote : t.inbox.audio} />
        {media.transcript && (
          <p className="max-w-64 rounded-md bg-background/70 px-2 py-1 text-xs text-muted-foreground" dir="auto">
            <span className="font-medium">{t.inbox.transcript}: </span>{media.transcript}
          </p>
        )}
      </div>
    );
  }
  if (kind === "video") {
    return <video controls preload="metadata" src={href} className="mb-1 max-h-64 max-w-full rounded-md border" aria-label={t.inbox.video} />;
  }
  if (media.mimeType?.startsWith("image/")) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className="mb-1 block">
        {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived URL; not optimizable */}
        <img src={href} alt={media.filename ?? t.inbox.image} loading="lazy" className="max-h-64 rounded-md border object-contain" />
      </a>
    );
  }
  return (
    <a href={href} className="mb-1 flex items-center gap-2 rounded-md border bg-background/70 px-2 py-1.5 text-xs hover:bg-muted">
      <FileText className="size-4 shrink-0" />
      <span className="truncate" dir="auto">{media.filename ?? t.inbox.file}</span>
      <span className="ms-auto shrink-0 text-primary">{t.inbox.download}</span>
    </a>
  );
}

const fileSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

const MAX_FILES = 10;
const VIDEO_LIMIT = 16 * 1024 * 1024;   // WhatsApp takes videos up to 16 MB (MP4 / 3GP)
type Staged = { id: string; file: File; url: string | null };

/**
 * Pick one or SEVERAL files → a confirmation window shows them (picture previews, or name and size) with the customer and the company number
 * they will go from → only after "Send" they are uploaded straight to private Storage and sent one after the other, the text of the window as the
 * caption of the first one. Cancelling uploads nothing. If one fails, the ones before it are already sent and the rest stay in the window.
 */
export function AttachButton({
  conversationId, caption, disabled, onSent, recipient, fromNumber,
}: { conversationId: string; caption: string; disabled: boolean; onSent: () => void; recipient: string; fromNumber: string }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [preparing, setPreparing] = useState(false);
  const [staged, setStaged] = useState<Staged[]>([]);
  const [text, setText] = useState("");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [pending, start] = useTransition();
  const live = useRef<Staged[]>([]);
  useEffect(() => { live.current = staged; }, [staged]);

  // the preview URL of a picture is released when its file leaves the window (and when the component goes away)
  const release = (items: Staged[]) => { for (const i of items) if (i.url) URL.revokeObjectURL(i.url); };
  useEffect(() => () => release(live.current), []);
  const clear = () => { release(live.current); setStaged([]); };
  const drop = (id: string) => setStaged((cur) => { release(cur.filter((i) => i.id === id)); return cur.filter((i) => i.id !== id); });

  const pick = async (picked: File[]) => {
    const room = MAX_FILES - live.current.length;
    const take = picked.slice(0, Math.max(0, room));
    if (picked.length > take.length) toast.error(fmt(t.inbox.tooManyFiles, { max: MAX_FILES }));
    if (take.length === 0) return;
    setPreparing(true);
    try {
      const items: Staged[] = [];
      for (const f of take) {
        // WhatsApp takes MP4 / 3GP videos up to 16 MB: say so now, not after an upload (the server checks again)
        if (f.type.startsWith("video/") && f.type !== "video/mp4" && f.type !== "video/3gpp") { toast.error(`${f.name}: ${t.inbox.videoFormat}`); continue; }
        if (f.type.startsWith("video/") && f.size > VIDEO_LIMIT) { toast.error(`${f.name}: ${t.inbox.videoTooLarge}`); continue; }
        const file = await prepareFile(f);
        items.push({ id: crypto.randomUUID(), file, url: file.type.startsWith("image/") || file.type.startsWith("video/") ? URL.createObjectURL(file) : null });
      }
      if (items.length === 0) return;
      if (live.current.length === 0) setText(caption);
      setStaged((cur) => [...cur, ...items]);
    } finally {
      setPreparing(false);
    }
  };

  const send = () => {
    const batch = [...staged];
    if (batch.length === 0) return;
    start(async () => {
      let done = 0;
      setProgress({ done, total: batch.length });
      for (const item of batch) {
        const { file } = item;
        const prep = await prepareMediaUpload({ conversationId, filename: file.name, mimeType: file.type, size: file.size });
        if (!prep.ok) { toast.error(prep.error); break; }
        const { error } = await (await createBrowserSupabase()).storage.from("whatsapp-media").uploadToSignedUrl(prep.data.path, prep.data.token, file, { contentType: file.type });
        if (error) {
          console.error("[upload]", error);
          toast.error(`${t.inbox.uploadFailed} (${error.message})`);
          break;
        }
        const res = await sendMedia({
          conversationId, path: prep.data.path, mimeType: file.type, filename: file.name,
          caption: done === 0 ? text.trim() || null : null, clientRequestId: crypto.randomUUID(),
        });
        if (!res.ok) { toast.error(res.error); break; }   // nothing was sent for this file: it stays in the window
        drop(item.id);
        done++;
        setProgress({ done, total: batch.length });
        if (res.data.status === "failed") { toast.error(t.inbox.sendFailed); break; }
      }
      setProgress(null);
      if (done > 0) onSent();
      if (done > 0 && done < batch.length) toast.message(fmt(t.inbox.partialSent, { done, total: batch.length }));
      if (done === batch.length) setText("");
    });
  };

  const many = staged.length > 1;
  return (
    <>
      <input ref={input} type="file" multiple accept={ACCEPT.join(",")} className="sr-only" aria-label={t.inbox.attach} data-testid="attach-input"
        onChange={(e) => { const fs = Array.from(e.target.files ?? []); e.target.value = ""; if (fs.length) void pick(fs); }} />
      <Button type="button" variant="ghost" size="icon" disabled={disabled || preparing || pending} aria-label={t.inbox.attach}
        onClick={() => input.current?.click()}>
        {preparing ? <Loader2 className="animate-spin" /> : <Paperclip />}
      </Button>
      <Dialog open={staged.length > 0} onOpenChange={(open) => { if (!open && !pending) clear(); }}>
        <DialogContent data-testid="attach-confirm" showCloseButton={!pending}>
          <DialogHeader>
            <DialogTitle>{many ? fmt(t.inbox.confirmTitleMany, { count: staged.length }) : t.inbox.confirmSendTitle}</DialogTitle>
            <DialogDescription>{fmt(t.inbox.confirmSendTo, { name: recipient, number: fromNumber })}</DialogDescription>
          </DialogHeader>
          <ul className={many ? "grid max-h-72 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3" : "flex flex-col gap-2"}>
            {staged.map((s) => (
              <li key={s.id} className="relative" data-testid="attach-preview">
                {s.url && s.file.type.startsWith("video/") ? (
                  <video src={s.url} controls preload="metadata" muted playsInline aria-label={s.file.name}
                    className={many ? "aspect-square w-full rounded-lg border bg-black object-contain" : "max-h-72 w-full rounded-lg border bg-black object-contain"} />
                ) : s.url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local preview of the picked file (blob URL)
                  <img src={s.url} alt={s.file.name} className={many ? "aspect-square w-full rounded-lg border bg-muted object-cover" : "max-h-72 w-full rounded-lg border bg-muted object-contain"} />
                ) : (
                  <div className="flex items-center gap-2 rounded-lg border bg-muted/50 px-3 py-3">
                    <FileText className="size-7 shrink-0 text-primary" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium" dir="auto">{s.file.name}</p>
                      <p className="text-xs text-muted-foreground">{fileSize(s.file.size)}</p>
                    </div>
                  </div>
                )}
                {!pending && (
                  <button type="button" onClick={() => drop(s.id)} aria-label={t.inbox.removeFile} title={t.inbox.removeFile}
                    className="absolute end-1 top-1 inline-flex size-6 items-center justify-center rounded-full bg-background/90 text-foreground shadow ring-1 ring-foreground/20 hover:bg-background">
                    <X className="size-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {staged.length < MAX_FILES && !pending && (
            <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => input.current?.click()} data-testid="attach-add-more">
              <Plus />{t.inbox.attach}
            </Button>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="attach-caption">{many ? t.inbox.confirmCaptionFirst : t.inbox.confirmCaption}</Label>
            <Textarea id="attach-caption" value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={1024} dir="auto" disabled={pending} />
          </div>
          <DialogFooter>
            {progress && <p className="me-auto self-center text-sm text-muted-foreground" role="status">{fmt(t.inbox.sendingProgress, progress)}</p>}
            <Button type="button" variant="outline" disabled={pending} onClick={clear} data-testid="attach-cancel">{t.common.cancel}</Button>
            <Button type="button" disabled={pending || staged.length === 0} onClick={send} data-testid="attach-confirm-send">
              {pending ? <Loader2 className="animate-spin" /> : <Send className="rtl:-scale-x-100" />}{many ? fmt(t.inbox.confirmSendMany, { count: staged.length }) : t.inbox.confirmSend}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Outside the 24-hour window: approved templates only, with their parameters filled in. */
export function TemplateComposer({ conversationId, templates }: { conversationId: string; templates: TemplateOption[] }) {
  const { t } = useI18n();
  const [key, setKey] = useState(templates[0] ? `${templates[0].name}|${templates[0].language}` : "");
  const [params, setParams] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const tpl = templates.find((x) => `${x.name}|${x.language}` === key);
  const preview = useMemo(
    () => (tpl ? tpl.body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => params[Number(n) - 1] || `{{${n}}}`) : ""),
    [tpl, params],
  );
  if (templates.length === 0) return <p className="text-sm text-muted-foreground">{t.inbox.noTemplates}</p>;
  const ready = tpl && Array.from({ length: tpl.params }, (_, i) => params[i]?.trim()).every(Boolean);
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="tpl">{t.inbox.template}</Label>
      <Select value={key} onValueChange={(v) => { setKey(v); setParams([]); }}>
        <SelectTrigger id="tpl" className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>
          {templates.map((x) => <SelectItem key={`${x.name}|${x.language}`} value={`${x.name}|${x.language}`}>{x.name} ({x.language})</SelectItem>)}
        </SelectContent>
      </Select>
      {tpl && Array.from({ length: tpl.params }, (_, i) => (
        <Input key={i} value={params[i] ?? ""} maxLength={1024} dir="auto" placeholder={`{{${i + 1}}}`} aria-label={`{{${i + 1}}}`}
          onChange={(e) => setParams((p) => { const n = [...p]; n[i] = e.target.value; return n; })} />
      ))}
      {tpl && <p className="whitespace-pre-wrap rounded-md bg-muted p-2 text-sm" dir="auto">{preview}</p>}
      <Button disabled={!ready || pending} onClick={() => start(async () => {
        const res = await sendTemplate({ conversationId, name: tpl!.name, language: tpl!.language, params: params.slice(0, tpl!.params), clientRequestId: crypto.randomUUID() });
        if (!res.ok) toast.error(res.error);
        else if (res.data.status === "failed") toast.error(t.inbox.sendFailed);
        else setParams([]);
      })}>
        {pending ? <Loader2 className="animate-spin" /> : <Send className="rtl:-scale-x-100" />}{t.inbox.sendTemplate}
      </Button>
    </div>
  );
}
