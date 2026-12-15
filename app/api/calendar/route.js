import { apiError, requireUser, supabaseRest } from "../../lib/server/auth.js";
import { loadMeetings } from "../../lib/server/meetings.js";
import { badRequest, isMissingSchema, requireUuid, UPDATE_NEEDED } from "../../lib/server/schema.js";

// Team calendars. The database only returns rows to members of the same team.

async function signedIn(request) {
  const user = await requireUser(request);
  if (!user.token) throw badRequest("Sign in to use the team calendar.", 401);
  return user;
}

async function db(user, path, init) {
  try {
    return await supabaseRest(user, path, init);
  } catch (error) {
    if (isMissingSchema(error)) throw badRequest(UPDATE_NEEDED, 503);
    throw error;
  }
}

const rpc = (user, name, args) => db(user, `rpc/${name}`, { method: "POST", body: JSON.stringify(args) });

function instant(value, label) {
  const date = new Date(value);
  if (typeof value !== "string" || Number.isNaN(date.getTime())) throw badRequest(`Choose a ${label}.`);
  return date.toISOString();
}

function title(value) {
  const text = String(value || "").trim();
  if (!text || text.length > 120) throw badRequest("Give it a title of up to 120 characters.");
  return text;
}

export async function GET(request) {
  try {
    const user = await signedIn(request);
    const params = new URL(request.url).searchParams;
    if (params.get("eventIds")) return Response.json({ meetings: await loadMeetings(user, params.get("eventIds").split(",")) });

    const team = requireUuid(params.get("teamId"), "Choose a team.");
    const from = instant(params.get("from"), "start date");
    const to = instant(params.get("to"), "end date");
    const [events, roster] = await Promise.all([
      rpc(user, "coval_team_calendar", { team, from_ts: from, to_ts: to }),
      db(user, `coval_team_members?select=user_id,role&status=eq.active&team_id=eq.${team}&order=created_at.asc`),
    ]);
    const ids = (roster || []).map((row) => row.user_id);
    const list = ids.join(",");
    const [profiles, availability] = ids.length ? await Promise.all([
      db(user, `coval_profiles?select=user_id,github_login,display_name,avatar_url&user_id=in.(${list})`),
      db(user, `coval_availability?select=user_id,weekday,start_minute,end_minute&user_id=in.(${list})`),
    ]) : [[], []];
    const profileById = new Map((profiles || []).map((profile) => [profile.user_id, profile]));
    const members = ids.map((id) => ({
      userId: id,
      name: profileById.get(id)?.display_name || profileById.get(id)?.github_login || "COVAL member",
      avatar: profileById.get(id)?.avatar_url || "",
      isYou: id === user.id,
    }));
    return Response.json({ members, events: events || [], availability: availability || [] }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request) {
  try {
    const user = await signedIn(request);
    const body = await request.json();
    if (body?.action === "meeting") {
      const eventId = await rpc(user, "coval_schedule_meeting", {
        team: requireUuid(body.teamId, "Choose a team."),
        meeting_title: title(body.title),
        starts: instant(body.startsAt, "start time"),
        ends: instant(body.endsAt, "end time"),
        invitees: (Array.isArray(body.invitees) ? body.invitees.slice(0, 200) : []).map((id) => requireUuid(id, "Choose team members.")),
      });
      return Response.json({ eventId }, { status: 201 });
    }
    if (body?.action === "respond") {
      if (typeof body.accept !== "boolean") throw badRequest("Accept or decline the meeting.");
      const eventId = requireUuid(body.eventId, "Choose a meeting.");
      await rpc(user, "coval_respond_meeting", { meeting: eventId, accept: body.accept });
      return Response.json({ meetings: await loadMeetings(user, [eventId]) });
    }
    if (body?.action === "busy") {
      await db(user, "coval_events", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ owner_id: user.id, title: title(body.title || "Busy"), starts_at: instant(body.startsAt, "start time"), ends_at: instant(body.endsAt, "end time") }),
      });
      return Response.json({ added: true }, { status: 201 });
    }
    if (body?.action === "availability") {
      const days = Array.isArray(body.days) ? body.days.slice(0, 7) : [];
      const rows = days.map((day) => {
        const weekday = Number(day?.weekday);
        const start = Number(day?.start);
        const end = Number(day?.end);
        if (![weekday, start, end].every(Number.isInteger) || weekday < 0 || weekday > 6 || start < 0 || end > 1440 || end <= start) throw badRequest("Each day needs a start time before its end time.");
        return { user_id: user.id, weekday, start_minute: start, end_minute: end };
      });
      await db(user, `coval_availability?user_id=eq.${encodeURIComponent(user.id)}`, { method: "DELETE" });
      if (rows.length) await db(user, "coval_availability", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(rows) });
      return Response.json({ saved: true });
    }
    throw badRequest("Unknown calendar action.");
  } catch (error) { return apiError(error); }
}

export async function DELETE(request) {
  try {
    const user = await signedIn(request);
    const { eventId } = await request.json();
    await db(user, `coval_events?id=eq.${requireUuid(eventId, "Choose an event.")}&owner_id=eq.${encodeURIComponent(user.id)}`, { method: "DELETE" });
    return Response.json({ deleted: true });
  } catch (error) { return apiError(error); }
}
