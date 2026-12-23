"""Enforce a bounded multipart envelope before parsing individual image fields."""

from starlette.responses import JSONResponse


class PredictionUploadLimit:
    def __init__(self, app, max_bytes):
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["path"] != "/predict" or scope["method"] != "POST":
            return await self.app(scope, receive, send)

        body = bytearray()
        while True:
            event = await receive()
            if event["type"] == "http.disconnect":
                return
            chunk = event.get("body", b"")
            if len(body) + len(chunk) > self.max_bytes:
                response = JSONResponse({"detail": "Upload exceeds the multipart size limit"}, status_code=413)
                return await response(scope, receive, send)
            body.extend(chunk)
            if not event.get("more_body", False):
                break

        async def replay():
            nonlocal body
            if body is None:
                return await receive()
            event = {"type": "http.request", "body": bytes(body), "more_body": False}
            body = None
            return event

        return await self.app(scope, replay, send)
