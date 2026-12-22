import { Download, Share2 } from "lucide-react";
import { QRCodeCanvas } from "qrcode.react";
import { useCallback, useEffect, useRef, useState } from "react";

import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { APP_DOMAIN } from "../../lib/brand";
import { cn } from "../../lib/utils";

/**
 * Client-side poster studio: QR standee + WhatsApp status card in a few
 * JSON theme presets. Everything is drawn on <canvas>; the server renders
 * nothing and stores nothing.
 */
type PosterKind = "standee" | "status";

interface PosterItem {
  name: string;
  priceLabel: string;
}

interface PosterGeneratorModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shopName: string;
  shopSlug: string;
  tagline?: string | null;
  items?: PosterItem[];
}

interface Preset {
  label: string;
  bg: string;
  ink: string;
  accent: string;
  soft: string;
}

// Pure JSON draw configs - adding a festival needs no image asset.
const PRESETS: Record<string, Preset> = {
  warm: { label: "Warm Paper", bg: "#faf8f5", ink: "#1c1917", accent: "#0f5c5c", soft: "#f3efe8" },
  diwali: { label: "Diwali", bg: "#fff7ed", ink: "#431407", accent: "#9a3412", soft: "#ffedd5" },
  rakhi: { label: "Celebration", bg: "#fdf2f8", ink: "#500724", accent: "#9d174d", soft: "#fce7f3" },
  weekend: { label: "Weekend Offer", bg: "#ecfdf5", ink: "#052e16", accent: "#15803d", soft: "#dcfce7" },
};

function wrap(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 3,
): number {
  const words = text.split(/\s+/).filter(Boolean);
  let line = "";
  let lines = 0;
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      ctx.fillText(line, x, y + lines * lineHeight);
      lines += 1;
      line = word;
      if (lines >= maxLines) break;
    } else {
      line = next;
    }
  }
  if (lines < maxLines && line) {
    ctx.fillText(line, x, y + lines * lineHeight);
    lines += 1;
  }
  return lines;
}

export function PosterGeneratorModal({
  open,
  onOpenChange,
  shopName,
  shopSlug,
  tagline,
  items = [],
}: PosterGeneratorModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [kind, setKind] = useState<PosterKind>("standee");
  const [presetKey, setPresetKey] = useState("warm");
  const [ready, setReady] = useState(false);
  const shopUrl = `https://${APP_DOMAIN.replace(/^https?:\/\//, "")}/${shopSlug}`;

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const qr = document.getElementById("poster-qr-canvas") as HTMLCanvasElement | null;
    if (!canvas || !qr) return;
    const preset = PRESETS[presetKey] ?? PRESETS.warm;
    const width = 1080;
    const height = kind === "standee" ? 1350 : 1920;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = preset.bg;
    ctx.fillRect(0, 0, width, height);
    ctx.textAlign = "center";
    ctx.fillStyle = preset.accent;
    ctx.fillRect(0, 0, width, 18);

    if (kind === "standee") {
      ctx.font = "600 34px Inter, sans-serif";
      ctx.fillStyle = preset.accent;
      ctx.fillText("SCAN · ORDER · PAY", width / 2, 150);
      ctx.font = "600 92px Outfit, sans-serif";
      ctx.fillStyle = preset.ink;
      const nameLines = wrap(ctx, shopName, width / 2, 300, 880, 104, 2);
      ctx.font = "400 38px Inter, sans-serif";
      ctx.fillStyle = preset.ink;
      ctx.globalAlpha = 0.7;
      wrap(ctx, tagline || "Your neighbourhood shop, now online", width / 2, 300 + nameLines * 104 + 30, 780, 52, 2);
      ctx.globalAlpha = 1;

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.roundRect(240, 600, 600, 600, 36);
      ctx.fill();
      ctx.drawImage(qr, 290, 650, 500, 500);
      ctx.font = "500 32px Inter, sans-serif";
      ctx.fillStyle = preset.accent;
      ctx.fillText(shopUrl.replace(/^https?:\/\//, ""), width / 2, 1260);
      ctx.font = "400 26px Inter, sans-serif";
      ctx.fillStyle = preset.ink;
      ctx.globalAlpha = 0.6;
      ctx.fillText(`Scan to order or book · Powered by ${APP_DOMAIN}`, width / 2, 1310);
    } else {
      ctx.fillStyle = preset.soft;
      ctx.beginPath();
      ctx.roundRect(60, 90, width - 120, height - 180, 44);
      ctx.fill();

      ctx.font = "500 30px Inter, sans-serif";
      ctx.fillStyle = preset.accent;
      ctx.fillText("TODAY AT", width / 2, 190);
      ctx.font = "600 84px Outfit, sans-serif";
      ctx.fillStyle = preset.ink;
      const nameLines = wrap(ctx, shopName, width / 2, 300, 860, 96, 2);

      ctx.font = "400 34px Inter, sans-serif";
      ctx.fillStyle = preset.ink;
      ctx.globalAlpha = 0.7;
      wrap(ctx, tagline || "Fresh stock · Open for orders", width / 2, 330 + nameLines * 96, 760, 48, 2);
      ctx.globalAlpha = 1;

      let y = 620;
      const shown = items.slice(0, 3);
      if (shown.length === 0) {
        ctx.font = "500 46px Inter, sans-serif";
        ctx.fillStyle = preset.accent;
        ctx.fillText("Open for orders today", width / 2, y);
        y += 80;
      }
      for (const item of shown) {
        ctx.font = "500 44px Inter, sans-serif";
        ctx.fillStyle = preset.ink;
        ctx.textAlign = "left";
        wrap(ctx, item.name, 150, y, 600, 52, 1);
        ctx.textAlign = "right";
        ctx.fillStyle = preset.accent;
        ctx.fillText(item.priceLabel, width - 150, y);
        ctx.textAlign = "center";
        ctx.strokeStyle = preset.accent;
        ctx.globalAlpha = 0.2;
        ctx.beginPath();
        ctx.moveTo(150, y + 34);
        ctx.lineTo(width - 150, y + 34);
        ctx.stroke();
        ctx.globalAlpha = 1;
        y += 110;
      }

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.roundRect(340, 1350, 400, 400, 28);
      ctx.fill();
      ctx.drawImage(qr, 375, 1385, 330, 330);
      ctx.font = "400 26px Inter, sans-serif";
      ctx.fillStyle = preset.accent;
      ctx.fillText(shopUrl.replace(/^https?:\/\//, ""), width / 2, 1810);
      ctx.fillStyle = preset.ink;
      ctx.globalAlpha = 0.6;
      ctx.fillText(`Powered by ${APP_DOMAIN}`, width / 2, 1850);
    }
    setReady(true);
  }, [kind, presetKey, JSON.stringify(items), shopName, shopSlug, shopUrl, tagline]);

  useEffect(() => {
    if (!open) return;
    setReady(false);
    const timer = window.setTimeout(draw, 80);
    return () => window.clearTimeout(timer);
  }, [open, draw]);

  const toBlob = () =>
    new Promise<Blob | null>((resolve) => {
      canvasRef.current?.toBlob((blob) => resolve(blob), "image/png");
    });

  const download = async () => {
    const blob = await toBlob();
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${shopSlug}-${kind}.png`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const share = async () => {
    const blob = await toBlob();
    if (!blob) return;
    const file = new File([blob], `${shopSlug}-${kind}.png`, { type: "image/png" });
    if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: shopName });
    } else {
      await download();
    }
  };

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Share your shop"
      description="Made on your phone - nothing is uploaded or stored."
      footer={
        <div className="flex w-full gap-2">
          <Button variant="secondary" className="flex-1" leading={<Download className="h-4 w-4" />} onClick={() => void download()}>
            Download
          </Button>
          <Button className="flex-1" leading={<Share2 className="h-4 w-4" />} disabled={!ready} onClick={() => void share()}>
            Share
          </Button>
        </div>
      }
    >
      <div className="space-y-3 pb-2">
        <div className="flex gap-1.5">
          {(
            [
              ["standee", "Counter QR"],
              ["status", "Status card"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              onClick={() => setKind(value)}
              className={cn(
                "min-h-10 flex-1 rounded-full border px-3 text-[13px] font-medium",
                kind === value
                  ? "border-brand-600 bg-brand-50 text-brand-700"
                  : "border-border-subtle text-ink-secondary",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(PRESETS).map(([key, preset]) => (
            <button
              key={key}
              onClick={() => setPresetKey(key)}
              className={cn(
                "min-h-9 rounded-full border px-3 text-[12px]",
                presetKey === key ? "border-brand-600 bg-brand-50" : "border-border-subtle",
              )}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <canvas ref={canvasRef} className="w-full rounded-xl border border-border-subtle" />

        <div className="hidden">
          <QRCodeCanvas id="poster-qr-canvas" value={shopUrl} size={512} level="M" marginSize={2} />
        </div>
      </div>
    </AdaptiveSheet>
  );
}
