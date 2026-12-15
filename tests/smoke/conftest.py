"""Playwright and service fixtures for fast CI smoke tests."""

from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Iterator

import pytest
from playwright.sync_api import Browser, sync_playwright

REPO_ROOT = Path(__file__).resolve().parents[2]
CREDIT_CRM_DIR = REPO_ROOT / "credit-crm"


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _wait_for_health(url: str, proc: subprocess.Popen[str], timeout: float = 30.0) -> None:
    deadline = time.monotonic() + timeout
    last_error: Exception | None = None
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            stdout, stderr = proc.communicate(timeout=5)
            raise RuntimeError(
                f"Process exited prematurely with code {proc.returncode}.\n"
                f"STDOUT:\n{stdout}\nSTDERR:\n{stderr}"
            )
        try:
            with urllib.request.urlopen(url, timeout=2.0) as resp:
                if resp.status == 200:
                    payload = json.loads(resp.read().decode("utf-8"))
                    if payload.get("status") == "healthy":
                        return
        except (urllib.error.URLError, TimeoutError, ValueError) as exc:
            last_error = exc
        time.sleep(0.3)
    raise TimeoutError(f"Timed out waiting for {url}: {last_error}")


def _terminate_process(proc: subprocess.Popen[str]) -> None:
    if proc.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
    else:
        proc.terminate()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=5)


@pytest.fixture(scope="session")
def truebuild_url(tmp_path_factory: pytest.TempPathFactory) -> Iterator[str]:
    """Start the FastAPI TrueBuild Engine against an isolated temporary SQLite DB."""
    port = _find_free_port()
    db_dir = tmp_path_factory.mktemp("truebuild_db")
    db_path = db_dir / "smoke.db"

    env = os.environ.copy()
    env["DATABASE_URL"] = f"sqlite:///{db_path.as_posix()}"
    env["SECRET_KEY"] = env.get("SECRET_KEY", "smoke-test-secret-key")
    env["PYTHONUNBUFFERED"] = "1"

    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "app:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
        ],
        cwd=REPO_ROOT,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    base_url = f"http://127.0.0.1:{port}"
    try:
        _wait_for_health(f"{base_url}/api/health", proc)
        yield base_url
    finally:
        _terminate_process(proc)


@pytest.fixture(scope="session")
def auth_credit_crm_url() -> Iterator[str]:
    """Start an authenticated Credit Acceleration CRM server for login & monitoring smoke tests."""
    dist_index = CREDIT_CRM_DIR / "dist" / "index.html"
    if not dist_index.exists():
        raise FileNotFoundError(
            f"Missing built Credit CRM frontend at {dist_index}. "
            "Run `npm --prefix credit-crm run build` before smoke tests."
        )

    npm_cmd = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm_cmd:
        raise RuntimeError("npm executable not found on PATH")

    port = _find_free_port()
    env = os.environ.copy()
    env["PORT"] = str(port)
    env["NODE_ENV"] = "production"
    env["CRM_AUTH_REQUIRED"] = "true"
    env["CRM_ADMIN_EMAIL"] = "smoke-admin@sumthin3lse-test.local"
    env["CRM_ADMIN_PASSWORD"] = "smoke-pass-9481-verify"
    env["CRM_SESSION_SECRET"] = "smoke-session-secret-9481-verify"
    env["MONITORING_PROVIDER"] = "IdentityIQ"
    env["COMPANY_EIN"] = "88-4192041"

    proc = subprocess.Popen(
        [npm_cmd, "start"],
        cwd=CREDIT_CRM_DIR,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    base_url = f"http://127.0.0.1:{port}"
    try:
        _wait_for_health(f"{base_url}/api/health", proc)
        yield base_url
    finally:
        _terminate_process(proc)


@pytest.fixture(scope="session")
def credit_crm_url() -> Iterator[str]:
    """Start the Credit Acceleration CRM server serving the built frontend."""
    dist_index = CREDIT_CRM_DIR / "dist" / "index.html"
    if not dist_index.exists():
        raise FileNotFoundError(
            f"Missing built Credit CRM frontend at {dist_index}. "
            "Run `npm --prefix credit-crm run build` before smoke tests."
        )

    npm_cmd = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm_cmd:
        raise RuntimeError("npm executable not found on PATH")

    port = _find_free_port()
    env = os.environ.copy()
    env["PORT"] = str(port)
    env["NODE_ENV"] = "production"

    proc = subprocess.Popen(
        [npm_cmd, "start"],
        cwd=CREDIT_CRM_DIR,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    base_url = f"http://127.0.0.1:{port}"
    try:
        _wait_for_health(f"{base_url}/api/health", proc)
        yield base_url
    finally:
        _terminate_process(proc)


@pytest.fixture(scope="session")
def auth_credit_crm_url() -> Iterator[str]:
    """Start an authenticated Credit Acceleration CRM server for login & monitoring smoke tests."""
    dist_index = CREDIT_CRM_DIR / "dist" / "index.html"
    if not dist_index.exists():
        raise FileNotFoundError(
            f"Missing built Credit CRM frontend at {dist_index}. "
            "Run `npm --prefix credit-crm run build` before smoke tests."
        )

    npm_cmd = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm_cmd:
        raise RuntimeError("npm executable not found on PATH")

    port = _find_free_port()
    env = os.environ.copy()
    env["PORT"] = str(port)
    env["NODE_ENV"] = "production"
    env["CRM_AUTH_REQUIRED"] = "true"
    env["CRM_ADMIN_EMAIL"] = "smoke-admin@sumthin3lse-test.local"
    env["CRM_ADMIN_PASSWORD"] = "smoke-pass-9481-verify"
    env["CRM_SESSION_SECRET"] = "smoke-session-secret-9481-verify"
    env["MONITORING_PROVIDER"] = "IdentityIQ"
    env["COMPANY_EIN"] = "88-4192041"

    proc = subprocess.Popen(
        [npm_cmd, "start"],
        cwd=CREDIT_CRM_DIR,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    base_url = f"http://127.0.0.1:{port}"
    try:
        _wait_for_health(f"{base_url}/api/health", proc)
        yield base_url
    finally:
        _terminate_process(proc)


@pytest.fixture(scope="session")
def browser() -> Iterator[Browser]:
    """Launch headless Chromium with CI-safe sandbox and shared-memory flags."""
    with sync_playwright() as playwright:
        chromium = playwright.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        try:
            yield chromium
        finally:
            chromium.close()
