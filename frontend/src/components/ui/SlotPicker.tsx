import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { api } from "../../api/client";
import { formatDateTime } from "../../lib/utils";
import { SlotCalendar } from "./SlotCalendar";
import { formatSlotRange, groupSlotsByDay, timeZoneLabel } from "../../lib/slots";

export interface PickedSlot {
  startsAt: string;
  endsAt: string;
}

/**
 * Two-step slot picker for the workspace order editors: pick a day, then a
 * time. Uses the same availability engine as the storefront, so hours, blocks,
 * seats and lead time all agree.
 */
export function SlotPicker({
  merchantId,
  itemId,
  variantId,
  modifierIds,
  qty = 1,
  days = 60,
  value,
  onChange,
}: {
  merchantId: string;
  itemId: string;
  variantId?: string | null;
  modifierIds?: string[];
  qty?: number;
  days?: number;
  value: PickedSlot | null;
  onChange: (slot: PickedSlot | null) => void;
}) {
  const sortedModifiers = [...(modifierIds ?? [])].sort().join(",");
  const [day, setDay] = useState<string | null>(null);
  const [month, setMonth] = useState(() => new Date());
  const slots = useQuery({
    queryKey: ["item-slots", merchantId, itemId, variantId, qty, days, sortedModifiers],
    queryFn: async () => {
      const { data, error } = await api.GET(
        "/api/v1/m/{merchant_id}/catalog/items/{item_id}/slots",
        {
          params: {
            path: { merchant_id: merchantId, item_id: itemId },
            query: {
              days,
              qty,
              ...(variantId ? { variant_id: variantId } : {}),
              ...(sortedModifiers ? { modifier_ids: sortedModifiers } : {}),
            },
          },
        },
      );
      if (error) throw error;
      return data as unknown as {
        slots: Array<{
          starts_at: string;
          ends_at: string;
          session_ends_at?: string;
          remaining: number;
        }>;
        timezone?: string;
      };
    },
  });

  const timezone = slots.data?.timezone;
  const zone = timeZoneLabel(timezone);
  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg bg-brand-50 px-2 py-1">
        <span className="text-[11px] font-medium text-brand-700">
          {formatDateTime(value.startsAt, timezone)}
        </span>
        <button
          type="button"
          className="shrink-0 text-[11px] text-brand-700 underline"
          onClick={() => onChange(null)}
        >
          Change
        </button>
      </div>
    );
  }
  if (slots.isLoading) {
    return <p className="text-[11px] text-ink-muted">Loading times…</p>;
  }
  if (slots.isError) {
    return <p className="text-[11px] text-danger-700">Could not load times.</p>;
  }
  const slotDays = groupSlotsByDay(slots.data?.slots ?? []);
  if (!slotDays.length) {
    return (
      <p className="text-[11px] text-ink-muted">
        No open slots. Set opening hours in Settings.
      </p>
    );
  }
  const activeDay = slotDays.find((entry) => entry.day === day) ?? slotDays[0];
  return (
    <div className="space-y-1.5">
      <SlotCalendar
        days={slotDays}
        activeDay={activeDay.day}
        month={month}
        onMonthChange={setMonth}
        onPick={setDay}
      />
      {zone ? <p className="text-[10px] text-ink-muted">Times in {zone}</p> : null}
      <div className="flex flex-wrap gap-1">
        {activeDay.slots.map((slot) => (
          <button
            key={slot.starts_at}
            type="button"
            onClick={() => onChange({ startsAt: slot.starts_at, endsAt: slot.ends_at })}
            className="rounded-full border border-border-strong bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-surface-subtle"
          >
            {formatSlotRange(slot.starts_at, slot.session_ends_at ?? slot.ends_at, timezone)}
          </button>
        ))}
      </div>
    </div>
  );
}
