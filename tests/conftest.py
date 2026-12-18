"""Local HTTP + Chromium fixtures for docs/overlooked_fund browser tests."""
import functools
import http.server
import threading

import pytest

from fund_test_utils import CHROME, FUND


@pytest.fixture(scope="module")
def live_server():
    class Handler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, format, *args):
            pass

    with http.server.ThreadingHTTPServer(
            ("127.0.0.1", 0),
            functools.partial(Handler, directory=str(FUND.resolve()))) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        yield f"http://127.0.0.1:{server.server_port}"
        server.shutdown()


@pytest.fixture(scope="module")
def browser():
    if not CHROME:
        pytest.skip("Chromium not available")
    try:
        from playwright.sync_api import sync_playwright
    except Exception as exc:  # pragma: no cover - only when Playwright absent
        pytest.skip(f"Playwright not available: {exc}")
    with sync_playwright() as pw:
        br = pw.chromium.launch(executable_path=CHROME)
        yield br
        br.close()


@pytest.fixture
def app_page(browser, live_server):
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console:" + m.text) if m.type == "error" else None)
    origin = live_server
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/") else r.abort())
    page.goto(origin)
    page.wait_for_selector(".hero")
    yield page, errors
    assert not errors
    ctx.close()
