"use client";
import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const iso = (date: Date) => date.toISOString().slice(0, 10);
const monthStart = (value: string) => {
  const base = value ? new Date(`${value}T00:00:00Z`) : new Date();
  return new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), 1));
};

/**
 * One month of days for picking a single date, shading the days between `rangeStart` and `rangeEnd`.
 * Dates are YYYY-MM-DD strings in UTC, matching the native date inputs beside it.
 */
export function RangeCalendar({ label, value, rangeStart, rangeEnd, onChange }: { label: string; value: string; rangeStart: string; rangeEnd: string; onChange: (value: string) => void }) {
  const [view, setView] = useState(() => monthStart(value));
  const [shownFor, setShownFor] = useState(value);
  if (value !== shownFor) {
    // Typed or cleared dates move the calendar to their month.
    setShownFor(value);
    if (value) setView(monthStart(value));
  }
  const year = view.getUTCFullYear(), month = view.getUTCMonth();
  const offset = (view.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const today = iso(new Date());
  const title = view.toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
  const step = (delta: number) => setView(new Date(Date.UTC(year, month + delta, 1)));
  return (
    <div className="range-calendar" role="group" aria-label={`${label} calendar`}>
      <div className="range-calendar-head">
        <button type="button" className="range-calendar-nav" aria-label="Previous month" onClick={() => step(-1)}><ChevronLeft size={16} /></button>
        <span aria-live="polite">{title}</span>
        <button type="button" className="range-calendar-nav" aria-label="Next month" onClick={() => step(1)}><ChevronRight size={16} /></button>
      </div>
      <div className="range-calendar-grid">
        {WEEKDAYS.map(day => <span key={day} className="range-calendar-weekday" aria-hidden="true">{day}</span>)}
        {Array.from({ length: offset }, (_, index) => <span key={`blank-${index}`} />)}
        {Array.from({ length: days }, (_, index) => {
          const date = iso(new Date(Date.UTC(year, month, index + 1)));
          const selected = date === value;
          const inRange = Boolean(rangeStart && rangeEnd && date > rangeStart && date < rangeEnd);
          const className = ["range-calendar-day", selected && "selected", inRange && "in-range", date === today && "today"].filter(Boolean).join(" ");
          const spoken = new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { dateStyle: "long", timeZone: "UTC" });
          return (
            <button key={date} type="button" className={className} aria-pressed={selected} aria-label={spoken} onClick={() => onChange(selected ? "" : date)}>
              {index + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}
