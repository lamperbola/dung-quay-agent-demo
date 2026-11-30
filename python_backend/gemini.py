"""Ask Gemini which nearby counter fits the simulated location."""

from contextlib import closing
from http.client import HTTPException, HTTPSConnection
import json
import re

from .agent import normalize_order, rank_nearby
from .demo_data import LOCATIONS_BY_ID

DEFAULT_MODEL = "gemini-3.1-flash-lite"
INSTRUCTION = (
    "Choose the counter most consistent with the distance measurements. "
    "Return ask if there is no clear winner or multiple counters are within the accuracy radius."
)


def request_choice(api_key, model, evidence, choices):
    payload = {
        "systemInstruction": {"parts": [{"text": INSTRUCTION}]},
        "contents": [{"role": "user", "parts": [{"text": json.dumps(evidence)}]}],
        "generationConfig": {"maxOutputTokens": 512, "responseMimeType": "application/json", "responseSchema": {
            "type": "OBJECT", "required": ["choice"],
            "properties": {"choice": {"type": "STRING", "enum": choices}},
        }},
    }
    with closing(HTTPSConnection("generativelanguage.googleapis.com", timeout=6)) as conn:
        conn.request("POST", f"/v1beta/models/{model}:generateContent", json.dumps(payload),
                     {"Content-Type": "application/json", "x-goog-api-key": api_key})
        with conn.getresponse() as response:
            if response.status != 200:
                raise ValueError("Gemini request failed")
            body = json.loads(response.read(65537))
    candidate = body["candidates"][0]
    if candidate["finishReason"] != "STOP":
        raise ValueError("Incomplete Gemini response")
    output = "".join(part["text"] for part in candidate["content"]["parts"] if not part.get("thought"))
    return json.loads(output)["choice"]


def location_choice(data, api_key, model):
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
    try:
        choice = request_choice(api_key, model, evidence, list(aliases))
        return aliases[choice]
    except (HTTPException, OSError, ValueError, KeyError, IndexError, TypeError, AttributeError):
        return "unavailable"
