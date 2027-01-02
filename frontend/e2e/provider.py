"""A login provider for the browser test: anybody signs in as any address. Never run it anywhere else.

It also plays the system that tasks are sent to (`meridian/delivery.py`), at `/tasks`.

It speaks real OpenID Connect, so what runs is the product's own sign-in code, signature check included.
"""

import base64
import hashlib
import hmac
import json
import os
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlencode, urlsplit

from joserfc import jwt
from joserfc.jwk import RSAKey

PORT = 11601
ISSUER = f"http://localhost:{PORT}"
KEY = RSAKey.generate_key(2048, {"kid": "e2e", "use": "sig", "alg": "RS256"})


class Provider(BaseHTTPRequestHandler):
    def _send(self, body: str, kind: str = "application/json", status: int = 200, **headers: str) -> None:
        self.send_response(status)
        for name, value in {"Content-Type": kind, **headers}.items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body.encode())

    def do_GET(self):
        url = urlsplit(self.path)
        asked = {k: v[0] for k, v in parse_qs(url.query).items()}
        if url.path == "/.well-known/openid-configuration":
            self._send(json.dumps({
                "issuer": ISSUER, "authorization_endpoint": f"{ISSUER}/login", "token_endpoint": f"{ISSUER}/token",
                "jwks_uri": f"{ISSUER}/keys", "id_token_signing_alg_values_supported": ["RS256"],
            }))
        elif url.path == "/keys":
            self._send(json.dumps({"keys": [KEY.as_dict(private=False)]}))
        elif url.path == "/login" and "email" not in asked:
            hidden = "".join(f'<input type="hidden" name="{k}" value="{v}">' for k, v in asked.items())
            self._send(f'<form>{hidden}<label>Email <input name="email"></label><button>Sign in</button></form>', "text/html")
        elif url.path == "/login":
            code = base64.urlsafe_b64encode(json.dumps([asked["email"], asked.get("nonce"), asked["client_id"]]).encode()).decode()
            self._send("", status=302, Location=f"{asked['redirect_uri']}?{urlencode({'code': code, 'state': asked['state']})}")
        else:
            self._send("", status=404)

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        if self.path == "/tasks":
            signed = hmac.new(os.environ["MERIDIAN_TASK_WEBHOOK_SECRET"].encode(), body, hashlib.sha256).hexdigest()
            if self.headers["X-Meridian-Signature"] != f"sha256={signed}":
                return self._send("{}", status=403)
            return self._send(json.dumps({"id": "T-1", "url": f"https://tracker.example/{quote(json.loads(body)['title'])}"}))
        form = parse_qs(body.decode())
        email, nonce, client = json.loads(base64.urlsafe_b64decode(form["code"][0]))
        now = int(time.time())
        claims = {"iss": ISSUER, "sub": f"sub-{email}", "aud": client, "iat": now, "exp": now + 300,
                  "nonce": nonce, "email": email, "email_verified": True}
        self._send(json.dumps({
            "access_token": "x", "token_type": "Bearer", "expires_in": 300,
            "id_token": jwt.encode({"alg": "RS256", "kid": "e2e"}, claims, KEY),
        }))

    def log_message(self, *_args):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", PORT), Provider).serve_forever()
