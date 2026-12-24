import { describe, expect, it } from "vitest";
import { parseIcs } from "@/lib/calendar";

const ics = (start: string, rule: string) =>
  [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "UID:1",
    "SUMMARY:Evento",
    `DTSTART:${start}T100000`,
    `RRULE:${rule}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

const dates = (text: string, from: string, to: string) =>
  parseIcs(text, from, to).map((e) => e.date);

describe("recurring calendar events", () => {
  it("handles the second Tuesday of each month", () => {
    const text = ics("20260113", "FREQ=MONTHLY;BYDAY=2TU");
    expect(dates(text, "2026-02-01", "2026-03-31")).toEqual(["2026-02-10", "2026-03-10"]);
  });

  it("handles the last Friday and the last weekday", () => {
    expect(dates(ics("20260130", "FREQ=MONTHLY;BYDAY=-1FR"), "2026-02-01", "2026-02-28")).toEqual([
      "2026-02-27",
    ]);
    const lastWeekday = ics("20260130", "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1");
    expect(dates(lastWeekday, "2026-05-01", "2026-05-31")).toEqual(["2026-05-29"]);
  });

  it("limits daily events to the listed weekdays", () => {
    const text = ics("20260105", "FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR");
    expect(dates(text, "2026-01-09", "2026-01-12")).toEqual(["2026-01-09", "2026-01-12"]);
  });

  it("handles the last day of the month", () => {
    const text = ics("20260131", "FREQ=MONTHLY;BYMONTHDAY=-1");
    expect(dates(text, "2026-02-01", "2026-04-30")).toEqual([
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
    ]);
  });

  it("keeps plain monthly and yearly events on their start date", () => {
    expect(dates(ics("20260115", "FREQ=MONTHLY"), "2026-03-01", "2026-03-31")).toEqual([
      "2026-03-15",
    ]);
    expect(dates(ics("20250704", "FREQ=YEARLY"), "2026-01-01", "2026-12-31")).toEqual([
      "2026-07-04",
    ]);
  });
});

describe("multi-day calendar events", () => {
  const span = (start: string, end: string, extra: string[] = []) =>
    [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "UID:2",
      "SUMMARY:Viagem",
      `DTSTART;VALUE=DATE:${start}`,
      `DTEND;VALUE=DATE:${end}`,
      ...extra,
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

  it("lists every day, marking the later ones", () => {
    const events = parseIcs(span("20260110", "20260113"), "2026-01-11", "2026-01-20");
    expect(events.map((e) => [e.date, e.continued, e.id])).toEqual([
      ["2026-01-11", true, "2|2026-01-10"],
      ["2026-01-12", true, "2|2026-01-10"],
    ]);
  });

  it("includes a repeating occurrence that started before the range", () => {
    const text = span("20260105", "20260107", ["RRULE:FREQ=WEEKLY"]);
    expect(dates(text, "2026-01-13", "2026-01-19")).toEqual(["2026-01-13", "2026-01-19"]);
  });
});
