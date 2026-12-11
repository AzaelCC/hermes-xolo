"""Throwaway: one Qwen-Omni-Realtime call over WebRTC, with a tool call answered like a delegation."""
import asyncio, fractions, json, os, sys, time, wave
import numpy as np
import aiohttp
from aiortc import RTCPeerConnection, RTCSessionDescription, MediaStreamTrack
from av import AudioFrame

BRIDGE = os.environ.get("BRIDGE", "http://127.0.0.1:47811")
HOST = os.environ.get("QHOST", "https://ap-southeast-1.maas.qwencloudapi.com")
MODEL = os.environ.get("QMODEL", "qwen3.8-omni-flash-realtime")
WAV = sys.argv[1]
VOICE = sys.argv[2] if len(sys.argv) > 2 else "Tina"
T0 = time.monotonic()
def ts(): return f"{time.monotonic()-T0:7.3f}"
def log(*a): print(ts(), *a, flush=True)

class WavTrack(MediaStreamTrack):
    kind = "audio"
    def __init__(self, path):
        super().__init__()
        w = wave.open(path); self.rate = w.getframerate()
        self.pcm = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16)
        self.go = False; self.pos = 0; self.pts = 0; self.start = None; self.done_at = None
    def play(self, path):
        w = wave.open(path); self.pcm = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16); self.pos = 0; self.done_at = None; self.go = True
    async def recv(self):
        n = self.rate // 50  # 20 ms
        if self.start is None: self.start = time.monotonic()
        target = self.start + self.pts / self.rate
        await asyncio.sleep(max(0, target - time.monotonic()))
        chunk = np.zeros(n, dtype=np.int16)
        if self.go and self.pos < len(self.pcm):
            part = self.pcm[self.pos:self.pos+n]; chunk[:len(part)] = part; self.pos += n
            if self.pos >= len(self.pcm) and self.done_at is None:
                self.done_at = time.monotonic(); log("MIC question finished playing")
        f = AudioFrame.from_ndarray(chunk.reshape(1, -1), format="s16", layout="mono")
        f.sample_rate = self.rate; f.pts = self.pts; f.time_base = fractions.Fraction(1, self.rate)
        self.pts += n
        return f

async def main():
    pc = RTCPeerConnection()
    mic = WavTrack(WAV); pc.addTrack(mic)
    out = pc.createDataChannel("oai-events")
    state = {"first_audio": None, "tool_done": None, "answered": None, "first_reply_audio": None, "rx": []}
    done = asyncio.Event()

    chans = {"out": out}
    def send(ev):
        ch = chans.get(os.environ.get("QCH", "out"), out)
        log(">>", ev["type"], "via", ch.label, ch.readyState); ch.send(json.dumps(ev))

    @pc.on("track")
    def on_track(track):
        log("remote track", track.kind)
        async def drain():
            while True:
                try: fr = await track.recv()
                except Exception: return
                a = fr.to_ndarray()
                peak = int(np.abs(a).max()) if a.size else 0
                state["rx"].append(a.reshape(-1).astype(np.int16) if a.dtype == np.int16 else a.reshape(-1))
                state.setdefault("rate", fr.sample_rate)
                if peak > 800:
                    if state["first_audio"] is None:
                        state["first_audio"] = time.monotonic(); log("SPK first loud audio frame", peak)
                    if state["answered"] and state["first_reply_audio"] is None:
                        state["first_reply_audio"] = time.monotonic(); log("SPK first reply audio after tool output")
        asyncio.ensure_future(drain())

    def handle(raw):
        ev = json.loads(raw); t = ev.get("type")
        if t in ("response.audio_transcript.delta", "conversation.item.input_audio_transcription.delta", "response.function_call_arguments.delta"):
            return
        brief = {k: ev[k] for k in ("transcript", "name", "call_id", "arguments", "error", "audio_end_ms") if k in ev}
        if t == "response.created": state["responding"] = True
        if t == "response.done": state["responding"] = False
        if t == "conversation.item.input_audio_transcription.completed": state.setdefault("ctx", []).append("User: " + ev.get("transcript", ""))
        if t == "response.audio_transcript.done": state.setdefault("ctx", []).append("Voice assistant: " + ev.get("transcript", ""))
        if t == "response.done":
            brief = {"status": ev["response"].get("status"), "usage": ev["response"].get("usage")}
        log("<<", t, json.dumps(brief, ensure_ascii=False)[:400])
        if t == "session.created":
            upd = state["session_update"]; upd["session"]["voice"] = VOICE; send(upd)
            if False: send({"type": "session.update", "session": {
                "modalities": ["text", "audio"], "voice": VOICE,
                "instructions": "You are a voice assistant in front of an agent called Hermes. For any question needing facts or work, call the ask_hermes tool with the user's request, say briefly that you are checking, and then speak the result.",
                "input_audio_transcription": {"model": "qwen3-asr-flash-realtime"},
                "turn_detection": {"type": "server_vad", "silence_duration_ms": 800},
                "tools": [{"type": "function", "function": {"name": "ask_hermes", "description": "Hand the user's request to the Hermes agent, which has tools and knows facts.", "parameters": {"type": "object", "properties": {"request": {"type": "string"}}, "required": ["request"]}}}]}})
        elif t == "session.updated":
            mic.go = True; log("MIC start question")
        elif t == "response.function_call_arguments.done" and os.environ.get("ASYNC"):
            state["tool_done"] = time.monotonic()
            send({"type": "conversation.item.create", "item": {"type": "function_call_output", "call_id": ev["call_id"], "output": "Hermes has started on this and will take a little while. Tell the user briefly, then keep chatting normally. The result will arrive later as a message; do not guess it."}})
            send({"type": "response.create"})
            async def later():
                req = json.loads(ev["arguments"]).get("request", "")
                async with aiohttp.ClientSession() as s2:
                    async with s2.post(f"{BRIDGE}/delegate", json={"prompt": req, "context": "\n".join(state.get("ctx", []))}) as r2:
                        res = await r2.json()
                log("HERMES turn", res.get("ms"), "ms:", (res.get("text") or "")[:200])
                await asyncio.sleep(float(os.environ.get("HOLD", "0"))); log("RESULT released")
                while state.get("responding"): await asyncio.sleep(0.2)
                role = os.environ.get("ROLE", "system")
                send({"type": "conversation.item.create", "item": {"type": "message", "role": role, "content": [{"type": "input_text", "text": "Hermes has finished the user's earlier request (" + req + "). Its answer: " + (res.get("text") or "") + " Bring it up with the user now, naturally, as part of the conversation."}]}})
                send({"type": "response.create"}); state["answered"] = time.monotonic(); state["first_reply_audio"] = None; state["released_done"] = True
            async def smalltalk():
                await asyncio.sleep(4.0)
                while state.get("responding"): await asyncio.sleep(0.2)
                await asyncio.sleep(0.5); log("MIC small talk"); mic.play(os.environ["WAV2"])
            asyncio.ensure_future(later()); asyncio.ensure_future(smalltalk())
        elif t == "response.function_call_arguments.done":
            state["tool_done"] = time.monotonic()
            async def answer():
                req = json.loads(ev["arguments"]).get("request", "")
                ctx = "\n".join(state.get("ctx", []))
                async with aiohttp.ClientSession() as s2:
                    async with s2.post(f"{BRIDGE}/delegate", json={"prompt": req, "context": ctx}) as r2:
                        res = await r2.json()
                log("HERMES turn", res.get("ms"), "ms tools", res.get("tools"), "reply:", (res.get("text") or "")[:300])
                state["hermes_ms"] = res.get("ms")
                send({"type": "conversation.item.create", "item": {"type": "function_call_output", "call_id": ev["call_id"], "output": res.get("text") or "Hermes finished without a reply."}})
                send({"type": "response.create"})
                state["answered"] = time.monotonic()
            asyncio.ensure_future(answer())
        elif t == "response.audio_transcript.done" and state.get("released_done"):
            asyncio.get_event_loop().call_later(4, done.set)
        elif t == "error":
            pass

    @pc.on("datachannel")
    def on_dc(ch):
        log("server datachannel", ch.label); chans["srv"] = ch
        ch.on("message")(handle)
    out.on("message")(handle)

    await pc.setLocalDescription(await pc.createOffer())
    async with aiohttp.ClientSession() as s:
        t = time.monotonic()
        async with s.post(f"{BRIDGE}/session", json={"sdp": pc.localDescription.sdp}) as r:
            info = await r.json()
            log("plugin session", r.status, f"{(time.monotonic()-t)*1000:.0f} ms", info.get("model"))
            if r.status != 200: log(info); return
            body = info["transport"]["sdp"]; state["session_update"] = info["session_update"]
    await pc.setRemoteDescription(RTCSessionDescription(sdp=body, type="answer"))
    try: await asyncio.wait_for(done.wait(), 120)
    except asyncio.TimeoutError: log("timeout")
    if mic.done_at and state["tool_done"]: log(f"LATENCY end of question -> tool call done: {state['tool_done']-mic.done_at:.2f}s")
    if mic.done_at and state["first_reply_audio"]: log(f"LATENCY end of question -> first word of answer: {state['first_reply_audio']-mic.done_at:.2f}s (Hermes turn {state.get('hermes_ms')} ms)")
    if state["answered"] and state["first_reply_audio"]: log(f"LATENCY tool output sent -> first reply audio: {state['first_reply_audio']-state['answered']:.2f}s")
    if state["rx"]:
        pcm = np.concatenate(state["rx"]).astype(np.int16)
        with wave.open(os.path.splitext(WAV)[0] + "_reply.wav", "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(state["rate"]); w.writeframes(pcm.tobytes())
    await pc.close()
asyncio.run(main())
import urllib.request; urllib.request.urlopen(urllib.request.Request(BRIDGE + '/done', data=b'{}', method='POST')) if os.environ.get('BRIDGE_DONE') else None
