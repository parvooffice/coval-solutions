export const clock = (value) => new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function dayLabel(value) {
  const date = new Date(value);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return date.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
}

// Short form for lists: a time today, otherwise the date.
export function shortWhen(value) {
  if (!value) return "";
  return new Date(value).toDateString() === new Date().toDateString() ? clock(value) : new Date(value).toLocaleDateString([], { month: "short", day: "numeric" });
}

export const timeRange = (start, end) => `${dayLabel(start)}, ${clock(start)} to ${clock(end)}`;

export const initialsOf = (name) => String(name || "?").trim().split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
