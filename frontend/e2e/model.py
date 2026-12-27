"""Not a model. It stands where Ollama would and answers by fixed rules, so that the browser test can
follow notes to the board's record, and a question to its answer, on a machine without an AI.

It says nothing about how good a model's suggestions are: `scripts/eval_notes.py` measures that.
"""

import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

RULES = (
    ("decision", r"The board agreed to (?P<text>[^.]+)\.", None),
    ("action", r"(?P<person>[A-Z]\w+ [A-Z]\w+) will (?P<text>[^.]+)\.", None),
    ("position", r"(?P<person>[A-Z]\w+ [A-Z]\w+) is against (?P<text>[^.]+)\.", "OPPOSED"),
)


def reply(asked: dict) -> str:
    wants = asked.get("format", {}).get("properties", {})
    if "suggestions" in wants:
        notes = asked["messages"][-1]["content"]
        return json.dumps({"suggestions": [
            {"kind": kind, "quote": m[0], "text": m["text"], "person": m.groupdict().get("person"), "stance": stance}
            for kind, rule, stance in RULES for m in re.finditer(rule, notes)
        ]})
    if "relationships" in wants:
        return json.dumps({"entities": [], "relationships": []})
    if "search_query" in wants:
        return json.dumps({"entities": [], "needs_graph": False, "needs_vector": True, "search_query": ""})
    return "The board moved the launch because the port is closed in winter [1]."


class Ollama(BaseHTTPRequestHandler):
    def do_POST(self):
        asked = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path == "/api/embed":
            texts = asked["input"] if isinstance(asked["input"], list) else [asked["input"]]
            lines = [{"embeddings": [[1.0] + [0.0] * 1023 for _ in texts]}]
        elif asked.get("stream"):
            words = re.findall(r"\S+\s*", reply(asked))
            lines = [{"message": {"content": w}, "done": False} for w in words] + [{"message": {"content": ""}, "done": True}]
        else:
            lines = [{"message": {"content": reply(asked)}, "done": True}]
        self.send_response(200)
        self.end_headers()
        self.wfile.write("\n".join(map(json.dumps, lines)).encode())

    def log_message(self, *_args):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 11434), Ollama).serve_forever()
