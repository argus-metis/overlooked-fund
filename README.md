# The Overlooked Fund

A digital fundraising simulation for [PetFinder.my AI Fur Good](https://www.kaggle.com/competitions/petfinder-ai-fur-good). Overlooked Radar estimates the risk of a long stay. Donors can close a specific pet’s featured listing gap, and sponsors can compare promotion and care allocations under the same budget.

## Start the app

From this repository run `python -m http.server 8000 --bind 127.0.0.1 --directory docs` and open [the local demo](http://127.0.0.1:8000/overlooked_fund/). For static hosting use docs as the publishing directory or serve the contents of docs/overlooked_fund directly. Use HTTPS or localhost for browser coordination. There is no account, API key, separate inference service or build step.

1. Reset the demo. In Sponsor a fund, switch objectives with RM60 and Radar selected. One completed promotion and RM57 care become six completed promotions and RM19 care. Lower the budget to RM30 and compare the recipients in all three orders. The random example is fixed for repeatability.
2. Return home without confirming a sponsorship. Finish Brownie’s promotion for RM1.50 matched. Compare sharing with the named gift, then confirm the named gift. Check the receipt and My Virtual Fosters.
3. Send Brownie a Squeaky Toy or a Treat Pack. Watch the receipt and replay it under My Virtual Fosters. Start the pass and simulate adoption. Review the plan again. Adopted pets cannot be funded. The pass itself allocates no cash.
4. In For rescuers, change age, species, photos or text. Score a new profile. Check the editable description for factual accuracy. This sandbox does not enrol a real recipient.
5. In How it works, try zero matching, zero donors and a separate operating subsidy. The calculator is an independent monthly scenario, separate from the six-pet ledger.

## Model and evidence

The [notebook](notebooks/radar_lite_rebuild.ipynb) trains the browser model on CPU. Accept the relevant Kaggle terms and attach the official PetFinder.my Adoption Prediction data with a single matching extracted train.csv. Alternatively use a local input directory with the same data. No raw training rows are distributed here. Do not commit or republish the input.

Use Python 3.11 or 3.12 and `python -m pip install -r requirements.txt` in a clean environment. Run the notebook in Kaggle or install Jupyter separately. Use the recorded versions for comparison. Verify the notebook’s model.json against docs/overlooked_fund/model.json before replacing it. A full retrain may differ across numerical libraries or versions. Recompute the comparisons and update figures if it changes.

* Training CSV SHA-256 is 589f0edc5cac690b64e123528025f7a5a571ffa096f620260187917b1c7c6e2b.
* Shipped model SHA-256 is 51bffe2329ba072e2d3eeb59db8aca0417cf1cbeb2a8f9c32e3f02aa71863f73.
* Run `python audit.py --train-csv input/train.csv --bootstrap 500 --out audit.json` for the companion analysis. Compare numeric results with benchmark.json, an aggregate reference from the matching evaluation environment. Timing and metadata can differ. The companion audit covers the structured logistic baseline, tie ranges and fixed-prediction cluster bootstrap.
* The target is AdoptionSpeed 4. Grouped validation estimates long waits on historical profiles. Calibration shares upstream folds. Model scores cannot predict the incremental effect of promotion. CJK-script underestimation and the limited recall at 300 slots warrant human oversight. See [the project writeup](WRITEUP.md).

## Tests

Install Node.js and Chromium. With Playwright installed use `python -m playwright install chromium` if needed. On Linux or macOS, set CHROME_PATH to an installed browser or use the following commands.

```sh
export CHROME_PATH="$(python -c 'from playwright.sync_api import sync_playwright; p=sync_playwright().start(); print(p.chromium.executable_path); p.stop()')"
python -m pytest -q -rs
python tests/radar_planner_regression.py --chromium "$CHROME_PATH"
```

Check for skips. The suite compares browser features and scores to Python on synthetic profiles, preserves negative statements, tests small viewports and cross-tab races, and verifies sponsor accounting. The separate sweep checks 7,200 combinations across fresh, adopted and reloaded states.

## Scope and credits

All six listings and events are fictional. No live PetFinder.my endpoints are accessed. Browser storage holds local demo activity. Reset clears the displayed history. If coordination is unavailable the app can run in session-only mode. No personal or payment information is needed. A live service would require verified recipients, server-side balance checks, payment confirmations, reconciliation, fraud controls and beneficiary consent.

The original project code and exported model are offered under MIT to the extent of the contributors’ rights. Project documentation is [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The Kaggle dataset remains subject to its own terms. DM Sans and Fraunces retain their bundled SIL Open Font Licenses. Pet portraits are AI-generated illustrations. AI tools assisted with implementation, editing, testing and presentation. This is an independent competition project.

## Five-second thank-yous

Each of six fictional pets has a Treat Pack and a Squeaky Toy illustration. The clips directory contains 12 H.264 files and matching WebP stills. Keep it with the app. Serve video/mp4 and image/webp, preferably with HTTP range requests for seeking. No video is needed to open the home screen. The offline build inlines every asset, so it is larger.

The receipt tries muted inline playback on the first confirmed contribution of each of those two types per pet on this browser. Reduced motion and blocked autoplay leave a play control. Repeat receipts link back to the saved original in My Virtual Fosters. No extra feeding, live camera, on-demand filming or new media is implied. For a shared allocation the receipt features the first funded recipient. Every actual positive care recipient has their own entry in My Virtual Fosters. No extra clip is awarded for a promotion, sponsorship, bed, vet gift or pass alone. Unlocks are derived from the stored ledger and disappear when the demo is reset. They are a local convenience, not access controls.

The illustrations are original vector animations. The drawing source and offline renderer are in media_source. From the repository root run python media_source/render.py with Chromium, Playwright and FFmpeg available. Existing rendered assets are included so ordinary deployment requires none of these tools.

This demo uses no real shelter footage. In a separate, approved deployment, match each pet ID and event to consented, reviewed media and update the description, date and source label. Withhold unapproved clips. Serving a ready-made animation at confirmation is never evidence that a specific item was delivered. Private media requires authenticated delivery outside a public static repository.
