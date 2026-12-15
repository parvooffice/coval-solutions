// One-to-one voice calls: the audio goes browser to browser (WebRTC). Only the set-up messages
// ("signals") pass through Supabase. There is no relay server, so some strict networks will fail.

const RING_MS = 45000;
const CONNECT_MS = 25000;
const SETTING = "coval-calls";

export const callsEnabled = () => window.localStorage.getItem(SETTING) === "on";

export function setCallsEnabled(on) {
  window.localStorage.setItem(SETTING, on ? "on" : "off");
  window.dispatchEvent(new Event("coval-calls-setting"));
}

export const callLength = (seconds) => (seconds < 60 ? `${seconds} sec` : `${Math.round(seconds / 60)} min`);

const FAILED = "Couldn't connect. Some college and mobile networks block direct calls.";

function explain(error) {
  if (error?.name === "NotAllowedError") return "Allow microphone access to make calls.";
  if (error?.name === "NotFoundError") return "No microphone was found.";
  if (error?.code === "42501") return "You can only call teammates and connections.";
  if (error?.code === "PGRST205" || error?.code === "42P01") return "Calls need a one-time database update.";
  return "The call couldn't start.";
}

/**
 * The call state machine. Everything it touches is passed in, so it can be tested without a
 * microphone or a database.
 */
export function createCall({ sendSignal, getAudio, createPeer, onRemoteStream, postLog, onChange, ringMs = RING_MS, connectMs = CONNECT_MS, now = () => Date.now() }) {
  let call = null;
  let outbox = Promise.resolve();

  // Signals are sent one at a time so the offer always arrives before its network candidates.
  function send(current, type, payload = {}) {
    const next = outbox.then(() => sendSignal({ callId: current.id, to: current.peer.userId, type, payload }));
    outbox = next.catch(() => {});
    return next;
  }

  function publish(status) {
    if (!call) return;
    call.status = status;
    onChange({ status, peer: call.peer, muted: call.muted, startedAt: call.startedAt });
  }

  function finish(message, notify) {
    const done = call;
    if (!done) return;
    call = null;
    clearTimeout(done.ringTimer);
    clearTimeout(done.connectTimer);
    done.pc?.close();
    done.stream?.getTracks().forEach((track) => track.stop());
    if (notify) send(done, notify.type, notify.payload).catch(() => {});
    // Only the caller writes the line in the chat, so it appears once.
    if (done.caller && done.offered && done.conversationId) {
      const text = done.startedAt ? `Voice call · ${callLength(Math.round((now() - done.startedAt) / 1000))}` : "Missed voice call";
      Promise.resolve(postLog(done.conversationId, text)).catch(() => {});
    }
    onChange({ status: "ended", peer: done.peer, message });
  }

  async function openPeer(current) {
    const stream = await getAudio();
    if (call !== current) {
      stream.getTracks().forEach((track) => track.stop());
      return false;
    }
    current.stream = stream;
    const pc = createPeer();
    current.pc = pc;
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    pc.onicecandidate = ({ candidate }) => {
      if (candidate && call === current) send(current, "ice", { candidate: candidate.toJSON ? candidate.toJSON() : candidate }).catch(() => {});
    };
    pc.ontrack = ({ streams }) => onRemoteStream(streams[0]);
    pc.onconnectionstatechange = () => {
      if (call !== current) return;
      if (pc.connectionState === "connected" && !current.startedAt) {
        clearTimeout(current.connectTimer);
        current.startedAt = now();
        publish("active");
      } else if (pc.connectionState === "failed") finish(FAILED, { type: "hangup" });
    };
    return true;
  }

  async function addQueued(current) {
    for (const candidate of current.queued.splice(0)) await current.pc.addIceCandidate(candidate).catch(() => {});
  }

  return {
    async start(peer, conversationId, myName) {
      if (call || !peer?.userId) return;
      const current = { id: crypto.randomUUID(), peer, conversationId, caller: true, queued: [], muted: false };
      call = current;
      publish("outgoing");
      try {
        if (!(await openPeer(current))) return;
        const offer = await current.pc.createOffer();
        await current.pc.setLocalDescription(offer);
        await send(current, "offer", { sdp: { type: offer.type, sdp: offer.sdp }, name: myName });
        current.offered = true;
        if (call === current && current.status === "outgoing") current.ringTimer = setTimeout(() => finish("No answer", { type: "hangup" }), ringMs);
      } catch (error) {
        if (call === current) finish(explain(error));
      }
    },

    async accept() {
      const current = call;
      if (!current || current.caller || current.status !== "incoming") return;
      clearTimeout(current.ringTimer);
      publish("connecting");
      try {
        if (!(await openPeer(current))) return;
        await current.pc.setRemoteDescription(current.offer);
        await addQueued(current);
        const answer = await current.pc.createAnswer();
        await current.pc.setLocalDescription(answer);
        await send(current, "answer", { sdp: { type: answer.type, sdp: answer.sdp } });
        if (call === current && !current.startedAt) current.connectTimer = setTimeout(() => finish(FAILED, { type: "hangup" }), connectMs);
      } catch (error) {
        if (call === current) finish(explain(error), { type: "hangup" });
      }
    },

    decline() {
      if (call && !call.caller) finish("Call declined", { type: "decline" });
    },

    hangup() {
      if (call) finish(call.startedAt ? "Call ended" : "Call cancelled", { type: "hangup" });
    },

    toggleMute() {
      if (!call?.stream) return;
      call.muted = !call.muted;
      call.stream.getAudioTracks().forEach((track) => { track.enabled = !call.muted; });
      publish(call.status);
    },

    /** A signal addressed to this member: { call_id, from_user, type, payload }. */
    async receive({ call_id: id, from_user: from, type, payload = {} }) {
      if (type === "offer") {
        if (call) {
          if (call.id !== id) await send({ id, peer: { userId: from } }, "decline", { busy: true }).catch(() => {});
          return;
        }
        call = { id, peer: { userId: from, name: payload.name || "Someone" }, caller: false, offer: payload.sdp, queued: [], muted: false };
        call.ringTimer = setTimeout(() => finish("Missed call"), ringMs);
        publish("incoming");
        return;
      }
      const current = call;
      if (!current || current.id !== id || current.peer.userId !== from) return;
      if (type === "ice") {
        if (current.pc?.remoteDescription) await current.pc.addIceCandidate(payload.candidate).catch(() => {});
        else current.queued.push(payload.candidate);
      } else if (type === "answer" && current.caller && !current.answered) {
        current.answered = true;
        clearTimeout(current.ringTimer);
        publish("connecting");
        current.connectTimer = setTimeout(() => finish(FAILED, { type: "hangup" }), connectMs);
        try {
          await current.pc.setRemoteDescription(payload.sdp);
          await addQueued(current);
        } catch {
          if (call === current) finish(FAILED, { type: "hangup" });
        }
      } else if (type === "decline") finish(payload.busy ? "They're on another call" : "Call declined");
      else if (type === "hangup") finish(current.startedAt || current.caller ? "Call ended" : "Missed call");
    },
  };
}
