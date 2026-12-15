import { apiError, requireUser, supabaseRest } from "../../lib/server/auth.js";
import { badRequest, isMissingSchema, requireUuid, UPDATE_NEEDED } from "../../lib/server/schema.js";

// Private folders for organising chats. Row-level security keeps them visible only to their owner.
const COLORS = new Set(["violet", "blue", "green", "amber", "rose", "cyan", "slate"]);

const folderName = (value) => {
  const name = String(value || "").trim();
  if (!name || name.length > 40) throw badRequest("Folder names must be 1 to 40 characters.");
  return name;
};

async function write(user, path, init) {
  try {
    return await supabaseRest(user, path, init);
  } catch (error) {
    if (isMissingSchema(error)) throw badRequest(UPDATE_NEEDED, 503);
    throw error;
  }
}

async function signedIn(request) {
  const user = await requireUser(request);
  if (!user.token) throw badRequest("Sign in to organise your chats.", 401);
  return user;
}

const moveChat = (user, conversationId, folderId) => write(user, "coval_chat_folder_items?on_conflict=user_id,conversation_id", {
  method: "POST",
  headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
  body: JSON.stringify({ user_id: user.id, conversation_id: conversationId, folder_id: folderId }),
});

export async function POST(request) {
  try {
    const user = await signedIn(request);
    const body = await request.json();
    const color = COLORS.has(body?.color) ? body.color : "violet";
    const [folder] = await write(user, "coval_chat_folders", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ user_id: user.id, name: folderName(body?.name), color }),
    });
    if (body.conversationId) await moveChat(user, requireUuid(body.conversationId, "Invalid conversation ID."), folder.id);
    return Response.json({ folder }, { status: 201 });
  } catch (error) { return apiError(error); }
}

export async function PATCH(request) {
  try {
    const user = await signedIn(request);
    const body = await request.json();
    if (body?.conversationId) {
      const conversationId = requireUuid(body.conversationId, "Invalid conversation ID.");
      if (body.folderId) await moveChat(user, conversationId, requireUuid(body.folderId, "Choose a folder."));
      else await write(user, `coval_chat_folder_items?conversation_id=eq.${conversationId}&user_id=eq.${encodeURIComponent(user.id)}`, { method: "DELETE" });
      return Response.json({ updated: true });
    }
    const folderId = requireUuid(body?.folderId, "Choose a folder.");
    const changes = {};
    if (body.name !== undefined) changes.name = folderName(body.name);
    if (COLORS.has(body.color)) changes.color = body.color;
    if (typeof body.collapsed === "boolean") changes.collapsed = body.collapsed;
    if (!Object.keys(changes).length) throw badRequest("Nothing to change.");
    await write(user, `coval_chat_folders?id=eq.${folderId}&user_id=eq.${encodeURIComponent(user.id)}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify(changes) });
    return Response.json({ updated: true });
  } catch (error) { return apiError(error); }
}

export async function DELETE(request) {
  try {
    const user = await signedIn(request);
    const { folderId } = await request.json();
    await write(user, `coval_chat_folders?id=eq.${requireUuid(folderId, "Choose a folder.")}&user_id=eq.${encodeURIComponent(user.id)}`, { method: "DELETE" });
    return Response.json({ deleted: true });
  } catch (error) { return apiError(error); }
}
