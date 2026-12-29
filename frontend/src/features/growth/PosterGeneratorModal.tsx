import { Download, Share2 } from "lucide-react";
import { QRCodeCanvas } from "qrcode.react";
import { useCallback, useEffect, useRef, useState } from "react";

import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { APP_BASE_URL, APP_NAME } from "../../lib/brand";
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
  logoUrl?: string | null;
  initialKind?: PosterKind;
  /**
   * When opened from the sharing hub, the back control returns to the
   * sharing options instead of closing everything.
   */
  backToLabel?: string;
  /** Explicit back action; when omitted, back closes this sheet. */
  onBack?: () => void;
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
  graphite: { label: "Graphite", bg: "#ffffff", ink: "#11151c", accent: "#2f446e", soft: "#eef1f5" },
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

function loadCanvasImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

export function PosterGeneratorModal({
  open,
  onOpenChange,
  shopName,
  shopSlug,
  tagline,
  items = [],
  logoUrl,
  initialKind = "standee",
  backToLabel,
  onBack,
}: PosterGeneratorModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [kind, setKind] = useState<PosterKind>("standee");
  const [presetKey, setPresetKey] = useState("graphite");
  const [ready, setReady] = useState(false);
  const [logoWarning, setLogoWarning] = useState(false);
  const [shareError, setShareError] = useState("");
  const shopUrl = `${APP_BASE_URL}/${shopSlug}`;

  const draw = useCallback(async () => {
    const canvas = canvasRef.current;
    const qr = document.getElementById("poster-qr-canvas") as HTMLCanvasElement | null;
    if (!canvas || !qr) return;
    const logo = logoUrl ? await loadCanvasImage(logoUrl) : null;
    setLogoWarning(Boolean(logoUrl && !logo));
    const preset = PRESETS[presetKey] ?? PRESETS.graphite;
    const width = 1080;
    const isStatus = kind === "status";
    const height = isStatus ? 1920 : 1350;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const cx = width / 2;

    // Centred label pill (accent fill, white text) drawn from its top edge.
    const pill = (text: string, top: number) => {
      const font = "600 30px Inter, sans-serif";
      ctx.font = font;
      const pillW = ctx.measureText(text).width + 64;
      const pillH = 54;
      ctx.fillStyle = preset.accent;
      ctx.beginPath();
      ctx.roundRect(cx - pillW / 2, top, pillW, pillH, pillH / 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, cx, top + pillH / 2 + 1);
      ctx.textBaseline = "alphabetic";
      return top + pillH;
    };

    // Shop logo in a white-ringed circle, centred. Returns its bottom edge.
    const drawLogo = (centreY: number, radius: number) => {
      if (!logo) return centreY - radius;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, centreY, radius, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(logo, cx - radius, centreY - radius, radius * 2, radius * 2);
      ctx.restore();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(cx, centreY, radius, 0, Math.PI * 2);
      ctx.stroke();
      return centreY + radius;
    };

    const softCircle = (x: number, y: number, r: number) => {
      ctx.globalAlpha = 0.08;
      ctx.fillStyle = preset.accent;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    };

    // White QR card, centred in the space between `top` and `limitBottom`.
    const drawQrCard = (top: number, limitBottom: number, maxSize: number) => {
      const available = Math.max(320, limitBottom - top);
      const boxSize = Math.min(maxSize, available);
      const boxX = cx - boxSize / 2;
      const boxY = top + (available - boxSize) / 2;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxSize, boxSize, 40);
      ctx.fill();
      const qrInset = boxSize * 0.08;
      ctx.drawImage(qr, boxX + qrInset, boxY + qrInset, boxSize - qrInset * 2, boxSize - qrInset * 2);
      return boxY + boxSize;
    };

    const drawFooter = (urlBaseline: number) => {
      ctx.textAlign = "center";
      ctx.font = "600 36px Inter, sans-serif";
      ctx.fillStyle = preset.accent;
      ctx.fillText(shopUrl.replace(/^https?:\/\//, ""), cx, urlBaseline);
      ctx.font = "400 26px Inter, sans-serif";
      ctx.fillStyle = preset.ink;
      ctx.globalAlpha = 0.55;
      ctx.fillText(`Powered by ${APP_NAME}`, cx, urlBaseline + 52);
      ctx.globalAlpha = 1;
    };

    if (!isStatus) {
      // Counter standee: pill, logo, name, tagline, QR card, link footer.
      ctx.fillStyle = preset.bg;
      ctx.fillRect(0, 0, width, height);
      softCircle(width - 60, 140, 280);
      softCircle(40, height - 80, 240);
      ctx.fillStyle = preset.accent;
      ctx.fillRect(0, 0, width, 18);

      let cursor = pill("SCAN · ORDER · PAY", 72);
      if (logo) cursor = drawLogo(cursor + 104, 62) + 8;

      const nameBaseline = cursor + 108;
      ctx.textAlign = "center";
      ctx.font = "600 92px Outfit, sans-serif";
      ctx.fillStyle = preset.ink;
      const nameLines = wrap(ctx, shopName, cx, nameBaseline, 880, 104, 2);

      const taglineBaseline = nameBaseline + nameLines * 104 + 48;
      ctx.font = "400 38px Inter, sans-serif";
      ctx.globalAlpha = 0.7;
      const taglineLines =
        wrap(ctx, tagline || "Your neighbourhood shop, now online", cx, taglineBaseline, 780, 50, 2) || 1;
      ctx.globalAlpha = 1;
      const taglineBottom = taglineBaseline + (taglineLines - 1) * 50;

      const urlBaseline = height - 104;
      drawQrCard(taglineBottom + 44, urlBaseline - 72, 620);
      drawFooter(urlBaseline);
    } else {
      // WhatsApp status card: soft panel, today's picks in a white card,
      // then a call-to-action pill above the QR card.
      ctx.fillStyle = preset.bg;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = preset.soft;
      ctx.beginPath();
      ctx.roundRect(56, 56, width - 112, height - 112, 48);
      ctx.fill();
      softCircle(width - 120, 180, 260);
      ctx.fillStyle = preset.accent;
      ctx.fillRect(0, 0, width, 18);

      let cursor = pill("TODAY AT", 118);
      if (logo) cursor = drawLogo(cursor + 96, 64) + 8;

      const nameBaseline = cursor + 100;
      ctx.textAlign = "center";
      ctx.font = "600 84px Outfit, sans-serif";
      ctx.fillStyle = preset.ink;
      const nameLines = wrap(ctx, shopName, cx, nameBaseline, 860, 96, 2);

      const taglineBaseline = nameBaseline + nameLines * 96 + 44;
      ctx.font = "400 36px Inter, sans-serif";
      ctx.globalAlpha = 0.7;
      const taglineLines =
        wrap(ctx, tagline || "Fresh stock · Open for orders", cx, taglineBaseline, 760, 48, 2) || 1;
      ctx.globalAlpha = 1;
      const taglineBottom = taglineBaseline + (taglineLines - 1) * 48;

      // Today's picks in a white card sized to the rows it holds.
      const shown = items.slice(0, 3);
      const rowH = 104;
      const cardPadY = 34;
      const cardX = 100;
      const cardW = width - cardX * 2;
      const cardTop = taglineBottom + 58;
      const cardH = cardPadY * 2 + Math.max(1, shown.length) * rowH;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.roundRect(cardX, cardTop, cardW, cardH, 36);
      ctx.fill();
      ctx.textBaseline = "alphabetic";
      if (shown.length === 0) {
        ctx.textAlign = "center";
        ctx.font = "500 44px Inter, sans-serif";
        ctx.fillStyle = preset.accent;
        ctx.fillText("Open for orders today", cx, cardTop + cardPadY + rowH / 2 + 16);
      } else {
        shown.forEach((item, index) => {
          const rowBaseline = cardTop + cardPadY + index * rowH + rowH / 2 + 16;
          ctx.textAlign = "left";
          ctx.font = "500 44px Inter, sans-serif";
          ctx.fillStyle = preset.ink;
          wrap(ctx, item.name, cardX + 50, rowBaseline, 560, 52, 1);
          ctx.textAlign = "right";
          ctx.font = "600 44px Inter, sans-serif";
          ctx.fillStyle = preset.accent;
          ctx.fillText(item.priceLabel, cardX + cardW - 50, rowBaseline);
          if (index < shown.length - 1) {
            ctx.strokeStyle = preset.accent;
            ctx.globalAlpha = 0.25;
            ctx.beginPath();
            ctx.moveTo(cardX + 50, rowBaseline + rowH / 2 - 8);
            ctx.lineTo(cardX + cardW - 50, rowBaseline + rowH / 2 - 8);
            ctx.stroke();
            ctx.globalAlpha = 1;
          }
        });
      }

      const ctaBottom = pill("Scan the QR to order", cardTop + cardH + 40);
      const urlBaseline = height - 172;
      drawQrCard(ctaBottom + 44, urlBaseline - 72, 460);
      drawFooter(urlBaseline);
    }
    setReady(true);
  }, [kind, presetKey, JSON.stringify(items), shopName, shopSlug, shopUrl, tagline, logoUrl]);

  useEffect(() => {
    if (!open) return;
    setReady(false);
    setKind(initialKind);
    setLogoWarning(false);
    setShareError("");
  }, [open, initialKind]);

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
    if (!blob) {
      setShareError("Could not create the image. Please try again.");
      return;
    }
    setShareError("");
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${shopSlug}-${kind}.png`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const share = async () => {
    setShareError("");
    const blob = await toBlob();
    if (!blob) {
      setShareError("Could not create the image. Please try again.");
      return;
    }
    const file = new File([blob], `${shopSlug}-${kind}.png`, { type: "image/png" });
    if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: shopName });
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          setShareError("Could not open sharing. Download the image to share it manually.");
        }
      }
    } else {
      await download();
    }
  };

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={kind === "status" ? "Share shop card" : "Create shop poster"}
      description={
        kind === "status"
          ? "Your branded status image is ready. Choose Status in the share menu."
          : "Made on your phone - nothing is uploaded or stored."
      }
      closeLabel={backToLabel}
      closeIcon={backToLabel || onBack ? "back" : "close"}
      onBack={
        backToLabel || onBack
          ? (onBack ?? (() => onOpenChange(false)))
          : undefined
      }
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
              ["standee", "Counter poster"],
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
        <div role="group" aria-label="Card color palette" className="flex flex-wrap gap-2">
          {Object.entries(PRESETS).map(([key, preset]) => (
            <button
              type="button"
              key={key}
              onClick={() => setPresetKey(key)}
              aria-label={preset.label}
              aria-pressed={presetKey === key}
              title={preset.label}
              className={cn(
                "grid h-10 w-14 grid-cols-3 gap-0.5 overflow-hidden rounded-lg border-2 p-1 transition-shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600",
                presetKey === key
                  ? "ring-2 ring-brand-200"
                  : "hover:ring-2 hover:ring-border-subtle",
              )}
              style={{ borderColor: preset.accent }}
            >
              <span
                aria-hidden="true"
                className="rounded-sm"
                style={{ backgroundColor: preset.bg }}
              />
              <span
                aria-hidden="true"
                className="rounded-sm"
                style={{ backgroundColor: preset.soft }}
              />
              <span
                aria-hidden="true"
                className="rounded-sm"
                style={{ backgroundColor: preset.accent }}
              />
            </button>
          ))}
        </div>

        <canvas
          ref={canvasRef}
          className={cn(
            "mx-auto block w-full rounded-xl border border-border-subtle",
            kind === "status" ? "max-w-[300px]" : "max-w-[340px]",
          )}
        />
        {logoWarning ? (
          <p className="spatial-banner rounded-xl bg-attention-50 border-attention-200 px-3 py-2 text-[12px] text-attention-700">
            The shop logo could not be loaded, so this card was created without it.
          </p>
        ) : null}
        {shareError ? (
          <p role="alert" className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[12px] text-danger-700">
            {shareError}
          </p>
        ) : null}

        <div className="hidden">
          <QRCodeCanvas id="poster-qr-canvas" value={shopUrl} size={512} level="M" marginSize={2} />
        </div>
      </div>
    </AdaptiveSheet>
  );
}
