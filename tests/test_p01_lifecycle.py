"""P01 eligibility/lifecycle tests: one canonical record, stale quotes, exhausted cohort."""
from fund_test_utils import node_score


def test_p01_eligibility_records_and_allocations():
    body = r"""
const names=['Brownie','Milo','Kopi','Luna','Teddy','Pepper'];
const risks=[0.63862928,0.49514563,0.63862928,0.41596639,0.6,0.54621849];
const starts=[1100,500,800,300,600,1000];
const pets=names.map((Name,i)=>({i,Name,risk:risks[i],start:starts[i]}));
// adopted 0, withdrawn 1; invalid catalog record 6 has no name
const rawPets=pets.concat([{i:6,Name:'',risk:0.99}]);
const state={pass:{adopted:[0,'bogus',0]},withdrawn:[1],fosters:{}};
const res=resolvePetStatuses(rawPets,state);
const status=res.status;
const zero={boost:starts.slice(),care:[0,0,0,0,0,0]};
const singleAdopted=allocateGift(1400,'boost',0,rawPets,zero,status,{single:true});
const shareAdoptedTarget=allocateGift(1400,'boost',0,rawPets,zero,status,{});
const ranking=careRanking(rawPets,status);
// a full boost can still receive care; a full care pot can still receive boost
const b1={boost:starts.slice(),care:[0,0,0,0,0,0]}; b1.boost[2]=1400;
const careOnFullBoost=allocateGift(500,'care',2,rawPets,b1,status);
const b2={boost:starts.slice(),care:[0,0,0,0,0,0]}; b2.care[2]=6000;
const boostOnFullCare=allocateGift(1400,'boost',2,rawPets,b2,status,{single:true});
// odd one-sen rule: goal left 301 -> donor 151 + sponsor 150 = 301
const oddPets=[{i:0,Name:'Odd',risk:0.5,start:0}];
const oddBal={boost:[1099],care:[0]};
const odd=allocateGift(1000,'boost',0,oddPets,oddBal,resolvePetStatuses(oddPets,{}).status);
const tinyBal={boost:[1399],care:[0]};
const tiny=allocateGift(100,'boost',0,oddPets,tinyBal,resolvePetStatuses(oddPets,{}).status);
// care is never matched
const care=allocateGift(500,'care',0,pets,{boost:starts.slice(),care:[0,0,0,0,0,0]},resolvePetStatuses(pets,{}).status);
({status:Object.fromEntries([...status.entries()]),
  adopted:res.adopted,withdrawn:res.withdrawn,ranking,
  singleAdopted,shareAdoptedTarget,careOnFullBoost,boostOnFullCare,
  odd,tiny,care});
"""
    r = node_score(body)
    assert r["status"]["0"] == "adopted" and r["status"]["1"] == "withdrawn"
    assert r["status"]["6"] == "invalid"
    assert r["status"]["2"] == "active"
    # dedupe and drop invalid ids
    assert r["adopted"] == [0] and r["withdrawn"] == [1]
    assert 0 not in r["ranking"] and 1 not in r["ranking"] and 6 not in r["ranking"]
    # stale single target adopted -> no allocation and full amount uncharged
    assert r["singleAdopted"]["allocations"] == []
    assert r["singleAdopted"]["unallocated"] == 1400
    # shared mode never pays adopted/withdrawn/invalid even if target was adopted
    assert all(a["i"] not in (0, 1, 6) for a in r["shareAdoptedTarget"]["allocations"])
    # full boost can receive care; full care can receive boost (independently capped)
    assert r["careOnFullBoost"]["allocations"][0]["i"] == 2
    assert r["careOnFullBoost"]["matchTotal"] == 0
    assert r["boostOnFullCare"]["allocations"][0]["i"] == 2
    assert r["boostOnFullCare"]["allocations"][0]["donor"] == 300
    assert r["boostOnFullCare"]["allocations"][0]["match"] == 300
    # explicit odd-sen rule: donor covers the final unmatched sen, goal completes exactly
    assert r["odd"]["allocations"] == [{"i": 0, "kind": "boost", "donor": 151, "match": 150}]
    assert r["odd"]["unallocated"] == 849
    assert r["tiny"]["allocations"] == [{"i": 0, "kind": "boost", "donor": 1, "match": 0}]
    assert r["care"]["matchTotal"] == 0
    assert all(a["match"] == 0 for a in r["care"]["allocations"])


def test_p01_stale_gift_dialog_cannot_fund_newly_adopted_pet(app_page):
    page, _ = app_page
    page.evaluate("give(0); selectItem(0,'boost')")
    page.wait_for_selector("#gift-preview #gift-confirm")
    assert page.evaluate("state.gifts.length") == 0
    # Another tab/reload-level state change marks Brownie adopted while the old dialog stays open.
    page.evaluate(
        "state.pass={active:true,pet:0,updates:0,adopted:[0]};"
        "state.fosters[0]={i:0,joinedAt:Date.now(),events:[],clipAt:null,outcome:'adopted'};"
        "save();"
    )
    page.locator("#gift-confirm").click()
    # Confirmation recalculates, refuses the stale quote, and returns to preview for consent.
    assert page.evaluate("state.gifts.length") == 0
    assert page.evaluate("activeGiftUi.quote.charge") == 0
    assert page.locator("#gift-confirm").is_disabled()
    text = page.inner_text("#content")
    assert "quote changed" in text and "Nothing was charged" in text
    assert "no longer eligible" in text
    # Direct gift and legacy direct call paths also cannot fund the adopted pet.
    page.evaluate("box.close(); give(0)")
    assert "not eligible" in page.inner_text("#content")
    assert page.locator("#gift-confirm").count() == 0
    page.evaluate("box.close(); sendGift(0,'boost')")
    assert page.evaluate("state.gifts.length") == 0


def test_p01_all_six_adoptions_finish_cohort_and_history_survives(app_page):
    page, _ = app_page
    # Preserve one past receipt before the cohort finishes.
    page.evaluate("sendGift(0,'treat','single')")
    assert page.evaluate("state.gifts.length") == 1
    page.evaluate("box.close(); startPass()")
    first = page.evaluate("state.pass.pet")
    assert first is not None
    page.evaluate("simulateAdoption(); box.close()")
    assert page.evaluate("state.pass.adopted.length") == 1
    # Adopted pet never re-enters via pass restart, nudge or planner ordering.
    page.evaluate("cancelPass(); startPass()")
    assert page.evaluate("state.pass.pet") != first
    assert page.evaluate("passNext()") != first
    assert page.evaluate(f"careRanking(pets).includes({first})") is False
    assert page.evaluate(f"allocatePlan(6000,'risk',false).allocations.some(a=>a.i==={first})") is False
    # Finish the remaining five adoptions.
    for expected in range(2, 7):
        assert page.evaluate("state.pass.pet") is not None
        page.evaluate("simulateAdoption(); box.close()")
        assert page.evaluate("state.pass.adopted.length") == expected
    assert page.evaluate("state.pass.adopted.length") == 6
    assert page.evaluate("new Set(state.pass.adopted).size") == 6
    assert page.evaluate("state.pass.pet") is None
    assert page.evaluate("passNext()") is None
    # Restarting the pass after all six adoptions never re-adds anyone.
    page.evaluate("cancelPass(); startPass(); box.close()")
    assert page.evaluate("state.pass.adopted.length") == 6
    assert page.evaluate("state.pass.pet") is None
    page.evaluate("render()")
    home_text = page.inner_text("main")
    assert "cohort is complete" in home_text or "Cohort finished" in home_text
    assert page.locator(".grid .card button:not([disabled])").count() == 0
    assert page.locator("#pass-start").count() == 0
    assert page.locator("#pass-adopt").count() == 0
    assert page.locator("#pass-share").count() == 0
    page.evaluate("cancelPass(); render()")
    assert page.locator("#pass-start").is_disabled()
    # Quote, nudge and planner charge nothing / allocate nothing on the exhausted cohort.
    assert page.evaluate(
        "buildGiftQuote(1400,'boost','boost','Featured Boost',0,'share',pets,balances(),currentStatus()).charge"
    ) == 0
    assert page.evaluate("allocatePlan(6000,'risk',false)").get("used") == 0
    page.evaluate("nudgeNext()")
    assert "Cohort finished" in page.inner_text("#content")
    assert page.evaluate("state.gifts.length") == 1
    page.evaluate("box.close()")
    # Working history: six adopted foster timelines and the original receipt still render.
    page.evaluate("showFosters()")
    assert page.locator("#content .foster-card").count() >= 6
    assert "Adopted (simulated)" in page.inner_text("#content")
    page.evaluate("box.close(); receipt(state.gifts[0])")
    receipt_text = page.inner_text("#content")
    assert "OR-0001" in receipt_text and "Brownie" in receipt_text
    page.evaluate("box.close()")
    # Reset is tested separately: clears adoptions/gifts and restores an active cohort.
    page.locator("#reset").click()
    assert page.evaluate("state.pass.adopted.length") == 0
    assert page.evaluate("state.gifts.length") == 0
    assert page.evaluate("pets.filter(p=>isEligible(p.i)).length") == 6
    assert page.locator(".hero .actions button.gold").count() == 1
    assert page.locator(".card button:not([disabled])").count() >= 1


def test_p01_planner_confirmation_recalculates_after_eligibility_change(app_page):
    page, _ = app_page
    page.goto(page.url.split("#")[0] + "#fund")
    page.wait_for_selector("#pledge")
    if page.locator("#box[open]").count():
        page.evaluate("box.close()")
    # Adopt the first eligible pet while the quoted plan is displayed.
    page.evaluate(
        "state.pass={active:true,pet:0,updates:0,adopted:[0]};"
        "state.fosters[0]={i:0,joinedAt:Date.now(),events:[],clipAt:null,outcome:'adopted'};"
        "save();"
    )
    page.locator("#pledge").click()
    assert page.evaluate("state.gifts.length") == 0
    assert "funding plan changed" in page.inner_text("#plan")
    page.locator("#pledge").click()
    assert page.evaluate("state.gifts.length") == 1
    g = page.evaluate("state.gifts[0]")
    assert all(a["i"] != 0 for a in g["allocations"])
    assert g["donor"] == sum(a["donor"] for a in g["allocations"])
    assert "Simulation · no payment taken" in page.inner_text("#content")
