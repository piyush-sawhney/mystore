import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, Clock, Trash2, X } from "lucide-react";
import { useState } from "react";

import { api, errorMessage } from "../../../api/client";
import { AdaptiveSheet } from "../../../components/ui/AdaptiveSheet";
import { Button } from "../../../components/ui/Button";
import { TextArea, TextInput } from "../../../components/ui/Field";
import { formatDate, formatDateTime } from "../../../lib/utils";
import { DateStripBar, toLocalIso } from "./DateStripBar";

interface ScheduleBooking {
  id: string;
  order_id: string;
  order_item_id: string;
  starts_at: string;
  ends_at: string;
  booking_status: string;
  seats_booked: number;
  resource_name?: string | null;
  order_number: string;
  order_status: string;
  buyer_name?: string | null;
  buyer_phone?: string | null;
  item_name?: string | null;
}

interface ScheduleBlock {
  id: string;
  starts_at: string;
  ends_at: string;
  block_note?: string | null;
  resource_id?: string | null;
}

interface SchedulePayload {
  date: string;
  timezone: string;
  bookings: ScheduleBooking[];
  blocks: ScheduleBlock[];
  resources: Array<{ id: string; name: string; max_capacity: number }>;
}

const pad = (value: number) => String(value).padStart(2, "0");

/** ISO timestamp -> value for <input type="datetime-local">. */
function toLocalInput(value: string | Date): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function timeLabel(value: string): string {
  return new Date(value).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}

function gapLabel(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} hr ${rest} min` : `${hours} hr`;
}

type TimelineEntry =
  | { kind: "booking"; startsAt: number; booking: ScheduleBooking }
  | { kind: "block"; startsAt: number; block: ScheduleBlock };

/**
 * Chronological day timeline with tappable free gaps, Block Time and 1-tap
 * Reschedule. Surfaces automatically for merchants with exact-slot items.
 */
export function DailyTimelineView({
  merchantId,
  initialDay,
}: {
  merchantId: string;
  initialDay?: string;
}) {
  const queryClient = useQueryClient();
  const [day, setDay] = useState(initialDay ?? toLocalIso(new Date()));
  const [block, setBlock] = useState<{ starts: string; ends: string; note: string } | null>(null);
  const [move, setMove] = useState<ScheduleBooking | null>(null);
  const [moveStart, setMoveStart] = useState("");
  const [moveMinutes, setMoveMinutes] = useState("45");
  const [moved, setMoved] = useState<{ phone: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const schedule = useQuery({
    queryKey: ["schedule", merchantId, day],
    queryFn: async () => {
      const { data, error: apiError } = await api.GET("/api/v1/m/{merchant_id}/schedule", {
        params: { path: { merchant_id: merchantId }, query: { date: day } },
      });
      if (apiError) throw apiError;
      return data as unknown as SchedulePayload;
    },
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["schedule", merchantId] });

  const openBlock = (startsAt: Date, minutes: number) => {
    setError("");
    setBlock({
      starts: toLocalInput(startsAt),
      ends: toLocalInput(new Date(startsAt.getTime() + minutes * 60000)),
      note: "",
    });
  };

  const saveBlock = async () => {
    if (!block) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST("/api/v1/m/{merchant_id}/schedule/block", {
        params: { path: { merchant_id: merchantId } },
        body: {
          starts_at: new Date(block.starts).toISOString(),
          ends_at: new Date(block.ends).toISOString(),
          note: block.note.trim() || null,
        },
      });
      if (apiError) throw apiError;
      setBlock(null);
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const removeBlock = async (blockId: string) => {
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.DELETE(
        "/api/v1/m/{merchant_id}/schedule/block/{booking_id}",
        { params: { path: { merchant_id: merchantId, booking_id: blockId } } },
      );
      if (apiError) throw apiError;
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const openMove = (booking: ScheduleBooking) => {
    setError("");
    setMove(booking);
    setMoveStart(toLocalInput(booking.starts_at));
    setMoveMinutes(
      String(
        Math.max(
          5,
          Math.round(
            (new Date(booking.ends_at).getTime() - new Date(booking.starts_at).getTime()) / 60000,
          ),
        ),
      ),
    );
  };

  const saveMove = async () => {
    if (!move) return;
    setBusy(true);
    setError("");
    try {
      const starts = new Date(moveStart);
      const ends = new Date(starts.getTime() + Number(moveMinutes || 0) * 60000);
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/orders/{order_id}/items/{order_item_id}/reschedule",
        {
          params: {
            path: {
              merchant_id: merchantId,
              order_id: move.order_id,
              order_item_id: move.order_item_id,
            },
          },
          body: { starts_at: starts.toISOString(), ends_at: ends.toISOString() },
        },
      );
      if (apiError) throw apiError;
      setMove(null);
      await refresh();
      if (move.buyer_phone) {
        setMoved({
          phone: move.buyer_phone,
          text:
            `Hi ${move.buyer_name ?? "there"}, your booking ${move.order_number} ` +
            `has a new time: ${new Date(starts).toLocaleString("en-IN")}.`,
        });
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const payload = schedule.data;
  const entries: TimelineEntry[] = [
    ...(payload?.bookings ?? []).map(
      (booking): TimelineEntry => ({
        kind: "booking",
        startsAt: new Date(booking.starts_at).getTime(),
        booking,
      }),
    ),
    ...(payload?.blocks ?? []).map(
      (blockRow): TimelineEntry => ({
        kind: "block",
        startsAt: new Date(blockRow.starts_at).getTime(),
        block: blockRow,
      }),
    ),
  ].sort((left, right) => left.startsAt - right.startsAt);

  return (
    <div className="space-y-3">
      <DateStripBar value={day} onChange={setDay} />

      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">{formatDate(`${day}T00:00`)}</h2>
        <Button
          variant="secondary"
          leading={<CalendarPlus className="h-4 w-4" />}
          onClick={() => openBlock(new Date(`${day}T10:00`), 60)}
        >
          Block Time
        </Button>
      </div>

      {error ? (
        <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
      ) : null}

      {moved ? (
        <div className="flex items-center gap-2 rounded-xl bg-positive-50 px-3 py-2 text-[13px] text-positive-700">
          <span className="min-w-0 flex-1">Rescheduled.</span>
          <a
            href={`https://wa.me/${moved.phone.replace(/\D/g, "")}?text=${encodeURIComponent(moved.text)}`}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 font-semibold underline"
          >
            WhatsApp update
          </a>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setMoved(null)}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full hover:bg-positive-50/60"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {schedule.isLoading ? <p className="text-sm text-ink-muted">Loading…</p> : null}

      {!schedule.isLoading && entries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border-strong p-6 text-center">
          <Clock className="mx-auto mb-2 h-6 w-6 text-ink-muted" />
          <p className="text-[15px] font-medium">Nothing booked</p>
          <p className="mt-1 text-[13px] text-ink-secondary">
            Appointments and blocked time for this day show up here.
          </p>
        </div>
      ) : null}

      <div className="space-y-1">
        {entries.map((entry, index) => {
          const previous = entries[index - 1];
          const previousEnd = previous
            ? new Date(
                previous.kind === "booking" ? previous.booking.ends_at : previous.block.ends_at,
              ).getTime()
            : null;
          const gap = previousEnd !== null ? entry.startsAt - previousEnd : 0;
          return (
            <div key={`${entry.kind}-${entry.kind === "booking" ? entry.booking.id : entry.block.id}`}>
              {previous && gap >= 15 * 60000 ? (
                <button
                  onClick={() => openBlock(new Date(previousEnd!), Math.min(60, gap / 60000))}
                  className="my-1 flex w-full items-center gap-2 rounded-lg border border-dashed border-border-subtle px-3 py-1.5 text-left text-[12px] text-ink-muted hover:bg-surface-subtle"
                >
                  <span className="w-14 shrink-0 text-right tabular-nums">
                    {timeLabel(new Date(previousEnd!).toISOString())}
                  </span>
                  Free gap · {gapLabel(gap)}
                  <span className="ml-auto font-medium text-brand-600">+ Block</span>
                </button>
              ) : null}

              {entry.kind === "booking" ? (
                <div className="flex gap-2">
                  <div className="w-14 shrink-0 pt-2 text-right text-[11px] font-medium tabular-nums text-ink-muted">
                    {timeLabel(entry.booking.starts_at)}
                  </div>
                  <button
                    onClick={() => openMove(entry.booking)}
                    className="min-w-0 flex-1 rounded-xl border border-border-subtle bg-surface p-3 text-left shadow-card hover:border-border-strong"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[15px] font-medium">
                        {entry.booking.item_name ?? "Booking"}
                      </p>
                      <span
                        className={
                          entry.booking.booking_status === "confirmed"
                            ? "shrink-0 rounded-full bg-positive-50 px-2 py-0.5 text-[11px] font-semibold text-positive-700"
                            : "shrink-0 rounded-full bg-attention-50 px-2 py-0.5 text-[11px] font-semibold text-attention-700"
                        }
                      >
                        {entry.booking.booking_status === "confirmed" ? "Confirmed" : "Requested"}
                      </span>
                    </div>
                    <p className="truncate text-[13px] text-ink-secondary">
                      {entry.booking.order_number}
                      {entry.booking.buyer_name ? ` · ${entry.booking.buyer_name}` : ""}
                    </p>
                    <p className="text-xs text-ink-muted">
                      {timeLabel(entry.booking.starts_at)} – {timeLabel(entry.booking.ends_at)} ·{" "}
                      {entry.booking.seats_booked} seat
                      {entry.booking.seats_booked === 1 ? "" : "s"}
                      {entry.booking.resource_name ? ` · ${entry.booking.resource_name}` : ""}
                    </p>
                  </button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <div className="w-14 shrink-0 pt-2 text-right text-[11px] font-medium tabular-nums text-ink-muted">
                    {timeLabel(entry.block.starts_at)}
                  </div>
                  <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-border-subtle bg-surface-subtle p-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-medium">
                        {entry.block.block_note || "Blocked"}
                      </p>
                      <p className="text-xs text-ink-muted">
                        {timeLabel(entry.block.starts_at)} – {timeLabel(entry.block.ends_at)}
                      </p>
                    </div>
                    <button
                      aria-label="Remove block"
                      disabled={busy}
                      onClick={() => void removeBlock(entry.block.id)}
                      className="grid h-9 w-9 place-items-center rounded-full text-ink-muted hover:bg-surface"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <AdaptiveSheet
        open={block !== null}
        onOpenChange={(open) => {
          if (!open) setBlock(null);
        }}
        title="Block time"
        description="Hide this window from customers and the slot picker."
        footer={
          <Button className="w-full" size="lg" loading={busy} onClick={() => void saveBlock()}>
            Block this time
          </Button>
        }
      >
        {block ? (
          <div className="space-y-3 pb-2">
            <TextInput
              label="Starts"
              type="datetime-local"
              value={block.starts}
              onChange={(event) =>
                setBlock((current) => (current ? { ...current, starts: event.target.value } : current))
              }
            />
            <TextInput
              label="Ends"
              type="datetime-local"
              value={block.ends}
              onChange={(event) =>
                setBlock((current) => (current ? { ...current, ends: event.target.value } : current))
              }
            />
            <TextArea
              label="Reason"
              hint="optional"
              rows={2}
              placeholder="Lunch break, personal errand…"
              value={block.note}
              onChange={(event) =>
                setBlock((current) => (current ? { ...current, note: event.target.value } : current))
              }
            />
          </div>
        ) : null}
      </AdaptiveSheet>

      <AdaptiveSheet
        open={move !== null}
        onOpenChange={(open) => {
          if (!open) setMove(null);
        }}
        title={move ? `Reschedule ${move.order_number}` : "Reschedule"}
        description={move?.item_name ?? undefined}
        footer={
          <Button className="w-full" size="lg" loading={busy} onClick={() => void saveMove()}>
            Save new time
          </Button>
        }
      >
        {move ? (
          <div className="space-y-3 pb-2">
            <p className="rounded-xl bg-surface-subtle px-3 py-2 text-[13px] text-ink-secondary">
              Currently {formatDateTime(move.starts_at)}
            </p>
            <TextInput
              label="New start"
              type="datetime-local"
              value={moveStart}
              onChange={(event) => setMoveStart(event.target.value)}
            />
            <TextInput
              label="Duration (minutes)"
              inputMode="numeric"
              value={moveMinutes}
              onChange={(event) => setMoveMinutes(event.target.value)}
            />
            {error ? (
              <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
                {error}
              </p>
            ) : null}
            <p className="flex items-center gap-1 text-xs text-ink-muted">
              <X className="h-3 w-3" /> Rescheduling releases the old slot immediately.
            </p>
          </div>
        ) : null}
      </AdaptiveSheet>
    </div>
  );
}
