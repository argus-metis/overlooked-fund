"""V3-02 mobile flow, copy and portrait checks for the Overlooked Fund demo."""
import pathlib

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[1]
FUND = ROOT / "docs" / "overlooked_fund"


def _open(browser, live_server, width=390, height=844, **kw):
    ctx = browser.new_context(viewport={"width": width, "height": height}, **kw)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console:" + m.text) if m.type == "error" else None)
    origin = live_server
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/") else r.abort())
    page.goto(origin)
    page.wait_for_selector(".hero")
    return ctx, page, errors


@pytest.mark.parametrize("width,height", [(320, 844), (390, 844), (430, 844)])
def test_v3_direct_hero_flow_fits_one_phone_view(browser, live_server, width, height):
    ctx, page, errors = _open(browser, live_server, width, height)
    assert page.inner_text("#hero-finish") == "Finish Brownie’s boost · RM1.50"
    assert page.inner_text("#hero-choose") == "Choose a different gift"
    page.locator("#hero-finish").click()
    page.wait_for_selector("#gift-confirm")
    # One selected product is shown; the five tiles are not on the path.
    assert page.locator("#selected-product").is_visible()
    assert page.locator("#gift-opts").is_hidden()
    assert page.inner_text("#gift-confirm") == "Confirm RM1.50 simulated gift →"
    box = page.locator("#gift-confirm").bounding_box()
    assert box is not None and box["y"] >= 0
    assert box["y"] + box["height"] <= height, (width, box, height)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth") is True
    # Compact persistent summary outside the scrolling content, not covering it.
    summary = page.locator("#checkout-summary")
    assert summary.is_visible()
    st = summary.inner_text()
    for token in ("Donor RM1.50", "Match RM1.50", "1 recipient", "Simulation · no payment taken"):
        assert token in st, (token, st)
    overlap = page.evaluate(
        "() => {const c=document.getElementById('content').getBoundingClientRect(),"
        "s=document.getElementById('checkout-summary').getBoundingClientRect();"
        "return s.top >= c.bottom - 1;} ")
    assert overlap is True
    # Sharing is an explicit choice: single is selected by default and full names appear only after choosing share.
    assert page.locator("#mode-single").get_attribute("aria-pressed") == "true"
    assert page.locator("#mode-share").get_attribute("aria-pressed") == "false"
    assert page.evaluate("activeGiftUi.quote.mode") == "single"
    assert page.evaluate("activeGiftUi.quote.charge") == 150
    page.locator("#mode-share").click()
    page.wait_for_function("activeGiftUi.quote.mode==='share'")
    preview = page.inner_text("#gift-preview")
    for name in ("Brownie", "Kopi", "Teddy", "Pepper", "Milo"):
        assert name in preview
    shared = page.evaluate("activeGiftUi.quote")
    assert shared["charge"] == 1400 and shared["matchTotal"] == 1400
    assert len(shared["lines"]) == 5
    # Back to single and confirm; receipt keeps the same ledger and shows the square portrait.
    page.locator("#mode-single").click()
    page.wait_for_function("activeGiftUi.quote.mode==='single'")
    page.locator("#gift-confirm").click()
    page.wait_for_selector("#rc-done")
    assert page.evaluate("state.gifts.length") == 1
    g = page.evaluate("state.gifts[0]")
    assert g["donor"] == 150 and g["match"] == 150 and g["total"] == 300
    assert g["allocations"] == [{"i": 0, "kind": "boost", "donor": 150, "match": 150}]
    assert "Simulation · no payment taken" in page.inner_text("#content")
    assert page.locator("#content .quote-line").count() == 1
    assert page.locator("#checkout-summary").is_visible()
    assert "Donor RM1.50" in page.inner_text("#checkout-summary")
    assert not errors
    ctx.close()


def test_v3_mobile_zoom_keyboard_scrolling_reduced_motion(browser, live_server):
    # 200% browser zoom on 390x844 is approximated by a halved CSS viewport (195x422).
    ctx, page, errors = _open(browser, live_server, 195, 422)
    page.locator("#hero-finish").click()
    page.wait_for_selector("#gift-confirm")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth") is True
    scrolled = page.evaluate(
        "() => {const c=document.getElementById('content');"
        "if(c.scrollHeight<=c.clientHeight) return false;"
        "c.scrollTop=c.scrollHeight; return true;}")
    assert scrolled is True
    # After scrolling the modal content, the confirmation is reachable and inside the viewport.
    box = page.locator("#gift-confirm").bounding_box()
    assert box["y"] >= 0 and box["y"] + box["height"] <= 422 + 1, box
    ctx.close()

    # Keyboard focus order and visible focus ring at 390 width.
    ctx, page, errors = _open(browser, live_server, 390, 844)
    page.locator("#hero-finish").click()
    page.wait_for_selector("#gift-confirm")
    seq = []
    for _ in range(25):
        page.keyboard.press("Tab")
        aid = page.evaluate("document.activeElement && (document.activeElement.id || document.activeElement.tagName)")
        seq.append(aid)
        if aid == "gift-confirm":
            break
    assert "gift-confirm" in seq, seq
    assert "mode-single" in seq and "mode-share" in seq, seq
    focus = page.evaluate(
        "() => {const s=getComputedStyle(document.activeElement);"
        "return {id:document.activeElement.id, outline:s.outlineStyle, width:s.outlineWidth};}")
    assert focus["id"] == "gift-confirm"
    assert focus["outline"] != "none" and focus["width"] not in ("0px", "")
    page.keyboard.press("Enter")
    page.wait_for_selector("#rc-done")
    assert page.evaluate("state.gifts.length") == 1
    # Reduced motion removes the decorative treat animation.
    page.emulate_media(reduced_motion="reduce")
    anim = page.evaluate("getComputedStyle(document.querySelector('.treat')).animationName")
    assert anim == "none"
    assert not errors
    ctx.close()


def test_v3_large_text_scroll_reaches_confirmation(browser, live_server):
    ctx, page, errors = _open(browser, live_server, 390, 844)
    # Approximate a large-text user setting (~150%) and ensure content scrolls without horizontal overflow.
    page.add_style_tag(content=(
        "body{font-size:24px}.small,small,footer{font-size:20px}"
        ".mode-opt b{font-size:17px}.mode-opt small{font-size:15px}"
        ".care-note,.recipient-detail summary,.mint,.sim-confirm,.selected-product small{font-size:16px}"
        ".checkout-summary{font-size:16px}.recipient-main b{font-size:21px}"
        ".recipient-amounts b{font-size:18px}.recipient-amounts small{font-size:14px}"))
    page.locator("#hero-finish").click()
    page.wait_for_selector("#gift-confirm")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth") is True
    needs_scroll = page.evaluate("() => {const c=document.getElementById('content');return c.scrollHeight>c.clientHeight;}")
    assert needs_scroll is True
    page.evaluate("() => {const c=document.getElementById('content');c.scrollTop=c.scrollHeight;}")
    box = page.locator("#gift-confirm").bounding_box()
    assert box["y"] >= 0 and box["y"] + box["height"] <= 844 + 1, box
    page.locator("#gift-confirm").click()
    page.wait_for_selector("#rc-done")
    assert page.evaluate("state.gifts.length") == 1
    assert not errors
    ctx.close()


def test_v3_all_six_receipt_portraits_square_not_stretched(browser, live_server):
    ctx, page, errors = _open(browser, live_server, 390, 844)
    for i in range(6):
        page.evaluate(f"modal('Portrait', dropStage(pets[{i}],'boost','test'),'receipt')")
        page.wait_for_selector(".drop-stage .drop-photo")
        m = page.evaluate(
            "() => {const p=document.querySelector('.drop-photo'), f=document.querySelector('.drop-frame');"
            "const pr=p.getBoundingClientRect(), fr=f.getBoundingClientRect(), cs=getComputedStyle(p);"
            "return {w:pr.width,h:pr.height,fw:fr.width,fh:fr.height,"
            "cx:Math.abs((pr.left+pr.width/2)-(fr.left+fr.width/2)),"
            "cy:Math.abs((pr.top+pr.height/2)-(fr.top+fr.height/2)),"
            "bg:cs.backgroundSize, radius:cs.borderRadius};}")
        assert abs(m["w"] - m["h"]) <= 1.1, (i, m)
        assert m["w"] > 40 and m["h"] > 40
        assert m["w"] <= m["fw"] + 0.5 and m["h"] <= m["fh"] + 0.5
        assert m["cx"] <= 1.1 and m["cy"] <= 1.1, (i, m)
        assert "303%" in m["bg"] and "202%" in m["bg"], m
        page.evaluate("box.close()")
    assert not errors
    ctx.close()


def test_v3_explicit_share_copy_and_no_automatic_roll():
    app = (FUND / "app.js").read_text()
    css = (FUND / "style.css").read_text()
    html = (FUND / "index.html").read_text()
    assert "automatically roll" not in app.lower()
    assert "Your gift stays with this pet unless you choose to share. Anything we can't allocate stays uncharged." in app
    assert "single-pet gift runs no allocation" not in app.lower()
    assert "single-pet gift funds only that pet" in app
    assert "Choose a different gift" in app
    assert "Review updated split" in app and "Review updated plan" in app
    assert "checkout-summary" in html and "checkout-summary" in css
    assert "drop-frame" in css and ".drop-photo{" in css
    assert "prefers-reduced-motion:reduce" in css
