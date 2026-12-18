import json
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import pandas as pd

import audit as ex
NUMERIC_RAW = [
    "Age", "Breed1", "Breed2", "Gender", "Color1", "Color2", "Color3",
    "MaturitySize", "FurLength", "Vaccinated", "Dewormed", "Sterilized",
    "Health", "Quantity", "Fee", "State", "VideoAmt", "PhotoAmt",
]
DEFAULTS = {
    "Type": 1, "Name": "", "Age": 12, "Breed1": 0, "Breed2": 0, "Gender": 1,
    "Color1": 1, "Color2": 0, "Color3": 0, "MaturitySize": 2, "FurLength": 2,
    "Vaccinated": 1, "Dewormed": 1, "Sterilized": 1, "Health": 1, "Quantity": 1,
    "Fee": 0, "State": 41326, "VideoAmt": 0, "Description": "", "PhotoAmt": 3,
}


def normalise_profile(profile: dict | None) -> dict:
    """Fill defaults and coerce types for a single profile dict."""
    p = dict(DEFAULTS)
    if profile:
        p.update({k: v for k, v in profile.items() if v is not None})
    for k in NUMERIC_RAW:
        try:
            p[k] = float(p[k]) if isinstance(p[k], str) and "." in str(p[k]) else int(float(p[k]))
        except (TypeError, ValueError):
            p[k] = int(DEFAULTS.get(k, 0))
    p["Name"] = "" if p.get("Name") is None else str(p["Name"])
    p["Description"] = "" if p.get("Description") is None else str(p["Description"])
    return p

ROOT = Path(__file__).resolve().parents[1]

NODE = shutil.which("node")
FUND = ROOT / "docs" / "overlooked_fund"
def _py_reference(profile: dict, model: dict) -> dict:
    norm = normalise_profile(profile)
    frame = ex.static_frame(pd.DataFrame([norm]), model["breed_freq"], model["state_freq"])
    x = frame.values[0]
    raw = model["baseline"]
    for tree in model["trees"]:
        node = 0
        while not tree[node][4]:
            nd = tree[node]
            node = nd[2] if x[nd[0]] <= nd[1] else nd[3]
        raw += tree[node][5]
    sig = 1.0 / (1.0 + np.exp(-raw))
    cal = float(np.interp(sig, model["calibration"]["x"], model["calibration"]["y"]))
    return {
        "risk": cal,
        "raw": float(sig),
        "feats": {k: float(v) for k, v in zip(model["features"], x)},
    }


def _js_eval(script_path: Path, model_path: Path, cases: list, tmp_path: Path, drafts=None):
    harness = tmp_path / "harness.js"
    harness.write_text(
        "const fs=require('fs'), vm=require('vm');\n"
        "const model=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));\n"
        "const src=fs.readFileSync(process.argv[3],'utf8')\n"
        " + '\\n;globalThis.__run=function(p){const r=predictRisk(p);const x=featuresFor(p);"
        "const feats={};MODEL.features.forEach((k,i)=>feats[k]=x[i]);return {risk:r.risk,raw:r.raw,feats};};'\n"
        " + '\\n;globalThis.__draft=function(p){return typeof draftFor===\"function\"?draftFor(p):rewriteStory(p);};';\n"
        "const ctx={MODEL:model,console};ctx.globalThis=ctx;vm.createContext(ctx);\n"
        "vm.runInContext(src,ctx);\n"
        "const cases=JSON.parse(fs.readFileSync(process.argv[4],'utf8'));\n"
        "const out={predictions:cases.map(p=>ctx.__run(p))};\n"
        "if(process.argv[5]==='draft'){out.drafts=cases.map(p=>ctx.__draft(p));}\n"
        "console.log(JSON.stringify(out));\n"
    )
    inp = tmp_path / "cases.json"
    inp.write_text(json.dumps(cases, ensure_ascii=False))
    args = [NODE, str(harness), str(model_path), str(script_path), str(inp)]
    if drafts:
        args.append("draft")
    out = subprocess.run(args, capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout)


def _cases():
    sample = [dict(DEFAULTS, Name="Maple", Age=47, Breed1=307, Description="Maple enjoys a quiet walk.")]
    base = dict(sample[0])
    cases = list(sample)
    for desc in [
        "Not friendly. Not good with cats. Not playful.",
        "Kucing ini sangat comel dan manja. Hubungi 0123456789 untuk adopsi!",
        "这只猫很友好。请致电 0123456789。",
        "ÉLÉGANT chien, TRÈS gentil. Café 0123456789.",
        "Café naïve résumé — 5 étoiles! ÉCOLE.",
        "¡Muy cariñoso! ¿Buscas un perro? 中文 日本語 emoji 🐶🐱. " + "texto " * 20,
        "", None,
    ]:
        c = dict(base)
        c["Description"] = desc
        cases.append(c)
    c = dict(base)
    c["Name"] = "Émile 🐾"
    c["Description"] = "ÉLÉGANT chien, TRÈS gentil."
    cases.append(c)
    cases.append({"Name": "Missing", "Description": "A dog."})
    c = dict(base)
    for k in ["Age", "Breed1", "State", "Gender", "Type", "PhotoAmt", "Fee", "Health"]:
        c.pop(k, None)
    cases.append(c)
    c = {k: None for k in base}
    c["Name"] = "Nulls"
    c["Description"] = "Null values."
    cases.append(c)
    c = dict(base)
    for k in ["Age", "Breed1", "State", "PhotoAmt"]:
        c[k] = ""
    cases.append(c)
    c = dict(base)
    c.update(Type=7, Gender=9, Health=0, MaturitySize=8, Vaccinated=-2)
    cases.append(c)
    c = dict(base)
    c.update(Age="15.5", Breed1="109.0", PhotoAmt="2.0")
    cases.append(c)
    return cases


def test_raw_input_js_vs_python_parity(tmp_path):
    if not NODE:
        import pytest
        pytest.skip("node not available")
    model_fund = json.loads((FUND / "model.json").read_text())
    cases = _cases()

    bundles = [
        ("overlooked_fund", FUND / "score.js", FUND / "model.json", model_fund),
    ]
    for name, script, model_path, model in bundles:
        js = _js_eval(script, model_path, cases, tmp_path)["predictions"]
        assert len(js) == len(cases)
        for i, (case, pred) in enumerate(zip(cases, js)):
            ref = _py_reference(case, model)
            assert abs(ref["risk"] - pred["risk"]) < 1e-8, (
                name, i, case.get("Name"), ref["risk"], pred["risk"])
            assert abs(ref["raw"] - pred["raw"]) < 1e-9, (name, i)
            for k in model["features"]:
                assert abs(ref["feats"][k]-float(pred["feats"][k])) < 1e-8, (i,k)


def test_negation_safe_editable_drafts(tmp_path):
    if not NODE:
        import pytest
        pytest.skip("node not available")
    neg = dict(_cases()[0])
    neg["Name"] = "Rex"
    neg["Description"] = "Not friendly. Not good with cats. Not playful."
    for name, script, model_path in [
        ("overlooked_fund", FUND / "score.js", FUND / "model.json"),
    ]:
        draft = _js_eval(script, model_path, [neg], tmp_path, drafts=True)["drafts"][0]
        assert "Not friendly. Not good with cats. Not playful." in draft, (name, draft)
        assert "Personality notes" not in draft
        assert "Good with cats" not in draft  # would only appear if cues were invented
        assert draft.count("Not good with cats.") == 1
    # No automatic temperament extraction remains in this bundle.
    assert "extractCues" not in (FUND / "score.js").read_text()
    assert "extractCues" not in (FUND / "app.js").read_text()
    # Draft controls are editable textareas, not read-only <pre> output.
    assert 'id="draft"' in (FUND / "app.js").read_text()
    assert "<textarea" in (FUND / "app.js").read_text()
def _care_js(score_path: Path, body: str, tmp_path: Path):
    if not NODE:
        import pytest
        pytest.skip("node not available")
    driver = tmp_path / "care_driver.js"
    driver.write_text(
        "const fs=require('fs'), vm=require('vm');\n"
        "const ctx={console}; ctx.globalThis=ctx; vm.createContext(ctx);\n"
        "const src=fs.readFileSync(process.argv[2],'utf8')+'\\n'+fs.readFileSync(process.argv[3],'utf8');\n"
        "vm.runInContext(src,ctx);\n"
    )
    body_path = tmp_path / "care_body.js"
    body_path.write_text(body)
    out = subprocess.run([NODE, str(driver), str(score_path), str(body_path)],
                         capture_output=True, text=True, timeout=30)
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout)


def test_care_item_pricing_match_and_overflow_cap(tmp_path):
    body = r"""
const pets = [0,1,2,3,4,5].map(i => ({i, risk: 0.9 - i*0.1}));
const zero = {boost:[0,0,0,0,0,0], care:[0,0,0,0,0,0]};
const careMatch = allocateGift(500, 'care', 0, pets, zero);
const boost = allocateGift(1400, 'boost', 0, pets, {boost:[1100,0,0,0,0,0], care:[0,0,0,0,0,0]});
// Overflow cap: target has RM5 care room, next-ranked has RM2, then one full pet.
const bal = {boost:[0,0,0,0,0,0], care:[5500,5800,6000,0,0,0]};
const split = allocateGift(3500, 'care', 0, pets, bal);
// Repeated rapid care gifts (bypassing rate limit) must never exceed per-pet cap.
const b = {boost:[0,0,0,0,0,0], care:[0,0,0,0,0,0]};
let totalAllocated = 0, capViolations = 0, gifts = 0;
for(let n=0; n<80; n++){
  const r = allocateGift(3500, 'care', 0, pets, b);
  if(!r.allocations.length) break;
  gifts++;
  for(const a of r.allocations){
    b.care[a.i] += a.donor;
    totalAllocated += a.donor;
    if(b.care[a.i] > CARE_CAP) capViolations++;
  }
}
console.log(JSON.stringify({
  items: CARE_ITEMS.map(x => ({id:x.id, name:x.name, price:x.price, kind:x.kind})),
  boostGoal: BOOST_GOAL, careCap: CARE_CAP,
  rateLimit: {limit: SESSION_GIFT_LIMIT, windowMs: SESSION_WINDOW_MS},
  careMatch: {allocations: careMatch.allocations, matchTotal: careMatch.matchTotal},
  boost: {allocations: boost.allocations, matchTotal: boost.matchTotal, rolled: boost.rolled, unallocated: boost.unallocated},
  split: {allocations: split.allocations, rolled: split.rolled, unallocated: split.unallocated},
  repeated: {gifts, totalAllocated, capViolations, finalCare: b.care},
}));
"""
    r = _care_js(FUND / "score.js", body, tmp_path)
    assert [(x["id"], x["price"], x["kind"]) for x in r["items"]] == [
        ("treat", 500, "care"), ("toy", 1200, "care"), ("boost", 1400, "boost"),
        ("bed", 2500, "care"), ("vet", 3500, "care")]
    assert r["items"][2]["name"] == "Featured Boost"
    assert r["boostGoal"] == 1400 and r["careCap"] == 6000
    # Care items are never matched.
    assert r["careMatch"]["matchTotal"] == 0
    assert all(a["kind"] == "care" and a["match"] == 0 for a in r["careMatch"]["allocations"])
    # Boost match is 1:1 up to each pet's RM14 goal and overflow rolls onward.
    assert r["boost"]["matchTotal"] == sum(a["donor"] for a in r["boost"]["allocations"])
    assert r["boost"]["allocations"][0] == {"i": 0, "kind": "boost", "donor": 150, "match": 150}
    assert r["boost"]["rolled"] > 0 and r["boost"]["unallocated"] == 0
    # Split care gift fills target room, rolls to next ML-ranked pet, skips full pet, respects cap.
    by_i = {a["i"]: a["donor"] for a in r["split"]["allocations"]}
    assert by_i == {0: 500, 1: 200, 3: 2800}
    assert r["split"]["rolled"] == 3000 and r["split"]["unallocated"] == 0
    # 80 repeated rapid care gifts stop at the caps; no pet exceeds RM60.
    assert r["repeated"]["capViolations"] == 0
    assert all(v <= 6000 for v in r["repeated"]["finalCare"])
    assert r["repeated"]["totalAllocated"] == 6 * 6000
    assert r["repeated"]["gifts"] > 0


