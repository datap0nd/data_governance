"""The outbound proxy Metronome uses for HTTPS calls that leave the network.

The GitHub update check and signed remote Flow control both go through it.
Importing this module also makes Python trust the operating system's
certificate store, which corporate TLS inspection needs.
"""

from __future__ import annotations

import logging
import os
import platform
import subprocess
from urllib.parse import urlsplit

try:
    # Corporate TLS interception re-signs outbound HTTPS with a certificate the
    # OS trusts and Python's bundled certifi list does not.
    import truststore
    truststore.inject_into_ssl()
except Exception:
    pass

from app.config import OUTBOUND_PROXY

logger = logging.getLogger(__name__)

_PROXY_CACHE: dict = {}


def _normalize_proxy(value: str) -> str:
    value = value.strip().rstrip("/")
    if value and "://" not in value:
        value = "http://" + value
    return value


def _proxy_for_display(value: str | None) -> str:
    """Return a proxy address without any user:password@ part, for logs and UI."""
    if not value or "@" not in value:
        return value or ""
    scheme, separator, rest = value.partition("://")
    if not separator or not scheme.isalnum():
        scheme, separator, rest = "", "", value
    # Everything up to the last "@" is the user:password part, even when the
    # password itself contains "@" or "/".
    return f"{scheme}{separator}{rest.rsplit('@', 1)[-1]}"


def resolve_proxy(target_url: str) -> str | None:
    """Find the outbound proxy for a URL.

    Order: the Proxy setting, standard proxy env vars, then the Windows system
    proxy settings (which evaluate a configured PAC setup script). Returns
    None for a direct connection. Cached per host for the process lifetime.
    """
    if OUTBOUND_PROXY:
        return _normalize_proxy(OUTBOUND_PROXY)
    for name in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"):
        value = os.environ.get(name)
        if value:
            return _normalize_proxy(value)
    if platform.system() != "Windows":
        return None
    host = urlsplit(target_url).netloc
    if host in _PROXY_CACHE:
        return _PROXY_CACHE[host]
    proxy = None
    try:
        script = (
            "$ErrorActionPreference='SilentlyContinue';"
            f"$u=[Uri]'{target_url}';"
            "$p=[System.Net.WebRequest]::GetSystemWebProxy().GetProxy($u);"
            "if ($p -and $p.AbsoluteUri -ne $u.AbsoluteUri) { Write-Output $p.AbsoluteUri }"
        )
        result = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
            capture_output=True,
            text=True,
            timeout=20,
        )
        lines = [line.strip() for line in (result.stdout or "").splitlines() if line.strip()]
        if lines:
            proxy = _normalize_proxy(lines[-1])
    except Exception:
        logger.exception("Could not resolve the Windows system proxy for %s", target_url)
    _PROXY_CACHE[host] = proxy
    logger.info("Outbound proxy for %s: %s", host, _proxy_for_display(proxy) or "none (direct)")
    return proxy
