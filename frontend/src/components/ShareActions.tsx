import { Check, Copy, MessageCircle, Share2 } from "lucide-react";

import { waShareLink } from "../lib/customerLinks";
import { useCopy } from "../lib/useCopy";
import { useShare } from "../lib/useShare";

/**
 * The one sharing row used app-wide: native share sheet where the phone
 * offers it, WhatsApp (templated message, contact picker), and copy of the
 * full message. `text` is the complete message (URL included); `url` is
 * what native share / copy appends when `text` doesn't already carry it —
 * pass the same text as the WhatsApp body via `whatsappText` when needed.
 */
export function ShareActions({
  title,
  text,
  url,
  whatsappText,
  variant = "stack",
}: {
  title?: string;
  text: string;
  url: string;
  whatsappText?: string;
  variant?: "stack" | "row";
}) {
  const { share } = useShare();
  const { copied, copy } = useCopy();
  const canNative =
    typeof navigator !== "undefined" && "share" in navigator;
  const fullText = text.includes(url) ? text : `${text}\n${url}`;
  const waHref = waShareLink(whatsappText ?? fullText);

  const whatsappBtn = (
    <a
      href={waHref}
      target="_blank"
      rel="noreferrer"
      className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-whatsapp-600 text-[15px] font-medium text-white"
    >
      <MessageCircle className="h-5 w-5" /> Send on WhatsApp
    </a>
  );
  const nativeBtn = canNative ? (
    <button
      type="button"
      onClick={() => void share({ title, text, url })}
      className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-border-strong bg-surface text-[15px] font-medium text-ink-primary"
    >
      <Share2 className="h-5 w-5" /> Share…
    </button>
  ) : null;
  const copyBtn = (
    <button
      type="button"
      onClick={() => void copy(fullText)}
      className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-border-strong bg-surface text-[15px] font-medium text-ink-primary"
    >
      {copied ? <Check className="h-5 w-5 text-positive-700" /> : <Copy className="h-5 w-5" />}
      {copied ? "Copied!" : "Copy message"}
    </button>
  );

  if (variant === "row") {
    return (
      <div className="flex gap-2">
        {nativeBtn}
        {whatsappBtn}
        {copyBtn}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {whatsappBtn}
      <div className={`grid gap-2 ${canNative ? "grid-cols-2" : "grid-cols-1"}`}>
        {nativeBtn}
        {copyBtn}
      </div>
    </div>
  );
}
