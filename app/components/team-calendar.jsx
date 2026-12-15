import { useCallback, useEffect, useState } from "react";
import Icon from "./dashboard-icon";
import Dialog from "./dialog";
import MeetingDialog from "./meeting-dialog";
import { Avatar } from "./ui";
import { apiRequest } from "../lib/client-api";
import { clock, dayLabel, initialsOf, timeRange } from "../lib/dates";
import { addDays, commonFreeTime, dateKey, freeWindows, minutesLabel, sampleWeek, startOfWeek } from "../lib/schedule";
import "../calendar.css";
import Skeleton from "./skeleton";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const send = (method, body) => apiRequest("/api/calendar", { method, body: JSON.stringify(body) });
const toMinutes = (value) => { const [hours, minutes] = value.split(":").map(Number); return hours * 60 + minutes; };
const toTime = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

function AvailabilityDialog({ current, onClose, onSaved }) {
  const [days, setDays] = useState(() => [1, 2, 3, 4, 5, 6, 0].map((weekday) => {
    const saved = current.find((row) => row.weekday === weekday);
    return { weekday, on: Boolean(saved), from: toTime(saved?.start_minute ?? 18 * 60), to: toTime(Math.min(saved?.end_minute ?? 21 * 60, 1439)) };
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const change = (weekday, patch) => setDays((rows) => rows.map((row) => row.weekday === weekday ? { ...row, ...patch } : row));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await send("POST", { action: "availability", days: days.filter((day) => day.on).map((day) => ({ weekday: day.weekday, start: toMinutes(day.from), end: toMinutes(day.to) })) });
      onSaved("Availability saved.");
    } catch (cause) {
      setError(cause.message);
      setBusy(false);
    }
  }

  return <Dialog label="Set your availability" onClose={onClose}>
    <form className="form-stack" onSubmit={submit}>
      <h2>When are you free?</h2>
      <p className="chat-note">Your teammates see these hours each week.</p>
      {days.map((day) => <div className="availability-row" key={day.weekday}>
        <label><input type="checkbox" checked={day.on} onChange={(event) => change(day.weekday, { on: event.target.checked })} /> {WEEKDAYS[day.weekday]}</label>
        <input type="time" aria-label={`${WEEKDAYS[day.weekday]} from`} value={day.from} disabled={!day.on} onChange={(event) => change(day.weekday, { from: event.target.value })} required={day.on} />
        <input type="time" aria-label={`${WEEKDAYS[day.weekday]} to`} value={day.to} disabled={!day.on} onChange={(event) => change(day.weekday, { to: event.target.value })} required={day.on} />
      </div>)}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button type="submit" className="button button-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button></div>
    </form>
  </Dialog>;
}

function BusyDialog({ onClose, onSaved }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const starts = new Date(`${form.get("date")}T${form.get("from")}`);
    const ends = new Date(`${form.get("date")}T${form.get("to")}`);
    if (!(ends > starts)) { setError("The end time must be after the start time."); return; }
    setBusy(true);
    setError("");
    try {
      await send("POST", { action: "busy", title: form.get("title") || "Busy", startsAt: starts.toISOString(), endsAt: ends.toISOString() });
      onSaved("Added to your calendar.");
    } catch (cause) {
      setError(cause.message);
      setBusy(false);
    }
  }

  return <Dialog label="Add busy time" onClose={onClose}>
    <form className="form-stack" onSubmit={submit}>
      <h2>Add busy time</h2>
      <p className="chat-note">Teammates see “Busy”, never the title.</p>
      <label>Title (only you see it)<input name="title" maxLength={120} placeholder="Exam, class, travel" /></label>
      <div className="form-row">
        <label>Date<input type="date" name="date" required defaultValue={dateKey(new Date())} /></label>
        <label>From<input type="time" name="from" required defaultValue="09:00" /></label>
        <label>To<input type="time" name="to" required defaultValue="11:00" /></label>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button type="submit" className="button button-primary" disabled={busy}>{busy ? "Adding…" : "Add"}</button></div>
    </form>
  </Dialog>;
}

export default function TeamCalendar({ teamId, teamName, sample = false, notify }) {
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState(null);

  const load = useCallback(async () => {
    if (sample) { setData(sampleWeek(weekStart)); return; }
    try {
      const params = new URLSearchParams({ teamId, from: weekStart.toISOString(), to: addDays(weekStart, 7).toISOString() });
      setData(await apiRequest(`/api/calendar?${params}`));
      setError("");
    } catch (cause) {
      setData(null);
      setError(cause.message || "Could not load the calendar.");
    }
  }, [teamId, weekStart, sample]);

  useEffect(() => {
    load();
    window.addEventListener("coval-meetings-changed", load);
    return () => window.removeEventListener("coval-meetings-changed", load);
  }, [load]);

  const days = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
  const members = data?.members || [];
  const events = data?.events || [];
  const availability = data?.availability || [];
  const you = members.find((member) => member.isYou);
  const together = days.map((day) => commonFreeTime(day, members, availability, events));

  const meetings = [...events.reduce((map, row) => {
    if (row.kind !== "meeting" || !row.event_id) return map;
    const meeting = map.get(row.event_id) || { id: row.event_id, title: row.title, startsAt: row.starts_at, endsAt: row.ends_at, going: 0, invited: 0, mine: "" };
    meeting.invited += 1;
    if (row.status === "accepted") meeting.going += 1;
    if (row.user_id === you?.userId) meeting.mine = row.status;
    return map.set(row.event_id, meeting);
  }, new Map()).values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt));

  function open(next) {
    if (sample) { notify?.("This is a sample week. Nothing is saved."); return; }
    setDialog(next);
  }

  async function change(work, done) {
    if (sample) { notify?.("This is a sample week. Nothing is saved."); return; }
    setError("");
    try {
      await work();
      if (done) notify?.(done);
      await load();
    } catch (cause) {
      setError(cause.message);
    }
  }

  const saved = (message) => { setDialog(null); notify?.(message); load(); };
  const cellEvents = (userId, day) => events.filter((row) => row.user_id === userId && new Date(row.starts_at).toDateString() === day.toDateString());

  return <section className="team-calendar surface-card" aria-label="Team calendar">
    <div className="calendar-head">
      <div><span className="eyebrow">TEAM CALENDAR</span><h3>{weekStart.toLocaleDateString([], { month: "short", day: "numeric" })} to {addDays(weekStart, 6).toLocaleDateString([], { month: "short", day: "numeric" })}</h3></div>
      <div className="calendar-nav">
        <button type="button" className="quiet-icon" aria-label="Previous week" onClick={() => setWeekStart((value) => addDays(value, -7))}><Icon name="chevronRight" size={15} className="flip" /></button>
        <button type="button" className="button" onClick={() => setWeekStart(startOfWeek(new Date()))}>This week</button>
        <button type="button" className="quiet-icon" aria-label="Next week" onClick={() => setWeekStart((value) => addDays(value, 7))}><Icon name="chevronRight" size={15} /></button>
      </div>
      <div className="calendar-actions">
        <button type="button" className="button" onClick={() => open({ type: "availability" })}>My availability</button>
        <button type="button" className="button" onClick={() => open({ type: "busy" })}>Add busy time</button>
        <button type="button" className="button button-primary" onClick={() => open({ type: "meeting" })}><Icon name="plus" size={14} /> Schedule meeting</button>
      </div>
    </div>

    {error && <p className="form-error" role="alert">{error}</p>}
    {!data && !error && <Skeleton label="Loading the calendar" rows={2} />}

    {data && <div className="calendar-scroll">
      <table className="calendar-grid">
        <thead><tr><th scope="col">Member</th>{days.map((day) => <th key={day.toISOString()} scope="col" className={day.toDateString() === new Date().toDateString() ? "is-today" : ""}>{day.toLocaleDateString([], { weekday: "short" })} <b>{day.getDate()}</b></th>)}</tr></thead>
        <tbody>
          <tr className="calendar-together">
            <th scope="row">Everyone free</th>
            {together.map((windows, index) => <td key={index}>
              {windows.map(([start, end]) => <button key={start} type="button" className="free-slot" title="Schedule a meeting in this slot" onClick={() => open({ type: "meeting", date: dateKey(days[index]), time: toTime(start) })}>{minutesLabel(start)} to {minutesLabel(end)}</button>)}
              {!windows.length && <span className="calendar-none">none</span>}
            </td>)}
          </tr>
          {members.map((member) => <tr key={member.userId}>
            <th scope="row" title={member.name}><span className="calendar-person"><Avatar initials={initialsOf(member.name)} name={member.name} src={member.avatar} size="xs" /><span>{member.name}{member.isYou && !sample ? " (you)" : ""}</span></span></th>
            {days.map((day) => {
              const windows = freeWindows(day, member.userId, availability);
              const busy = cellEvents(member.userId, day);
              return <td key={day.toISOString()}>
                {windows.map(([start, end]) => <span key={start} className="calendar-free">{minutesLabel(start)} to {minutesLabel(end)}</span>)}
                {busy.map((row, index) => <span key={`${row.event_id || "busy"}-${index}`} className={`calendar-event is-${row.kind} is-${row.status}`} title={`${row.title}, ${timeRange(row.starts_at, row.ends_at)}`}>
                  <b>{clock(row.starts_at)}</b> {row.title}
                  {row.kind === "busy" && row.event_id && member.isYou && <button type="button" aria-label={`Remove ${row.title}`} onClick={() => change(() => send("DELETE", { eventId: row.event_id }), "Removed.")}>×</button>}
                </span>)}
                {!windows.length && !busy.length && <span className="calendar-none">·</span>}
              </td>;
            })}
          </tr>)}
        </tbody>
      </table>
    </div>}

    {data && <div className="calendar-meetings">
      <span className="eyebrow">MEETINGS THIS WEEK</span>
      {meetings.map((meeting) => {
        const past = new Date(meeting.endsAt) < new Date();
        return <div className="calendar-meeting" key={meeting.id}>
          <span className="meeting-icon"><Icon name="activity" size={16} /></span>
          <div><strong>{meeting.title}</strong><small>{dayLabel(meeting.startsAt)}, {clock(meeting.startsAt)} to {clock(meeting.endsAt)}. {meeting.going} of {meeting.invited} going</small></div>
          {!past && meeting.mine && <div className="meeting-actions">
            <button type="button" className={meeting.mine === "accepted" ? "is-chosen" : ""} aria-pressed={meeting.mine === "accepted"} onClick={() => change(() => send("POST", { action: "respond", eventId: meeting.id, accept: true }))}>Accept</button>
            <button type="button" className={meeting.mine === "declined" ? "is-chosen is-no" : ""} aria-pressed={meeting.mine === "declined"} onClick={() => change(() => send("POST", { action: "respond", eventId: meeting.id, accept: false }))}>Decline</button>
          </div>}
        </div>;
      })}
      {!meetings.length && <p className="team-muted">No meetings this week. Pick a slot in “Everyone free” to set one up.</p>}
    </div>}

    {dialog?.type === "availability" && <AvailabilityDialog current={availability.filter((row) => row.user_id === you?.userId)} onClose={() => setDialog(null)} onSaved={saved} />}
    {dialog?.type === "busy" && <BusyDialog onClose={() => setDialog(null)} onSaved={saved} />}
    {dialog?.type === "meeting" && <MeetingDialog teamId={teamId} teamName={teamName} members={members} defaultDate={dialog.date} defaultTime={dialog.time} onClose={() => setDialog(null)} onScheduled={() => saved("Meeting scheduled.")} />}
  </section>;
}
