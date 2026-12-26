/**
 * Phone-calendar handoff for bookings: an .ics download (opens the phone's
 * calendar app) and a Google Calendar template link. Times are the exact
 * slot range the bill displays (`service_ends_at ?? ends_at`), converted to
 * UTC basic format — no timezone database needed on the client.
 */

export interface CalendarEvent {
  /** Stable per-booking id so re-downloads update rather than duplicate. */
  uid: string;
  title: string;
  /** ISO start/end (with offset or Z). */
  start: string;
  end: string;
  details?: string;
  location?: string;
}

function basicUtc(iso: string): string {
  const date = new Date(iso);
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function escapeIcs(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

export function googleCalendarUrl(event: CalendarEvent): string {
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.title,
    dates: `${basicUtc(event.start)}/${basicUtc(event.end)}`,
  });
  if (event.details) params.set("details", event.details);
  if (event.location) params.set("location", event.location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function icsFileName(event: CalendarEvent): string {
  const day = new Date(event.start).toISOString().slice(0, 10);
  return `${event.uid}-${day}.ics`;
}

export function downloadIcs(event: CalendarEvent): void {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MyStore//Bookings//EN",
    "BEGIN:VEVENT",
    `UID:${event.uid}@mystore`,
    `DTSTAMP:${basicUtc(new Date().toISOString())}`,
    `DTSTART:${basicUtc(event.start)}`,
    `DTEND:${basicUtc(event.end)}`,
    `SUMMARY:${escapeIcs(event.title)}`,
    ...(event.details ? [`DESCRIPTION:${escapeIcs(event.details)}`] : []),
    ...(event.location ? [`LOCATION:${escapeIcs(event.location)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  const blob = new Blob([lines.join("\r\n")], {
    type: "text/calendar;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = icsFileName(event);
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
