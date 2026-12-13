"use client";
import { CheckCheck, FileText, Play } from "lucide-react";
import { fileKind, planQuickReply, renderQuickReplyText, type TextPosition } from "@/lib/quick-replies.ts";

export type PreviewFile = { url: string | null; mimeType: string; filename: string; size: number };

const fileSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/**
 * What the customer will see on WhatsApp: the same plan the server follows when it sends (the text where the message says:
 * under the first file, before the files or after them), drawn as a phone chat. Used by the editor and by the picker, so what is previewed is what is sent.
 */
export function QuickReplyPreview({ text, files, textPosition, customerName, contactLabel }: {
  text: string; files: readonly PreviewFile[]; textPosition: TextPosition; customerName: string | null; contactLabel: string;
}) {
  const plan = planQuickReply(renderQuickReplyText(text, customerName), files, textPosition);
  return (
    <div className="mx-auto w-full max-w-[300px] overflow-hidden rounded-[1.75rem] border-4 border-foreground/80 bg-[#efeae2] shadow-md" dir="ltr" data-testid="quick-reply-preview">
      <div className="flex items-center gap-2 bg-[#075e54] px-3 py-2 text-white">
        <span className="inline-flex size-7 items-center justify-center rounded-full bg-white/25 text-xs font-semibold">{(contactLabel.trim()[0] ?? "?").toUpperCase()}</span>
        <span className="truncate text-sm font-medium" dir="auto">{contactLabel}</span>
      </div>
      <div className="flex min-h-56 flex-col justify-end gap-1.5 p-2.5">
        {plan.length === 0 ? (
          <p className="self-center py-10 text-center text-xs text-black/50" dir="auto">…</p>
        ) : plan.map((step, i) => (
          <div key={i} className="max-w-[88%] self-end rounded-lg rounded-tr-none bg-[#d9fdd3] p-1 text-[13px] leading-snug text-black shadow-sm" data-testid="quick-reply-bubble">
            {step.kind === "file" && <FileBlock file={files[step.index]!} />}
            {(step.kind === "text" || step.caption) && (
              <p className="whitespace-pre-wrap break-words px-1.5 pb-0.5 pt-1" dir="auto">{step.kind === "text" ? step.body : step.caption}</p>
            )}
            <span className="mt-0.5 flex items-center justify-end gap-0.5 px-1.5 text-[10px] text-black/45">
              12:30 <CheckCheck className="size-3.5 text-sky-500" />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function FileBlock({ file }: { file: PreviewFile }) {
  const kind = fileKind(file.mimeType);
  if (kind === "image" && file.url) {
    // eslint-disable-next-line @next/next/no-img-element -- a local blob URL or a short-lived signed redirect: not optimizable
    return <img src={file.url} alt={file.filename} className="max-h-56 w-full rounded-md object-cover" />;
  }
  if (kind === "video" && file.url) {
    return (
      <div className="relative">
        <video src={file.url} muted preload="metadata" playsInline className="max-h-56 w-full rounded-md bg-black object-cover" aria-label={file.filename} />
        <span className="absolute inset-0 flex items-center justify-center"><Play className="size-9 rounded-full bg-black/45 p-2 text-white" /></span>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 rounded-md bg-black/5 px-2 py-2">
      <FileText className="size-6 shrink-0 text-[#075e54]" />
      <div className="min-w-0">
        <p className="truncate text-xs font-medium" dir="auto">{file.filename}</p>
        <p className="text-[10px] text-black/50">{fileSize(file.size)}</p>
      </div>
    </div>
  );
}
