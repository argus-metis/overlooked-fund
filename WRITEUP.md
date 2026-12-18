# The Overlooked Fund

Brownie loves slow walks. Whenever you stop, she leans against your leg. Her listing is RM3 short of a featured spot. Would you give RM1.50 if a sponsor covered the rest?

Brownie is fictional. The decision behind her story is real. When a rescue has more pets than promotion slots, which listings should it put in front of donors, and how much should it ask for?

The Overlooked Fund combines a model of long waits with a checkout that asks for just enough to close a funding gap. Donors choose where their money goes. Sponsors can see which pets a different budget or funding priority would reach.

## Try the same RM60 twice

Open **Sponsor a fund** on a fresh demo. Keep the risk ranking and RM60 budget. The six pets already have RM43 towards six RM14 promotions.

* **One pet at a time** puts RM3 towards Brownie’s listing and RM57 towards her care.
* **Finish all promotion gaps first** spends RM41 to complete all six listings. RM19 remains for care.

Both choices spend exactly RM60. A sponsor who wants to cover care can see what they give up in reach. The difference comes from the spending rule. To see where the ranking matters, lower the budget to RM30 and compare the names under each ordering. With Radar and promotions first, five listings are funded and Luna waits. Try prioritising older pets too.

Return to **Meet the pets**. Preview Brownie’s gift. The default keeps the money with her. Of a possible RM14, only RM1.50 is charged in the simulation. A 1:1 sponsor match completes her goal. The other RM12.50 stays uncharged. Sharing requires an explicit choice and shows each recipient before confirmation.

## A thank-you worth coming back for

Can’t adopt? Choose a **Treat Pack** (RM5) or **Squeaky Toy** (RM12). These are symbolic contributions to care. The first gift of each kind for a pet unlocks a different five-second illustration on the receipt. Brownie bats a ball. Milo catches a biscuit. Replay them in **My Virtual Fosters**, or share a supporter card. These are prerecorded animations. There is no live stream. Repeat gifts keep the original clip. They never trigger extra feeding or a request to put the pet on camera. Carers set portions and timing around each pet’s needs.

The optional RM15/month Virtual Foster Pass previews a pairing, illustrated weekly updates and a badge. Simulate adoption to see the next eligible pet take Brownie’s place. The gift history stays available after cancellation. No subscription is charged or counted as revenue.

In a pilot, a shelter could opt to share a short clip from its normal care routine with permission. We would label its source and date, separate it from the gift receipt and budget for staff time and moderation.

## Why these listings?

We used 14,993 Malaysian profiles from PetFinder.my Adoption Prediction. Of these, 4,197 were still unadopted after 100 days. We trained 300 boosted trees on 44 features drawn from listing fields and description statistics. The model runs locally. **For rescuers** scores fresh inputs and preserves original wording in an editable draft, including phrases like “needs a home without cats”.

Five stratified folds kept each of 5,595 rescuers in a single fold. We fitted isotonic calibration on the other folds’ out-of-fold predictions. Those predictions share upstream training data, so a later independent cohort is still needed. Calibrated ROC-AUC was 0.744.

If a rescue could review only 300 profiles, how many historical long waits would it find?

| Selection method | Long waits in 300 |
| --- | ---: |
| Uniform draw, expected | 84 |
| Oldest first | 102 |
| Logistic regression on structured fields | 189 |
| Radar, calibrated | 224 |

That is 74.7% precision and 5.34% recall. Most long waits still fall outside the shortlist. The gain over logistic regression was 11.7 percentage points. A paired bootstrap resampling rescuers 500 times gave a 95% interval of 3.5 to 19.2 points with fixed predictions. It excludes retraining variability. The notebook rebuilds Radar. The repository’s companion audit supplies the logistic comparison and uncertainty estimates.

Forty-three profiles tied at the cutoff. Taking ten in original row order gave 224. Other tie choices could yield 217 to 227. In deployment we would rotate ties and keep a human review route.

A historical blend of global and within-group ranks for species, age, health and breed tier reassigned 11 slots while retaining 224 long waits. The six-pet illustration uses only species and age. Neither establishes fairness. Among 143 descriptions containing CJK characters, average estimated risk was 32.2% against 49.7% observed. The app flags those estimates for review. Script is an imperfect signal and tells us nothing about ethnicity.

## Who pays, and what reaches the pets?

All payments, matching, adoptions and updates are simulated. In a pilot, a payment partner would settle featured listings with PetFinder.my and send care allocations to verified shelters or rescuers. The care shelf represents budget contributions only. Care and sponsor-plan gifts receive no additional match. There is no inventory or delivery.

For 1,000 monthly active users, assume one RM7 promotion gift per donor, a monthly RM140 matching pool, fee-free sponsor transfer, RM1 per donor payment and RM30 hosting. Browser inference costs RM0 in API fees. These are planning assumptions. The hosted app’s initial assets total about 675 kB with gzip compression. Each silent clip adds 280–380 kB on demand. At 1,000 cold visits and 20 individual clip plays, that is roughly 0.68 GB before posters, retries and repeat visits.

| Donors | Donor cash | Match used | Hosting and fees | Net available |
| ---: | ---: | ---: | ---: | ---: |
| 10 | RM70 | RM70 | RM40 | RM100 |
| 20 | RM140 | RM140 | RM50 | RM230 |
| 30 | RM210 | RM140 | RM60 | RM290 |

At 20 donors without a match, RM90 remains. To honour full face-value credits, a separate operating sponsor would need to cover RM50, leaving RM280 for featured listings. Otherwise disclose deductions before commitment. Staff time, vetting and support need separate funding. Try changing these assumptions in **How it works**.

The demo checks eligibility again at confirmation, caps allocations, rejects stale quotes and limits rapid confirmations. Local browser controls cannot secure real funds. A pilot needs server-side reservations, verified payment events, duplicate protection, reconciliation and refund handling.

## What would convince us to scale?

Historical targeting cannot tell us whether promotion helps. First compare a generic appeal with a named, matched gap at equal sponsor budgets, measuring net donor cash per visitor, repeat gifts and mistaken allocations. Separately compare the animated receipt with a static thank-you and measure 30-day repeat giving. Then randomise promotion among equally eligible listings and track qualified enquiries and time to adoption. Keep an explicit share of slots for human referrals so a low score never closes the door.

Data from PetFinder.my Adoption Prediction on Kaggle. All six demo pets are fictional, with AI-generated portraits and original animated thank-yous. The walkthrough uses synthetic English narration. No live PetFinder.my listings are queried.
