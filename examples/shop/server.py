"""A stand-in server: answers with its name, and whether it can reach what it was told to need."""
import json, os, socket, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

port, needs = int(sys.argv[1]), sys.argv[2:]


def reaches(target):
    host, p = target.split(":")
    try:
        socket.create_connection((host, int(p)), 2).close()
        return True
    except OSError:
        return False


class Answer(BaseHTTPRequestHandler):
    def do_GET(self):
        body = json.dumps({"machine": os.environ.get("MACHINE"), "reaches": {t: reaches(t) for t in needs}}).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


ThreadingHTTPServer(("", port), Answer).serve_forever()
