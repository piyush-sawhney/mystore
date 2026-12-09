import { Check, CheckCircle2, Copy, MessageSquare, PencilLine } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { languageLabels, type NotifyLanguage } from "../lib/copy";
import { smsLink, waLink } from "../lib/customerLinks";
import { useCopy } from "../lib/useCopy";
import { AdaptiveSheet } from "./ui/AdaptiveSheet";
import { Button } from "./ui/Button";

export interface NotifyMessage {
  en: string;
  hinglish: string;
  hi: string;
}

export interface PostActionNotifySheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  message: NotifyMessage | null;
  phone?: string | null;
}

/**
 * Non-blocking sheet shown after Confirm Order, Verify Payment, Finalize
 * Invoice, etc. Stateless WhatsApp/SMS/copy actions, editable preview, and a
 * locked branding footer line.
 */
export function PostActionNotifySheet({
  open,
  onOpenChange,
  title,
  message,
  phone,
}: PostActionNotifySheetProps) {
  const [language, setLanguage] = useState<NotifyLanguage>("en");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const { copied, copy } = useCopy();

  const base = useMemo(() => (message ? message[language] : ""), [message, language]);

  useEffect(() => {
    if (!editing) setDraft(base);
  }, [base, editing]);

  useEffect(() => {
    if (open) {
      setEditing(false);
      setLanguage("en");
    }
  }, [open]);

  if (!message) return null;
  const text = editing ? draft : base;

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title=""
      footer={
        <div className="flex gap-2">
          <a
            href={waLink(phone, text)}
            target="_blank"
            rel="noreferrer"
            className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-whatsapp-600 font-medium text-white"
          >
            <MessageSquare className="h-4 w-4" /> WhatsApp
          </a>
          {phone ? (
            <a
              href={smsLink(phone, text)}
              className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl border border-border-strong bg-surface font-medium text-ink-primary"
            >
              SMS
            </a>
          ) : (
            <Button
              variant="secondary"
              size="lg"
              className="flex-1"
              leading={copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              onClick={() => void copy(text)}
            >
              {copied ? "Copied!" : "Copy Text"}
            </Button>
          )}
        </div>
      }
    >
      <div className="pb-2">
        <div className="mb-3 flex items-start gap-2">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-positive-700" />
          <p className="text-base font-semibold leading-snug">{title}</p>
        </div>

        <div className="mb-3 flex gap-1">
          {(Object.keys(languageLabels) as NotifyLanguage[]).map((code) => (
            <button
              key={code}
              onClick={() => setLanguage(code)}
              className={
                language === code
                  ? "min-h-9 rounded-full bg-brand-50 px-3 text-[13px] font-medium text-brand-700 ring-1 ring-brand-200"
                  : "min-h-9 rounded-full px-3 text-[13px] text-ink-secondary hover:bg-surface-subtle"
              }
            >
              {languageLabels[code]}
            </button>
          ))}
        </div>

        <div className="rounded-xl border border-border-subtle bg-surface-subtle/60 p-3">
          <div className="flex items-start justify-between gap-2">
            {editing ? (
              <textarea
                autoFocus
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                className="min-h-20 w-full resize-none rounded-lg border border-border-strong bg-surface p-2 text-[15px] outline-none focus:border-brand-600"
              />
            ) : (
              <p className="line-clamp-3 text-[15px] leading-relaxed text-ink-primary">{text}</p>
            )}
            <button
              aria-label="Edit message"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-secondary hover:bg-surface-hover"
              onClick={() => setEditing((value) => !value)}
            >
              <PencilLine className="h-4 w-4" />
            </button>
          </div>
          <p className="mt-2 border-t border-border-subtle pt-2 text-xs text-ink-muted">
            — Sent via app.in
          </p>
        </div>
      </div>
    </AdaptiveSheet>
  );
}
