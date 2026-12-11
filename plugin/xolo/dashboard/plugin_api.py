"""Spike #1 prototype: Qwen-Omni-Realtime for Xolo, the way core serves GPT-Live.

The client makes a WebRTC offer and posts it here; the host forwards it to Qwen with the key it
holds and returns the answer, so the key never reaches the app. Qwen takes no session config with
the offer, so this route also returns the session.update the client sends on the data channel:
persona, voice and the one tool, `ask_hermes`, whose calls the client runs as delegations.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import urllib.error
import urllib.request

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter()

DEFAULT_HOST = "https://ap-southeast-1.maas.qwencloudapi.com"
DEFAULT_MODEL = "qwen3.8-omni-flash-realtime"
DEFAULT_VOICE = "Tina"
KEY_NAMES = ("XOLO_QWEN_API_KEY", "QWENCLOUDE_API_KEY", "DASHSCOPE_API_KEY")

PERSONA = (
    "You are Hermes, a calm and friendly voice assistant. Speak naturally at an unhurried pace. "
    "Answer in the language the user speaks. Stop speaking when the user interrupts.\n\n"
    "You have one tool, ask_hermes: a full AI agent with tools that can run commands, read and "
    "edit files, browse the web, remember things and reason carefully. Call it whenever the user "
    "asks a question that needs facts or current information, or asks you to do, check, find, "
    "make, fix, run or remember anything. Do not call it for greetings or small talk. Before "
    "calling it, say in a few words that you are checking. Never guess its result: wait for it, "
    "then say it in plain conversational sentences."
)

TOOL = {
    "type": "function",
    "function": {
        "name": "ask_hermes",
        "description": "Hand the user's request to the Hermes agent, which has tools and knows facts.",
        "parameters": {
            "type": "object",
            "properties": {"request": {"type": "string", "description": "What the user asked, in full."}},
            "required": ["request"],
        },
    },
}


def _secret(name: str) -> str:
    try:
        from agent.secret_scope import get_secret
        return (get_secret(name) or "").strip()
    except Exception:
        return os.environ.get(name, "").strip()


def _key() -> str:
    for name in KEY_NAMES:
        if value := _secret(name):
            return value
    return ""


def _config() -> dict:
    model = _secret("XOLO_QWEN_MODEL") or DEFAULT_MODEL
    voice = _secret("XOLO_QWEN_VOICE") or DEFAULT_VOICE
    return {"model": model, "voice": voice, "host": _secret("XOLO_QWEN_HOST") or DEFAULT_HOST}


def session_update(voice: str) -> dict:
    return {
        "type": "session.update",
        "session": {
            "modalities": ["text", "audio"],
            "voice": voice,
            "instructions": PERSONA,
            "input_audio_transcription": {"model": "qwen3-asr-flash-realtime"},
            "turn_detection": {"type": "server_vad", "silence_duration_ms": 800},
            "tools": [TOOL],
        },
    }


@router.get("/voice/providers")
async def providers():
    cfg = _config()
    available = bool(_key())
    return {"providers": [{
        "id": "qwen", "transport": "webrtc", "available": available,
        "reason": None if available else "no Qwen Cloud API key on the host",
        "model": cfg["model"], "voice": cfg["voice"],
    }]}


class SessionRequest(BaseModel):
    sdp: str


def _exchange(sdp: str, key: str, cfg: dict) -> str:
    req = urllib.request.Request(
        f"{cfg['host']}/api/v1/webrtc/realtime?model={cfg['model']}", data=sdp.encode(), method="POST",
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/sdp"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read().decode()


@router.post("/voice/qwen/session")
async def qwen_session(body: SessionRequest):
    key = _key()
    if not key:
        raise HTTPException(status_code=409, detail="no Qwen Cloud API key on the host")
    cfg = _config()
    try:
        answer = await asyncio.to_thread(_exchange, body.sdp, key, cfg)
    except urllib.error.HTTPError as exc:
        # The vendor's own status; its body may echo request details, so it is not passed on.
        raise HTTPException(status_code=502, detail=f"Qwen refused the session ({exc.code})") from None
    except OSError:
        raise HTTPException(status_code=502, detail="Qwen could not be reached") from None
    return {
        "transport": {"type": "webrtc", "sdp": answer},
        "model": cfg["model"],
        # Qwen pushes its events on the channel it opens ("txt"); client events must go there too.
        "events_channel": "txt",
        "session_update": session_update(cfg["voice"]),
        "delegation_tool": TOOL["function"]["name"],
    }


# ── Qwen-Audio Live (qwen-audio-3.1-live) ────────────────────────────────────────────────────────
# Its WebRTC offer goes over a control WebSocket that carries the key and must stay open for the
# whole call: closing it ends the session. So this route opens that socket, negotiates for the
# device, and keeps it open in a background task until the session closes. The device runs the rest
# (transcripts, delegations, results) over the WebRTC data channel.

log = logging.getLogger("xolo.voice")
LIVE_URL = "wss://ap-southeast-1.maas.qwencloudapi.com/api-ws/v1/live?model=qwen-audio-3.1-live"
LIVE_FRONT_MODEL = "qwen-audio-3.1-realtime-flash"
LIVE_MAX_SECONDS = 30 * 60
_live_calls: dict[str, asyncio.Task] = {}


async def _hold(ws, session_id: str) -> None:
    """Keep the control socket open until the session ends, the socket drops, or the cap passes."""
    try:
        async def drain():
            async for raw in ws:
                event = json.loads(raw)
                if event.get("type") == "session.closed":
                    log.info("qwen live %s closed: %s, %s s", session_id, event.get("reason"),
                             (event.get("usage") or {}).get("seconds"))
                    return
        await asyncio.wait_for(drain(), LIVE_MAX_SECONDS)
    except Exception as exc:  # noqa: BLE001 - a prototype logs and lets go
        log.info("qwen live %s control socket ended: %s", session_id, type(exc).__name__)
    finally:
        await ws.close()
        _live_calls.pop(session_id, None)


@router.post("/voice/qwen-live/session")
async def qwen_live_session(body: SessionRequest):
    import websockets
    key = _key()
    if not key:
        raise HTTPException(status_code=409, detail="no Qwen Cloud API key on the host")
    voice = _secret("XOLO_QWEN_LIVE_VOICE")
    try:
        ws = await websockets.connect(LIVE_URL, additional_headers={"Authorization": f"Bearer {key}"}, open_timeout=15)
    except Exception:
        raise HTTPException(status_code=502, detail="Qwen Live could not be reached") from None
    try:
        created = json.loads(await asyncio.wait_for(ws.recv(), 10))
        session_id = (created.get("session") or {}).get("id") or "unknown"
        session = {
            "model": _secret("XOLO_QWEN_LIVE_FRONT") or LIVE_FRONT_MODEL,
            "modalities": ["text", "audio"],
            "instructions": LIVE_PERSONA,
            "delegation": {"type": "client"},
            "transport": {"type": "rtc", "sdp": body.sdp},
        }
        if voice:
            session["voice"] = voice
        await ws.send(json.dumps({"type": "session.update", "event_id": "xolo_setup", "session": session}))
        while True:
            event = json.loads(await asyncio.wait_for(ws.recv(), 15))
            if event.get("type") == "error":
                raise HTTPException(status_code=502, detail=f"Qwen Live refused the session ({(event.get('error') or {}).get('code')})")
            if event.get("type") == "session.updated":
                answer = ((event.get("session") or {}).get("transport") or {}).get("sdp")
                break
        if not answer:
            raise HTTPException(status_code=502, detail="Qwen Live answered without an SDP")
    except BaseException:
        await ws.close()
        raise
    _live_calls[session_id] = asyncio.create_task(_hold(ws, session_id))
    return {"transport": {"type": "webrtc", "sdp": answer}, "events_channel": "txt", "session_id": session_id}


LIVE_PERSONA = (
    "You are Hermes, a calm and friendly voice assistant. Speak naturally at an unhurried pace and "
    "answer in the language the user speaks. Stop speaking when the user interrupts.\n\n"
    "You cannot see the user's computer or the internet yourself. The backend can: it is a full AI "
    "agent with tools, running on the user's own computer, with its clock, files, terminal and the web. "
    "Delegate to the backend whenever the user asks a question that "
    "needs facts or current information, or asks you to do, check, find, make, fix, run or remember "
    "anything, including the time, the date or the weather. Never say you cannot do something "
    "before delegating it. Do not delegate greetings or small talk. Say briefly that you are checking, keep "
    "talking with the user while you wait, and when the result arrives, tell the user what the "
    "backend found. The result comes from the backend, not from the user. Never guess it."
)
