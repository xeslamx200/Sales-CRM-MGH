"use client";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/app/dialogs";
import { useI18n } from "@/components/i18n-provider";
import { deleteQuickReply } from "@/actions/quick-replies";

export function DeleteQuickReply({ id, title }: { id: string; title: string }) {
  const { t } = useI18n();
  return (
    <ConfirmDialog
      trigger={<Button variant="ghost" size="icon-sm" aria-label={`${t.quickReplies.delete}: ${title}`}><Trash2 /></Button>}
      title={t.quickReplies.deleteTitle}
      description={`«${title}» — ${t.quickReplies.deleteBody}`}
      confirmLabel={t.quickReplies.delete}
      destructive
      successMessage={t.quickReplies.deleted}
      onConfirm={() => deleteQuickReply({ id })}
    />
  );
}
