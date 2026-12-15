import { useState } from "react";
import Dialog from "./dialog";
import { Avatar } from "./ui";
import { apiRequest } from "../lib/client-api";
import { initialsOf } from "../lib/dates";

const pad = (value) => String(value).padStart(2, "0");
const localDate = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

// Schedule a team meeting. Everyone picked is notified, and a card appears in the team chat.
export default function MeetingDialog({ teamId, teamName, members, defaultDate, defaultTime, onClose, onScheduled }) {
  const tomorrow = new Date(Date.now() + 86400000);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(defaultDate || localDate(tomorrow));
  const [time, setTime] = useState(defaultTime || "18:00");
  const [minutes, setMinutes] = useState(30);
  const others = members.filter((member) => !member.isYou);
  const [invited, setInvited] = useState(() => new Set(others.map((member) => member.userId)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function toggle(id) {
    setInvited((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const start = new Date(`${date}T${time}`);
      await apiRequest("/api/calendar", { method: "POST", body: JSON.stringify({ action: "meeting", teamId, title, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + minutes * 60000).toISOString(), invitees: [...invited] }) });
      onScheduled();
    } catch (cause) {
      setError(cause.message || "The meeting could not be scheduled.");
      setBusy(false);
    }
  }

  return <Dialog label="Schedule a meeting" onClose={onClose} className="meeting-dialog">
    <span className="eyebrow">{teamName}</span>
    <h2>Schedule a meeting</h2>
    <form onSubmit={submit} className="form-stack">
      <label>Title<input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} required placeholder="Sprint planning" /></label>
      <div className="form-row">
        <label>Date<input type="date" value={date} min={localDate(new Date())} onChange={(event) => setDate(event.target.value)} required /></label>
        <label>Starts<input type="time" value={time} onChange={(event) => setTime(event.target.value)} required /></label>
        <label>Length<select value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}>{[15, 30, 45, 60, 90, 120].map((value) => <option key={value} value={value}>{value} min</option>)}</select></label>
      </div>
      <fieldset className="pick-list">
        <legend>Invite</legend>
        {others.map((member) => <label key={member.userId}><input type="checkbox" checked={invited.has(member.userId)} onChange={() => toggle(member.userId)} /><Avatar initials={initialsOf(member.name)} name={member.name} src={member.avatar} size="xs" /><span>{member.name}</span></label>)}
        {!others.length && <p>No one else is in this team yet. The meeting goes on your calendar.</p>}
      </fieldset>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button type="submit" className="button button-primary" disabled={busy || !title.trim()}>{busy ? "Scheduling…" : "Schedule"}</button></div>
    </form>
  </Dialog>;
}
