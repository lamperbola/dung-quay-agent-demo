"""Ask Gemini which nearby counter fits the simulated location."""

from contextlib import closing
from http.client import HTTPException, HTTPSConnection
import json
import logging
import os
import re

from .agent import RequestError, normalize_order, rank_nearby
from .demo_data import LOCATIONS_BY_ID

DEFAULT_MODEL = "gemini-3.5-flash-lite"
DEFAULT_FALLBACK_MODELS = ("gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.1-flash-lite")
TRANSIENT_STATUSES = frozenset({404, 500, 502, 503, 504})
INSTRUCTION = (
    "Choose the counter most consistent with the distance measurements. "
    "Return ask if there is no clear winner or multiple counters are within the accuracy radius."
)


class _TransientGeminiError(ValueError):
    pass


def _fallback_models(primary):
    raw = os.environ.get("GEMINI_FALLBACK_MODELS", "").strip()
    candidates = [item.strip() for item in raw.split(",") if item.strip()] if raw else list(DEFAULT_FALLBACK_MODELS)
    return [m for m in candidates if m != primary and re.fullmatch(r"[A-Za-z0-9._-]+", m)]


def request_choice(api_key, model, evidence, choices):
    payload = {
        "systemInstruction": {"parts": [{"text": INSTRUCTION}]},
        "contents": [{"role": "user", "parts": [{"text": json.dumps(evidence)}]}],
        "generationConfig": {"maxOutputTokens": 1024, "responseMimeType": "application/json", "responseSchema": {
            "type": "OBJECT", "required": ["choice"],
            "properties": {"choice": {"type": "STRING", "enum": choices}},
        }},
    }
    with closing(HTTPSConnection("generativelanguage.googleapis.com", timeout=12)) as conn:
        conn.request("POST", f"/v1beta/models/{model}:generateContent", json.dumps(payload),
                     {"Content-Type": "application/json", "x-goog-api-key": api_key})
        with conn.getresponse() as response:
            if response.status != 200:
                detail = ""
                try:
                    err_body = json.loads(response.read(4096))
                    err = err_body.get("error", {}) if isinstance(err_body, dict) else {}
                    parts = [p for p in (err.get("status"), err.get("message")) if p]
                    detail = ": ".join(parts)
                except Exception:
                    detail = ""
                message = f"Gemini HTTP {response.status} ({model}){': ' + detail if detail else ''}"
                if response.status in TRANSIENT_STATUSES:
                    raise _TransientGeminiError(message)
                raise ValueError(message)
            body = json.loads(response.read(65537))
    candidate = body["candidates"][0]
    if candidate["finishReason"] != "STOP":
        raise ValueError(f"Incomplete Gemini response ({candidate.get('finishReason')})")
    output = "".join(part["text"] for part in candidate["content"]["parts"] if not part.get("thought"))
    return json.loads(output)["choice"]


def location_choice(data, api_key, model):
    engine = data.get("engine")
    if engine not in (None, "", "local", "gemini"):
        raise RequestError("Chế độ xếp hạng không hợp lệ.")
    if engine == "local":
        return None
    position = data.get("location")
    location = LOCATIONS_BY_ID.get(position) if isinstance(position, str) else None
    if not api_key or not location or data.get("merchant") or normalize_order(data.get("order")):
        return None
    if not re.fullmatch(r"[A-Za-z0-9._-]+", model):
        return "unavailable"
    aliases = {"ask": "ask"}
    counters = []
    for index, (shop, distance, _) in enumerate(rank_nearby(location, False), start=1):
        alias = f"counter_{index}"
        counters.append({"id": alias, "distanceM": round(distance, 1)})
        aliases[alias] = shop.id
    evidence = {"accuracyM": location.accuracy, "counters": counters}
    models_to_try = [model, *_fallback_models(model)]
    for current in models_to_try:
        try:
            choice = request_choice(api_key, current, evidence, list(aliases))
            return aliases[choice]
        except (_TransientGeminiError, HTTPException, OSError) as error:
            logging.warning("Gemini transient failure (%s): %s", current, error)
            continue
        except (ValueError, KeyError, IndexError, TypeError, AttributeError) as error:
            logging.warning("Gemini location choice unavailable: %s", error)
            return "unavailable"
    return "unavailable"
