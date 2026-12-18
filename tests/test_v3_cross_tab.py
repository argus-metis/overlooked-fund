"""Copy into tests/ next to V3 conftest.py. Two regression cases expected to fail on fcd8861.
Run CHROME_PATH=/path/to/chrome python -m pytest -q tests/test_v3_cross_tab.py
"""
import pytest

@pytest.mark.parametrize('route',['gift','planner'])
def test_cross_tab_stale_commit(app_page,live_server,route):
    first,errors=app_page
    second=first.context.new_page()
    second.route("**/*", lambda r:r.continue_() if r.request.url.startswith(live_server+"/") else r.abort())
    second.goto(live_server)
    second.wait_for_selector('.hero')
    if route=='gift':
        first.evaluate("give(0);selectItem(0,'boost')")
        button='#gift-confirm'
    else:
        first.click('nav a[href="#fund"]')
        first.locator('#budget').fill('60')
        button='#pledge'
    first.locator(button).wait_for()
    second.evaluate("startPass();simulateAdoption()")
    assert second.evaluate("state.pass.adopted.includes(0)")
    assert first.evaluate("JSON.parse(localStorage.getItem(STORE)).pass.adopted.includes(0)")
    # If the stale action is still available, it must not write the old split.
    # Automatic replacement of recipients without fresh consent is also disallowed.
    if first.locator(button).is_visible() and first.locator(button).is_enabled():
        first.locator(button).click()
    second.reload()
    second.wait_for_selector('.hero')
    saved=second.evaluate("({adopted:state.pass.adopted, gifts:state.gifts.length})")
    assert 0 in saved['adopted'] and saved['gifts']==0, saved
    assert not errors
