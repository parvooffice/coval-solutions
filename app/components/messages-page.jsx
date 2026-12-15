import { useCallback, useEffect, useRef, useState } from "react";
import Icon from "./dashboard-icon";
import Dialog from "./dialog";
import MeetingDialog from "./meeting-dialog";
import { Avatar } from "./ui";
import { useDashboardData } from "../dashboard/dashboard-data-provider";
import { apiRequest } from "../lib/client-api";
import { clock, dayLabel, initialsOf, shortWhen, timeRange } from "../lib/dates";
import { emojiCategories } from "../data/emoji";
import { callsEnabled } from "../lib/calls";
import "../messages.css";
import Skeleton from "./skeleton";

const FOLDER_COLORS = ["violet", "blue", "green", "amber", "rose", "cyan", "slate"];
const MEETING = /^coval:meeting:([0-9a-f-]{36})\n?/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
const send = (path, method, body) => apiRequest(path, { method, body: JSON.stringify(body) });

const memberName = (member) => member?.coval_profiles?.display_name || member?.coval_profiles?.github_login || "COVAL member";

function toThread(conversation, me) {
  const members = conversation.members || [];
  const other = members.find((member) => member.user_id !== me);
  const isPerson = conversation.kind === "person" || conversation.kind === "project";
  const name = isPerson ? (other ? memberName(other) : conversation.title || "Conversation") : conversation.title || "Group";
  const latest = conversation.latestMessage;
  const body = latest ? latest.content.replace(MEETING, "Meeting: ") : "";
  const speaker = latest && !isPerson && latest.sender_id !== me ? `${memberName(members.find((member) => member.user_id === latest.sender_id)).split(" ")[0]}: ` : "";
  return {
    id: conversation.id,
    kind: isPerson ? "person" : conversation.kind,
    name,
    login: isPerson ? other?.coval_profiles?.github_login || "" : "",
    peerId: isPerson ? other?.user_id || "" : "",
    avatar: isPerson ? other?.coval_profiles?.avatar_url || "" : "",
    teamId: conversation.team_id || "",
    createdBy: conversation.created_by,
    unread: conversation.unread || 0,
    preview: latest ? `${latest.sender_id === me ? "You: " : speaker}${body}` : isPerson ? "Start a conversation" : "Say hello to everyone",
    at: latest?.created_at || conversation.created_at,
  };
}

function ThreadAvatar({ thread, size = "md" }) {
  if (thread.kind === "team") return <span className={`chat-tile chat-tile-team size-${size}`} aria-hidden="true">{initialsOf(thread.name)}</span>;
  if (thread.kind === "group") return <span className={`chat-tile size-${size}`} aria-hidden="true"><Icon name="users" size={size === "sm" ? 14 : 17} /></span>;
  return <Avatar initials={initialsOf(thread.name)} name={thread.name} src={thread.avatar} size="sm" />;
}

function ThreadRow({ thread, active, folders, folderId, canOrganise, onSelect, onMove, onNewFolder, onLeave }) {
  const [menu, setMenu] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!menu) return undefined;
    const close = (event) => { if (event.type === "keydown" ? event.key === "Escape" : !ref.current?.contains(event.target)) setMenu(false); };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", close); };
  }, [menu]);
  const choose = (action) => () => { setMenu(false); action(); };
  return <div className={`thread-row${active ? " is-active" : ""}${thread.unread ? " is-unread" : ""}`} ref={ref}>
    <button type="button" className="thread-main" aria-current={active || undefined} onClick={onSelect}>
      <ThreadAvatar thread={thread} />
      <span className="thread-copy"><span className="thread-name">{thread.name}</span><span className="thread-preview">{thread.preview}</span></span>
      <span className="thread-meta"><time>{shortWhen(thread.at)}</time>{thread.unread > 0 && <b aria-label={`${thread.unread} unread`}>{thread.unread > 98 ? "99+" : thread.unread}</b>}</span>
    </button>
    {thread.kind !== "team" && <button type="button" className="thread-more" aria-label={`Organise ${thread.name}`} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((value) => !value)}>⋯</button>}
    {menu && <div className="thread-menu" role="menu">
      {canOrganise && <>
        {folders.map((folder) => <button key={folder.id} type="button" role="menuitem" disabled={folder.id === folderId} onClick={choose(() => onMove(folder.id))}><i className={`folder-dot color-${folder.color}`} />{folder.name}</button>)}
        <button type="button" role="menuitem" onClick={choose(onNewFolder)}><Icon name="plus" size={14} />New folder…</button>
        {folderId && <button type="button" role="menuitem" onClick={choose(() => onMove(null))}><Icon name="x" size={14} />Remove from folder</button>}
        <hr />
      </>}
      <button type="button" role="menuitem" className="is-danger" onClick={choose(onLeave)}><Icon name="arrowRight" size={14} />Leave chat</button>
    </div>}
  </div>;
}

function MeetingCard({ meeting, fallbackTitle, onRespond }) {
  if (!meeting) return <div className="meeting-card"><span className="meeting-icon"><Icon name="activity" size={17} /></span><div><strong>{fallbackTitle || "Team meeting"}</strong><small>This meeting was cancelled or isn't visible to you.</small></div></div>;
  const past = new Date(meeting.endsAt) < new Date();
  return <div className="meeting-card">
    <span className="meeting-icon"><Icon name="activity" size={17} /></span>
    <div>
      <strong>{meeting.title}</strong>
      <small>{timeRange(meeting.startsAt, meeting.endsAt)}</small>
      <small>{meeting.accepted} of {meeting.invited} going{meeting.declined ? `, ${meeting.declined} can't` : ""}{past ? ". Finished" : ""}</small>
      {meeting.myStatus && !past && <div className="meeting-actions">
        <button type="button" className={meeting.myStatus === "accepted" ? "is-chosen" : ""} aria-pressed={meeting.myStatus === "accepted"} onClick={() => onRespond(meeting.id, true)}><Icon name="check" size={13} /> Accept</button>
        <button type="button" className={meeting.myStatus === "declined" ? "is-chosen is-no" : ""} aria-pressed={meeting.myStatus === "declined"} onClick={() => onRespond(meeting.id, false)}><Icon name="x" size={13} /> Decline</button>
      </div>}
    </div>
  </div>;
}

function History({ messages, members, meetings, me, group, freshId, onRespond }) {
  const byId = new Map(members.map((member) => [member.user_id, member]));
  return messages.map((message, index) => {
    const previous = messages[index - 1];
    const newDay = !previous || new Date(previous.created_at).toDateString() !== new Date(message.created_at).toDateString();
    const mine = message.sender_id === me;
    const joined = !newDay && previous.sender_id === message.sender_id && new Date(message.created_at) - new Date(previous.created_at) < 5 * 60000;
    const sender = byId.get(message.sender_id);
    const name = mine ? "You" : sender ? memberName(sender) : "Former member";
    const meetingId = message.content.match(MEETING)?.[1];
    return <div key={message.id} className="history-item">
      {newDay && <div className="day-divider" role="separator"><span>{dayLabel(message.created_at)}</span></div>}
      <article className={`bubble-row${mine ? " is-mine" : ""}${joined ? " is-joined" : ""}${message.id === freshId ? " is-new" : ""}`}>
        {!mine && <span className="bubble-avatar">{!joined && <Avatar initials={initialsOf(name)} name={name} src={sender?.coval_profiles?.avatar_url || ""} size="xs" />}</span>}
        <div className="bubble-stack">
          {!joined && !mine && group && <span className="bubble-sender">{name}</span>}
          {meetingId
            ? <MeetingCard meeting={meetings[meetingId]} fallbackTitle={message.content.replace(MEETING, "")} onRespond={onRespond} />
            : <p className="bubble" title={new Date(message.created_at).toLocaleString()}>{message.content}</p>}
          <time className="bubble-time">{clock(message.created_at)}</time>
        </div>
      </article>
    </div>;
  });
}

function PeoplePicker({ candidates, picked, onToggle, exclude = [] }) {
  if (!candidates) return <p className="chat-note">Loading your people…</p>;
  const options = candidates.filter((person) => !exclude.includes(person.userId));
  if (!options.length) return <p className="chat-note">No one to add yet. Connect with people, or invite them to a team first.</p>;
  return <fieldset className="pick-list"><legend>People</legend>{options.map((person) => <label key={person.userId}>
    <input type="checkbox" checked={picked.has(person.userId)} onChange={() => onToggle(person.userId)} />
    <Avatar initials={initialsOf(person.name)} name={person.name} src={person.avatar} size="xs" />
    <span>{person.name}</span><small>{person.teammate ? "Teammate" : "Connection"}</small>
  </label>)}</fieldset>;
}

const toggleIn = (set, id) => { const next = new Set(set); if (next.has(id)) next.delete(id); else next.add(id); return next; };

export default function MessagesPage({ notify, targetLogin = "", navigate }) {
  const { people, projects, currentUser } = useDashboardData();
  const me = currentUser?.id;
  const [inbox, setInbox] = useState({ conversations: [], folders: [], folderItems: [], upgraded: false });
  const [chats, setChats] = useState({});
  const [activeId, setActiveId] = useState("");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState("");
  const [freshId, setFreshId] = useState("");
  const [showList, setShowList] = useState(true);
  const [showDetails, setShowDetails] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [candidates, setCandidates] = useState(null);
  const [picked, setPicked] = useState(() => new Set());
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiCategory, setEmojiCategory] = useState(0);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [callsOn, setCallsOn] = useState(callsEnabled);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const emojiRef = useRef(null);
  const createdFor = useRef("");

  const threads = inbox.conversations.map((conversation) => toThread(conversation, me)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const active = threads.find((thread) => thread.id === activeId) || null;
  const chat = chats[activeId] || { messages: [], members: [], meetings: {} };
  const folderOf = new Map(inbox.folderItems.map((item) => [item.conversation_id, item.folder_id]));
  const visible = threads.filter((thread) => `${thread.name} ${thread.login}`.toLowerCase().includes(query.trim().toLowerCase()));
  const teamThreads = visible.filter((thread) => thread.kind === "team");
  const otherThreads = visible.filter((thread) => thread.kind !== "team" && !folderOf.has(thread.id));
  const participant = active?.login ? people.find((person) => person.login === active.login) : null;
  const sharedProjects = participant ? projects.filter((project) => project.team.includes(participant.login)) : [];
  const meetingList = Object.values(chat.meetings).filter((meeting) => new Date(meeting.endsAt) > new Date()).sort((a, b) => a.startsAt.localeCompare(b.startsAt));

  const loadInbox = useCallback(async () => {
    const result = await apiRequest("/api/conversations");
    const next = { conversations: result.conversations || [], folders: result.folders || [], folderItems: result.folderItems || [], upgraded: Boolean(result.upgraded) };
    setInbox(next);
    return next;
  }, []);

  const loadChat = useCallback(async (conversationId) => {
    const result = await apiRequest(`/api/conversations?conversationId=${encodeURIComponent(conversationId)}`);
    setChats((current) => ({ ...current, [conversationId]: { messages: result.messages || [], members: result.members || [], meetings: result.meetings || {} } }));
    setInbox((current) => ({ ...current, conversations: current.conversations.map((item) => item.id === conversationId ? { ...item, unread: 0 } : item) }));
    await send("/api/messages", "PATCH", { conversationId }).catch(() => {});
  }, []);

  const open = useCallback(async (conversationId) => {
    setActiveId(conversationId);
    setShowList(false);
    setDraft("");
    setError("");
    setEmojiOpen(false);
    try { await loadChat(conversationId); }
    catch (cause) { setError(cause.message); }
  }, [loadChat]);

  // Opening /dashboard#chat/<someone> or #chat/<conversation> goes straight there.
  useEffect(() => {
    let live = true;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const next = await loadInbox();
        if (!live) return;
        const list = next.conversations.map((conversation) => toThread(conversation, me)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
        const wanted = UUID.test(targetLogin)
          ? list.find((thread) => thread.id === targetLogin)
          : targetLogin ? list.find((thread) => thread.kind === "person" && thread.login.toLowerCase() === targetLogin.toLowerCase()) : null;
        if (wanted) await open(wanted.id);
        else if (targetLogin && !UUID.test(targetLogin) && me && createdFor.current !== targetLogin) {
          createdFor.current = targetLogin;
          const { conversationId } = await send("/api/conversations", "POST", { recipientLogin: targetLogin });
          await loadInbox();
          if (live) await open(conversationId);
        } else if (list.length && window.matchMedia("(min-width: 721px)").matches) {
          await open(list[0].id);
          setShowList(true);
        }
      } catch (cause) {
        if (live) setError(cause.message);
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [targetLogin, me, loadInbox, open]);

  useEffect(() => {
    const refresh = () => { loadInbox().catch(() => {}); if (activeId) loadChat(activeId).catch(() => {}); };
    const timer = window.setInterval(refresh, 15000);
    const client = window.covalSupabase;
    const channel = activeId ? client?.channel(`coval-messages-${activeId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "coval_messages", filter: `conversation_id=eq.${activeId}` }, refresh)
      .subscribe() : null;
    window.addEventListener("coval-messages-changed", refresh);
    return () => { window.removeEventListener("coval-messages-changed", refresh); window.clearInterval(timer); if (channel) client.removeChannel(channel); };
  }, [activeId, loadInbox, loadChat]);

  useEffect(() => {
    const sync = () => setCallsOn(callsEnabled());
    window.addEventListener("coval-calls-setting", sync);
    return () => window.removeEventListener("coval-calls-setting", sync);
  }, []);

  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [activeId, chat.messages.length]);

  useEffect(() => {
    if (!emojiOpen) return undefined;
    const close = (event) => { if (event.type === "keydown" ? event.key === "Escape" : !emojiRef.current?.contains(event.target)) setEmojiOpen(false); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, [emojiOpen]);

  // Runs one change, then reloads so every part of the screen agrees.
  async function act(work, done) {
    setError("");
    try {
      await work();
      await loadInbox();
      if (done) notify(done);
      return true;
    } catch (cause) {
      setError(cause.message || "That didn't work.");
      return false;
    }
  }

  async function submitMessage(event) {
    event?.preventDefault();
    const content = draft.trim();
    if (!content || !activeId || sending) return;
    setSending(true);
    setError("");
    try {
      const { message } = await send("/api/messages", "POST", { conversationId: activeId, content });
      setFreshId(message.id);
      setChats((current) => ({ ...current, [activeId]: { ...chat, messages: [...chat.messages, message] } }));
      setInbox((current) => ({ ...current, conversations: current.conversations.map((item) => item.id === activeId ? { ...item, latestMessage: message } : item) }));
      setDraft("");
    } catch (cause) { setError(cause.message); }
    finally { setSending(false); inputRef.current?.focus(); }
  }

  function insertEmoji(emoji) {
    const input = inputRef.current;
    const start = input?.selectionStart ?? draft.length;
    const end = input?.selectionEnd ?? draft.length;
    const next = `${draft.slice(0, start)}${emoji}${draft.slice(end)}`;
    if (next.length > 4000) return;
    setDraft(next);
    window.requestAnimationFrame(() => { input?.focus(); input?.setSelectionRange(start + emoji.length, start + emoji.length); });
  }

  async function respond(eventId, accept) {
    try {
      const { meetings } = await send("/api/calendar", "POST", { action: "respond", eventId, accept });
      setChats((current) => ({ ...current, [activeId]: { ...chat, meetings: { ...chat.meetings, ...meetings } } }));
    } catch (cause) { setError(cause.message); }
  }

  function openDialog(next) {
    setDialog(next);
    setPicked(new Set());
    if (next.type === "group" || next.type === "add") {
      setCandidates(null);
      apiRequest("/api/conversations?candidates=1").then((result) => setCandidates(result.candidates || [])).catch((cause) => { setError(cause.message); setCandidates([]); });
    }
  }

  async function leave(thread) {
    if (!window.confirm(`Leave “${thread.name}”?`)) return;
    const left = await act(() => send("/api/conversations", "DELETE", { conversationId: thread.id }), "You left the chat.");
    if (left && thread.id === activeId) { setActiveId(""); setShowList(true); }
  }

  const move = (conversationId, folderId) => act(() => send("/api/chat-folders", "PATCH", { conversationId, folderId }));

  const row = (thread) => <ThreadRow key={thread.id} thread={thread} active={thread.id === activeId} folders={inbox.folders} folderId={folderOf.get(thread.id)} canOrganise={inbox.upgraded}
    onSelect={() => open(thread.id)} onMove={(folderId) => move(thread.id, folderId)} onNewFolder={() => openDialog({ type: "folder", conversationId: thread.id })} onLeave={() => leave(thread)} />;

  async function submitDialog(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    let created = "";
    let ok = false;
    if (dialog.type === "direct") {
      ok = await act(async () => {
        const login = form.get("login");
        const existing = threads.find((thread) => thread.kind === "person" && thread.login === login);
        created = existing?.id || (await send("/api/conversations", "POST", { recipientLogin: login })).conversationId;
      });
    } else if (dialog.type === "group") {
      ok = await act(async () => { created = (await send("/api/conversations", "POST", { group: { name: form.get("name"), memberIds: [...picked] } })).conversationId; }, "Group created.");
    } else if (dialog.type === "add") {
      ok = await act(() => send("/api/conversations", "PATCH", { conversationId: activeId, addMemberIds: [...picked] }), "Added to the group.");
      if (ok) loadChat(activeId).catch(() => {});
    } else if (dialog.type === "rename") {
      ok = await act(() => send("/api/conversations", "PATCH", { conversationId: activeId, name: form.get("name") }), "Group renamed.");
    } else if (dialog.type === "folder") {
      const body = { name: form.get("name"), color: form.get("color") };
      ok = dialog.folder
        ? await act(() => send("/api/chat-folders", "PATCH", { folderId: dialog.folder.id, ...body }))
        : await act(() => send("/api/chat-folders", "POST", { ...body, conversationId: dialog.conversationId }), "Folder created.");
    }
    if (ok) { setDialog(null); if (created) open(created); }
  }

  async function removeMember(userId) {
    const removed = await act(() => send("/api/conversations", "PATCH", { conversationId: activeId, removeMemberId: userId }), "Removed from the group.");
    if (removed) loadChat(activeId).catch(() => {});
  }

  async function deleteFolder(folder) {
    if (!window.confirm(`Delete the folder “${folder.name}”? The chats stay.`)) return;
    if (await act(() => send("/api/chat-folders", "DELETE", { folderId: folder.id }), "Folder deleted.")) setDialog(null);
  }

  const isGroupLike = active && active.kind !== "person";
  const subtitle = !active ? "" : active.kind === "person" ? (active.login ? `@${active.login}` : "Direct message") : `${chat.members.length} ${chat.members.length === 1 ? "member" : "members"}`;

  return <>
    {error && <div className="backend-status-banner" role="alert"><div><strong>Messaging needs attention.</strong><p>{error}</p></div><button type="button" className="button" onClick={() => setError("")}>Dismiss</button></div>}
    <section className={`chat-workspace surface-card${showList ? " mobile-list-open" : ""}${showDetails ? " details-open" : ""}`} aria-label="Messages">
      <aside className="chat-sidebar">
        <div className="chat-sidebar-heading">
          <h2>Messages</h2>
          <div className="chat-new">
            <button type="button" className="quiet-icon" title="New direct message" aria-label="New direct message" onClick={() => openDialog({ type: "direct" })}><Icon name="message" size={16} /></button>
            {inbox.upgraded && <button type="button" className="quiet-icon" title="New group" aria-label="New group chat" onClick={() => openDialog({ type: "group" })}><Icon name="users" size={16} /></button>}
            {inbox.upgraded && <button type="button" className="quiet-icon" title="New folder" aria-label="New chat folder" onClick={() => openDialog({ type: "folder" })}><Icon name="folder" size={16} /></button>}
          </div>
        </div>
        <label className="search-field chat-search"><Icon name="search" size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search chats…" aria-label="Search chats" /></label>
        <div className="conversation-list">
          {inbox.upgraded && <div className="teams-box">
            <div className="list-heading"><Icon name="briefcase" size={13} /> Teams</div>
            {teamThreads.map(row)}
            {!teamThreads.length && <p className="chat-note">{query ? "No team chats match." : <>Every team gets a chat. <button type="button" className="text-button" onClick={() => navigate("teams")}>Create a team</button></>}</p>}
          </div>}
          {inbox.folders.map((folder) => {
            const inside = visible.filter((thread) => thread.kind !== "team" && folderOf.get(thread.id) === folder.id);
            const unread = inside.reduce((sum, thread) => sum + thread.unread, 0);
            const collapsed = folder.collapsed && !query;
            return <div key={folder.id} className={`chat-folder color-${folder.color}`}>
              <div className="folder-heading">
                <button type="button" className="folder-toggle" aria-expanded={!collapsed} onClick={() => act(() => send("/api/chat-folders", "PATCH", { folderId: folder.id, collapsed: !folder.collapsed }))}>
                  <Icon name={collapsed ? "chevronRight" : "chevronDown"} size={13} /><span>{folder.name}</span><small>{inside.length}</small>{collapsed && unread > 0 && <b>{unread}</b>}
                </button>
                <button type="button" className="quiet-icon" aria-label={`Edit folder ${folder.name}`} title="Edit folder" onClick={() => openDialog({ type: "folder", folder })}><Icon name="settings" size={13} /></button>
              </div>
              {!collapsed && inside.map(row)}
              {!collapsed && !inside.length && <p className="chat-note">Empty. Use ⋯ on a chat to move it here.</p>}
            </div>;
          })}
          <div className="list-heading">Direct{inbox.upgraded ? " & groups" : ""}</div>
          {otherThreads.map(row)}
          {!otherThreads.length && (loading ? <Skeleton label="Loading your chats" rows={4} compact /> : <p className="chat-note">{query ? "No chats match." : "No direct messages yet."}</p>)}
        </div>
      </aside>

      <section className="chat-main" aria-label={active ? `Conversation with ${active.name}` : "Conversation"}>
        {active ? <>
          <header className={`chat-header${active.kind === "team" ? " is-team" : ""}`}>
            <button type="button" className="quiet-icon mobile-chat-back" aria-label="Show conversations" onClick={() => setShowList(true)}><Icon name="arrowRight" size={18} /></button>
            <ThreadAvatar thread={active} size="sm" />
            <div className="chat-header-copy"><h2>{active.name}</h2><span>{subtitle}</span></div>
            {active.kind === "team" && inbox.upgraded && <button type="button" className="button" aria-label="Schedule a meeting" onClick={() => openDialog({ type: "meeting" })}><Icon name="activity" size={15} /> <span className="hide-narrow">Schedule</span></button>}
            {callsOn && inbox.upgraded && active.peerId && <button type="button" className="quiet-icon" aria-label={`Call ${active.name}`} title="Voice call (beta)" onClick={() => window.dispatchEvent(new CustomEvent("coval-call", { detail: { userId: active.peerId, name: active.name, conversationId: active.id } }))}><Icon name="phone" size={17} /></button>}
            <button type="button" className={`quiet-icon${showDetails ? " selected" : ""}`} aria-label="Conversation details" aria-pressed={showDetails} onClick={() => setShowDetails((value) => !value)}><Icon name="info" size={17} /></button>
          </header>
          <div className="message-history" role="log" aria-live="polite" aria-relevant="additions">
            <History messages={chat.messages} members={chat.members} meetings={chat.meetings} me={me} group={isGroupLike} freshId={freshId} onRespond={respond} />
            {!chat.messages.length && <div className="message-empty"><ThreadAvatar thread={active} /><strong>This is the start of {active.name}</strong><p>Say hello.</p></div>}
            <div ref={endRef} />
          </div>
          <form className="message-composer" onSubmit={submitMessage}>
            <div className="composer-box">
              <textarea ref={inputRef} value={draft} rows={1} maxLength={4000} placeholder={`Message ${active.name}…`} aria-label="Write a message"
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) submitMessage(event); }} />
              <div className="composer-actions">
                <span className="hide-narrow">Enter to send, Shift+Enter for a new line</span>
                <div className="composer-actions-buttons">
                  <div className="composer-emoji-picker" ref={emojiRef}>
                    <button type="button" className="emoji-picker-trigger" aria-expanded={emojiOpen} aria-label="Insert emoji" onClick={() => setEmojiOpen((value) => !value)}>😀</button>
                    {emojiOpen && <div className="emoji-picker-popover" role="dialog" aria-label="Choose an emoji">
                      <div className="emoji-category-tabs">{emojiCategories.map((category, index) => <button key={category.name} type="button" aria-selected={index === emojiCategory} aria-label={category.name} title={category.name} onClick={() => setEmojiCategory(index)}>{category.icon}</button>)}</div>
                      <div className="emoji-grid">{emojiCategories[emojiCategory].emojis.map((emoji, index) => <button key={`${emoji}-${index}`} type="button" className="emoji-option" onClick={() => insertEmoji(emoji)}>{emoji}</button>)}</div>
                    </div>}
                  </div>
                  <button type="submit" className="send-button" aria-label="Send message" disabled={!draft.trim() || sending}><Icon name="send" size={15} /></button>
                </div>
              </div>
            </div>
          </form>
        </> : <div className="message-empty"><span className="chat-tile"><Icon name="message" size={20} /></span><strong>{loading ? "Loading your inbox…" : "Pick a conversation"}</strong><p>{loading ? "Fetching saved conversations." : "Team chats are on the left. Start a direct message any time."}</p></div>}
      </section>

      {active && <aside className="chat-details">
        <div className="details-heading"><span className="eyebrow">{active.kind === "team" ? "TEAM CHAT" : active.kind === "group" ? "GROUP" : "CONVERSATION"}</span><button type="button" className="quiet-icon" aria-label="Close details" onClick={() => setShowDetails(false)}><Icon name="x" size={15} /></button></div>
        <ThreadAvatar thread={active} />
        <h3>{active.name}</h3>
        <p className="chat-note">{subtitle}</p>
        {active.kind === "team" && <div className="details-actions">
          {inbox.upgraded && <button type="button" className="button button-primary" onClick={() => openDialog({ type: "meeting" })}><Icon name="plus" size={14} /> Schedule meeting</button>}
          <button type="button" className="button" onClick={() => navigate("teams")}><Icon name="activity" size={14} /> Team calendar</button>
        </div>}
        {active.kind === "team" && meetingList.length > 0 && <div className="details-block"><span className="list-heading">Upcoming</span>{meetingList.map((meeting) => <p key={meeting.id} className="upcoming"><strong>{meeting.title}</strong><small>{timeRange(meeting.startsAt, meeting.endsAt)}</small></p>)}</div>}
        {isGroupLike && <div className="details-block">
          <span className="list-heading">Members</span>
          {chat.members.map((member) => <div key={member.user_id} className="details-member">
            <button type="button" onClick={() => navigate(`profile/member-${member.user_id}`)}><Avatar initials={initialsOf(memberName(member))} name={memberName(member)} src={member.coval_profiles?.avatar_url || ""} size="xs" /><span>{memberName(member)}{member.user_id === me ? " (you)" : ""}</span></button>
            {active.kind === "group" && active.createdBy === me && member.user_id !== me && <button type="button" className="quiet-icon" aria-label={`Remove ${memberName(member)}`} title="Remove" onClick={() => removeMember(member.user_id)}><Icon name="x" size={13} /></button>}
          </div>)}
        </div>}
        {active.kind === "group" && <div className="details-actions">
          <button type="button" className="button" onClick={() => openDialog({ type: "add" })}><Icon name="plus" size={14} /> Add people</button>
          <button type="button" className="button" onClick={() => openDialog({ type: "rename" })}>Rename</button>
          <button type="button" className="button is-danger" onClick={() => leave(active)}>Leave group</button>
        </div>}
        {active.kind === "person" && <div className="details-actions">
          {participant && <button type="button" className="button" onClick={() => navigate(`profile/${participant.id}`)}>View profile</button>}
          <button type="button" className="button is-danger" onClick={() => leave(active)}>Leave chat</button>
        </div>}
        {active.kind === "person" && sharedProjects.length > 0 && <div className="details-block"><span className="list-heading">Shared repositories</span>{sharedProjects.map((project) => <p key={project.id} className="upcoming"><strong>{project.name}</strong><small>{project.status}</small></p>)}</div>}
      </aside>}
    </section>

    {dialog?.type === "meeting" && active && <MeetingDialog teamId={active.teamId} teamName={active.name}
      members={chat.members.map((member) => ({ userId: member.user_id, name: memberName(member), avatar: member.coval_profiles?.avatar_url || "", isYou: member.user_id === me }))}
      onClose={() => setDialog(null)} onScheduled={() => { setDialog(null); notify("Meeting scheduled."); loadChat(activeId).catch(() => {}); loadInbox().catch(() => {}); }} />}

    {dialog && dialog.type !== "meeting" && <Dialog label="Chat options" onClose={() => setDialog(null)}>
      {dialog.type === "direct" && <form className="form-stack" onSubmit={submitDialog}>
        <h2>New direct message</h2>
        <p className="chat-note">Both people need a COVAL account linked to GitHub.</p>
        <label>Person<select name="login" required defaultValue=""><option value="" disabled>Select a person</option>{people.filter((person) => person.login !== currentUser?.githubLogin).map((person) => <option key={person.login} value={person.login}>{person.name} (@{person.login})</option>)}</select></label>
        <div className="form-actions"><button type="button" className="button" onClick={() => setDialog(null)}>Cancel</button><button type="submit" className="button button-primary">Start chat</button></div>
      </form>}
      {(dialog.type === "group" || dialog.type === "add") && <form className="form-stack" onSubmit={submitDialog}>
        <h2>{dialog.type === "group" ? "New group" : "Add people"}</h2>
        {dialog.type === "group" && <label>Group name<input name="name" required minLength={2} maxLength={80} placeholder="Hackathon crew" /></label>}
        <PeoplePicker candidates={candidates} picked={picked} onToggle={(id) => setPicked((current) => toggleIn(current, id))} exclude={dialog.type === "add" ? chat.members.map((member) => member.user_id) : []} />
        <div className="form-actions"><button type="button" className="button" onClick={() => setDialog(null)}>Cancel</button><button type="submit" className="button button-primary" disabled={!picked.size}>{dialog.type === "group" ? "Create group" : "Add"}</button></div>
      </form>}
      {dialog.type === "rename" && <form className="form-stack" onSubmit={submitDialog}>
        <h2>Rename group</h2>
        <label>Group name<input name="name" required minLength={2} maxLength={80} defaultValue={active?.name} /></label>
        <div className="form-actions"><button type="button" className="button" onClick={() => setDialog(null)}>Cancel</button><button type="submit" className="button button-primary">Save</button></div>
      </form>}
      {dialog.type === "folder" && <form className="form-stack" onSubmit={submitDialog}>
        <h2>{dialog.folder ? "Edit folder" : "New folder"}</h2>
        <p className="chat-note">Folders are private. Only you see how you organise your chats.</p>
        <label>Name<input name="name" required maxLength={40} defaultValue={dialog.folder?.name || ""} placeholder="College" /></label>
        <fieldset className="swatches"><legend>Colour</legend>{FOLDER_COLORS.map((color) => <label key={color} title={color}><input type="radio" name="color" value={color} defaultChecked={color === (dialog.folder?.color || "violet")} /><i className={`folder-dot color-${color}`} /><span className="sr-only">{color}</span></label>)}</fieldset>
        <div className="form-actions">
          {dialog.folder && <button type="button" className="button is-danger" onClick={() => deleteFolder(dialog.folder)}>Delete</button>}
          <button type="button" className="button" onClick={() => setDialog(null)}>Cancel</button><button type="submit" className="button button-primary">{dialog.folder ? "Save" : "Create"}</button>
        </div>
      </form>}
    </Dialog>}
  </>;
}
