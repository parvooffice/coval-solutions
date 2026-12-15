import { apiError, requireUser, supabaseRest } from "../../lib/server/auth.js";
import { loadMeetings } from "../../lib/server/meetings.js";
import { badRequest, isMissingSchema, requireUuid, UPDATE_NEEDED, uuidPattern } from "../../lib/server/schema.js";

const MEMBER_COLUMNS = "user_id,coval_profiles(github_login,display_name,avatar_url)";
const MEETING_MESSAGE = /^coval:meeting:([0-9a-f-]{36})/i;

// team_id arrives with the 202612150001 migration; before that, chats still load without it.
async function selectConversations(user, filter) {
  try {
    return await supabaseRest(user, `coval_conversations?select=id,title,kind,created_at,created_by,team_id&${filter}`);
  } catch (error) {
    if (!isMissingSchema(error)) throw error;
    return supabaseRest(user, `coval_conversations?select=id,title,kind,created_at,created_by&${filter}`);
  }
}

async function loadFolders(user) {
  try {
    const [folders, items] = await Promise.all([
      supabaseRest(user, "coval_chat_folders?select=id,name,color,collapsed&order=created_at.asc"),
      supabaseRest(user, "coval_chat_folder_items?select=conversation_id,folder_id"),
    ]);
    return { folders: folders || [], folderItems: items || [], upgraded: true };
  } catch (error) {
    if (!isMissingSchema(error)) throw error;
    return { folders: [], folderItems: [], upgraded: false };
  }
}

// People who can be added to a group: teammates and connections.
async function loadCandidates(user) {
  const me = encodeURIComponent(user.id);
  const [memberships, connections, loginConnections] = await Promise.all([
    supabaseRest(user, `coval_team_members?select=team_id&user_id=eq.${me}&status=eq.active`).catch(() => []),
    supabaseRest(user, `coval_member_connections?select=target_user_id&user_id=eq.${me}`).catch(() => []),
    supabaseRest(user, `coval_connections?select=target_github_login&user_id=eq.${me}`).catch(() => []),
  ]);
  const teamIds = (memberships || []).map((row) => row.team_id);
  const mates = teamIds.length
    ? await supabaseRest(user, `coval_team_members?select=user_id&status=eq.active&team_id=in.(${teamIds.join(",")})`)
    : [];
  const teammateIds = new Set((mates || []).map((row) => row.user_id));
  const ids = new Set([...teammateIds, ...(connections || []).map((row) => row.target_user_id)]);
  const logins = new Set((loginConnections || []).map((row) => String(row.target_github_login).toLowerCase()));
  const profiles = await supabaseRest(user, "coval_profiles?select=user_id,github_login,display_name,avatar_url&limit=500");
  return (profiles || [])
    .filter((profile) => profile.user_id !== user.id && (ids.has(profile.user_id) || logins.has(String(profile.github_login || "").toLowerCase())))
    .map((profile) => ({
      userId: profile.user_id,
      login: profile.github_login || "",
      name: profile.display_name || profile.github_login || "COVAL member",
      avatar: profile.avatar_url || "",
      teammate: teammateIds.has(profile.user_id),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function GET(request) {
  try {
    const user = await requireUser(request);
    if (!user.token) return Response.json({ conversations: [], messages: [], folders: [], folderItems: [] });
    const { searchParams } = new URL(request.url);
    if (searchParams.get("candidates")) return Response.json({ candidates: await loadCandidates(user) });

    const conversationId = searchParams.get("conversationId");
    if (conversationId) {
      if (!uuidPattern.test(conversationId)) return Response.json({ error: "Invalid conversation ID." }, { status: 400 });
      const [conversationRows, latest, members] = await Promise.all([
        selectConversations(user, `id=eq.${conversationId}&limit=1`),
        supabaseRest(user, `coval_messages?select=id,conversation_id,content,sender_id,created_at&conversation_id=eq.${conversationId}&order=created_at.desc&limit=300`),
        supabaseRest(user, `coval_conversation_members?select=${MEMBER_COLUMNS}&conversation_id=eq.${conversationId}`),
      ]);
      if (!conversationRows?.length) return Response.json({ error: "Conversation not found." }, { status: 404 });
      const messages = [...(latest || [])].reverse();
      const meetings = await loadMeetings(user, messages.map((message) => message.content.match(MEETING_MESSAGE)?.[1]).filter(Boolean));
      return Response.json({ conversation: conversationRows[0], messages, members, meetings });
    }

    const memberships = await supabaseRest(user, `coval_conversation_members?select=conversation_id,last_read_at,joined_at&user_id=eq.${user.id}`);
    const readUntil = new Map((memberships || []).map((row) => [row.conversation_id, row.last_read_at || row.joined_at]));
    const ids = [...readUntil.keys()];
    const folders = await loadFolders(user);
    if (!ids.length) return Response.json({ conversations: [], ...folders });
    const conversations = await selectConversations(user, `id=${encodeURIComponent(`in.(${ids.join(",")})`)}&order=created_at.desc`);
    const summaries = await Promise.all((conversations || []).map(async (conversation) => {
      const since = encodeURIComponent(readUntil.get(conversation.id) || conversation.created_at);
      const [members, latest, unread] = await Promise.all([
        supabaseRest(user, `coval_conversation_members?select=${MEMBER_COLUMNS}&conversation_id=eq.${conversation.id}`),
        supabaseRest(user, `coval_messages?select=content,sender_id,created_at&conversation_id=eq.${conversation.id}&order=created_at.desc&limit=1`),
        supabaseRest(user, `coval_messages?select=id&conversation_id=eq.${conversation.id}&sender_id=neq.${user.id}&created_at=gt.${since}&limit=99`),
      ]);
      return { ...conversation, members, latestMessage: latest?.[0] || null, unread: unread?.length || 0 };
    }));
    return Response.json({ conversations: summaries, ...folders });
  } catch (error) { return apiError(error); }
}

// Group actions need the newer migration; say so plainly instead of showing a database error.
async function rpc(user, name, args) {
  try {
    return await supabaseRest(user, `rpc/${name}`, { method: "POST", body: JSON.stringify(args) });
  } catch (error) {
    if (isMissingSchema(error)) throw badRequest(UPDATE_NEEDED, 503);
    throw error;
  }
}

const memberList = (value) => {
  if (!Array.isArray(value) || !value.length || value.length > 49) throw badRequest("Choose between 1 and 49 people.");
  return value.map((id) => requireUuid(id, "Choose COVAL members."));
};

export async function POST(request) {
  try {
    const user = await requireUser(request);
    if (!user.token) return Response.json({ error: "Sign in to start a persistent conversation." }, { status: 503 });
    const { recipientLogin, title, group } = await request.json();
    if (group) {
      const conversationId = await rpc(user, "coval_create_group", { group_name: String(group.name || "").slice(0, 80), member_ids: memberList(group.memberIds) });
      return Response.json({ conversationId }, { status: 201 });
    }
    if (!/^[A-Za-z0-9-]{1,39}$/.test(recipientLogin || "")) return Response.json({ error: "Choose a valid GitHub teammate." }, { status: 400 });
    const result = await supabaseRest(user, "rpc/coval_create_conversation", {
      method: "POST",
      body: JSON.stringify({ recipient_login: recipientLogin, conversation_title: String(title || "").slice(0, 120) }),
    });
    const conversationId = typeof result === "string" ? result : result?.id || result?.conversation_id;
    return Response.json({ conversationId }, { status: 201 });
  } catch (error) { return apiError(error); }
}

// Manage a group: rename it, add people, or (creator only) remove someone.
export async function PATCH(request) {
  try {
    const user = await requireUser(request);
    if (!user.token) return Response.json({ error: "Sign in to manage groups." }, { status: 401 });
    const body = await request.json();
    const chat = requireUuid(body?.conversationId, "Invalid conversation ID.");
    if (typeof body.name === "string") await rpc(user, "coval_rename_group", { chat, group_name: body.name.slice(0, 80) });
    else if (body.addMemberIds) await rpc(user, "coval_add_group_members", { chat, member_ids: memberList(body.addMemberIds) });
    else if (body.removeMemberId) await rpc(user, "coval_remove_group_member", { chat, member: requireUuid(body.removeMemberId, "Choose a member.") });
    else throw badRequest("Nothing to change.");
    return Response.json({ updated: true });
  } catch (error) { return apiError(error); }
}

export async function DELETE(request) {
  try {
    const user = await requireUser(request);
    if (!user.token) return Response.json({ error: "Sign in to leave a conversation." }, { status: 503 });
    const { conversationId } = await request.json();
    if (!uuidPattern.test(conversationId || "")) return Response.json({ error: "Invalid conversation ID." }, { status: 400 });
    const left = await supabaseRest(user, "rpc/coval_leave_conversation", { method: "POST", body: JSON.stringify({ target_conversation_id: conversationId }) });
    return Response.json({ left: Boolean(left) });
  } catch (error) { return apiError(error); }
}
