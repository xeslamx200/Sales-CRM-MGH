"use client";
import { useMemo, useRef, useState, useTransition } from "react";
import { Loader2, MessageSquareText, Search, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/components/i18n-provider";
import { fmt } from "@/i18n";
import { sendQuickReply } from "@/actions/quick-replies";
import { renderQuickReplyText, type TextPosition } from "@/lib/quick-replies.ts";
import { QuickReplyPreview } from "@/components/quick-replies/preview";

export type PickerReply = { id: string; title: string; body: string; files: { mimeType: string; filename: string; size: number }[]; textPosition: TextPosition };

/**
 * The salesperson's way to use a ready message: pick it from the list, see exactly how it will look to the customer, and send it.
 * Nothing is sent by picking; "Send now" is the confirmation. A text-only message can instead be copied into the reply box and edited.
 */
export function QuickReplyPicker({
  conversationId, replies, customerName, fromNumber, disabled, onInsertText,
}: { conversationId: string; replies: readonly PickerReply[]; customerName: string; fromNumber: string; disabled: boolean; onInsertText: (text: string) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // one id per picked message: a double click or a retry of the same send reaches the server with the same id and is never sent twice
  const requestId = useRef<{ for: string; id: string } | null>(null);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? replies.filter((r) => r.title.toLowerCase().includes(q) || r.body.toLowerCase().includes(q)) : replies;
  }, [replies, query]);
  const selected = replies.find((r) => r.id === selectedId) ?? null;

  const send = () => {
    if (!selected) return;
    if (requestId.current?.for !== selected.id) requestId.current = { for: selected.id, id: crypto.randomUUID() };
    const id = requestId.current.id;
    start(async () => {
      const res = await sendQuickReply({ conversationId, quickReplyId: selected.id, clientRequestId: id });
      if (!res.ok) { toast.error(res.error); return; }
      if (res.data.failed) {
        toast.error(res.data.sent > 0 ? fmt(t.quickReplies.partial, { sent: res.data.sent, total: res.data.total }) : t.quickReplies.failed);
        return;
      }
      requestId.current = null;
      toast.success(t.quickReplies.sent);
      setOpen(false);
      setSelectedId(null);
    });
  };

  return (
    <>
      <Button type="button" variant="ghost" size="icon" disabled={disabled} aria-label={t.quickReplies.picker} title={t.quickReplies.picker}
        onClick={() => setOpen(true)} data-testid="quick-reply-open">
        <MessageSquareText />
      </Button>
      <Dialog open={open} onOpenChange={(o) => { if (!pending) setOpen(o); }}>
        <DialogContent className="sm:max-w-3xl" showCloseButton={!pending} data-testid="quick-reply-picker">
          <DialogHeader>
            <DialogTitle>{t.quickReplies.pickerTitle}</DialogTitle>
            <DialogDescription>{fmt(t.quickReplies.pickerHint, { name: customerName, number: fromNumber })}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_300px]">
            <div className="flex min-w-0 flex-col gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.quickReplies.search} className="ps-8" dir="auto" aria-label={t.quickReplies.search} />
              </div>
              <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto md:max-h-96" role="listbox" aria-label={t.quickReplies.pickerTitle}>
                {shown.length === 0 && <li className="px-2 py-6 text-center text-sm text-muted-foreground">{t.quickReplies.noMatch}</li>}
                {shown.map((r) => (
                  <li key={r.id}>
                    <button type="button" role="option" aria-selected={r.id === selectedId} disabled={pending} onClick={() => setSelectedId(r.id)}
                      className={`w-full rounded-lg border px-3 py-2 text-start transition-colors hover:bg-accent ${r.id === selectedId ? "border-primary bg-accent" : "bg-card"}`}>
                      <span className="block truncate text-sm font-medium" dir="auto">{r.title}</span>
                      <span className="block truncate text-xs text-muted-foreground" dir="auto">
                        {r.body ? r.body : fmt(t.quickReplies.filesCount, { count: r.files.length })}
                        {r.body && r.files.length > 0 && ` · ${fmt(t.quickReplies.filesCount, { count: r.files.length })}`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex flex-col gap-3">
              {selected ? (
                <>
                  <QuickReplyPreview
                    text={selected.body}
                    textPosition={selected.textPosition}
                    customerName={customerName}
                    contactLabel={customerName}
                    files={selected.files.map((f, i) => ({ url: `/api/quick-replies/${selected.id}/${i}`, mimeType: f.mimeType, filename: f.filename, size: f.size }))}
                  />
                  <div className="flex flex-col gap-2">
                    <Button type="button" onClick={send} disabled={pending} data-testid="quick-reply-send">
                      {pending ? <Loader2 className="animate-spin" /> : <Send className="rtl:-scale-x-100" />}{pending ? t.quickReplies.sending : t.quickReplies.send}
                    </Button>
                    {selected.files.length === 0 && selected.body && (
                      <Button type="button" variant="outline" disabled={pending} onClick={() => { onInsertText(renderQuickReplyText(selected.body, customerName)); setOpen(false); }}>
                        {t.quickReplies.insertText}
                      </Button>
                    )}
                  </div>
                </>
              ) : (
                <p className="rounded-lg border border-dashed px-3 py-10 text-center text-sm text-muted-foreground">{t.quickReplies.choose}</p>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
