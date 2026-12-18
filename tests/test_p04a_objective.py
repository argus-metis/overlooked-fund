"""P04a: funding objective switch (one pet at a time vs finish all promotion gaps first)."""
import json
import pathlib

from fund_test_utils import node_score

ROOT = pathlib.Path(__file__).resolve().parents[1]


def _plan(page, budget, policy="risk", senior=False, objective="pet"):
    return page.evaluate(
        "(args)=>allocatePlan(args.budget,args.policy,args.senior,undefined,args.objective)",
        {"budget": budget, "policy": policy, "senior": senior, "objective": objective})


def _summary(pl):
    return {
        "used": pl["used"], "unspent": pl["unspent"],
        "boosts": pl["boostsCompleted"], "care": pl["careTotal"],
        "touched": pl["touched"],
        "allocs": [[a["i"], a["kind"], a["donor"]] for a in pl["allocations"]],
    }


def test_p04a_reset_balances_and_rm60_objectives(app_page):
    page, errors = app_page
    bal = page.evaluate("balances()")
    assert bal["boost"] == [1100, 500, 800, 300, 600, 1000]
    assert bal["care"] == [0, 0, 0, 0, 0, 0]
    pet = _plan(page, 6000, "risk", False, "pet")
    promotions = _plan(page, 6000, "risk", False, "promotions")
    assert _summary(pet) == {
        "used": 6000, "unspent": 0, "boosts": 1, "care": 5700, "touched": 1,
        "allocs": [[0, "boost", 300], [0, "care", 5700]],
    }
    # Actual reset arithmetic: RM43 credited + RM41 promotion gaps = RM84 (6 x RM14),
    # so RM60 leaves RM19 care after all six promotions. (The V3 review text said RM21,
    # which would require RM39 gaps; receipts show the reconciled RM19 figure.)
    assert _summary(promotions) == {
        "used": 6000, "unspent": 0, "boosts": 6, "care": 1900, "touched": 6,
        "allocs": [[0, "boost", 300], [2, "boost", 600], [4, "boost", 800],
                   [5, "boost", 400], [1, "boost", 900], [3, "boost", 1100],
                   [0, "care", 1900]],
    }
    assert promotions["allocations"] == [
        {"i": 0, "kind": "boost", "donor": 300, "match": 0},
        {"i": 2, "kind": "boost", "donor": 600, "match": 0},
        {"i": 4, "kind": "boost", "donor": 800, "match": 0},
        {"i": 5, "kind": "boost", "donor": 400, "match": 0},
        {"i": 1, "kind": "boost", "donor": 900, "match": 0},
        {"i": 3, "kind": "boost", "donor": 1100, "match": 0},
        {"i": 0, "kind": "care", "donor": 1900, "match": 0},
    ]
    assert not errors


def test_p04a_budget_boundaries_all_goals_full_and_ties(app_page):
    page, errors = app_page
    expected = {
        100: {"pet": (0, 0, 1), "promotions": (0, 0, 1)},
        3800: {"pet": (1, 3500, 1), "promotions": (5, 0, 6)},
        3900: {"pet": (1, 3600, 1), "promotions": (5, 0, 6)},
        4000: {"pet": (1, 3700, 1), "promotions": (5, 0, 6)},
        6000: {"pet": (1, 5700, 1), "promotions": (6, 1900, 6)},
        20000: {"pet": (3, 18000, 4), "promotions": (6, 15900, 6)},
    }
    for budget, exp in expected.items():
        for objective in ("pet", "promotions"):
            pl = _plan(page, budget, "risk", False, objective)
            assert (pl["boostsCompleted"], pl["careTotal"], pl["touched"]) == exp[objective], (budget, objective)
            assert pl["used"] + pl["unspent"] == budget
            assert sum(a["donor"] for a in pl["allocations"]) == pl["used"]
            assert all(isinstance(a["donor"], int) and a["donor"] >= 0 for a in pl["allocations"])
    # All goals full: nothing left to allocate, no negative or duplicate spend.
    page.evaluate("""
      state.gifts=[{id:1,itemId:'pool',itemName:'Seed',kind:'pool',mode:'pool',donor:0,match:0,total:0,
        allocations:pets.flatMap(p=>[{i:p.i,kind:'boost',donor:Math.max(0,BOOST_GOAL-p.start),match:0},
                                     {i:p.i,kind:'care',donor:CARE_CAP,match:0}]),quote:null,
        rolled:0,unallocated:0,target:0,title:'Seed',at:Date.now(),pool:true,icon:'treat'}];
      save();
    """)
    for objective in ("pet", "promotions"):
        full = _plan(page, 20000, "risk", False, objective)
        assert full["used"] == 0 and full["unspent"] == 20000
        assert full["boostsCompleted"] == 0 and full["careTotal"] == 0
        assert full["allocations"] == []
        assert all(l["status"] == "already" for l in full["lines"])
    page.evaluate("$('reset').click()")
    # Deterministic tie ordering (Brownie/Kopi equal model risk resolves by stable id).
    order = page.evaluate("policyOrder('risk',false)")
    assert order.index(0) < order.index(2)
    # Both objectives respect the same cap and never overspend.
    for policy in ("risk", "fair", "random"):
        for senior in (False, True):
            for objective in ("pet", "promotions"):
                pl = _plan(page, 20000, policy, senior, objective)
                assert pl["used"] + pl["unspent"] == 20000
                assert sum(a["donor"] for a in pl["allocations"]) == pl["used"]
    assert not errors


def test_p04a_sweep_both_objectives_policies_caps_lifecycle(app_page):
    page, errors = app_page
    sweep = """(objective) => {
      const out={plans:0,badAccounting:0,overCap:0,adoptedRecipient:0,firstFailure:null};
      const adopted=new Set(state.pass.adopted.map(Number));
      for(const senior of [false,true]) for(const policy of ['risk','fair','random']) for(let rm=1;rm<=200;rm++){
        const a=allocatePlan(100*rm,policy,senior,undefined,objective), b=balances();
        const fail=k=>{out[k]++;out.firstFailure??={k,rm,senior,policy,objective,allocations:a.allocations};};
        out.plans++;
        if(a.used+a.unspent!==100*rm||a.unspent<0||a.allocations.some(v=>!Number.isInteger(v.donor)||v.donor<0)
           ||a.allocations.reduce((s,v)=>s+v.donor,0)!==a.used)fail('badAccounting');
        if(a.allocations.some(v=>adopted.has(Number(v.i))))fail('adoptedRecipient');
        for(const v of a.allocations)b[v.kind][v.i]+=v.donor+(v.match||0);
        if(pets.some(p=>b.boost[p.i]>BOOST_GOAL||b.care[p.i]>CARE_CAP))fail('overCap');
      }
      return out;
    }"""
    for objective in ("pet", "promotions"):
        r = page.evaluate(sweep, objective)
        assert r["plans"] == 1200
        assert r["badAccounting"] == 0 and r["overCap"] == 0 and r["adoptedRecipient"] == 0, r
    # Adoption lifecycle: both objectives exclude adopted pets and never overspend.
    page.evaluate("startPass();simulateAdoption();box.close()")
    assert page.evaluate("state.pass.adopted.includes(0)") is True
    for objective in ("pet", "promotions"):
        r = page.evaluate(sweep, objective)
        assert r["plans"] == 1200 and not r["firstFailure"], r
        pl = _plan(page, 6000, "risk", False, objective)
        assert all(a["i"] != 0 for a in pl["allocations"])
    # Reload keeps adoption and both objectives still respect it.
    page.reload()
    page.wait_for_selector(".hero")
    for objective in ("pet", "promotions"):
        r = page.evaluate(sweep, objective)
        assert r["plans"] == 1200 and not r["firstFailure"], r
    # Exhausted cohort: both objectives allocate nothing.
    page.evaluate("state.pass.adopted=[0,1,2,3,4,5];save()")
    for objective in ("pet", "promotions"):
        assert _plan(page, 20000, "risk", False, objective)["used"] == 0
    assert not errors


def test_p04a_objective_switch_ui_and_receipts(app_page):
    page, errors = app_page
    page.goto(page.url.split("#")[0] + "#fund")
    page.wait_for_selector("#obj-promotions")
    # Same reset balances; both outcomes visible side by side at RM60.
    assert "One pet at a time" in page.inner_text("#objective-compare")
    assert "Finish all promotion gaps first" in page.inner_text("#objective-compare")
    text = page.inner_text("#objective-compare")
    assert "1 promotion + RM57 care" in text
    assert "6 promotions + RM19 care" in text
    assert "not adoption rates" in text
    page.locator("#obj-pet").click()
    page.locator("#budget").fill("60")
    page.wait_for_selector("#pledge")
    assert page.locator("#pledge").is_enabled()
    page.locator("#pledge").click()
    page.wait_for_selector("#rc-done")
    g1 = page.evaluate("state.gifts[0]")
    assert g1["objective"] == "pet"
    assert g1["donor"] == 6000
    assert g1["allocations"] == [
        {"i": 0, "kind": "boost", "donor": 300, "match": 0},
        {"i": 0, "kind": "care", "donor": 5700, "match": 0},
    ]
    assert "One pet at a time" in page.inner_text("#content")
    assert "Simulation · no payment taken" in page.inner_text("#content")
    # Reset and choose finish-all-promotion-gaps-first; same balances and budget.
    page.locator("#rc-done").click()
    page.evaluate("$('reset').click()")
    page.wait_for_selector("#obj-promotions")
    page.locator("#obj-promotions").click()
    page.locator("#budget").fill("60")
    page.wait_for_selector("#pledge")
    page.locator("#pledge").click()
    page.wait_for_selector("#rc-done")
    g2 = page.evaluate("state.gifts[0]")
    assert g2["objective"] == "promotions"
    assert g2["donor"] == 6000
    assert [(a["kind"], a["i"], a["donor"]) for a in g2["allocations"]] == [
        ("boost", 0, 300), ("boost", 2, 600), ("boost", 4, 800),
        ("boost", 5, 400), ("boost", 1, 900), ("boost", 3, 1100),
        ("care", 0, 1900),
    ]
    assert "Finish all promotion gaps first" in page.inner_text("#content")
    assert "Simulation · no payment taken" in page.inner_text("#content")
    # Spend reconciles and never exceeds per-pet caps.
    assert sum(a["donor"] for a in g2["allocations"]) == g2["donor"] == 6000
    assert page.evaluate("balances()")["boost"] == [1400, 1400, 1400, 1400, 1400, 1400]
    assert page.evaluate("balances()")["care"][0] == 1900
    assert not errors
