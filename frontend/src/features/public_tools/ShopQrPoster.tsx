import { QrCode } from "lucide-react";
import { QRCodeCanvas } from "qrcode.react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { Button } from "../../components/ui/Button";
import { APP_DOMAIN, APP_NAME } from "../../lib/brand";
import { PosterGeneratorModal } from "../growth/PosterGeneratorModal";

/** Free, no-login counter QR poster maker - reuses the canvas poster engine. */
export function ShopQrPoster() {
  const [shopName, setShopName] = useState("My Shop");
  const [slug, setSlug] = useState("");
  const [tagline, setTagline] = useState("Scan to order or book");
  const [open, setOpen] = useState(false);

  const cleanSlug = slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const url = `https://${APP_DOMAIN.replace(/^https?:\/\//, "")}/${cleanSlug || "your-shop"}`;

  const inputClass =
    "mt-1 h-11 w-full rounded-xl border border-border-subtle bg-surface px-3 text-[15px] outline-none focus:ring-2 focus:ring-brand-200";

  return (
    <div className="min-h-dvh bg-canvas px-4 py-8 text-ink-primary">
      <div className="mx-auto max-w-xl">
        <header className="flex items-center justify-between">
          <Link to="/" className="text-[15px] font-semibold">
            {APP_NAME}
          </Link>
          <Link to="/signup" className="text-[13px] font-medium text-brand-600 underline">
            Create your shop
          </Link>
        </header>
        <h1 className="mt-8 text-3xl font-semibold tracking-tight">
          Free shop QR poster
        </h1>
        <p className="mt-2 text-[15px] text-ink-secondary">
          Make a printable counter standee or a WhatsApp status card. Generated on
          your phone - nothing is uploaded.
        </p>

        <div className="mt-6 grid gap-4 rounded-2xl border border-border-subtle bg-surface p-4 shadow-card sm:grid-cols-[1fr_auto]">
          <div className="space-y-3">
            <label className="block text-[13px] text-ink-secondary">
              Shop name
              <input className={inputClass} value={shopName} onChange={(e) => setShopName(e.target.value)} />
            </label>
            <label className="block text-[13px] text-ink-secondary">
              Shop link (slug)
              <div className="mt-1 flex items-center rounded-xl border border-border-subtle bg-surface pl-3 text-[13px] text-ink-muted">
                <span className="shrink-0">{APP_DOMAIN.replace(/^https?:\/\//, "")}/</span>
                <input
                  className="h-11 min-w-0 flex-1 bg-transparent px-1 text-[15px] text-ink-primary outline-none"
                  placeholder="your-shop"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                />
              </div>
            </label>
            <label className="block text-[13px] text-ink-secondary">
              Tagline
              <input className={inputClass} value={tagline} onChange={(e) => setTagline(e.target.value)} />
            </label>
            <Button
              className="w-full"
              leading={<QrCode className="h-4 w-4" />}
              disabled={!cleanSlug}
              onClick={() => setOpen(true)}
            >
              Create poster
            </Button>
          </div>
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl bg-surface-subtle p-4">
            <QRCodeCanvas value={url} size={144} level="M" marginSize={2} />
            <p className="max-w-[10rem] break-all text-center text-[11px] text-ink-muted">
              {url.replace(/^https?:\/\//, "")}
            </p>
          </div>
        </div>

        <div className="mt-8 rounded-2xl bg-brand-600 p-5 text-center text-white">
          <p className="text-[15px] font-medium">
            Save your items, track Khata & take WhatsApp orders automatically.
          </p>
          <Link
            to="/signup"
            className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-white px-4 text-[15px] font-medium text-brand-700"
          >
            Create your free shop in 60s →
          </Link>
        </div>
      </div>

      <PosterGeneratorModal
        open={open}
        onOpenChange={setOpen}
        shopName={shopName || "My Shop"}
        shopSlug={cleanSlug}
        tagline={tagline}
      />
    </div>
  );
}
