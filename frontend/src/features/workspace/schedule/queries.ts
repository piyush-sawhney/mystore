import { useQuery } from "@tanstack/react-query";

import { api } from "../../../api/client";

export interface ScheduleBooking {
  id: string;
  order_id: string;
  order_item_id: string;
  starts_at: string;
  ends_at: string;
  service_ends_at?: string | null;
  booking_status: string;
  seats_booked: number;
  resource_name?: string | null;
  order_number: string;
  order_status: string;
  buyer_name?: string | null;
  buyer_phone?: string | null;
  public_token?: string | null;
  item_name?: string | null;
}

export interface ScheduleBlock {
  id: string;
  starts_at: string;
  ends_at: string;
  block_note?: string | null;
  resource_id?: string | null;
}

export interface SchedulePayload {
  date: string;
  timezone: string;
  bookings: ScheduleBooking[];
  blocks: ScheduleBlock[];
  resources: Array<{ id: string; name: string; max_capacity: number; is_active?: boolean }>;
}

export interface MonthScheduleDay {
  date: string;
  bookings: number;
  blocks: number;
}

export interface MonthSchedulePayload {
  month: string;
  timezone: string;
  days: MonthScheduleDay[];
}

/** One day of appointments and blocked time (the timeline + calendar agenda). */
export function useDaySchedule(merchantId: string, day: string) {
  return useQuery({
    queryKey: ["schedule", merchantId, day],
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/schedule", {
        params: { path: { merchant_id: merchantId }, query: { date: day } },
      });
      if (error) throw error;
      return data as unknown as SchedulePayload;
    },
  });
}

/** Per-day counts for the month calendar, in one request. */
export function useMonthSchedule(merchantId: string, monthKey: string) {
  return useQuery({
    queryKey: ["schedule", merchantId, "month", monthKey],
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/schedule/month", {
        params: { path: { merchant_id: merchantId }, query: { month: monthKey } },
      });
      if (error) throw error;
      return data as unknown as MonthSchedulePayload;
    },
  });
}

export type ScheduleEntry =
  | { kind: "booking"; startsAt: number; booking: ScheduleBooking }
  | { kind: "block"; startsAt: number; block: ScheduleBlock };

/** Bookings and blocks merged in start order. */
export function scheduleEntries(payload?: SchedulePayload): ScheduleEntry[] {
  return [
    ...(payload?.bookings ?? []).map(
      (booking): ScheduleEntry => ({
        kind: "booking",
        startsAt: new Date(booking.starts_at).getTime(),
        booking,
      }),
    ),
    ...(payload?.blocks ?? []).map(
      (block): ScheduleEntry => ({
        kind: "block",
        startsAt: new Date(block.starts_at).getTime(),
        block,
      }),
    ),
  ].sort((left, right) => left.startsAt - right.startsAt);
}
