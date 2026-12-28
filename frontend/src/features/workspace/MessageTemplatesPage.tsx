import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { api, errorMessage } from "../../api/client";
import { AccordionSection } from "../../components/ui/AccordionSection";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/PageHeader";
import { TextArea } from "../../components/ui/Field";
import { APP_NAME } from "../../lib/brand";
import { MESSAGE_TEMPLATES, TEMPLATE_KEYS, buildCustomerMessage } from "../../lib/templates";
import { useWorkspace } from "./hooks";

interface MessageTemplatesPayload {
  merchant: Record<string, unknown>;
  message_template_overrides?: Record<string, string>;
  permissions: string[];
}

/**
 * Message template editor, reached from Quick settings. Saving only patches
 * `message_templates`, so it never touches the rest of the shop settings.
 */
export function MessageTemplatesPage() {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const [templates, setTemplates] = useState<Record<string, string>>({});
  const [initialTemplates, setInitialTemplates] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const settings = useQuery({
    queryKey: ["settings", merchantId],
    queryFn: async () => {
      const { data, error: apiError } = await api.GET("/api/v1/m/{merchant_id}/settings", {
        params: { path: { merchant_id: merchantId } },
      });
      if (apiError) throw apiError;
      return data as unknown as MessageTemplatesPayload;
    },
  });

  useEffect(() => {
    if (!settings.data) return;
    const loaded = { ...(settings.data.message_template_overrides ?? {}) };
    setTemplates(loaded);
    setInitialTemplates(JSON.stringify(loaded));
  }, [settings.data]);

  const merchant = settings.data?.merchant ?? {};
  const canEditTemplates = (settings.data?.permissions ?? []).includes("storefront.write");
  const customTemplates = Object.values(templates).filter(Boolean).length;
  const dirty =
    initialTemplates !== null && JSON.stringify(templates) !== initialTemplates;

  const save = async () => {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const { error: apiError } = await api.PATCH("/api/v1/m/{merchant_id}/settings", {
        params: { path: { merchant_id: merchantId } },
        body: { message_templates: templates },
      });
      if (apiError) throw apiError;
      setInitialTemplates(JSON.stringify(templates));
      setMessage("Message templates saved.");
      await queryClient.invalidateQueries({ queryKey: ["settings", merchantId] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <PageHeader title="Message templates" back backTo="/app/orders" />
      {message ? (
        <p className="spatial-banner rounded-xl bg-positive-50 border-positive-200 px-3 py-2 text-[13px] text-positive-700">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
          {error}
        </p>
      ) : null}

      <section className="spatial-card rounded-2xl p-4 shadow-e3">
        <p className="text-[13px] text-ink-secondary">
          Leave a box empty to use the built-in localized preset. You edit only the
          message body — the shop name header, event label, link line and {APP_NAME}{" "}
          credit are added automatically and stay locked. A custom body is shared
          across English, Hinglish and Hindi.
        </p>
        {customTemplates ? (
          <p className="mt-1 text-[12px] text-ink-muted">
            {customTemplates} custom {customTemplates === 1 ? "template" : "templates"}
          </p>
        ) : null}
        {!canEditTemplates ? (
          <p className="spatial-banner mt-3 rounded-xl bg-attention-50 border-attention-200 px-3 py-2 text-[13px] text-attention-700">
            Template editing requires the shop's storefront edit permission.
          </p>
        ) : null}
        <div className="mt-3 space-y-2">
          {TEMPLATE_KEYS.map((key) => {
            const template = MESSAGE_TEMPLATES[key];
            const override = templates[key] ?? "";
            const origin = window.location.origin;
            const sampleVars: Record<string, string> = {
              customer_name: "Priya Sharma",
              shop_name: String(merchant.display_name ?? "Sharma Kirana"),
              shop_tagline: "Fresh eggless cakes & bakes",
              order_no: "101",
              total: "₹450",
              amount: "₹450",
              due_amount: "₹1,200",
              remaining_due: "₹750",
              store_url: `${origin}/${String(merchant.slug ?? "shop")}`,
              picks_url: `${origin}/${String(merchant.slug ?? "shop")}?tag=special`,
              parchi_url: `${origin}/o/abc123`,
              bill_url: `${origin}/o/abc123`,
              invite_url: `${origin}/join/abc`,
              app_name: APP_NAME,
              item_name: "Haircut",
              slot_time: "Tomorrow, 11:00 AM",
              tag_label: "Today's picks",
              items_summary: "• Haircut — *₹450*\n• Beard trim — *₹250*",
              period_label: "Monthly",
              invoice_no: "INV-101",
              reason: "out of stock",
              balance_note: "Balance due: ₹450",
              refund_note: "Your refund will be credited shortly.",
              upi_or_store_note: "Pay via UPI using the link in your parchi.",
              utr_note: " (UTR 123456789012)",
              role_label: "Manager",
            };
            const insertVariable = (variable: string) => {
              const token = `{${variable}}`;
              const el = document.getElementById(
                `message-template-${key}`,
              ) as HTMLTextAreaElement | null;
              const current = templates[key] ?? "";
              const start = el?.selectionStart ?? current.length;
              const end = el?.selectionEnd ?? current.length;
              const next = current.slice(0, start) + token + current.slice(end);
              setTemplates((previous) => ({ ...previous, [key]: next }));
              requestAnimationFrame(() => {
                const target = document.getElementById(
                  `message-template-${key}`,
                ) as HTMLTextAreaElement | null;
                target?.focus();
                const pos = start + token.length;
                target?.setSelectionRange(pos, pos);
              });
            };
            const previewText = buildCustomerMessage(
              key,
              "en",
              sampleVars,
              override.trim() ? { [key]: override } : undefined,
            );
            return (
              <AccordionSection
                key={key}
                title={template.label}
                hint={override ? "custom" : template.channel}
              >
                <TextArea
                  id={`message-template-${key}`}
                  aria-label={template.label}
                  rows={4}
                  maxLength={500}
                  disabled={!canEditTemplates}
                  placeholder={template.presets.en}
                  value={override}
                  onChange={(event) =>
                    setTemplates((current) => ({
                      ...current,
                      [key]: event.target.value,
                    }))
                  }
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  {template.variables.map((variable) => (
                    <button
                      key={variable}
                      type="button"
                      disabled={!canEditTemplates}
                      onClick={() => insertVariable(variable)}
                      className="rounded-md bg-surface-subtle px-1.5 py-0.5 text-[11px] font-medium text-brand-700 underline-offset-2 hover:underline disabled:no-underline"
                      title={`Insert {${variable}}`}
                    >
                      {`{${variable}}`}
                    </button>
                  ))}
                  {override ? (
                    <button
                      type="button"
                      className="ml-auto text-xs text-brand-600 underline"
                      disabled={!canEditTemplates}
                      onClick={() =>
                        setTemplates((current) => ({ ...current, [key]: "" }))
                      }
                    >
                      Reset to default
                    </button>
                  ) : null}
                </div>
                <div className="mt-2">
                  <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-ink-muted">
                    Chat preview
                  </p>
                  <div className="max-w-sm whitespace-pre-wrap rounded-xl rounded-tl-sm bg-whatsapp-50 px-3 py-2 text-[13px] leading-relaxed text-ink-primary ring-1 ring-whatsapp-200 shadow-e3">
                    {previewText.split("*").map((part, index) =>
                      index % 2 === 1 ? <strong key={index}>{part}</strong> : part,
                    )}
                  </div>
                </div>
              </AccordionSection>
            );
          })}
        </div>
      </section>

      <div className="spatial-glass sticky bottom-[calc(5rem+env(safe-area-inset-bottom))] z-10 rounded-2xl p-2 shadow-e5 md:bottom-4">
        <div className="flex items-center gap-2">
          <span className="flex-1 px-2 text-[13px] text-ink-secondary">
            {message ? (
              <span className="text-positive-700">{message}</span>
            ) : dirty ? (
              "Unsaved changes"
            ) : (
              "All changes saved"
            )}
          </span>
          <Button
            loading={busy}
            disabled={!dirty || !canEditTemplates}
            onClick={() => void save()}
          >
            Save changes
          </Button>
        </div>
      </div>
    </div>
  );
}
