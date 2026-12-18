"""Run from the project root with Playwright and Chromium installed.
python tests/radar_planner_regression.py docs/overlooked_fund
Uses one isolated browser context, fictional gifts and a local server only.
Adapt the selectors if the UI changes. Keep the eligibility and accounting checks.
"""
import argparse, functools, http.server, pathlib, threading, json
from playwright.sync_api import sync_playwright

class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

parser=argparse.ArgumentParser()
parser.add_argument("app",type=pathlib.Path,nargs="?",default=pathlib.Path("docs/overlooked_fund"))
parser.add_argument("--chromium",default=None)
args=parser.parse_args()
assert (args.app/"index.html").exists(), "Provide the path to the extracted app"
sweep="""()=>{
 const out={plans:0,badAccounting:0,overCap:0,adoptedRecipient:0,firstFailure:null};
 for(const goal of ['pet','promotions']) for(const senior of [false,true]) for(const policy of ['risk','fair','random']) for(let rm=1;rm<=200;rm++){
 const a=allocatePlan(100*rm,policy,senior,currentStatus(),goal), b=balances();
 const fail=k=>{out[k]++;out.firstFailure??={k,rm,senior,goal,policy,allocations:a.allocations}};
 out.plans++;
 if(a.used+a.unspent!==100*rm||a.unspent<0||a.allocations.some(v=>!Number.isInteger(v.donor)||v.donor<0)
    ||a.allocations.reduce((s,v)=>s+v.donor,0)!==a.used)fail('badAccounting');
 if(a.allocations.some(v=>state.pass.adopted.map(Number).includes(v.i)))fail('adoptedRecipient');
 for(const v of a.allocations)b[v.kind][v.i]+=v.donor+(v.match||0);
 if(pets.some(p=>b.boost[p.i]>BOOST_GOAL||b.care[p.i]>CARE_CAP))fail('overCap');
 }return out
}"""
with http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(args.app.resolve()))) as server:
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        with sync_playwright() as pw:
            br=pw.chromium.launch(executable_path=args.chromium)
            p=br.new_page()
            origin=f"http://127.0.0.1:{server.server_port}"
            p.route("**/*",lambda r:r.continue_() if r.request.url.startswith(origin+"/") else r.abort())
            p.goto(origin)
            p.wait_for_selector(".hero")
            results={"fresh":p.evaluate(sweep)}
            p.evaluate("startPass();simulateAdoption();box.close()")
            assert p.evaluate("state.pass.adopted.length")==1
            results["afterAdoption"]=p.evaluate(sweep)
            p.reload()
            p.wait_for_selector(".hero")
            assert p.evaluate("state.pass.adopted.length")==1
            results["afterReload"]=p.evaluate(sweep)
            print(json.dumps(results,indent=2))
            br.close()
    finally:
        server.shutdown()
if any(r["firstFailure"] or r["plans"]!=2400 for r in results.values()):
    raise SystemExit("FAIL: inspect firstFailure for each state.")
print("PASS: 7,200 sponsor plans checked")
