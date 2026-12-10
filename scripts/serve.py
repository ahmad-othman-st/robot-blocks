"""Local web server for the block website (instead of `python -m http.server`).

It sends `Cache-Control: no-cache`, so the browser always asks whether a file changed (a cheap 304 if not).
Without it the browser may keep an old copy of index.html next to new JS files after an update,
and the page breaks (that happened: the Connect button lost its text).

Usage (from the project folder):  python web/scripts/serve.py [port]     default port 8642
"""
import functools
import http.server
import os
import socket
import sys


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json",
        ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


class DualStackServer(http.server.ThreadingHTTPServer):
    """Listen on IPv6 and IPv4 (the browser may use ::1 or 127.0.0.1 for localhost)."""
    address_family = socket.AF_INET6

    def server_bind(self):
        try:
            self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        except (AttributeError, OSError):
            pass
        super().server_bind()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8642
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    handler = functools.partial(Handler, directory=root)
    with DualStackServer(("::", port), handler) as httpd:
        print(f"Serving {root} on http://localhost:{port}/ (no-cache)", flush=True)
        httpd.serve_forever()


if __name__ == "__main__":
    main()
