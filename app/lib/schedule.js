// Week maths for the team calendar. Availability is stored as weekday (0 = Sunday) and minutes from midnight.
const pad = (value) => String(value).padStart(2, "0");

export const dateKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export function addDays(date, amount) {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
}

export function startOfWeek(date) {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  return addDays(start, -((start.getDay() + 6) % 7));
}

export const minutesLabel = (minutes) => {
  const date = new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60);
  return date.toLocaleTimeString([], { hour: "numeric", ...(minutes % 60 ? { minute: "2-digit" } : {}) });
};

export const freeWindows = (day, userId, availability) => availability
  .filter((row) => row.user_id === userId && row.weekday === day.getDay())
  .map((row) => [row.start_minute, row.end_minute]);

const minuteOfDay = (value, day) => Math.round((new Date(value) - new Date(day).setHours(0, 0, 0, 0)) / 60000);

function subtract(windows, from, to) {
  return windows.flatMap(([start, end]) => {
    if (to <= start || from >= end) return [[start, end]];
    return [[start, from], [to, end]].filter(([a, b]) => b > a);
  });
}

// Times when every member has said they're free and nobody has a meeting or busy block.
export function commonFreeTime(day, members, availability, events, minimum = 30) {
  if (!members.length) return [];
  let shared = [[0, 1440]];
  for (const member of members) {
    const mine = freeWindows(day, member.userId, availability);
    shared = shared.flatMap(([start, end]) => mine
      .map(([a, b]) => [Math.max(start, a), Math.min(end, b)])
      .filter(([a, b]) => b > a));
  }
  for (const event of events) {
    if (event.status === "declined") continue;
    shared = subtract(shared, minuteOfDay(event.starts_at, day), minuteOfDay(event.ends_at, day));
  }
  return shared.filter(([start, end]) => end - start >= minimum);
}

// A made-up week for the signed-out preview, clearly labelled as sample data on screen.
export function sampleWeek(weekStart) {
  const members = [["me", "You (preview)"], ["u2", "Ava Patel (sample)"], ["u3", "Liam Chen (sample)"]].map(([userId, name]) => ({ userId, name, avatar: "", isYou: userId === "me" }));
  const availability = members.flatMap((member, index) => [1, 2, 3, 4, 5].map((weekday) => ({ user_id: member.userId, weekday, start_minute: (17 + (index % 2)) * 60, end_minute: (21 + (index % 2)) * 60 })));
  const at = (day, hour) => new Date(addDays(weekStart, day).setHours(hour, 0, 0, 0)).toISOString();
  const meeting = (userId, status) => ({ user_id: userId, event_id: "sample-meeting", kind: "meeting", title: "Sprint planning", starts_at: at(2, 19), ends_at: at(2, 20), status });
  const events = [
    meeting("me", "accepted"), meeting("u2", "accepted"), meeting("u3", "invited"),
    { user_id: "u2", event_id: null, kind: "busy", title: "Busy", starts_at: at(1, 18), ends_at: at(1, 20), status: "accepted" },
    { user_id: "u3", event_id: null, kind: "busy", title: "Busy", starts_at: at(3, 18), ends_at: at(3, 19), status: "accepted" },
  ];
  return { members, availability, events };
}
