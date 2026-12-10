#!/usr/bin/env python3
"""Telegram Bot API helper for the DARKLINK channel bot.

Token sources (in order):
  1. env var DARKLINK_BOT_TOKEN (local testing / manual runs);
  2. the connected Secure Vault credential for custom.telegram-bot-darklink,
     fetched as a short-lived surrogate via dynamic_credential_entry — the
     same pattern the web-builder bot uses. The surrogate is a temporary
     exchange value, never the real token, and the URL goes only to the
     approved host api.telegram.org. The token is never stored in a file
     and never printed in logs or error output.

Usage:
    tg_api.py <method> [json-params]
"""
import json
import os
import sys
import urllib.error
import urllib.request
import uuid

API_HOST = "api.telegram.org"
CREDENTIAL = "custom.telegram-bot-darklink"


def _token():
    token = os.environ.get("DARKLINK_BOT_TOKEN", "").strip()
    if token:
        return token
    sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
    from dynamic_credentials import dynamic_credential_entry
    entry = dynamic_credential_entry(CREDENTIAL, "access_token")
    return str(entry["surrogate"]).strip()


def bot_url(method):
    return f"https://{API_HOST}/bot{_token()}/{method}"


def call(method, params=None):
    """JSON POST to a Bot API method. Returns the parsed response dict.
    A token-fetch failure returns ok=False instead of raising, so one
    flaky credential lookup can never kill the update loop."""
    data = json.dumps(params or {}, ensure_ascii=False).encode("utf-8")
    try:
        req = urllib.request.Request(
            bot_url(method), data=data,
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read().decode("utf-8", "replace"))
        except Exception:
            return {"ok": False, "error_code": e.code,
                    "description": "HTTP error"}
    except Exception as e:
        # Never include the URL (and therefore the token) in the error.
        return {"ok": False, "error": type(e).__name__ + ": " + str(e)}


def send_document(chat_id, path, caption=None):
    """Multipart file upload — same proven pattern as the web-builder bot."""
    boundary = "----darklinkboundary" + uuid.uuid4().hex
    filename = os.path.basename(path)
    with open(path, "rb") as f:
        file_bytes = f.read()
    body = b""

    def field(name, value):
        nonlocal body
        body += f"--{boundary}\r\n".encode()
        body += (f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
                 ).encode()
        body += f"{value}\r\n".encode()

    field("chat_id", str(chat_id))
    if caption:
        field("caption", caption)
    body += f"--{boundary}\r\n".encode()
    body += (f'Content-Disposition: form-data; name="document"; '
             f'filename="{filename}"\r\n'
             "Content-Type: application/vnd.android.package-archive\r\n\r\n"
             ).encode()
    body += file_bytes + b"\r\n"
    body += f"--{boundary}--\r\n".encode()
    req = urllib.request.Request(
        bot_url("sendDocument"), data=body,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read().decode("utf-8", "replace"))
        except Exception:
            return {"ok": False, "error_code": e.code,
                    "description": "HTTP error"}
    except Exception as e:
        return {"ok": False, "error": type(e).__name__ + ": " + str(e)}


def main(argv):
    if len(argv) < 2:
        print("usage: tg_api.py <method> [json-params]", file=sys.stderr)
        return 2
    try:
        params = json.loads(argv[2]) if len(argv) > 2 else {}
    except json.JSONDecodeError as e:
        print(f"bad json params: {e}", file=sys.stderr)
        return 2
    result = call(argv[1], params)
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
