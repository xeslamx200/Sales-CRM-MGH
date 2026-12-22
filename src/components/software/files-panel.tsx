"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, FileText, Link2, Loader2, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/app/status-badge";
import { ConfirmDialog } from "@/components/app/dialogs";
import { useI18n } from "@/components/i18n-provider";
import { createBrowserSupabase } from "@/client/supabase";
import { addSoftwareFile, deleteSoftwareFile, prepareSoftwareUpload } from "@/actions/software";
import { userMessage } from "@/lib/errors.ts";
import { SOFTWARE_MAX_UPLOAD, SOFTWARE_STAGES, SOFTWARE_UPLOAD_TYPES, kindForStage, type SoftwareFileKind, type SoftwareStage } from "@/lib/software.ts";

export type FileRow = { id: string; kind: SoftwareFileKind; stage: SoftwareStage | null; title: string; isLink: boolean; url: string | null; mimeType: string | null; size: number | null };

const sizeLabel = (n: number | null) => (n == null ? "" : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Proposal, documentation, spec and other files of the project: uploaded to private storage, or a link. */
export function FilesPanel({ projectId, files, stageItems, readOnly = false }: { projectId: string; files: FileRow[]; stageItems: Record<string, string>; readOnly?: boolean }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const picker = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<SoftwareStage>("proposal");
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, start] = useTransition();

  const finish = (ok: boolean, error?: string) => {
    if (!ok) { toast.error(error ?? t.common.errorTitle); return; }
    setTitle(""); setUrl("");
    router.refresh();
  };

  const upload = async (file: File) => {
    if (!SOFTWARE_UPLOAD_TYPES[file.type]) { toast.error(userMessage(new Error("media.unsupported_type"), locale)); return; }
    if (file.size > SOFTWARE_MAX_UPLOAD) { toast.error(userMessage(new Error("media.too_large"), locale)); return; }
    setBusy(true);
    try {
      const prep = await prepareSoftwareUpload({ projectId, filename: file.name, mimeType: file.type, size: file.size });
      if (!prep.ok) { toast.error(prep.error); return; }
      const storage = (await createBrowserSupabase()).storage.from("whatsapp-media");
      const { error } = await storage.uploadToSignedUrl(prep.data.path, prep.data.token, file, { contentType: file.type });
      if (error) { toast.error(`${t.inbox.uploadFailed} (${error.message})`); return; }
      const res = await addSoftwareFile({ projectId, deliverableId: stageItems[stage] ?? null, kind: kindForStage(stage), title: title.trim() || file.name, path: prep.data.path, url: null, mimeType: file.type });
      finish(res.ok, res.ok ? undefined : res.error);
    } finally { setBusy(false); }
  };
  const addLink = () => start(async () => {
    const res = await addSoftwareFile({ projectId, deliverableId: stageItems[stage] ?? null, kind: kindForStage(stage), title: title.trim() || url, path: null, url, mimeType: null });
    finish(res.ok, res.ok ? undefined : res.error);
  });

  return (
    <div className="flex flex-col gap-3" data-testid="software-files">
      {!readOnly && <p className="text-xs text-muted-foreground">{t.software.filesHint}</p>}
      {files.length === 0 ? <p className="text-sm text-muted-foreground">{t.software.noFiles}</p> : (
        <ul className="divide-y rounded-lg border">
          {files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              {f.isLink ? <Link2 className="size-4 text-primary" /> : <FileText className="size-4 text-primary" />}
              <StatusBadge tone="info">{f.stage ? t.software.stages[f.stage] : t.software.kinds[f.kind]}</StatusBadge>
              <span className="min-w-0 flex-1 truncate" dir="auto" title={f.title}>{f.title}</span>
              {!f.isLink && <bdi dir="ltr" className="text-xs text-muted-foreground tabular-nums">{sizeLabel(f.size)}</bdi>}
              <Button asChild size="sm" variant="outline">
                <a href={`/api/software/files/${f.id}`} target="_blank" rel="noopener noreferrer"><ExternalLink />{t.software.open}</a>
              </Button>
              {!readOnly && <ConfirmDialog
                trigger={<Button size="icon-sm" variant="ghost" aria-label={t.software.removeFile} title={t.software.removeFile}><Trash2 /></Button>}
                title={t.software.removeFileTitle}
                description={`«${f.title}» — ${t.software.removeFileBody}`}
                confirmLabel={t.software.removeFile}
                destructive
                onConfirm={() => deleteSoftwareFile({ id: f.id, projectId })}
                successMessage={t.common.saved}
              />}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && <div className="grid gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-[220px_1fr]">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sw-kind">{t.software.fileKind}</Label>
          <Select value={stage} onValueChange={(v) => setStage(v as SoftwareStage)}>
            <SelectTrigger id="sw-kind" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{SOFTWARE_STAGES.map((k) => <SelectItem key={k} value={k}>{t.software.stages[k]}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sw-title">{t.software.fileTitle}</Label>
          <Input id="sw-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} dir="auto" />
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="sw-url">{t.software.linkUrl}</Label>
          <div className="flex flex-wrap gap-2">
            <Input id="sw-url" value={url} onChange={(e) => setUrl(e.target.value)} maxLength={1000} dir="ltr" placeholder="https://" className="min-w-48 flex-1" />
            <Button variant="outline" disabled={pending || busy || !/^https?:\/\/\S+$/i.test(url.trim())} onClick={addLink}><Link2 />{t.software.addLink}</Button>
            <input ref={picker} type="file" accept={Object.keys(SOFTWARE_UPLOAD_TYPES).join(",")} className="sr-only" aria-label={t.software.addFile} data-testid="software-file-input"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
            <Button disabled={busy || pending} onClick={() => picker.current?.click()}>{busy ? <Loader2 className="animate-spin" /> : <Upload />}{t.software.addFile}</Button>
          </div>
        </div>
      </div>}
    </div>
  );
}
