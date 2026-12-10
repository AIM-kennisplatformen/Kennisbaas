"""Minimal WebDAV client for SURF Research Drive (Nextcloud) uploads.

Works with an account WebDAV password (``…/remote.php/webdav/``) and with a
password-protected public share (``…/public.php/dav/files/<token>/`` with user
``anonymous``). Paths are relative to the base URL and use ``/`` separators.
"""

from __future__ import annotations

import time
from pathlib import Path, PurePosixPath
from urllib.parse import quote, unquote, urlsplit
from xml.etree import ElementTree

import httpx

_OK = {200, 201, 204}
# Nextcloud answers a stored file with 201 (new) or 204 (replaced). A 200 can
# come from a proxy or a wrong URL that stored nothing.
_STORED = {201, 204}
_DAV = "{DAV:}"


class WebDavError(RuntimeError):
    """A WebDAV request failed. The message never contains credentials."""


class WebDavClient:
    def __init__(
        self,
        base_url: str,
        username: str,
        password: str,
        *,
        transport: httpx.BaseTransport | None = None,
        timeout: float = 600.0,
        retry_delay_seconds: float = 30.0,
    ) -> None:
        self._retry_delay_seconds = retry_delay_seconds
        self._base_path = urlsplit(base_url.rstrip("/") + "/").path
        self._client = httpx.Client(
            base_url=base_url.rstrip("/") + "/",
            auth=(username, password),
            # Nextcloud's public.php endpoints reject requests without it.
            headers={"X-Requested-With": "XMLHttpRequest"},
            timeout=httpx.Timeout(timeout, connect=30.0),
            transport=transport,
        )

    def __enter__(self) -> WebDavClient:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()

    def close(self) -> None:
        self._client.close()

    def ensure_folder(self, folder: str) -> None:
        """Create ``folder`` and every missing parent; existing ones are kept."""

        parts = _segments(folder)
        for depth in range(1, len(parts) + 1):
            path = "/".join(parts[:depth])
            response = self._request("MKCOL", path)
            # 405: the collection already exists.
            if response.status_code not in _OK | {405}:
                raise _error("MKCOL", path, response)

    def upload(self, local_file: Path, remote_path: str) -> None:
        """PUT ``local_file``; one retry after a server error or a dropped connection."""

        for attempt in (1, 2):
            try:
                with local_file.open("rb") as body:
                    response = self._request("PUT", remote_path, content=body)
            except WebDavError:
                if attempt == 2:
                    raise
            else:
                if response.status_code in _STORED:
                    return
                if response.status_code < 500 or attempt == 2:
                    raise _error("PUT", remote_path, response)
            time.sleep(self._retry_delay_seconds)

    def size(self, remote_path: str) -> int:
        """The stored size of ``remote_path`` in bytes, as the server reports it."""

        response = self._request("PROPFIND", remote_path, headers={"Depth": "0"})
        if response.status_code != 207:
            raise _error("PROPFIND", remote_path, response)
        length = ElementTree.fromstring(response.content).find(f".//{_DAV}getcontentlength")
        try:
            return int(length.text or "")
        except (AttributeError, ValueError):
            raise WebDavError(f"PROPFIND {remote_path} reported no size") from None

    def download(self, remote_path: str, local_file: Path) -> None:
        """GET ``remote_path`` into ``local_file``; no partial file stays behind."""

        try:
            with self._client.stream("GET", _url(remote_path)) as response:
                if response.status_code != 200:
                    raise _error("GET", remote_path, response)
                with local_file.open("wb") as out:
                    for chunk in response.iter_bytes():
                        out.write(chunk)
        except httpx.HTTPError as exc:
            local_file.unlink(missing_ok=True)
            raise WebDavError(f"GET {remote_path} failed: {type(exc).__name__}") from None
        except WebDavError:
            local_file.unlink(missing_ok=True)
            raise

    def list_names(self, folder: str) -> list[str]:
        """Return the names of the entries directly inside ``folder``."""

        response = self._request("PROPFIND", folder.rstrip("/") + "/", headers={"Depth": "1"})
        if response.status_code != 207:
            raise _error("PROPFIND", folder, response)
        # Servers differ in which characters they percent-encode; compare decoded.
        own_path = unquote(self._base_path + _url(folder)).rstrip("/")
        names: list[str] = []
        for href in ElementTree.fromstring(response.content).iter(f"{_DAV}href"):
            path = unquote(urlsplit(href.text or "").path).rstrip("/")
            if path and path != own_path:
                names.append(PurePosixPath(path).name)
        return sorted(names)

    def move(self, source: str, destination: str) -> None:
        """Publish a staged object without replacing an existing archive."""
        response = self._request("MOVE", source, headers={
            "Destination": str(self._client.base_url.join(_url(destination))),
            "Overwrite": "F",
        })
        if response.status_code != 201:
            raise _error("MOVE", source, response)

    def delete(self, remote_path: str) -> None:
        response = self._request("DELETE", remote_path)
        if response.status_code not in _OK | {404}:
            raise _error("DELETE", remote_path, response)

    def _request(self, method: str, path: str, **kwargs) -> httpx.Response:
        try:
            return self._client.request(method, _url(path), **kwargs)
        except httpx.HTTPError as exc:
            raise WebDavError(f"{method} {path or '/'} failed: {type(exc).__name__}") from None


def _segments(path: str) -> list[str]:
    return [part for part in path.split("/") if part]


def _url(path: str) -> str:
    quoted = "/".join(quote(part, safe="") for part in _segments(path))
    return quoted + "/" if path.endswith("/") and quoted else quoted


def _error(method: str, path: str, response: httpx.Response) -> WebDavError:
    hint = {
        401: "wrong user name or password",
        403: "the share or account may not write here",
        404: "wrong URL or folder",
        507: "Research Drive quota is full",
    }.get(response.status_code, "")
    suffix = f" ({hint})" if hint else ""
    return WebDavError(f"{method} {path or '/'} returned HTTP {response.status_code}{suffix}")
