#!/usr/bin/env python3
"""HERMES SNIPER OS — X (Twitter) ingestion sidecar.

Searches X with scweet using a burner account's auth_token cookie, then POSTs
new tweets to the HERMES backend (POST /api/x/ingest) every X_POLL_SECONDS.

Setup:
    cd sidecar
    python -m venv .venv && source .venv/bin/activate
    pip install -r requirements.txt
    # set X_AUTH_TOKEN (and optionally X_KEYWORDS) in the repo-root .env
    python x_scraper.py

Payload sent to the backend (JSON array):
    [{ "id": "...", "author": "...", "text": "...", "timestamp": "...", "url": "..." }]
"""
from __future__ import annotations

import json
import os
import signal
import sys
import time
from pathlib import Path
from typing import Any

import requests

try:
    from dotenv import load_dotenv
except ImportError:  # python-dotenv is optional; plain environment variables also work
    load_dotenv = None

ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = ROOT / ".env"
if load_dotenv is not None:
    # Existing process environment variables win; missing ones come from .env.
    load_dotenv(ENV_FILE, override=False)

DEFAULT_INGEST_URL = "http://localhost:3000/api/x/ingest"
DEFAULT_KEYWORDS = ["$SOL", "pump.fun", "CTO", "#Solana", "memecoin"]
DEFAULT_STATE_FILE = Path(__file__).resolve().parent / ".seen_tweets.json"
MAX_SEEN_IDS = 5000


def env(name: str, default: str | None = None) -> str | None:
    value = os.getenv(name)
    if value is None or not value.strip():
        return default
    return value.strip()


def env_number(name: str, default: float, minimum: float, maximum: float) -> float:
    raw = env(name)
    try:
        value = float(raw) if raw is not None else default
    except ValueError:
        value = default
    return min(maximum, max(minimum, value))


def log(message: str) -> None:
    print(f"[x-sidecar] {time.strftime('%H:%M:%S')} {message}", flush=True)


def clean_secret(value: str | None) -> str | None:
    """Normalize a secret from .env: strip spaces and matching quotes, reject placeholders."""
    if value is None:
        return None
    cleaned = value.strip()
    if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in ("'", '"'):
        cleaned = cleaned[1:-1].strip()
    lowered = cleaned.lower()
    if not cleaned or lowered.startswith("<") or lowered.startswith("your_") or lowered in {"changeme", "replace_me", "x_auth_token"}:
        return None
    return cleaned


def warn_if_env_exposed(path: Path) -> None:
    """Warn when the .env file can be read by other local users (should be 600)."""
    try:
        if path.exists() and path.stat().st_mode & 0o077:
            log(f"warning: {path} is readable by other users — run: chmod 600 {path}")
    except OSError:
        pass


def load_seen(path: Path) -> dict[str, None]:
    try:
        ids = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(ids, list):
            return {str(item): None for item in ids[-MAX_SEEN_IDS:]}
    except (OSError, ValueError):
        pass
    return {}


def save_seen(path: Path, seen: dict[str, None]) -> None:
    try:
        path.write_text(json.dumps(list(seen.keys())), encoding="utf-8")
    except OSError as exc:
        log(f"could not save state file {path}: {exc}")


def tweet_to_payload(tweet: dict[str, Any]) -> dict[str, Any] | None:
    """Map one scweet tweet record to the backend ingest shape."""
    tweet_id = str(tweet.get("tweet_id") or tweet.get("id") or "").strip()
    text = str(tweet.get("text") or "").strip()
    if not tweet_id or not text:
        return None
    user = tweet.get("user") if isinstance(tweet.get("user"), dict) else {}
    author = str(user.get("screen_name") or tweet.get("author") or "unknown").lstrip("@")
    url = str(tweet.get("tweet_url") or tweet.get("url") or "").strip()
    if not url:
        url = f"https://x.com/{author}/status/{tweet_id}"
    return {
        "id": tweet_id,
        "author": author,
        "text": text[:900],
        "timestamp": tweet.get("timestamp"),
        "url": url,
    }


def search_new_tweets(
    client: Any,
    keywords: list[str],
    per_keyword: int,
    seen: dict[str, None],
) -> list[dict[str, Any]]:
    batch_ids: set[str] = set()
    candidates: list[dict[str, Any]] = []
    failed = 0
    for keyword in keywords:
        try:
            tweets = client.search(keyword, limit=per_keyword) or []
        except Exception as exc:  # scweet raises on rate limits, auth errors, network issues
            failed += 1
            log(f"search failed for {keyword!r}: {type(exc).__name__}: {exc}")
            continue
        for tweet in tweets:
            if not isinstance(tweet, dict):
                continue
            payload = tweet_to_payload(tweet)
            if payload is None:
                continue
            tweet_id = payload["id"]
            if tweet_id in seen or tweet_id in batch_ids:
                continue
            batch_ids.add(tweet_id)
            candidates.append(payload)
        time.sleep(1)  # small gap between search requests
    if keywords and failed == len(keywords):
        log("all searches failed this cycle")
    return candidates


def post_tweets(url: str, tweets: list[dict[str, Any]]) -> dict[str, Any] | None:
    try:
        res = requests.post(url, json=tweets, timeout=30)
        if res.status_code >= 400:
            log(f"ingest HTTP {res.status_code}: {res.text[:200]}")
            return None
        data = res.json()
        return data if isinstance(data, dict) else {}
    except (requests.RequestException, ValueError) as exc:
        log(f"ingest request failed: {type(exc).__name__}: {exc}")
        return None


def main() -> int:
    warn_if_env_exposed(ENV_FILE)
    auth_token = clean_secret(env("X_AUTH_TOKEN"))
    if not auth_token:
        log(f"X_AUTH_TOKEN is missing or a placeholder. Add the auth_token cookie of a burner X account to {ENV_FILE}.")
        return 1
    # The token is passed only to Scweet. It is never logged or sent to the backend.

    try:
        from Scweet import Scweet
    except ImportError:
        log("Scweet is not installed. Run: pip install -r sidecar/requirements.txt")
        return 1

    raw_keywords = env("X_KEYWORDS") or ""
    keywords = [k.strip() for k in raw_keywords.split(",") if k.strip()] or DEFAULT_KEYWORDS
    ingest_url = env("X_INGEST_URL", DEFAULT_INGEST_URL) or DEFAULT_INGEST_URL
    poll_seconds = env_number("X_POLL_SECONDS", 30, 5, 3600)
    per_keyword = int(env_number("X_TWEETS_PER_KEYWORD", 10, 1, 50))
    state_path = Path(env("X_STATE_FILE", str(DEFAULT_STATE_FILE)) or DEFAULT_STATE_FILE)
    seen = load_seen(state_path)

    stopping = False

    def handle_stop(signum: int, _frame: Any) -> None:
        nonlocal stopping
        stopping = True
        log(f"signal {signum} received — stopping after this cycle")

    signal.signal(signal.SIGINT, handle_stop)
    signal.signal(signal.SIGTERM, handle_stop)

    try:
        client = Scweet(auth_token=auth_token)
    except Exception as exc:
        log(f"could not start Scweet client: {type(exc).__name__}: {exc}")
        return 1

    log(f"searching {len(keywords)} queries every {poll_seconds:.0f}s -> {ingest_url}")
    log(f"queries: {', '.join(keywords)}")

    while not stopping:
        started = time.monotonic()
        fresh = search_new_tweets(client, keywords, per_keyword, seen)
        if fresh:
            result = post_tweets(ingest_url, fresh)
            if result is not None:
                for tweet in fresh:
                    seen[tweet["id"]] = None
                while len(seen) > MAX_SEEN_IDS:
                    seen.pop(next(iter(seen)))
                save_seen(state_path, seen)
                log(
                    f"sent {len(fresh)} new tweet(s) -> ingested {result.get('ingested', '?')}, "
                    f"duplicates {result.get('duplicates', '?')}, invalid {result.get('invalid', '?')}"
                )
            else:
                log(f"kept {len(fresh)} tweet(s) unseen; will retry next cycle")
        else:
            log("no new tweets")

        while not stopping:
            remaining = poll_seconds - (time.monotonic() - started)
            if remaining <= 0:
                break
            time.sleep(min(1.0, remaining))

    log("stopped")
    return 0


if __name__ == "__main__":
    sys.exit(main())
