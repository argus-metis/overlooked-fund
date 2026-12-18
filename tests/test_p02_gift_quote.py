"""P02 named gift preview/receipt tests: sentinel fixture and explicit share consent."""
from fund_test_utils import node_score


def test_p02_brownie_fixture_quote_and_share_reconciliation():
    body = r"""
const names=['Brownie','Milo','Kopi','Luna','Teddy','Pepper'];
const risks=[0.63862928,0.49514563,0.63862928,0.41596639,0.6,0.54621849];
const starts=[1100,500,800,300,600,1000];
const pets=names.map((Name,i)=>({i,Name,risk:risks[i],start:starts[i]}));
const status=resolvePetStatuses(pets,{pass:{adopted:[]}}).status;
const bal={boost:starts.slice(),care:[0,0,0,0,0,0]};
const single=buildGiftQuote(1400,'boost','boost','Featured Boost',0,'single',pets,bal,status);
const share=buildGiftQuote(1400,'boost','boost','Featured Boost',0,'share',pets,bal,status);
// care RM35 when only RM25 fits on target
const careBal={boost:starts.slice(),care:[3500,0,0,0,0,0]};
const careSingle=buildGiftQuote(3500,'care','vet','Grooming / Vet Check',0,'single',pets,careBal,status);
const careShare=buildGiftQuote(3500,'care','vet','Grooming / Vet Check',0,'share',pets,careBal,status);
// full cohort
const allAdopted={pass:{adopted:[0,1,2,3,4,5]}};
const dead=resolvePetStatuses(pets,allAdopted).status;
const full=buildGiftQuote(1400,'boost','boost','Featured Boost',0,'share',pets,bal,dead);
({single,share,careSingle,careShare,full});
"""
    r = node_score(body)
    s = r["single"]
    assert s["charge"] == 150 and s["matchTotal"] == 150 and s["unallocated"] == 1250
    assert [(l["name"], l["donor"], l["sponsor"], l["previous"], l["after"], l["eligible"])
            for l in s["lines"]] == [("Brownie", 150, 150, 1100, 1400, True)]
    sh = r["share"]
    got = [(l["name"], l["donor"], l["sponsor"], l["previous"], l["after"])
           for l in sh["lines"]]
    assert got == [
        ("Brownie", 150, 150, 1100, 1400),
        ("Kopi", 300, 300, 800, 1400),
        ("Teddy", 400, 400, 600, 1400),
        ("Pepper", 200, 200, 1000, 1400),
        ("Milo", 350, 350, 500, 1200),
    ]
    assert sh["charge"] == 1400 and sh["matchTotal"] == 1400 and sh["total"] == 2800
    assert sh["unallocated"] == 0 and sh["eligibleRecipients"] == 5
    assert sum(l["donor"] for l in sh["lines"]) == sh["charge"]
    assert sum(l["sponsor"] for l in sh["lines"]) == sh["matchTotal"]
    # RM35 care when only RM25 fits: single charges RM25 only, share routes RM10 explicitly
    cs = r["careSingle"]
    assert cs["charge"] == 2500 and cs["unallocated"] == 1000
    assert [(l["name"], l["donor"], l["sponsor"]) for l in cs["lines"]] == [("Brownie", 2500, 0)]
    csh = r["careShare"]
    assert csh["charge"] == 3500 and csh["unallocated"] == 0 and csh["matchTotal"] == 0
    assert [(l["name"], l["donor"], l["sponsor"]) for l in csh["lines"]] == [
        ("Brownie", 2500, 0), ("Kopi", 1000, 0)]
    # full cohort charges nothing
    assert r["full"]["charge"] == 0 and r["full"]["lines"] == []
    assert r["full"]["unallocated"] == 1400


def test_p02_single_then_shared_brownie_receipt_and_double_click(app_page):
    page, _ = app_page
    page.evaluate("give(0); selectItem(0,'boost')")
    page.wait_for_selector("#gift-preview")
    assert "Finish Brownie’s boost for RM1.50. A sponsor adds RM1.50." in page.inner_text("#mode-single")
    assert page.locator("#mode-single").get_attribute("aria-pressed") == "true"
    assert page.locator("#mode-share").get_attribute("aria-pressed") == "false"
    preview_text = page.inner_text("#gift-preview")
    assert "Brownie" in preview_text and "Purpose" in preview_text
    assert "Donor pays" in preview_text and "Sponsor adds" in preview_text
    assert "Balance" in preview_text and "Eligibility" in preview_text
    assert "RM11 → RM14" in preview_text
    assert "Simulation · no payment taken" in preview_text
    assert "Confirm RM1.50 simulated gift" in page.inner_text("#gift-confirm")
    page.locator("#gift-confirm").click()
    assert page.evaluate("state.gifts.length") == 1
    g = page.evaluate("state.gifts[0]")
    assert g["donor"] == 150 and g["match"] == 150 and g["total"] == 300
    assert g["unallocated"] == 1250
    assert g["allocations"] == [{"i": 0, "kind": "boost", "donor": 150, "match": 150}]
    receipt_text = page.inner_text("#content")
    assert "Simulation · no payment taken" in receipt_text
    assert "Uncharged · not allocated" in receipt_text and "RM12.50" in receipt_text
    assert "RM1.50" in receipt_text
    assert page.locator("#content .quote-line").count() == 1

    # Fresh reset and shared option: preview and receipt reconcile to the fixture ledger.
    page.evaluate("box.close(); $('reset').click(); give(0); selectItem(0,'boost')")
    page.wait_for_selector("#mode-share")
    assert "Share RM14 across five pets. See the split." in page.inner_text("#mode-share")
    page.locator("#mode-share").click()
    preview = page.evaluate("activeGiftUi.quote")
    assert preview["charge"] == 1400 and preview["matchTotal"] == 1400 and preview["unallocated"] == 0
    assert [(l["name"], l["donor"], l["sponsor"]) for l in preview["lines"]] == [
        ("Brownie", 150, 150), ("Kopi", 300, 300), ("Teddy", 400, 400),
        ("Pepper", 200, 200), ("Milo", 350, 350)]
    preview_text = page.inner_text("#gift-preview")
    for name in ("Brownie", "Kopi", "Teddy", "Pepper", "Milo"):
        assert name in preview_text
    assert "Confirm RM14 simulated gift" in page.inner_text("#gift-confirm")
    # double click / double call must create one receipt
    page.evaluate("confirmGift(); confirmGift();")
    assert page.evaluate("state.gifts.length") == 1
    g2 = page.evaluate("state.gifts[0]")
    assert g2["donor"] == 1400 and g2["match"] == 1400 and g2["total"] == 2800
    assert [(l["name"], l["donor"], l["sponsor"], l["previous"], l["after"], l["eligible"])
            for l in g2["quote"]["lines"]] == [
        ("Brownie", 150, 150, 1100, 1400, True),
        ("Kopi", 300, 300, 800, 1400, True),
        ("Teddy", 400, 400, 600, 1400, True),
        ("Pepper", 200, 200, 1000, 1400, True),
        ("Milo", 350, 350, 500, 1200, True)]
    receipt = page.inner_text("#content")
    for name in ("Brownie", "Kopi", "Teddy", "Pepper", "Milo"):
        assert name in receipt
    assert "RM28" in receipt and "Simulation · no payment taken" in receipt
    assert page.locator("#content .quote-line").count() == 5


def test_p02_sponsor_capacity_change_requires_new_consent(app_page):
    page, _ = app_page
    page.evaluate("give(0); selectItem(0,'boost'); setGiftMode('share')")
    page.wait_for_selector("#gift-confirm")
    before = page.evaluate("activeGiftUi.quote")
    assert before["matchTotal"] == 1400
    # Another simulated gift consumes Kopi's remaining sponsor/boost capacity.
    page.evaluate(
        "state.gifts=[{id:1,itemId:'boost',itemName:'Featured Boost',kind:'boost',"
        "donor:300,match:300,total:600,allocations:[{i:2,kind:'boost',donor:300,match:300}],"
        "rolled:0,unallocated:0,target:2,title:'Seeded',at:Date.now(),pool:false,icon:'boost'}];"
        "save();"
    )
    page.locator("#gift-confirm").click()
    assert page.evaluate("state.gifts.length") == 1
    assert "quote changed" in page.inner_text("#content")
    assert "Nothing was charged" in page.inner_text("#content")
    after = page.evaluate("activeGiftUi.quote")
    assert after["signature"] != before["signature"]
    assert all(l["name"] != "Kopi" for l in after["lines"])
    # A fresh explicit confirmation now records the recalculated split.
    page.locator("#gift-confirm").click()
    assert page.evaluate("state.gifts.length") == 2
    g = page.evaluate("state.gifts[1]")
    assert g["donor"] == 1400 and g["match"] == 1400
    assert all(l["name"] != "Kopi" for l in g["quote"]["lines"])
    assert any(l["name"] == "Luna" for l in g["quote"]["lines"])


def test_p02_care_rm35_only_rm25_fits_and_explicit_share(app_page):
    page, _ = app_page
    seed = (
        "state.gifts=[{id:1,itemId:'vet',itemName:'Grooming / Vet Check',kind:'care',"
        "donor:3500,match:0,total:3500,allocations:[{i:0,kind:'care',donor:3500,match:0}],"
        "rolled:0,unallocated:0,target:0,title:'Seeded care',at:Date.now(),pool:false,icon:'vet'}];"
        "save(); give(0); selectItem(0,'vet');"
    )
    page.evaluate(seed)
    page.wait_for_selector("#mode-single")
    # Default single-pet mode: only RM25 fits and is charged; RM10 is uncharged.
    assert "Finish Brownie’s care gift for RM25." in page.inner_text("#mode-single")
    assert "Confirm RM25 simulated gift" in page.inner_text("#gift-confirm")
    assert "Uncharged · not allocated" in page.inner_text("#gift-preview")
    assert "RM10" in page.inner_text("#gift-preview")
    page.locator("#gift-confirm").click()
    g = page.evaluate("state.gifts[1]")
    assert g["donor"] == 2500 and g["match"] == 0 and g["unallocated"] == 1000
    assert g["allocations"] == [{"i": 0, "kind": "care", "donor": 2500, "match": 0}]
    assert "RM0 · care items not matched" in page.inner_text("#content")

    # Share option requires explicit consent and names the second recipient before confirm.
    page.evaluate("box.close(); $('reset').click(); " + seed)
    page.wait_for_selector("#mode-share")
    assert "Share RM35 across two pets. See the split." in page.inner_text("#mode-share")
    page.locator("#mode-share").click()
    preview = page.evaluate("activeGiftUi.quote")
    assert preview["charge"] == 3500 and preview["matchTotal"] == 0 and preview["unallocated"] == 0
    assert [(l["name"], l["donor"], l["sponsor"]) for l in preview["lines"]] == [
        ("Brownie", 2500, 0), ("Kopi", 1000, 0)]
    page.locator("#gift-confirm").click()
    g2 = page.evaluate("state.gifts[1]")
    assert g2["allocations"] == [
        {"i": 0, "kind": "care", "donor": 2500, "match": 0},
        {"i": 2, "kind": "care", "donor": 1000, "match": 0}]
