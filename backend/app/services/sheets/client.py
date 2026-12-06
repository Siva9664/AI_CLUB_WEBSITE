"""Minimal Sheets v4 REST client with timeouts and bounded retries."""

import asyncio
import json
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from urllib.parse import quote

import httpx

SCOPE = "https://www.googleapis.com/auth/spreadsheets"
API = "https://sheets.googleapis.com/v4/spreadsheets"
TIMEOUT = httpx.Timeout(20.0, connect=10.0)
MAX_ATTEMPTS = 3
RETRYABLE = {429, 500, 502, 503, 504}

TokenProvider = Callable[[], Awaitable[str]]


class SheetsError(Exception):
    """A Sheets failure; the message never contains credentials."""


def service_account_token_provider(key_file: str, transport: httpx.AsyncBaseTransport | None = None) -> TokenProvider:
    cache: dict[str, float | str] = {"token": "", "expires": 0.0}

    async def provide() -> str:
        if cache["token"] and float(cache["expires"]) > time.time() + 60:
            return str(cache["token"])
        from google.auth import crypt, jwt

        info = json.loads(await asyncio.to_thread(Path(key_file).read_text))
        now = int(time.time())
        claims = {"iss": info["client_email"], "scope": SCOPE, "aud": info["token_uri"], "iat": now, "exp": now + 3600}
        signer = crypt.RSASigner.from_service_account_info(info)
        encoded = jwt.encode(signer, claims)
        assertion = encoded.decode() if isinstance(encoded, bytes) else encoded
        async with httpx.AsyncClient(timeout=TIMEOUT, transport=transport) as http:
            response = await http.post(info["token_uri"], data={
                "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": assertion})
        if response.status_code != 200:
            raise SheetsError(f"Google token endpoint returned {response.status_code}")
        body = response.json()
        cache["token"], cache["expires"] = body["access_token"], time.time() + int(body.get("expires_in", 3600))
        return str(cache["token"])

    return provide


def a1(worksheet: str, cells: str) -> str:
    return "'" + worksheet.replace("'", "''") + "'!" + cells


class SheetsClient:
    def __init__(self, spreadsheet_id: str, token: TokenProvider, transport: httpx.AsyncBaseTransport | None = None,
                 sleep: Callable[[float], Awaitable[None]] = asyncio.sleep):
        self.spreadsheet_id = spreadsheet_id
        self._token = token
        self._transport = transport
        self._sleep = sleep

    async def _call(self, method: str, path: str, **kwargs) -> dict:
        url = f"{API}/{quote(self.spreadsheet_id, safe='')}{path}"
        last = "unknown error"
        for attempt in range(MAX_ATTEMPTS):
            try:
                headers = {"Authorization": f"Bearer {await self._token()}"}
                async with httpx.AsyncClient(timeout=TIMEOUT, transport=self._transport) as http:
                    response = await http.request(method, url, headers=headers, **kwargs)
                if response.status_code < 300:
                    return response.json() if response.content else {}
                last = f"Sheets API returned {response.status_code}"
                if response.status_code not in RETRYABLE:
                    raise SheetsError(last)
                retry_after = response.headers.get("retry-after", "")
                if retry_after.isdigit() and attempt < MAX_ATTEMPTS - 1:
                    await self._sleep(min(int(retry_after), 30))
                    continue
            except httpx.TransportError as error:
                last = f"Sheets API unreachable ({type(error).__name__})"
            if attempt < MAX_ATTEMPTS - 1:
                await self._sleep(2 ** attempt)
        raise SheetsError(last)

    async def clear(self, worksheet: str) -> None:
        await self._call("POST", f"/values/{quote(a1(worksheet, 'A:Z'), safe='')}:clear", json={})

    async def write(self, worksheet: str, start_row: int, values: list[list[str]]) -> None:
        end = start_row + len(values) - 1
        body = {"valueInputOption": "RAW",
                "data": [{"range": a1(worksheet, f"A{start_row}:Z{end}"), "majorDimension": "ROWS", "values": values}]}
        await self._call("POST", "/values:batchUpdate", json=body)

    async def write_rows(self, worksheet: str, rows: list[tuple[int, list[str]]]) -> None:
        data = [{"range": a1(worksheet, f"A{n}:Z{n}"), "majorDimension": "ROWS", "values": [v]} for n, v in rows]
        await self._call("POST", "/values:batchUpdate", json={"valueInputOption": "RAW", "data": data})

    async def read(self, worksheet: str) -> list[list[str]]:
        body = await self._call("GET", f"/values/{quote(a1(worksheet, 'A:Z'), safe='')}",
                                params={"majorDimension": "ROWS", "valueRenderOption": "UNFORMATTED_VALUE"})
        return [[str(cell) for cell in row] for row in body.get("values", [])]
