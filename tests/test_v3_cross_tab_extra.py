"""V3-01 extra cross-tab safety tests: last-slot race, adoption during a pending
preview, reset from another tab, one-use transaction IDs, and session-only fallbacks.
"""
import pytest


def _second_page(first, live_server):
    second = first.context.new_page()
    second.route("**/*", lambda r: r.continue_()
                 if r.request.url.startswith(live_server + "/") else r.abort())
    errors = []
    second.on("pageerror", lambda e: errors.append(str(e)))
    second.on("console", lambda m: errors.append("console:" + m.text) if m.type == "error" else None)
    second.goto(live_server)
    second.wait_for_selector(".hero")
    return second, errors


def test_two_tabs_race_for_last_slot_only_one_commit(app_page, live_server):
    first, errors = app_page
    second, errors2 = _second_page(first, live_server)
    for pg in (first, second):
        pg.evaluate("give(0);selectItem(0,'boost')")
        pg.locator("#gift-confirm").wait_for()
    assert first.evaluate("activeGiftUi.stateRevision") == second.evaluate("activeGiftUi.stateRevision")
    # Fire both confirmations concurrently without awaiting either in the driver.
    first.evaluate("setTimeout(()=>confirmGift(),0); true")
    second.evaluate("setTimeout(()=>confirmGift(),0); true")
    first.wait_for_function("()=>state.gifts.length===1")
    second.wait_for_function("()=>state.gifts.length===1")
    first.wait_for_timeout(250)
    saved = first.evaluate(
        "({gifts:state.gifts.length, allocs:state.gifts.flatMap(g=>g.allocations),"
        " used:(state.usedTxns||[]).length, rev:state.revision})")
    assert saved["gifts"] == 1
    assert saved["allocs"] == [{"i": 0, "kind": "boost", "donor": 150, "match": 150}]
    assert saved["used"] == 1
    assert second.evaluate("({gifts:state.gifts.length, rev:state.revision})")["gifts"] == 1
    assert first.evaluate("balances().boost[0]") == 1400
    # The losing tab never committed and cannot silently replace the recipient.
    states = [first.evaluate("({stale:!!activeGiftUi&&activeGiftUi.stale,committed:!!activeGiftUi&&activeGiftUi.committed})"),
              second.evaluate("({stale:!!activeGiftUi&&activeGiftUi.stale,committed:!!activeGiftUi&&activeGiftUi.committed})")]
    assert sum(1 for s in states if s["committed"]) == 1
    assert not errors and not errors2
    second.close()


def test_adoption_during_pending_preview_requires_fresh_review(app_page, live_server):
    first, errors = app_page
    second, errors2 = _second_page(first, live_server)
    first.evaluate("give(0);selectItem(0,'boost')")
    first.locator("#gift-confirm").wait_for()
    assert first.locator("#gift-confirm").is_enabled()
    # Second tab starts the pass and marks Brownie adopted while the preview is pending.
    second.evaluate("startPass()")
    second.evaluate("simulateAdoption()")
    assert second.evaluate("state.pass.adopted.includes(0)") is True
    assert first.evaluate("state.pass.adopted.includes(0)") is True
    assert first.evaluate("activeGiftUi.stale") is True
    assert first.locator("#gift-confirm").is_disabled()
    # Forcing the stale action must not write a gift or wipe the adoption.
    first.evaluate("confirmGift()")
    assert first.evaluate("state.gifts.length") == 0
    assert first.evaluate("state.pass.adopted.includes(0)") is True
    # Reviewing shows the new split only after user action and still needs consent.
    first.locator("#gift-review").click()
    assert first.evaluate("activeGiftUi.stale") is False
    assert first.evaluate("activeGiftUi.quote.charge") == 0
    assert first.locator("#gift-confirm").is_disabled()
    assert "no longer eligible" in first.inner_text("#content")
    assert first.evaluate("state.gifts.length") == 0
    # Reload from the other tab confirms adoption survived and nothing was gifted.
    second.reload()
    second.wait_for_selector(".hero")
    assert second.evaluate("({adopted:state.pass.adopted,gifts:state.gifts.length})") == {
        "adopted": [0], "gifts": 0}
    assert not errors and not errors2
    second.close()


def test_reset_from_another_tab_invalidates_old_preview(app_page, live_server):
    first, errors = app_page
    second, errors2 = _second_page(first, live_server)
    first.evaluate("sendGift(0,'treat','single')")
    assert first.evaluate("state.gifts.length") == 1
    first.evaluate("box.close();give(0);selectItem(0,'boost')")
    first.locator("#gift-confirm").wait_for()
    gen = first.evaluate("state.resetGeneration")
    second.evaluate("resetDemo()")
    assert second.evaluate("state.resetGeneration") == gen + 1
    assert second.evaluate("state.gifts.length") == 0
    first.wait_for_function(f"()=>state.resetGeneration==={gen + 1}")
    assert first.evaluate("state.gifts.length") == 0
    assert first.evaluate("activeGiftUi.stale") is True
    assert first.locator("#gift-confirm").is_disabled()
    first.evaluate("confirmGift()")
    assert first.evaluate("state.gifts.length") == 0
    # A fresh review in the new generation can confirm a new gift normally.
    first.locator("#gift-review").click()
    assert first.evaluate("activeGiftUi.resetGeneration") == gen + 1
    assert first.locator("#gift-confirm").is_enabled()
    first.locator("#gift-confirm").click()
    assert first.evaluate("state.gifts.length") == 1
    assert first.evaluate("state.gifts[0].resetGeneration") == gen + 1
    assert first.evaluate("state.pass.adopted.length") == 0
    assert not errors and not errors2
    second.close()


def test_transaction_id_is_one_use(app_page, live_server):
    first, errors = app_page
    second, errors2 = _second_page(first, live_server)
    first.evaluate("give(0);selectItem(0,'boost')")
    first.locator("#gift-confirm").wait_for()
    payload = first.evaluate("(() => {const u=activeGiftUi;return {payload:{i:u.i,itemId:u.itemId,mode:u.mode,signature:u.quote.signature},meta:{txnId:u.txnId,expectedRevision:u.stateRevision,expectedResetGeneration:u.resetGeneration}};})()")
    first.locator("#gift-confirm").click()
    assert first.evaluate("state.gifts.length") == 1
    replay = first.evaluate(
        "(args)=>submitMutation('gift-confirm',args.payload,args.meta)", payload)
    assert replay["ok"] is False and replay["duplicate"] is True
    assert first.evaluate("state.gifts.length") == 1
    # Same payload relayed from the other tab is also rejected as a duplicate.
    replay2 = second.evaluate(
        "(args)=>submitMutation('gift-confirm',args.payload,args.meta)", payload)
    assert replay2["ok"] is False and replay2["duplicate"] is True
    assert second.evaluate("state.gifts.length") == 1
    assert not errors and not errors2
    second.close()


def test_storage_denied_session_only_fallback(browser, live_server):
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    ctx.add_init_script(
        "(()=>{const deny=()=>{throw new Error('storage denied')};"
        "['getItem','setItem','removeItem','clear','key'].forEach(m=>{Storage.prototype[m]=deny});"
        "try{Object.defineProperty(Storage.prototype,'length',{get:()=>{throw new Error('storage denied')}})}catch(e){}"
        "})();")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console:" + m.text) if m.type == "error" else None)
    origin = live_server
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/") else r.abort())
    page.goto(origin)
    page.wait_for_selector(".hero")
    note = page.locator("#storage-note")
    assert note.is_visible()
    assert "browser storage is unavailable" in note.inner_text()
    assert page.evaluate("sessionOnly") is True
    page.evaluate("give(0);selectItem(0,'boost')")
    page.locator("#gift-confirm").click()
    assert page.evaluate("state.gifts.length") == 1
    assert page.evaluate("state.gifts[0].donor") == 150
    assert note.is_visible()
    assert not errors
    # Session-only state resets on reload because nothing was persisted.
    page.reload()
    page.wait_for_selector(".hero")
    assert page.evaluate("state.gifts.length") == 0
    assert not errors
    ctx.close()


def test_web_locks_unavailable_uses_session_only_fallback(browser, live_server):
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    ctx.add_init_script(
        "(()=>{try{Object.defineProperty(Navigator.prototype,'locks',{get:()=>undefined});}catch(e){}})();")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console:" + m.text) if m.type == "error" else None)
    origin = live_server
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/") else r.abort())
    page.goto(origin)
    page.wait_for_selector(".hero")
    assert page.evaluate("typeof navigator.locks") == "undefined"
    note = page.locator("#storage-note")
    assert note.is_visible()
    assert "Web Locks unavailable" in note.inner_text()
    assert page.evaluate("sessionOnly") is True
    page.evaluate("give(0);selectItem(0,'boost')")
    page.locator("#gift-confirm").click()
    assert page.evaluate("state.gifts.length") == 1
    assert page.evaluate("state.gifts[0].donor") == 150
    assert not errors
    page.reload()
    page.wait_for_selector(".hero")
    assert page.evaluate("state.gifts.length") == 0
    ctx.close()
