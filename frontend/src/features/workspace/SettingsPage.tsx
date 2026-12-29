import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock,
  ChevronRight,
  CreditCard,
  Link2,
  Lock,
  Package,
  Pencil,
  Plus,
  Store,
  Trash2,
  Users,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { PhoneInput, Select, TextArea, TextInput } from "../../components/ui/Field";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { PageHeader } from "../../components/ui/PageHeader";
import { APP_DOMAIN, APP_NAME } from "../../lib/brand";
import { cn, formatDate, formatDateTime } from "../../lib/utils";
import { useWorkspaceParams } from "../../lib/workspaceParams";
import { useWorkspace } from "./hooks";
import { SchedulesManager } from "./settings/SchedulesManager";
import { UpiStepupSheet } from "./settings/UpiStepupSheet";
import { SettingsSection } from "./settings/SettingsSection";
import { WeekHoursEditor } from "./settings/WeekHoursEditor";
import { ToggleRow } from "./settings/controls";
import { normalizeWeeklyHours, validOpenDays, type DayHours } from "./settings/hours";

interface SettingsPayload {
  merchant: Record<string, unknown>;
  storefront: Record<string, unknown> | null;
  finance: Record<string, unknown> | null;
  entitlements: Record<string, unknown>;
  permissions: string[];
  push_public_key?: string | null;
}

/**
 * Mirror of the server-side UPI validator (backend security.validate_upi_id)
 * so a typo is caught inline instead of as a 422 after Save.
 */
function upiIdError(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (!v) return null;
  if (v.length > 120 || !/^[a-z0-9._-]{2,}@[a-z]{2,}$/.test(v)) {
    return "UPI ID looks like shop@okbank — letters/numbers, then @, then your bank or app name.";
  }
  const local = v.split("@")[0];
  if (/^[._-]|[._-]$/.test(local)) {
    return "The part before @ can't start or end with . _ or -";
  }
  return null;
}

export function SettingsPage() {
  const { merchantId } = useWorkspace();
  const { user, membership, reload } = useAuth();
  const queryClient = useQueryClient();
  const { params: settingsParams } = useWorkspaceParams();
  const sectionParam = settingsParams.get("section");
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const [slugEditing, setSlugEditing] = useState(false);
  const [slugDraft, setSlugDraft] = useState("");
  const [slugBusy, setSlugBusy] = useState(false);
  const [slugError, setSlugError] = useState("");
  const sectionProps = (id: string) => ({
    id,
    open: Boolean(openSections[id]),
    onOpenChange: (open: boolean) =>
      setOpenSections((current) => ({ ...current, [id]: open })),
  });
  const [form, setForm] = useState({
    display_name: "",
    slug: "",
    google_review_url: "",
    tagline: "",
    description: "",
    whatsapp_number: "",
    address_display: "locality",
    show_hours: true,
    show_upi_qr: true,
    location_label: "",
    full_address: "",
    links: [] as Array<{ label: string; url: string }>,
    featureFlags: {} as Record<string, unknown>,
    weeklyHours: {} as Record<string, DayHours>,
    upi_id: "",
    upi_payee_name: "",
    legal_name: "",
    gst_enabled: false,
    gstin: "",
    state_code: "",
    invoice_prefix: "",
  });
  const [initialForm, setInitialForm] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [stepupOpen, setStepupOpen] = useState(false);
  const [stepupAction, setStepupAction] = useState<"change_upi" | "unlock_upi">("change_upi");
  const [lockBusy, setLockBusy] = useState(false);
  const [lockConfirmOpen, setLockConfirmOpen] = useState(false);
  const [lockConfirmError, setLockConfirmError] = useState("");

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

  // Deep links like /app/settings?section=payments-gst expand and reveal the
  // exact section a cross-section link pointed at.
  useEffect(() => {
    if (!sectionParam) return;
    // Legacy ids for the merged Shop section keep working.
    const target =
      sectionParam === "shop-profile" || sectionParam === "shop-page"
        ? "shop"
        : sectionParam;
    // Appointment settings only exists when appointments are enabled; wait for
    // the loaded feature flags before scrolling to it.
    if (
      target === "appointment-settings" &&
      !(form.featureFlags.services !== false && form.featureFlags.slots === true)
    ) {
      return;
    }
    setOpenSections((current) => ({ ...current, [target]: true }));
    const frame = requestAnimationFrame(() => {
      document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [sectionParam, form.featureFlags.services, form.featureFlags.slots]);

  const formRef = useRef(form);
  const dirtyRef = useRef(false);

  useEffect(() => {
    const data = settings.data;
    if (!data) return;
    const merchant = data.merchant;
    const storefront = data.storefront ?? {};
    const finance = data.finance ?? {};
    const loaded = {
      display_name: String(merchant.display_name ?? ""),
      slug: String(merchant.slug ?? ""),
      google_review_url: String(merchant.google_review_url ?? ""),
      tagline: String(storefront.tagline ?? ""),
      description: String(storefront.description ?? ""),
      whatsapp_number: String(storefront.whatsapp_number ?? ""),
      address_display: String(
        storefront.address_display ??
          (storefront.show_full_address ? "full" : "locality"),
      ),
      show_hours: Boolean(storefront.show_hours ?? true),
      show_upi_qr: Boolean(storefront.show_upi_qr ?? true),
      location_label: String(storefront.location_label ?? ""),
      full_address: String(storefront.full_address ?? ""),
      links: Array.isArray(storefront.links)
        ? (storefront.links as Array<{ label: string; url: string }>)
        : [],
      featureFlags: { ...((merchant.feature_flags as Record<string, unknown>) ?? {}) },
      weeklyHours: normalizeWeeklyHours(storefront.weekly_hours),
      upi_id: String(finance.upi_id ?? ""),
      upi_payee_name: String(finance.upi_payee_name ?? ""),
      legal_name: String(finance.legal_name ?? ""),
      gst_enabled: Boolean(finance.gst_enabled ?? false),
      gstin: String(finance.gstin ?? ""),
      state_code: String(finance.state_code ?? ""),
      invoice_prefix: String(finance.invoice_prefix ?? "INV"),
    };
    // A quick-settings shop-status toggle invalidates this query. If the
    // merchant has unsaved edits on this page, keep them rather than wiping
    // the whole form with the server copy.
    const current = formRef.current;
    const next = dirtyRef.current ? current : loaded;
    setForm(next);
    setInitialForm(JSON.stringify(next));
  }, [settings.data]);

  const update = (key: keyof typeof form, value: unknown) =>
    setForm((current) => ({ ...current, [key]: value }));
  const setFlag = (key: string, value: boolean) =>
    setForm((current) => ({
      ...current,
      featureFlags: { ...current.featureFlags, [key]: value },
    }));
  const setOffer = (products: boolean, services: boolean) =>
    setForm((current) => ({
      ...current,
      // Appointments only exist for services: switching back to
      // products-only turns slots off in the same step (the server also
      // blocks the save while active appointment items exist).
      featureFlags: {
        ...current.featureFlags,
        products,
        services,
        ...(services ? {} : { slots: false }),
      },
    }));

  const dirty = initialForm !== "" && JSON.stringify(form) !== initialForm;
  formRef.current = form;
  dirtyRef.current = dirty;

  const persistSettings = async (includeUpi: boolean) => {
    const { error: apiError } = await api.PATCH("/api/v1/m/{merchant_id}/settings", {
      params: { path: { merchant_id: merchantId } },
      body: {
        merchant: {
          display_name: form.display_name,
          feature_flags: form.featureFlags,
          google_review_url: form.google_review_url.trim() || null,
        },
        storefront: {
          tagline: form.tagline || null,
          description: form.description || null,
          whatsapp_number: form.whatsapp_number || null,
          show_full_address: form.address_display === "full",
          address_display: form.address_display as
            | "full"
            | "locality"
            | "none",
          show_hours: form.show_hours,
          show_upi_qr: form.show_upi_qr,
          location_label: form.location_label || null,
          full_address: form.full_address || null,
          weekly_hours: form.weeklyHours,
          links: form.links
            .map((link) => ({ label: link.label.trim(), url: link.url.trim() }))
            .filter((link) => link.label && link.url),
        },
        finance: {
          // Once a UPI ID is active, edits go through the step-up endpoint
          // only; the generic PATCH must never carry a changed value.
          ...(includeUpi ? { upi_id: form.upi_id.trim() || null } : {}),
          upi_payee_name: form.upi_payee_name || null,
          legal_name: form.gst_enabled ? form.legal_name || null : null,
          gst_enabled: form.gst_enabled,
          gstin: form.gst_enabled ? form.gstin || null : null,
          state_code: form.gst_enabled ? form.state_code || null : null,
          invoice_prefix: form.invoice_prefix || "INV",
        },
      },
    });
    if (apiError) throw apiError;
  };

  const save = async () => {
    if (form.show_hours && validOpenDays(form.weeklyHours).length === 0) {
      setMessage("");
      setError(
        "Add opening hours for at least one day, or turn off “Show opening hours on my page”.",
      );
      setOpenSections((current) => ({ ...current, "opening-hours": true }));
      requestAnimationFrame(() => {
        document
          .getElementById("opening-hours")
          ?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
      return;
    }
    const serverFinance = (settings.data?.finance ?? {}) as Record<string, unknown>;
    const activeUpi = String(serverFinance.upi_id ?? "").trim().toLowerCase();
    const wantedUpi = form.upi_id.trim().toLowerCase();
    const fieldError = upiIdError(form.upi_id);
    if (fieldError) {
      setError(fieldError);
      return;
    }
    // Editing an already-active UPI ID is the one save that needs fresh
    // confirmation; everything else (including first-time setup) is direct.
    if (activeUpi && wantedUpi && wantedUpi !== activeUpi) {
      setError("");
      setMessage("");
      setStepupAction("change_upi");
      setStepupOpen(true);
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await persistSettings(true);
      setMessage("Saved.");
      setInitialForm(JSON.stringify(form));
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const onStepupVerified = async (stepupToken: string) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (stepupAction === "unlock_upi") {
        const { error: apiError } = await api.POST("/api/v1/m/{merchant_id}/finance/upi/lock", {
          params: { path: { merchant_id: merchantId } },
          body: { locked: false, stepup_token: stepupToken },
        });
        if (apiError) throw apiError;
        setMessage("UPI ID unlocked.");
        await queryClient.invalidateQueries();
        return;
      }
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/finance/upi/change",
        {
          params: { path: { merchant_id: merchantId } },
          body: {
            upi_id: form.upi_id.trim(),
            upi_payee_name: form.upi_payee_name.trim() || null,
            stepup_token: stepupToken,
          },
        },
      );
      if (apiError || !data) throw apiError ?? new Error("UPI change failed.");
      await persistSettings(false);
      setInitialForm(JSON.stringify(form));
      setMessage(
        data.status === "pending"
          ? "Saved. The new UPI ID activates in 24 hours — your current UPI ID keeps working until then. A confirmation email is on its way."
          : "Saved.",
      );
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const cancelPendingUpi = async () => {
    setBusy(true);
    setError("");
    try {
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/finance/upi/cancel-pending",
        { params: { path: { merchant_id: merchantId } } },
      );
      if (apiError) throw apiError;
      setMessage(data?.cancelled ? "Pending UPI change cancelled." : "No pending UPI change.");
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleUpiLock = (locked: boolean) => {
    if (lockBusy) return;
    if (!locked) {
      setStepupAction("unlock_upi");
      setStepupOpen(true);
      return;
    }
    // Locking is a deliberate, hard-to-undo-by-accident move: it always
    // gets a second confirmation explaining what it means (below).
    setLockConfirmError("");
    setLockConfirmOpen(true);
  };

  const confirmUpiLock = async () => {
    if (lockBusy) return;
    setLockBusy(true);
    setLockConfirmError("");
    setError("");
    try {
      const { error: apiError } = await api.POST("/api/v1/m/{merchant_id}/finance/upi/lock", {
        params: { path: { merchant_id: merchantId } },
        body: { locked: true },
      });
      if (apiError) throw apiError;
      setLockConfirmOpen(false);
      setMessage("UPI ID locked. It cannot be changed until you unlock it.");
      await queryClient.invalidateQueries();
    } catch (err) {
      setLockConfirmError(errorMessage(err));
    } finally {
      setLockBusy(false);
    }
  };

  const changeSlug = async () => {
    const candidate = slugDraft.trim().toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(candidate) || candidate.length < 3 || candidate.length > 50) {
      setSlugError("Use 3–50 lowercase letters, numbers or single hyphens.");
      return;
    }
    if (candidate === form.slug) {
      setSlugEditing(false);
      setSlugError("");
      return;
    }
    setSlugBusy(true);
    setSlugError("");
    setError("");
    setMessage("");
    try {
      const { data, error: apiError } = await api.PATCH("/api/v1/m/{merchant_id}/slug", {
        params: { path: { merchant_id: merchantId } },
        body: { slug: candidate },
      });
      if (apiError) throw apiError;
      const savedSlug = typeof data?.slug === "string" ? data.slug : candidate;
      const nextForm = { ...formRef.current, slug: savedSlug };
      setForm(nextForm);
      setInitialForm(JSON.stringify(nextForm));
      setSlugDraft(savedSlug);
      setSlugEditing(false);
      setMessage("Shop link updated. Old links now redirect.");
      await queryClient.invalidateQueries();
      await reload();
    } catch (err) {
      setSlugError(errorMessage(err));
    } finally {
      setSlugBusy(false);
    }
  };

  const financeVisible = (settings.data?.permissions ?? []).includes("finance_profile.read");
  const financeMeta = (settings.data?.finance ?? {}) as Record<string, unknown>;
  const upiStatus = String(financeMeta.upi_status ?? "none");
  const upiPendingActivatesAt = financeMeta.upi_pending_activates_at
    ? String(financeMeta.upi_pending_activates_at)
    : null;
  const upiLocked = Boolean(financeMeta.upi_locked);
  const upiQrPaused = Boolean(financeMeta.upi_qr_paused);
  const upiChangedAt = financeMeta.upi_changed_at ? String(financeMeta.upi_changed_at) : null;
  const currentUpiId = String(financeMeta.upi_id ?? form.upi_id ?? "").trim();
  const upiFieldError = upiIdError(form.upi_id);
  const productsEnabled = form.featureFlags.products !== false;
  const servicesEnabled = form.featureFlags.services !== false;
  const slotsEnabled = Boolean(form.featureFlags.slots);
  const plansEnabled = form.featureFlags.plans === true;
  const customerAddressEnabled = form.featureFlags.customer_address !== false;
  const customerGstEnabled = form.featureFlags.customer_gst === true;
  const now = new Date();
  const fiscalYearStart = now.getFullYear() - (now.getMonth() < 3 ? 1 : 0);
  const fiscalYear = `${String(fiscalYearStart % 100).padStart(2, "0")}-${String(
    (fiscalYearStart + 1) % 100,
  ).padStart(2, "0")}`;
  const invoicePreviewPrefix =
    form.invoice_prefix.trim().slice(0, 4).toUpperCase() || "INV";

  return (
    <div className="space-y-3">
      <PageHeader title="Settings" back backTo="/app/orders" />
      <p className="text-[13px] text-ink-secondary">
        {user?.full_name} · {user?.email}
      </p>

      {message ? (
        <p className="spatial-banner rounded-xl bg-positive-50 border-positive-200 px-3 py-2 text-[13px] text-positive-700">{message}</p>
      ) : null}
      {error ? (
        <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
      ) : null}

      <SettingsSection
        {...sectionProps("shop")}
        icon={<Store className="h-4 w-4" />}
        title="Basic Shop Detail"
        description="Profile and page — what customers see when they open your link"
      >
        <TextInput
          label="Name"
          value={form.display_name}
          onChange={(event) => update("display_name", event.target.value)}
        />
        <PhoneInput
          label="Number"
          value={form.whatsapp_number}
          onChange={(event) => update("whatsapp_number", event.target.value)}
        />
        <TextInput
          label="Tagline"
          hint="160 chars"
          maxLength={160}
          value={form.tagline}
          onChange={(event) => update("tagline", event.target.value)}
        />
        <TextArea
          label="Description"
          hint="shown under your tagline"
          rows={3}
          placeholder="Fresh bakery items, custom cakes and quick local delivery."
          value={form.description}
          onChange={(event) => update("description", event.target.value)}
        />
        <TextInput
          label="Google review link"
          hint="shown on paid bills"
          placeholder="https://g.page/r/..."
          value={form.google_review_url}
          onChange={(event) => update("google_review_url", event.target.value)}
        />
        <div className="space-y-1.5">
          <p className="spatial-label">Shop page link</p>
          {slugEditing ? (
            <div className="space-y-2 rounded-xl border border-brand-600 bg-brand-50 p-3 ring-2 ring-brand-200">
              <p className="text-[12px] font-medium text-brand-700">
                Your public shop page will be at
              </p>
              <div className="flex min-w-0 items-center gap-1">
                <span className="shrink-0 text-[14px] font-medium text-ink-secondary">
                  {APP_DOMAIN}/
                </span>
                <input
                  aria-label="Shop page link"
                  autoFocus
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={50}
                  placeholder="my-shop"
                  value={slugDraft}
                  onChange={(event) => setSlugDraft(event.target.value.toLowerCase())}
                  className="spatial-field h-11 min-w-0 flex-1 px-3 text-[15px] outline-none"
                />
              </div>
              <p className="text-[12px] text-ink-secondary">
                3–50 lowercase letters, numbers or hyphens. You can change this once every 24
                hours.
              </p>
              {slugError ? (
                <p role="alert" className="text-[12px] font-medium text-danger-700">
                  {slugError}
                </p>
              ) : null}
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  className="flex-1"
                  disabled={slugBusy}
                  onClick={() => {
                    setSlugEditing(false);
                    setSlugError("");
                  }}
                >
                  Cancel
                </Button>
                <Button className="flex-1" loading={slugBusy} onClick={() => void changeSlug()}>
                  Update link
                </Button>
              </div>
            </div>
          ) : (
            <div className="spatial-inset flex items-center gap-2 rounded-xl px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-medium text-ink-secondary">
                  Your shop page link
                </p>
                <p className="break-all text-[14px] font-medium text-ink-primary">
                  {APP_DOMAIN}/{form.slug || membership?.slug || ""}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Edit shop page link"
                title="Edit shop page link"
                onClick={() => {
                  setSlugDraft(form.slug || membership?.slug || "");
                  setSlugError("");
                  setSlugEditing(true);
                }}
              >
                <Pencil className="h-4 w-4" />
              </Button>
            </div>
          )}
          <a
            href={`/${membership?.slug ?? form.slug}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[13px] text-brand-600 underline"
          >
            Preview my shop page <ChevronRight className="h-3 w-3" />
          </a>
        </div>
        <ToggleRow
          label="Shop address"
          hint="Show your address on your shop page"
          checked={form.address_display !== "none"}
          onChange={(checked) =>
            update(
              "address_display",
              checked
                ? form.address_display === "none"
                  ? "locality"
                  : form.address_display
                : "none",
            )
          }
        />
        {form.address_display !== "none" ? (
          <div className="space-y-3">
            <Select
              label="What to show"
              value={form.address_display}
              onChange={(event) => update("address_display", event.target.value)}
            >
              <option value="locality">Area / locality only</option>
              <option value="full">Full address</option>
            </Select>
            <TextInput
              label="Area / city label"
              hint="shown on your page"
              placeholder="Kothrud, Pune"
              value={form.location_label}
              onChange={(event) => update("location_label", event.target.value)}
            />
            {form.address_display === "full" ? (
              <TextArea
                label="Full address"
                rows={3}
                placeholder="Shop 4, MG Road, Kothrud, Pune 411038"
                value={form.full_address}
                onChange={(event) => update("full_address", event.target.value)}
              />
            ) : null}
          </div>
        ) : null}
        <Link
          to="/app/items"
          className="inline-flex items-center gap-1 text-[13px] text-brand-600 underline"
        >
          Edit how it looks in Items → Shop view <ChevronRight className="h-3 w-3" />
        </Link>
        <p className="spatial-inset rounded-xl px-3 py-2.5 text-[13px] text-ink-secondary">
          Shop open/closed is a quick toggle — use{" "}
          <span className="font-medium text-ink-primary">Shop status</span> in the sidebar
          menu (or the status light at the top) to switch it anytime. Closed shops show a
          closed notice and stop taking new orders.
        </p>
      </SettingsSection>

      <SettingsSection
        {...sectionProps("shop-links")}
        icon={<Link2 className="h-4 w-4" />}
        title="Links"
        description="Website, Instagram, Google Maps — shown on your shop page"
      >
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
      </SettingsSection>

      <SettingsSection
        {...sectionProps("what-you-offer")}
        icon={<Package className="h-4 w-4" />}
        title="What you offer"
        description="Products, services, appointments and plans"
      >
        <div className="space-y-2">
          <p className="text-[13px] font-medium text-ink-secondary">What do you sell?</p>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { label: "Products", products: true, services: false },
                { label: "Services", products: false, services: true },
                { label: "Both products and services", products: true, services: true, wide: true },
              ] as const
            ).map((entry) => {
              const active =
                productsEnabled === entry.products && servicesEnabled === entry.services;
              return (
                <button
                  key={entry.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setOffer(entry.products, entry.services)}
                  className={cn(
                    "min-h-11 rounded-xl border px-3 text-[14px] font-medium transition-colors",
                    "wide" in entry && entry.wide ? "col-span-2" : "",
                    active
                      ? "border-brand-600 bg-brand-50 text-brand-700 ring-1 ring-brand-200"
                      : "border-border-subtle bg-surface text-ink-secondary",
                  )}
                >
                  {entry.label}
                </button>
              );
            })}
          </div>
        </div>
        {servicesEnabled ? (
          <ToggleRow
            label="Appointments & time slots"
            hint="Adds the Appointments page"
            checked={slotsEnabled}
            onChange={(value) => setFlag("slots", value)}
          />
        ) : (
          <p className="text-[12px] text-ink-muted">
            Appointments turn off with services. If the shop has active appointment
            items, the save is blocked until they are archived.
          </p>
        )}
        {productsEnabled || servicesEnabled ? (
          <ToggleRow
            label="Subscriptions (weekly / monthly)"
            hint="Repeat billing for products and recurring services"
            checked={plansEnabled}
            onChange={(value) => setFlag("plans", value)}
          />
        ) : null}
      </SettingsSection>

      <SettingsSection
        {...sectionProps("customers")}
        icon={<Users className="h-4 w-4" />}
        title="Customers"
        description="What you ask customers for"
      >
        <ToggleRow
          label="Save customer addresses"
          hint="Off hides address fields on customer forms and at checkout"
          checked={customerAddressEnabled}
          onChange={(value) => setFlag("customer_address", value)}
        />
        <ToggleRow
          label="B2B billing (customer GSTIN)"
          hint="Off hides GSTIN, legal name and company fields on customer forms and bills"
          checked={customerGstEnabled}
          onChange={(value) => setFlag("customer_gst", value)}
        />
      </SettingsSection>

      <SettingsSection
        {...sectionProps("opening-hours")}
        icon={<CalendarClock className="h-4 w-4" />}
        title="Opening hours"
        description="When customers can visit or book"
      >
        <ToggleRow
          label="Show opening hours on my page"
          hint="Uses the hours below"
          checked={form.show_hours}
          onChange={(value) => update("show_hours", value)}
        />
        {form.show_hours && validOpenDays(form.weeklyHours).length === 0 ? (
          <p
            role="alert"
            className="spatial-banner rounded-xl border-attention-200 bg-attention-50 px-3 py-2 text-[13px] text-attention-700"
          >
            Add opening hours for at least one day, or turn off “Show opening hours on my
            page”.
          </p>
        ) : null}
        <WeekHoursEditor
          hours={form.weeklyHours}
          onChange={(weeklyHours) => update("weeklyHours", weeklyHours)}
        />
      </SettingsSection>

      {servicesEnabled && slotsEnabled ? (
        <SettingsSection
          {...sectionProps("appointment-settings")}
          icon={<CalendarClock className="h-4 w-4" />}
          title="Appointment settings"
          description="Appointment books and how many appointments you can take"
        >
          <SchedulesManager merchantId={merchantId} />
        </SettingsSection>
      ) : null}

      {financeVisible ? (
        <SettingsSection
          {...sectionProps("payments-gst")}
          icon={<CreditCard className="h-4 w-4" />}
          title="Payment setup"
          description="UPI, GST and invoice details"
        >
          <div className="grid grid-cols-2 gap-2">
            <TextInput
              label="UPI ID"
              placeholder="shop@okaxis"
              value={form.upi_id}
              onChange={(event) => update("upi_id", event.target.value)}
            />
            <TextInput
              label="UPI payee name"
              value={form.upi_payee_name}
              onChange={(event) => update("upi_payee_name", event.target.value)}
            />
          </div>
          {upiFieldError ? (
            <p role="alert" className="text-[12px] font-medium text-danger-700">
              {upiFieldError}
            </p>
          ) : (
            <div
              role="note"
              className="spatial-banner flex items-start gap-2 rounded-xl border border-attention-200 bg-attention-50 px-3 py-2.5 text-[13px] text-attention-700"
            >
              <Lock className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                Shown on bills created or updated after a change takes effect. First-time setup
                applies instantly; changing an active UPI ID needs confirmation and takes effect
                after 24 hours (your current UPI ID keeps working until then).
                {upiChangedAt
                  ? ` Current UPI last changed ${formatDate(upiChangedAt)}.`
                  : ""}
              </p>
            </div>
          )}
          {upiStatus === "unreadable" ? (
            <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
              Your saved UPI ID could not be read, so customers currently see
              no QR code. Please contact support.
            </p>
          ) : null}
          {upiQrPaused ? (
            <p className="spatial-banner rounded-xl bg-attention-50 border-attention-200 px-3 py-2 text-[13px] text-attention-700">
              UPI QR paused by a safety check. Contact support to review recent
              UPI changes.
            </p>
          ) : null}
          {upiPendingActivatesAt ? (
            <div className="spatial-banner rounded-xl bg-attention-50 border-attention-200 px-3 py-2 text-[13px] text-attention-700">
              <p>
                New UPI ID{" "}
                <strong>{String(financeMeta.upi_pending_masked ?? "")}</strong>{" "}
                activates {formatDateTime(upiPendingActivatesAt)}.
                Payments keep going to your current UPI ID until then.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void cancelPendingUpi()}
                className="mt-1 font-medium underline disabled:opacity-60"
              >
                Cancel this change
              </button>
            </div>
          ) : null}
          <ToggleRow
            label="Show UPI QR on bill"
            hint="On by default. Off hides the QR customers scan to pay your bill."
            checked={form.show_upi_qr}
            onChange={(value) => update("show_upi_qr", value)}
          />
          <ToggleRow
            label="Lock UPI ID"
            hint={
              upiLocked
                ? "Locked — changing it needs confirmation to unlock first"
                : "Blocks any UPI change until you unlock it"
            }
            checked={upiLocked}
            onChange={(value) => void toggleUpiLock(value)}
          />
          <ToggleRow
            label="I charge GST"
            hint="Adds tax to bills and invoices"
            checked={form.gst_enabled}
            onChange={(value) => update("gst_enabled", value)}
          />
          {form.gst_enabled ? (
            <div className="grid grid-cols-2 gap-2">
              <TextInput
                label="GSTIN"
                maxLength={15}
                value={form.gstin}
                onChange={(event) => update("gstin", event.target.value.toUpperCase())}
              />
              <TextInput
                label="State code"
                hint="e.g. 07"
                maxLength={2}
                inputMode="numeric"
                value={form.state_code}
                onChange={(event) => update("state_code", event.target.value)}
              />
              <div className="col-span-2">
                <TextInput
                  label="Legal name"
                  hint="for bills"
                  value={form.legal_name}
                  onChange={(event) => update("legal_name", event.target.value)}
                />
              </div>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <div className="col-span-2">
              <TextInput
                label="Invoice prefix"
                maxLength={16}
                value={form.invoice_prefix}
                onChange={(event) => update("invoice_prefix", event.target.value)}
              />
            </div>
            <p className="col-span-2 -mt-1 text-[11px] text-ink-muted">
              Preview: {invoicePreviewPrefix}/{fiscalYear}/00001
            </p>
          </div>
        </SettingsSection>
      ) : null}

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
          <Button loading={busy} disabled={!dirty} onClick={() => void save()}>
            Save changes
          </Button>
        </div>
      </div>

      <p className="pb-4 text-center text-xs text-ink-muted">
        {APP_NAME} ·{" "}
        <StatusBadge
          status={String(settings.data?.entitlements?.effective_plan ?? "micro_free")}
          tone="neutral"
        />
      </p>

      <AdaptiveSheet
        open={lockConfirmOpen}
        onOpenChange={setLockConfirmOpen}
        title="Lock your UPI ID?"
        description="Locking stops anyone — including you — from changing where customer money goes."
        footer={
          <div className="flex gap-2">
            <Button
              variant="secondary"
              className="flex-1"
              disabled={lockBusy}
              onClick={() => setLockConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button
              className="flex-1"
              loading={lockBusy}
              leading={<Lock className="h-4 w-4" />}
              onClick={() => void confirmUpiLock()}
            >
              Lock UPI ID
            </Button>
          </div>
        }
      >
        <div className="space-y-3 pb-2">
          {lockConfirmError ? (
            <p
              role="alert"
              className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700"
            >
              {lockConfirmError}
            </p>
          ) : null}
          <ul className="list-disc space-y-2 pl-5 text-[15px] leading-snug text-ink-secondary">
            <li>
              Payments keep going to your current UPI ID
              {currentUpiId ? (
                <>
                  {" "}
                  <strong className="text-ink-primary">{currentUpiId}</strong>
                </>
              ) : null}
              . Locking does not stop payments or redirect them anywhere.
            </li>
            <li>
              The UPI ID and UPI name cannot be changed until you unlock it —
              any change is refused.
            </li>
            <li>
              Unlocking needs a fresh confirmation that it is you (password,
              passkey or authenticator code). A new UPI ID then still waits
              24 hours before it takes effect, as usual.
            </li>
          </ul>
          {upiPendingActivatesAt ? (
            <p className="spatial-banner rounded-xl bg-attention-50 border-attention-200 px-3 py-2 text-[13px] text-attention-700">
              A UPI change is already waiting to activate on{" "}
              {formatDateTime(upiPendingActivatesAt)}. Locking does not cancel
              it — cancel that change separately if you do not recognise it.
            </p>
          ) : null}
          {upiChangedAt ? (
            <p className="text-[13px] text-ink-muted">
              Current UPI last changed {formatDate(upiChangedAt)}. Not you?
              Locking now stops any further change.
            </p>
          ) : null}
        </div>
      </AdaptiveSheet>

      <UpiStepupSheet
        open={stepupOpen}
        onOpenChange={setStepupOpen}
        merchantId={merchantId}
        onVerified={(token) => void onStepupVerified(token)}
      />
    </div>
  );
}
