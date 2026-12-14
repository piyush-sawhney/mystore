import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, ChevronRight, Download, LogOut, Plus, Smartphone, Trash2, Users, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { api, errorMessage, tokenStore } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/ui/Button";
import { TextArea, TextInput } from "../../components/ui/Field";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { PageHeader } from "../../components/ui/PageHeader";
import { APP_DOMAIN, APP_NAME } from "../../lib/brand";
import { isIosSafari, isStandalone, useInstallPrompt } from "../../lib/install";
import { currentPushSubscription, disablePush, enablePush, pushSupported } from "../../lib/push";
import { MESSAGE_TEMPLATES, TEMPLATE_KEYS } from "../../lib/templates";
import { cn } from "../../lib/utils";
import { useWorkspace } from "./hooks";

interface SettingsPayload {
  merchant: Record<string, unknown>;
  storefront: Record<string, unknown> | null;
  finance: Record<string, unknown> | null;
  message_template_overrides?: Record<string, string>;
  entitlements: Record<string, unknown>;
  permissions: string[];
  push_public_key?: string | null;
}

export function SettingsPage() {
  const { merchantId } = useWorkspace();
  const { user, membership, signOut } = useAuth();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    display_name: "",
    slug: "",
    tagline: "",
    whatsapp_number: "",
    is_live: true,
    accepting_orders: true,
    show_full_address: false,
    location_label: "",
    full_address: "",
    links: [] as Array<{ label: string; url: string }>,
    upi_id: "",
    upi_payee_name: "",
    legal_name: "",
    gst_enabled: false,
    gstin: "",
    state_code: "",
    invoice_prefix: "",
    templates: {} as Record<string, string>,
  });
  const [initialForm, setInitialForm] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const { canInstall, install } = useInstallPrompt();
  const [pushOn, setPushOn] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState("");

  const settings = useQuery({
    queryKey: ["settings", merchantId],
    queryFn: async () => {
      const { data, error: apiError } = await api.GET("/api/v1/m/{merchant_id}/settings", {
        params: { path: { merchant_id: merchantId } },
      });
      if (apiError) throw apiError;
      return data as unknown as SettingsPayload;
    },
  });

  useEffect(() => {
    const data = settings.data;
    if (!data) return;
    const merchant = data.merchant;
    const storefront = data.storefront ?? {};
    const finance = data.finance ?? {};
    const loaded = {
      display_name: String(merchant.display_name ?? ""),
      slug: String(merchant.slug ?? ""),
      tagline: String(storefront.tagline ?? ""),
      whatsapp_number: String(storefront.whatsapp_number ?? ""),
      is_live: Boolean(storefront.is_live ?? true),
      accepting_orders: Boolean(storefront.accepting_orders ?? true),
      show_full_address: Boolean(storefront.show_full_address ?? false),
      location_label: String(storefront.location_label ?? ""),
      full_address: String(storefront.full_address ?? ""),
      links: Array.isArray(storefront.links)
        ? (storefront.links as Array<{ label: string; url: string }>)
        : [],
      upi_id: String(finance.upi_id ?? ""),
      upi_payee_name: String(finance.upi_payee_name ?? ""),
      legal_name: String(finance.legal_name ?? ""),
      gst_enabled: Boolean(finance.gst_enabled ?? false),
      gstin: String(finance.gstin ?? ""),
      state_code: String(finance.state_code ?? ""),
      invoice_prefix: String(finance.invoice_prefix ?? "INV"),
      templates: { ...(data.message_template_overrides ?? {}) },
    };
    setForm(loaded);
    setInitialForm(JSON.stringify(loaded));
  }, [settings.data]);

  useEffect(() => {
    void currentPushSubscription().then((subscription) => setPushOn(Boolean(subscription)));
  }, []);

  const togglePush = async () => {
    setPushBusy(true);
    setPushError("");
    try {
      if (pushOn) {
        await disablePush();
        setPushOn(false);
      } else {
        const key = settings.data?.push_public_key;
        if (!key) throw new Error("Notifications are not configured for this shop yet.");
        await enablePush(key);
        setPushOn(true);
      }
    } catch (err) {
      setPushError(err instanceof Error ? err.message : "Could not update notifications.");
    } finally {
      setPushBusy(false);
    }
  };

  const dirty = initialForm !== "" && JSON.stringify(form) !== initialForm;
  const entitlements = settings.data?.entitlements as
    | { limits?: Record<string, unknown> }
    | undefined;
  const canEditTemplates =
    (settings.data?.permissions ?? []).includes("storefront.write") &&
    Boolean(entitlements?.limits?.message_templates_edit);

  const save = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { error: apiError } = await api.PATCH("/api/v1/m/{merchant_id}/settings", {
        params: { path: { merchant_id: merchantId } },
        body: {
          merchant: { display_name: form.display_name },
          storefront: {
            tagline: form.tagline || null,
            whatsapp_number: form.whatsapp_number || null,
            is_live: form.is_live,
            accepting_orders: form.accepting_orders,
            show_full_address: form.show_full_address,
            location_label: form.location_label || null,
            full_address: form.full_address || null,
            links: form.links
              .map((link) => ({ label: link.label.trim(), url: link.url.trim() }))
              .filter((link) => link.label && link.url),
          },
          finance: {
            upi_id: form.upi_id || null,
            upi_payee_name: form.upi_payee_name || null,
            legal_name: form.legal_name || null,
            gst_enabled: form.gst_enabled,
            gstin: form.gst_enabled ? form.gstin || null : null,
            state_code: form.gst_enabled ? form.state_code || null : null,
            invoice_prefix: form.invoice_prefix || "INV",
          },
          ...(canEditTemplates ? { message_templates: form.templates } : {}),
        },
      });
      if (apiError) throw apiError;
      setMessage("Saved.");
      setInitialForm(JSON.stringify(form));
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const changeSlug = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { error: apiError } = await api.PATCH("/api/v1/m/{merchant_id}/slug", {
        params: { path: { merchant_id: merchantId } },
        body: { slug: form.slug },
      });
      if (apiError) throw apiError;
      setMessage("Shop link updated. Old links now redirect.");
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const downloadExport = async () => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `${(import.meta.env.VITE_API_BASE as string | undefined) ?? ""}/api/v1/m/${merchantId}/billing/export`,
        { headers: { Authorization: `Bearer ${tokenStore.access}` } },
      );
      if (!response.ok) throw new Error("Export failed. Try again in a few minutes.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `mystore-${membership?.slug ?? "export"}.zip`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const financeVisible = (settings.data?.permissions ?? []).includes("finance_profile.read");

  return (
    <div className="space-y-3">
      <PageHeader title="Settings" />
      <p className="text-[13px] text-ink-secondary">
        {user?.full_name} · {user?.email}
      </p>

      {message ? (
        <p className="rounded-xl bg-positive-50 px-3 py-2 text-[13px] text-positive-700">{message}</p>
      ) : null}
      {error ? (
        <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
      ) : null}

      <Section title="Shop">
        <TextInput
          label="Business name"
          value={form.display_name}
          onChange={(event) => setForm((current) => ({ ...current, display_name: event.target.value }))}
        />
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <TextInput
              label="Shop link"
              hint={`${APP_DOMAIN}/…`}
              value={form.slug}
              onChange={(event) => setForm((current) => ({ ...current, slug: event.target.value }))}
            />
          </div>
          <Button variant="secondary" loading={busy} onClick={() => void changeSlug()}>
            Update
          </Button>
        </div>
        <a
          href={`/${membership?.slug ?? form.slug}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-[13px] text-brand-600 underline"
        >
          Preview my shop page <ChevronRight className="h-3 w-3" />
        </a>
        <TextInput
          label="WhatsApp number"
          type="tel"
          inputMode="tel"
          value={form.whatsapp_number}
          onChange={(event) =>
            setForm((current) => ({ ...current, whatsapp_number: event.target.value }))
          }
        />
        <TextInput
          label="Tagline"
          hint="160 chars"
          maxLength={160}
          value={form.tagline}
          onChange={(event) => setForm((current) => ({ ...current, tagline: event.target.value }))}
        />
        <TextInput
          label="Area / city label"
          hint="shown on your page"
          placeholder="Kothrud, Pune"
          value={form.location_label}
          onChange={(event) =>
            setForm((current) => ({ ...current, location_label: event.target.value }))
          }
        />
        <TextArea
          label="Full address"
          hint="only shown when the toggle below is on"
          rows={3}
          placeholder="Shop 4, MG Road, Kothrud, Pune 411038"
          value={form.full_address}
          onChange={(event) =>
            setForm((current) => ({ ...current, full_address: event.target.value }))
          }
        />
        <ToggleRow
          label="Show full address publicly"
          checked={form.show_full_address}
          onChange={(value) => setForm((current) => ({ ...current, show_full_address: value }))}
        />
        <div className="space-y-2">
          <p className="text-[13px] font-medium text-ink-secondary">
            Links - website, Instagram, Google Maps…
          </p>
          {form.links.map((link, index) => (
            <div key={index} className="flex items-end gap-2">
              <div className="w-28 shrink-0">
                <TextInput
                  aria-label={`Link ${index + 1} label`}
                  placeholder="Label"
                  value={link.label}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      links: current.links.map((row, rowIndex) =>
                        rowIndex === index ? { ...row, label: event.target.value } : row,
                      ),
                    }))
                  }
                />
              </div>
              <div className="min-w-0 flex-1">
                <TextInput
                  aria-label={`Link ${index + 1} URL`}
                  placeholder="https://…"
                  inputMode="url"
                  value={link.url}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      links: current.links.map((row, rowIndex) =>
                        rowIndex === index ? { ...row, url: event.target.value } : row,
                      ),
                    }))
                  }
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Remove link"
                onClick={() =>
                  setForm((current) => ({
                    ...current,
                    links: current.links.filter((_, rowIndex) => rowIndex !== index),
                  }))
                }
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          {form.links.length < 5 ? (
            <Button
              variant="secondary"
              className="w-full"
              leading={<Plus className="h-4 w-4" />}
              onClick={() =>
                setForm((current) => ({
                  ...current,
                  links: [...current.links, { label: "", url: "" }],
                }))
              }
            >
              Add link
            </Button>
          ) : null}
        </div>
        <ToggleRow
          label="Shop page is live"
          checked={form.is_live}
          onChange={(value) => setForm((current) => ({ ...current, is_live: value }))}
        />
        <ToggleRow
          label="Accepting orders"
          checked={form.accepting_orders}
          onChange={(value) => setForm((current) => ({ ...current, accepting_orders: value }))}
        />
        <ToggleRow
          label="Show full address publicly"
          checked={form.show_full_address}
          onChange={(value) => setForm((current) => ({ ...current, show_full_address: value }))}
        />
      </Section>

      <Section title="App">
        {isStandalone() ? (
          <p className="text-[13px] text-ink-secondary">Installed - running as an app.</p>
        ) : canInstall ? (
          <Button
            variant="secondary"
            className="w-full"
            leading={<Download className="h-4 w-4" />}
            onClick={() => void install()}
          >
            Install {APP_NAME}
          </Button>
        ) : isIosSafari() ? (
          <div className="rounded-xl bg-surface-subtle p-3 text-[13px] text-ink-secondary">
            <p className="flex items-center gap-1.5 font-medium text-ink-primary">
              <Smartphone className="h-4 w-4" /> Add to Home Screen
            </p>
            <p className="mt-1">In Safari, tap Share, then “Add to Home Screen”.</p>
          </div>
        ) : (
          <p className="text-[13px] text-ink-secondary">
            Open this page in Chrome or Edge to install the app.
          </p>
        )}

        {pushSupported() ? (
          <div className="space-y-2">
            <Button
              variant={pushOn ? "secondary" : "primary"}
              className="w-full"
              loading={pushBusy}
              leading={pushOn ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
              onClick={() => void togglePush()}
            >
              {pushOn ? "Turn off notifications" : "Enable notifications"}
            </Button>
            <p className="text-xs text-ink-muted">
              New order requests and payment claims arrive as free Web Push notifications.
            </p>
            {pushError ? (
              <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
                {pushError}
              </p>
            ) : null}
          </div>
        ) : null}
      </Section>

      <Section title="Message templates">
        <p className="text-[13px] text-ink-secondary">
          Body text for WhatsApp / SMS messages. Leave a box empty to use the built-in
          English, Hinglish or Hindi preset. The {APP_DOMAIN} footer is always added.
        </p>
        {TEMPLATE_KEYS.map((key) => {
          const template = MESSAGE_TEMPLATES[key];
          const override = form.templates[key] ?? "";
          return (
            <div key={key} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[13px] font-medium text-ink-secondary">{template.label}</p>
                <span className="rounded-full bg-surface-subtle px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                  {template.channel}
                </span>
              </div>
              <TextArea
                aria-label={template.label}
                rows={3}
                maxLength={500}
                disabled={!canEditTemplates}
                placeholder={template.presets.en}
                value={override}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    templates: { ...current.templates, [key]: event.target.value },
                  }))
                }
              />
              <div className="flex flex-wrap items-center gap-1.5">
                {template.variables.map((variable) => (
                  <code
                    key={variable}
                    className="rounded-md bg-surface-subtle px-1.5 py-0.5 text-[11px] text-ink-secondary"
                  >
                    {`{${variable}}`}
                  </code>
                ))}
                {override ? (
                  <button
                    type="button"
                    className="ml-auto text-xs text-brand-600 underline"
                    onClick={() =>
                      setForm((current) => {
                        const templates = { ...current.templates };
                        delete templates[key];
                        return { ...current, templates };
                      })
                    }
                  >
                    Reset to preset
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
        {!canEditTemplates ? (
          <p className="rounded-xl bg-attention-50 px-3 py-2 text-[13px] text-attention-700">
            Editing templates is available on Solo and above.
          </p>
        ) : null}
      </Section>

      {financeVisible ? (
        <Section title="Payments & GST">
          <TextInput
            label="UPI ID"
            placeholder="shop@okaxis"
            value={form.upi_id}
            onChange={(event) => setForm((current) => ({ ...current, upi_id: event.target.value }))}
          />
          <TextInput
            label="UPI payee name"
            value={form.upi_payee_name}
            onChange={(event) =>
              setForm((current) => ({ ...current, upi_payee_name: event.target.value }))
            }
          />
          <ToggleRow
            label="I charge GST"
            checked={form.gst_enabled}
            onChange={(value) => setForm((current) => ({ ...current, gst_enabled: value }))}
          />
          {form.gst_enabled ? (
            <>
              <TextInput
                label="GSTIN"
                maxLength={15}
                value={form.gstin}
                onChange={(event) =>
                  setForm((current) => ({ ...current, gstin: event.target.value.toUpperCase() }))
                }
              />
              <TextInput
                label="State code"
                hint="e.g. 07"
                maxLength={2}
                inputMode="numeric"
                value={form.state_code}
                onChange={(event) =>
                  setForm((current) => ({ ...current, state_code: event.target.value }))
                }
              />
            </>
          ) : null}
          <TextInput
            label="Legal name"
            hint="for bills"
            value={form.legal_name}
            onChange={(event) => setForm((current) => ({ ...current, legal_name: event.target.value }))}
          />
          <TextInput
            label="Invoice prefix"
            maxLength={16}
            value={form.invoice_prefix}
            onChange={(event) =>
              setForm((current) => ({ ...current, invoice_prefix: event.target.value }))
            }
          />
        </Section>
      ) : null}

      <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 rounded-2xl border border-border-subtle bg-surface/95 p-2 shadow-sheet backdrop-blur md:bottom-4">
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
          <Button loading={busy} disabled={!dirty} onClick={() => void save()}>
            Save changes
          </Button>
        </div>
      </div>

      <div className="divide-y divide-border-subtle overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
        <LinkRow to="/app/team" icon={<Users className="h-4 w-4" />} label="Helpers & Staff" />
        <LinkRow to="/app/billing" icon={<Wallet className="h-4 w-4" />} label="Plan & Billing" />
        <button
          onClick={() => void downloadExport()}
          className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-[15px] hover:bg-surface-subtle"
        >
          <Download className="h-4 w-4 text-ink-secondary" /> Export all my data
          <span className="ml-auto text-xs text-ink-muted">Free</span>
        </button>
        <button
          onClick={() => void signOut()}
          className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-[15px] text-danger-700 hover:bg-danger-50"
        >
          <LogOut className="h-4 w-4" /> Sign out
        </button>
      </div>

      <p className="pb-4 text-center text-xs text-ink-muted">
        {APP_NAME} · <StatusBadge status={String(settings.data?.entitlements?.effective_plan ?? "free_basic")} tone="neutral" />
      </p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-[15px]"
    >
      {label}
      <span
        className={cn(
          "relative h-6 w-10 shrink-0 rounded-full transition-colors",
          checked ? "bg-brand-600" : "bg-border-strong",
        )}
      >
        <span
          className={cn(
            "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-card transition-transform",
            checked && "translate-x-4",
          )}
        />
      </span>
    </button>
  );
}

function LinkRow({
  to,
  icon,
  label,
}: {
  to: string;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <Link to={to} className="flex min-h-12 items-center gap-3 px-4 text-[15px] hover:bg-surface-subtle">
      <span className="text-ink-secondary">{icon}</span>
      {label}
      <ChevronRight className="ml-auto h-4 w-4 text-ink-muted" />
    </Link>
  );
}
