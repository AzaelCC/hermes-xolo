"""Spike #1 prototype: Qwen-Omni-Realtime for Xolo, the way core serves GPT-Live.

The client makes a WebRTC offer and posts it here; the host forwards it to Qwen with the key it
holds and returns the answer, so the key never reaches the app. Qwen takes no session config with
the offer, so this route also returns the session.update the client sends on the data channel:
persona, voice and the one tool, `ask_hermes`, whose calls the client runs as delegations.
"""
from __future__ import annotations

import asyncio
import json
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
