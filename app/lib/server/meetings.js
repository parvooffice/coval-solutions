import { supabaseRest } from "./auth.js";
import { isMissingSchema, uuidPattern } from "./schema.js";

// Meetings the caller can see, keyed by id, with their own reply and the headcount.
export async function loadMeetings(user, ids) {
  const wanted = [...new Set(ids)].filter((id) => uuidPattern.test(id)).slice(0, 50);
  if (!wanted.length) return {};
  try {
    const list = wanted.join(",");
    const [events, attendees] = await Promise.all([
      supabaseRest(user, `coval_events?select=id,title,starts_at,ends_at,team_id,owner_id&id=in.(${list})`),
      supabaseRest(user, `coval_event_attendees?select=event_id,user_id,status&event_id=in.(${list})`),
    ]);
    return Object.fromEntries((events || []).map((event) => {
      const rows = (attendees || []).filter((row) => row.event_id === event.id);
      const count = (status) => rows.filter((row) => row.status === status).length;
      return [event.id, {
        id: event.id,
        title: event.title,
        startsAt: event.starts_at,
        endsAt: event.ends_at,
        teamId: event.team_id,
        myStatus: rows.find((row) => row.user_id === user.id)?.status || null,
        accepted: count("accepted"),
        declined: count("declined"),
        invited: rows.length,
      }];
    }));
  } catch (error) {
    if (isMissingSchema(error)) return {};
    throw error;
  }
}
