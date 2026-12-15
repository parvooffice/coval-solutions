import { useEffect, useRef, useState } from "react";
import Icon from "./dashboard-icon";
import { apiRequest } from "../lib/client-api";
import { callsEnabled, createCall } from "../lib/calls";
import "../calls.css";

const ICE_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }];
const SIGNALS = "coval_call_signals";

const initials = (name) => String(name || "?").split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

function Timer({ since }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <span className="call-timer">{clock(Math.max(0, Math.round((now - since) / 1000)))}</span>;
}

function CallPanel({ userId, name }) {
  const [view, setView] = useState({ status: "idle" });
  const audioRef = useRef(null);
  const callRef = useRef(null);
  const nameRef = useRef(name);
  useEffect(() => { nameRef.current = name; }, [name]);

  useEffect(() => {
    const client = window.covalSupabase;
    if (!client) return undefined;
    const controller = createCall({
      sendSignal: async ({ callId, to, type, payload }) => {
        const { error } = await client.from(SIGNALS).insert({ call_id: callId, to_user: to, type, payload });
        if (error) throw error;
      },
      getAudio: () => navigator.mediaDevices.getUserMedia({ audio: true }),
      createPeer: () => new RTCPeerConnection({ iceServers: ICE_SERVERS }),
      onRemoteStream: (stream) => { if (audioRef.current) audioRef.current.srcObject = stream; },
      postLog: async (conversationId, content) => {
        await apiRequest("/api/messages", { method: "POST", body: JSON.stringify({ conversationId, content }) });
        window.dispatchEvent(new Event("coval-messages-changed"));
      },
      onChange: setView,
    });
    callRef.current = controller;

    // Signals arrive over Realtime; the poll covers a dropped connection. Each is handled once, in order.
    const seen = new Set();
    let queue = Promise.resolve();
    const handle = (row) => {
      if (seen.has(row.id)) return;
      seen.add(row.id);
      queue = queue.then(async () => {
        if (Date.now() - Date.parse(row.created_at) < 120000) {
          let signal = row;
          if (row.type === "offer") {
            // Take the caller's name from their profile, not from what their browser sent.
            const { data } = await client.from("coval_profiles").select("profile_name,github_login").eq("user_id", row.from_user).maybeSingle();
            signal = { ...row, payload: { ...row.payload, name: data?.profile_name || data?.github_login || "A COVAL member" } };
          }
          await controller.receive(signal);
        }
        await client.from(SIGNALS).delete().eq("id", row.id);
      }).catch(() => {});
    };
    const poll = async () => {
      const { data } = await client.from(SIGNALS).select("*").eq("to_user", userId).order("id").limit(50);
      data?.forEach(handle);
    };
    const channel = client.channel(`coval-calls-${userId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: SIGNALS, filter: `to_user=eq.${userId}` }, ({ new: row }) => handle(row))
      .subscribe();
    const timer = window.setInterval(() => { poll().catch(() => {}); }, 4000);
    poll().catch(() => {});

    const onCall = ({ detail }) => controller.start({ userId: detail.userId, name: detail.name }, detail.conversationId, nameRef.current);
    const onLeave = () => controller.hangup();
    window.addEventListener("coval-call", onCall);
    window.addEventListener("pagehide", onLeave);
    return () => {
      window.removeEventListener("coval-call", onCall);
      window.removeEventListener("pagehide", onLeave);
      window.clearInterval(timer);
      client.removeChannel(channel);
      controller.hangup();
    };
  }, [userId]);

  useEffect(() => {
    if (view.status !== "ended") return undefined;
    const timer = window.setTimeout(() => setView({ status: "idle" }), 4000);
    return () => window.clearTimeout(timer);
  }, [view]);

  const { status, peer } = view;
  const ringing = status === "incoming";
  const line = { outgoing: "Calling…", incoming: "Incoming voice call", connecting: "Connecting…", ended: view.message }[status];
  return <>
    <audio ref={audioRef} autoPlay />
    {status !== "idle" && <div className={`call-card is-${status}`} role={ringing ? "alertdialog" : "status"} aria-label={`Voice call with ${peer.name}`}>
      <span className="call-avatar" aria-hidden="true">{initials(peer.name)}</span>
      <div className="call-copy">
        <strong>{peer.name}</strong>
        <span>{status === "active" ? <><Timer since={view.startedAt} />{view.muted ? " · muted" : ""}</> : line}</span>
      </div>
      {status !== "ended" && <div className="call-actions">
        {ringing && <>
          <button type="button" className="button" onClick={() => callRef.current?.decline()}>Decline</button>
          <button type="button" className="button call-accept" autoFocus onClick={() => callRef.current?.accept()}><Icon name="phone" size={15} /> Accept</button>
        </>}
        {!ringing && <>
          {status === "active" && <button type="button" className="button" aria-pressed={view.muted} onClick={() => callRef.current?.toggleMute()}>{view.muted ? "Unmute" : "Mute"}</button>}
          <button type="button" className="button call-end" onClick={() => callRef.current?.hangup()}>{status === "outgoing" ? "Cancel" : "Hang up"}</button>
        </>}
      </div>}
      {(ringing || status === "outgoing") && <p className="call-note">Beta. Some college and mobile networks block direct calls.</p>}
    </div>}
  </>;
}

/** Listens for calls only when the member has turned calls on in Settings. */
export default function CallLayer({ userId, name }) {
  const [enabled, setEnabled] = useState(callsEnabled);
  useEffect(() => {
    const sync = () => setEnabled(callsEnabled());
    window.addEventListener("coval-calls-setting", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("coval-calls-setting", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return enabled && userId ? <CallPanel userId={userId} name={name} /> : null;
}
