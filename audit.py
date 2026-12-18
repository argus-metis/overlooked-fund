"""Independent browser-model evaluation on the official training CSV."""
import re
import argparse
import hashlib
import json
import os
import sys
import time
import warnings
from pathlib import Path

for _v in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(_v, "4")

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.impute import SimpleImputer
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (average_precision_score, brier_score_loss, roc_auc_score)
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

SEED, N_SPLITS = 42, 5
SLOTS = (50, 100, 300)

# Structured-fields baseline uses raw listing fields only (no text diagnostics,
# no frequency maps, no rescuer/photo/CLIP features).
STRUCT_CAT = ["Type", "Breed1", "Gender", "MaturitySize", "FurLength",
              "Vaccinated", "Dewormed", "Sterilized", "Health", "State"]
STRUCT_NUM = ["Age", "Breed2", "Color1", "Color2", "Color3", "Quantity", "Fee",
              "VideoAmt", "PhotoAmt"]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def select_top(score: np.ndarray, n: int) -> np.ndarray:
    # Deterministic tie rule: stable mergesort on descending score preserves
    # original CSV row order; cutoff ties are reported explicitly.
    return np.argsort(-np.asarray(score), kind="mergesort")[:n]


def four_attribute_blend_score(risk, df, lam=0.5,
                               group_cols=("age_band", "species", "health_label", "breed_tier")):
    """Same combined 50/50 rank blend as notebooks/radar_lite_rebuild.ipynb.

    Uses only the risk score plus group labels (no outcomes), averages tied ranks,
    and returns a preference score whose stable top-k matches the notebook policy.
    This is a separately labelled illustrative fairness-adjusted policy, not the
    prespecified primary headline endpoint.
    """
    risk = np.asarray(risk, dtype=float)
    global_rank = pd.Series(risk).rank(method="average").values
    global_pct = (global_rank - 1) / max(1, len(risk) - 1)
    pcts = []
    for col in group_cols:
        values = df[col].astype(str).values
        gp = np.zeros(len(risk))
        for g in pd.unique(values):
            m = values == g
            r = pd.Series(risk[m]).rank(method="average").values
            gp[m] = (r - 1) / max(1, m.sum() - 1)
        pcts.append(gp)
    combined_group_pct = np.mean(pcts, axis=0)
    return (1.0 - lam) * global_pct + lam * combined_group_pct


def slot_metrics(score: np.ndarray, y_bin: np.ndarray, k: int) -> dict:
    idx = select_top(score, k)
    hits = int(y_bin[idx].sum())
    total_pos = int(y_bin.sum())
    cutoff = float(score[idx[-1]])
    equal_cutoff = np.where(np.asarray(score) == cutoff)[0]
    selected_at_cutoff = int((score[idx] == cutoff).sum())
    unselected_at_cutoff = int(len(equal_cutoff) - selected_at_cutoff)
    tied_long_stay = int(y_bin[equal_cutoff].sum())
    selected_cutoff_long_stay = int(y_bin[np.asarray(idx)[score[idx] == cutoff]].sum())
    outside_hits = int(hits - selected_cutoff_long_stay)
    # Sensitivity to tie-breaking inside the cutoff block: with the same 30 tied
    # rows, choosing a different 28 could yield between min and max long-stay hits.
    min_hits = outside_hits + max(0, tied_long_stay - unselected_at_cutoff)
    max_hits = outside_hits + min(selected_at_cutoff, tied_long_stay)
    return {
        "selected_n": int(len(idx)),
        "long_stay_selected": hits,
        "precision": float(hits / len(idx)),
        "recall": float(hits / total_pos),
        "cutoff_score": cutoff,
        "rows_tied_at_cutoff": int(len(equal_cutoff)),
        "selected_at_cutoff_tie": selected_at_cutoff,
        "unselected_at_cutoff_tie": unselected_at_cutoff,
        "tied_block_long_stay": tied_long_stay,
        "tie_sensitivity_long_stay_range": [int(min_hits), int(max_hits)],
        "tie_rule": "descending score, stable mergesort preserving original CSV row order for exact ties",
    }


def ece(y_true, p, n_bins=10):
    y = np.asarray(y_true, dtype=float)
    p = np.clip(np.asarray(p, dtype=float), 0.0, 1.0)
    edges = np.linspace(0.0, 1.0, n_bins + 1)
    total = 0.0
    for i in range(n_bins):
        lo, hi = edges[i], edges[i + 1]
        mask = (p >= lo) & (p < hi if i < n_bins - 1 else p <= hi)
        if mask.any():
            total += mask.mean() * abs(p[mask].mean() - y[mask].mean())
    return float(total)


def cal_metrics(y, p, min_ece_n=200):
    y = np.asarray(y, dtype=float)
    p = np.asarray(p, dtype=float)
    out = {
        "n": int(len(y)),
        "base_rate": float(y.mean()) if len(y) else None,
        "mean_predicted": float(p.mean()) if len(y) else None,
        "calibration_gap": float(p.mean() - y.mean()) if len(y) else None,
        "brier": float(brier_score_loss(y, p)) if len(y) else None,
    }
    if len(y) >= min_ece_n:
        out["ece_10"] = ece(y, p, 10)
    return out


def language_labels(desc_series: pd.Series) -> np.ndarray:
    desc = desc_series.fillna("").astype(str)
    lower = desc.str.lower()
    cjk = desc.str.contains(r"[\u4e00-\u9fff]", regex=True)
    malay_words = (r"\b(?:yang|dan|untuk|dengan|ini|itu|kucing|anjing|hubungi|adalah|"
                   r"tidak|boleh|kami|anda|sila|di|ke|dari|ada|akan|sudah|belum|"
                   r"sangat|manja|comel|sihat|vaksin|diberi|makan|rumah|jom|nak)\b")
    malay = lower.str.contains(malay_words, regex=True) & ~cjk
    nonempty = desc.str.strip().ne("")
    return np.where(cjk, "Chinese/CJK (heuristic)",
                    np.where(malay, "Malay (heuristic)",
                             np.where(nonempty, "English/Other (heuristic)", "Missing/empty")))


def cluster_bootstrap(score_map, y_bin, groups, k_max=300, n_boot=500, seed=SEED):
    """Rescuer-cluster bootstrap for precision/recall at 50/100/300 slots.

    Resamples rescuer clusters with replacement (including their rows as a weighted
    replicate), then reranks the replicate with each fixed OOF score vector and
    recomputes top-k precision/recall. This captures evaluation-cohort uncertainty
    across rescuers for fixed OOF scores; it is not a random-draw interval and does
    not include retraining variance.
    """
    rng = np.random.default_rng(seed)
    uniq = np.unique(groups)
    group_rows = [np.where(groups == g)[0] for g in uniq]
    methods = list(score_map.keys())
    score_arr = {m: np.asarray(score_map[m], dtype=float) for m in methods}
    prec = {m: {k: [] for k in SLOTS} for m in methods}
    rec = {m: {k: [] for k in SLOTS} for m in methods}
    for _ in range(n_boot):
        chosen = rng.integers(0, len(uniq), size=len(uniq))
        rows = np.concatenate([group_rows[c] for c in chosen])
        yy = y_bin[rows]
        total_pos = int(yy.sum())
        for m in methods:
            s = score_arr[m][rows]
            # Preserve the same tie policy as the point estimate: primary descending
            # score, secondary original CSV row index (not concatenation order).
            order = np.lexsort((rows, -s))[:k_max]
            for k in SLOTS:
                sel = order[:k]
                hits = int(yy[sel].sum())
                prec[m][k].append(hits / k)
                rec[m][k].append(hits / total_pos if total_pos else 0.0)
    out = {}
    for m in methods:
        out[m] = {}
        for k in SLOTS:
            pr = np.asarray(prec[m][k], dtype=float)
            rc = np.asarray(rec[m][k], dtype=float)
            out[m][str(k)] = {
                "precision_cluster_bootstrap": {
                    "mean": float(pr.mean()), "ci95_low": float(np.quantile(pr, 0.025)),
                    "ci95_high": float(np.quantile(pr, 0.975)), "n_boot": n_boot,
                    "seed": seed},
                "recall_cluster_bootstrap": {
                    "mean": float(rc.mean()), "ci95_low": float(np.quantile(rc, 0.025)),
                    "ci95_high": float(np.quantile(rc, 0.975)), "n_boot": n_boot,
                    "seed": seed},
            }
    # paired difference vs compact (compact - baseline)
    paired = {}
    for base in methods:
        if base == "compact_calibrated":
            continue
        paired[base] = {}
        for k in SLOTS:
            dp = np.asarray(prec["compact_calibrated"][k]) - np.asarray(prec[base][k])
            dr = np.asarray(rec["compact_calibrated"][k]) - np.asarray(rec[base][k])
            paired[base][str(k)] = {
                "precision_diff_mean": float(dp.mean()),
                "precision_diff_ci95": [float(np.quantile(dp, 0.025)), float(np.quantile(dp, 0.975))],
                "recall_diff_mean": float(dr.mean()),
                "recall_diff_ci95": [float(np.quantile(dr, 0.025)), float(np.quantile(dr, 0.975))],
            }
    return out, paired


NUMERIC_RAW = [
    "Age", "Breed1", "Breed2", "Gender", "Color1", "Color2", "Color3",
    "MaturitySize", "FurLength", "Vaccinated", "Dewormed", "Sterilized",
    "Health", "Quantity", "Fee", "State", "VideoAmt", "PhotoAmt",
]
CAT_RAW = [
    "Type", "Breed1", "Gender", "MaturitySize", "FurLength",
    "Vaccinated", "Dewormed", "Sterilized", "Health", "State",
]
DEFAULTS = {
    "Type": 1, "Name": "", "Age": 12, "Breed1": 0, "Breed2": 0, "Gender": 1,
    "Color1": 1, "Color2": 0, "Color3": 0, "MaturitySize": 2, "FurLength": 2,
    "Vaccinated": 1, "Dewormed": 1, "Sterilized": 1, "Health": 1, "Quantity": 1,
    "Fee": 0, "State": 41326, "VideoAmt": 0, "Description": "", "PhotoAmt": 3,
}
def featurize_adoption(df: pd.DataFrame) -> pd.DataFrame:
    """Create engineered features from raw profile columns (vectorised)."""
    d = pd.DataFrame(index=df.index)
    for c in NUMERIC_RAW:
        d[c] = pd.to_numeric(df[c], errors="coerce").fillna(DEFAULTS.get(c, 0)).astype(float)
    name = df["Name"].fillna("").astype(str)
    desc = df["Description"].fillna("").astype(str)
    d["Breed1_known"] = (d["Breed1"] > 0).astype(float)
    d["name_len"] = name.str.len().astype(float)
    d["name_missing"] = (name.str.strip().str.len() == 0).astype(float)
    d["desc_len"] = desc.str.len().astype(float)
    d["desc_words"] = desc.str.split().str.len().fillna(0).astype(float)
    d["desc_exclaim"] = desc.str.count("!").astype(float)
    d["desc_question"] = desc.str.count(r"\?").astype(float)
    d["desc_upper"] = desc.apply(
        lambda s: sum(ch.isupper() for ch in s) / max(1, sum(ch.isalpha() for ch in s))
    ).astype(float)
    d["photo_zero"] = (d["PhotoAmt"] == 0).astype(float)
    d["fee_positive"] = (d["Fee"] > 0).astype(float)
    # categoricals as clean ints, clipped from impossible user inputs
    for c in CAT_RAW:
        vals = pd.to_numeric(df[c], errors="coerce").fillna(0)
        d[c] = vals.astype(int).clip(-1, 100000)
    d["Type"] = d["Type"].clip(1, 2)
    d["Gender"] = d["Gender"].clip(1, 3)
    d["MaturitySize"] = d["MaturitySize"].clip(1, 4)
    d["FurLength"] = d["FurLength"].clip(1, 3)
    for c in ["Vaccinated", "Dewormed", "Sterilized"]:
        d[c] = d[c].clip(1, 3)
    d["Health"] = d["Health"].clip(1, 3)
    d["_Description"] = desc.values
    return d
STOPWORDS = {
    "the", "and", "for", "with", "this", "that", "have", "has", "are", "was", "were",
    "from", "they", "them", "their", "will", "would", "can", "could", "you", "your",
    "our", "its", "his", "her", "she", "him", "but", "not", "all", "any", "who",
    "what", "when", "where", "how", "into", "than", "then", "also", "very", "more",
    "please", "kindly", "want", "need", "looking", "find", "home", "pet", "pets",
    "adopt", "adoption", "adopted", "interested", "contact", "whatsapp", "email",
    "hubungi", "pm", "call", "message", "rescue", "rescuer", "shelter",
}
CTA_WORDS = (
    "adopt", "adoption", "contact", "whatsapp", "hubungi", "pm", "email", "apply",
    "call", "message", "visit", "sponsor", "foster", "rescue",
)
CARE_WORDS = (
    "vaccin", "deworm", "steril", "neuter", "spay", "litter", "playful", "friendly",
    "shy", "active", "healthy", "breed", "month", "year", "old", "indoor", "outdoor",
    "trained", "gentle", "calm", "medic", "checkup",
)
_WORD = re.compile(r"[a-z]+")
_SENT_SPLIT = re.compile(r"[.!?\n]+")
_VOWEL_GROUP = re.compile(r"[aeiouy]+")
def _syllables(word: str) -> int:
    word = word.lower()
    groups = _VOWEL_GROUP.findall(word)
    n = len(groups)
    if word.endswith("e") and n > 1 and not word.endswith("le"):
        n -= 1
    return max(1, n)
def text_diagnostics(descriptions: pd.Series) -> pd.DataFrame:
    """Sentiment-free description statistics (length, specificity, readability, CTA)."""
    desc = descriptions.fillna("").astype(str)
    lower = desc.str.lower()
    out = pd.DataFrame(index=descriptions.index)
    chars = desc.str.len().astype(float)
    tokens = lower.apply(lambda s: _WORD.findall(s))
    n_tokens = tokens.apply(len).astype(float)
    out["rd_chars"] = chars
    out["rd_words"] = n_tokens
    out["rd_sentences"] = desc.apply(lambda s: max(1, len([x for x in _SENT_SPLIT.split(s) if x.strip()]))).astype(float)
    out["rd_avg_word_len"] = tokens.apply(
        lambda t: float(np.mean([len(w) for w in t])) if t else 0.0
    ).astype(float)
    out["rd_words_per_sentence"] = (n_tokens / out["rd_sentences"]).astype(float)
    out["rd_ttr"] = tokens.apply(
        lambda t: len(set(t)) / len(t) if t else 0.0
    ).astype(float)
    content = tokens.apply(
        lambda t: [w for w in t if len(w) >= 4 and w.isalpha() and w not in STOPWORDS]
    )
    out["rd_specificity"] = content.apply(
        lambda t: len(set(t)) / len(t) if t else 0.0
    ).astype(float)
    out["rd_content_ratio"] = content.apply(len).astype(float) / n_tokens.clip(lower=1)
    out["rd_digits"] = desc.str.count(r"\d").astype(float)
    out["rd_has_digit"] = (out["rd_digits"] > 0).astype(float)
    out["rd_has_contact"] = (
        (desc.str.count(r"\d") >= 7)
        | lower.str.contains(r"@|http|www\.", regex=True)
    ).astype(float)
    out["rd_has_cta"] = lower.apply(
        lambda s: float(any(w in s for w in CTA_WORDS))
    ).astype(float)
    out["rd_care_word_ratio"] = lower.apply(
        lambda s: float(sum(s.count(w) for w in CARE_WORDS)) / max(1.0, len(s.split()))
    ).astype(float)

    def _flesch(s: str) -> float:
        words = _WORD.findall(s.lower())
        if not words:
            return 0.0
        sents = max(1, len([x for x in _SENT_SPLIT.split(s) if x.strip()]))
        syl = sum(_syllables(w) for w in words)
        score = 206.835 - 1.015 * (len(words) / sents) - 84.6 * (syl / len(words))
        return float(np.clip(score, -50.0, 100.0))

    out["rd_flesch"] = lower.apply(_flesch).astype(float)
    return out
TEXT_COLS = [
    "rd_chars", "rd_words", "rd_sentences", "rd_avg_word_len", "rd_words_per_sentence",
    "rd_ttr", "rd_specificity", "rd_content_ratio", "rd_digits", "rd_has_digit",
    "rd_has_contact", "rd_has_cta", "rd_care_word_ratio", "rd_flesch",
]
STATIC_FEATURES = (
    NUMERIC_RAW
    + ["Breed1_known", "name_len", "name_missing", "desc_len", "desc_words",
       "desc_exclaim", "desc_question", "desc_upper", "photo_zero", "fee_positive"]
    + TEXT_COLS
    + ["Breed1_freq", "State_freq"]
)
def static_frame(df: pd.DataFrame, breed_freq: dict, state_freq: dict) -> pd.DataFrame:
    base = featurize_adoption(df)
    diag = text_diagnostics(df["Description"] if "Description" in df.columns else pd.Series("", index=df.index))
    out = pd.concat([base, diag], axis=1)
    out["Breed1_freq"] = df["Breed1"].astype(str).map(breed_freq).fillna(0.0).values
    out["State_freq"] = df["State"].astype(str).map(state_freq).fillna(0.0).values
    return out[STATIC_FEATURES].astype(float)
def hgb_common(seed=SEED):
    return dict(
        max_iter=300, learning_rate=0.05, max_leaf_nodes=31,
        l2_regularization=1.0, min_samples_leaf=30, early_stopping=False,
        random_state=seed,
    )

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--train-csv", required=True)
    ap.add_argument("--out", default="audit.json")
    ap.add_argument("--bootstrap", type=int, default=500)
    args = ap.parse_args()
    t0 = time.time()
    csv_path = Path(args.train_csv)
    if not csv_path.exists():
        raise SystemExit(
            f"Missing official training CSV: {csv_path}\n"
            "This repository does not redistribute the Kaggle dataset. Pass "
            "--train-csv pointing to the permitted official PetFinder.my Adoption "
            "Prediction train/train.csv (14,993 rows, 5,595 unique rescuers).")
    raw = pd.read_csv(csv_path).reset_index(drop=True)
    required = set(NUMERIC_RAW + ["Type", "Description", "Name", "AdoptionSpeed",
                                  "RescuerID", "PetID"])
    missing = required - set(raw.columns)
    if missing:
        raise RuntimeError(f"Missing required columns: {sorted(missing)}")
    assert len(raw) == 14993 and raw.PetID.nunique() == len(raw)
    y = raw["AdoptionSpeed"].astype(int).values
    y_bin = (y == 4).astype(int)
    groups = raw["RescuerID"].astype(str).values

    sgkf = StratifiedGroupKFold(n_splits=N_SPLITS, shuffle=True, random_state=SEED)
    oof_raw = np.zeros(len(raw))
    oof_cal = np.zeros(len(raw))
    oof_logit = np.zeros(len(raw))
    folds = np.zeros(len(raw), dtype=int)
    fold_overlap = 0
    for fold, (tr, va) in enumerate(sgkf.split(raw, y, groups), 1):
        tr_df, va_df = raw.iloc[tr], raw.iloc[va]
        overlap = len(set(groups[tr]).intersection(groups[va]))
        fold_overlap += overlap
        assert overlap == 0
        bf_tr = tr_df["Breed1"].astype(str).value_counts(normalize=True).to_dict()
        sf_tr = tr_df["State"].astype(str).value_counts(normalize=True).to_dict()
        clf = HistGradientBoostingClassifier(**hgb_common(SEED)).fit(
            static_frame(tr_df, bf_tr, sf_tr), y_bin[tr])
        oof_raw[va] = clf.predict_proba(static_frame(va_df, bf_tr, sf_tr))[:, 1]
        # simple structured-fields baseline, same grouped folds
        prep = ColumnTransformer([
            ("cat", Pipeline([
                ("imp", SimpleImputer(strategy="most_frequent")),
                ("oh", OneHotEncoder(handle_unknown="ignore", min_frequency=10)),
            ]), STRUCT_CAT),
            ("num", Pipeline([
                ("imp", SimpleImputer(strategy="median")),
                ("sc", StandardScaler()),
            ]), STRUCT_NUM),
        ])
        lr = Pipeline([
            ("prep", prep),
            ("clf", LogisticRegression(max_iter=2000, C=1.0, solver="lbfgs",
                                       random_state=SEED)),
        ])
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", FutureWarning)
            lr.fit(tr_df[STRUCT_CAT + STRUCT_NUM], y_bin[tr])
        oof_logit[va] = lr.predict_proba(va_df[STRUCT_CAT + STRUCT_NUM])[:, 1]
        folds[va] = fold
        print(f"fold {fold} done ({time.time() - t0:.1f}s)", flush=True)

    for fold in range(1, N_SPLITS + 1):
        m = folds != fold
        iso = IsotonicRegression(y_min=0.0, y_max=1.0, out_of_bounds="clip")
        iso.fit(oof_raw[m], y_bin[m])
        oof_cal[folds == fold] = iso.predict(oof_raw[folds == fold])

    age_score = pd.to_numeric(raw["Age"], errors="coerce").fillna(
        DEFAULTS.get("Age", 0)).to_numpy(dtype=float)
    df = raw.copy()
    df["age_band"] = pd.cut(
        df["Age"], bins=[-1, 2, 11, 35, 10_000],
        labels=["0-2 mo", "3-11 mo", "12-35 mo", "36+ mo"]).astype(str)
    df["species"] = df["Type"].map({1: "Dog", 2: "Cat"}).fillna("Other")
    df["health_label"] = df["Health"].map(
        {1: "Healthy", 2: "Minor condition", 3: "Serious condition"}).fillna("Other")
    top_breeds = df["Breed1"].value_counts().head(10).index
    df["breed_tier"] = np.where(df["Breed1"].isin(top_breeds), "Top-10 breeds", "Other breeds")
    blend_score = four_attribute_blend_score(oof_cal, df, lam=0.5)
    scores = {
        "compact_calibrated": oof_cal,
        "compact_raw": oof_raw,
        "compact_four_attribute_blend": blend_score,
        "structured_logistic": oof_logit,
        "age_only": age_score,
    }

    # Random baseline: exact hypergeometric draws (random-draw variation only).
    rng = np.random.default_rng(SEED)
    total_pos = int(y_bin.sum())
    total_neg = int(len(y_bin) - total_pos)
    random_stats = {}
    for k in SLOTS:
        draws = rng.hypergeometric(total_pos, total_neg, k, size=10000)
        random_stats[str(k)] = {
            "selected_n": k,
            "expected_long_stay_selected": float(k * y_bin.mean()),
            "expected_precision": float(y_bin.mean()),
            "expected_recall": float(k / len(y_bin)),
            "draw_mean_long_stay_selected": float(draws.mean()),
            "draw_95pct_interval_long_stay": [int(np.quantile(draws, 0.025)),
                                              int(np.quantile(draws, 0.975))],
            "draw_95pct_interval_precision": [float(np.quantile(draws / k, 0.025)),
                                              float(np.quantile(draws / k, 0.975))],
            "draw_95pct_interval_recall": [float(np.quantile(draws / total_pos, 0.025)),
                                           float(np.quantile(draws / total_pos, 0.975))],
            "n_draws": 10000,
            "seed": SEED,
            "tie_rule": "not applicable: uniform sample without replacement",
            "variation_type": "random-draw variation only (closed-form hypergeometric)",
        }

    slot_results = {}
    for k in SLOTS:
        slot_results[str(k)] = {"random_uniform": random_stats[str(k)]}
        for name, score in scores.items():
            slot_results[str(k)][name] = slot_metrics(score, y_bin, k)
        # additional tie details for age-only/logistic/compact raw/cal are above
        slot_results[str(k)]["all_methods_selected_same_n"] = True
        slot_results[str(k)]["note"] = (
            "Every deterministic method selects exactly k profiles; exact score ties at "
            "the cutoff are broken by original CSV row order and reported per method. "
            "tie_sensitivity_long_stay_range gives the minimum/maximum long-stay count if "
            "a different subset of the tied cutoff block were chosen.")
        plain_sel = set(select_top(oof_cal, k).tolist())
        blend_sel = set(select_top(blend_score, k).tolist())
        slot_results[str(k)]["compact_four_attribute_blend"]["reassigned_from_compact_calibrated"] = int(
            len(blend_sel - plain_sel))

    print("bootstrap", args.bootstrap, "resamples", flush=True)
    boot, paired = cluster_bootstrap(scores, y_bin, groups, k_max=max(SLOTS),
                                     n_boot=args.bootstrap, seed=SEED)
    for k in SLOTS:
        for name in scores:
            slot_results[str(k)][name]["cluster_bootstrap"] = boot[name][str(k)]
    for k in SLOTS:
        slot_results[str(k)]["paired_difference_vs_compact"] = {
            base: paired[base][str(k)] for base in paired
        }

    # calibration by cohort and language, raw vs LOFO calibrated
    df["language"] = language_labels(df["Description"])

    def group_calibration(col):
        out = {}
        for g in sorted(df[col].astype(str).unique()):
            m = (df[col].astype(str).values == g)
            out[g] = {
                "raw": cal_metrics(y_bin[m], oof_raw[m]),
                "calibrated_lofo": cal_metrics(y_bin[m], oof_cal[m]),
                "meets_n_ge_100": bool(m.sum() >= 100),
            }
        return out

    calibration = {
        "overall": {
            "raw": {**cal_metrics(y_bin, oof_raw), "roc_auc": float(roc_auc_score(y_bin, oof_raw)),
                    "pr_auc": float(average_precision_score(y_bin, oof_raw))},
            "calibrated_lofo": {**cal_metrics(y_bin, oof_cal),
                                "roc_auc": float(roc_auc_score(y_bin, oof_cal)),
                                "pr_auc": float(average_precision_score(y_bin, oof_cal))},
        },
        "by_species": group_calibration("species"),
        "by_age_band": group_calibration("age_band"),
        "by_health": group_calibration("health_label"),
        "by_breed_tier": group_calibration("breed_tier"),
        "by_language_heuristic": group_calibration("language"),
        "language_slice_diagnostics": {},
        "notes": [
            "Raw columns use untouched raw sigmoid OOF probabilities.",
            "Calibrated columns use leave-one-fold-out isotonic calibration fitted on the same 5-fold OOF raw scores; upstream training data is shared across folds, so this is not a nested-calibration or untouched-cohort claim.",
            "A stronger calibration claim would require nested cross-validation or a new untouched cohort; none is claimed here.",
            "Language labels are a simple heuristic (CJK characters, Malay marker words, otherwise English/Other), not a validated language detector or ethnicity inference; groups with small n should not be over-interpreted (meets_n_ge_100 flag).",
            "Description text diagnostics use ASCII [a-z]+ tokens, so CJK-only text loses most lexical signals; the CJK-script slice underprediction is reported as a limitation and no automatic correction is applied.",
            "Structured logistic uses raw listing fields only (no text) on the same grouped folds as a text-free baseline.",
        ],
    }
    for label in sorted(df["language"].astype(str).unique()):
        m = (df["language"].astype(str).values == label)
        sub = df.loc[m]
        counts = sub["RescuerID"].astype(str).value_counts()
        desc = sub["Description"].fillna("").astype(str)
        calibration["language_slice_diagnostics"][label] = {
            "n_rows": int(m.sum()),
            "n_unique_rescuers": int(sub["RescuerID"].nunique()),
            "max_rows_per_rescuer_fraction": float(counts.iloc[0] / m.sum()) if len(sub) else None,
            "top_rescuer_row_share": float(counts.iloc[0] / m.sum()) if len(sub) else None,
            "empty_description_rows": int((desc.str.strip() == "").sum()),
            "has_latin_letters_rows": int(desc.str.contains(r"[A-Za-z]", regex=True).sum()),
            "has_cjk_rows": int(desc.str.contains(r"[\u4e00-\u9fff]", regex=True).sum()),
        }

    result = {
        "meta": {
            "script": "audit.py",
            "model": "compact browser lite HistGradientBoosting (AdoptionSpeed==4), same features/folds as Radar_Lite_Rebuild.ipynb",
            "train_csv": csv_path.name,
            "train_csv_sha256": sha256(csv_path),
            "rows": int(len(raw)),
            "unique_rescuers": int(len(np.unique(groups))),
            "seed": SEED,
            "n_splits": N_SPLITS,
            "fold_rescuer_overlap": int(fold_overlap),
            "slots": list(SLOTS),
            "base_rate_long_stay": float(y_bin.mean()),
            "positive_count_long_stay": total_pos,
            "structured_baseline": {
                "model": "LogisticRegression (lbfgs, C=1, max_iter=2000, random_state=42) inside sklearn Pipeline",
                "categorical_onehot": STRUCT_CAT,
                "numeric_standardized": STRUCT_NUM,
                "imputation": "most_frequent categoricals, median numeric",
                "text_used": False,
                "frequency_maps_used": False,
                "same_grouped_folds": True,
            },
            "age_only_rule": "Age descending, missing Age filled with DEFAULTS.Age; ties by original CSV row order",
            "primary_endpoint": {
                "method": "compact_calibrated",
                "slots": 300,
                "rationale": "compact browser model score, matching deployed docs/overlooked_fund/model.json; blend/raw baselines are labelled comparisons, not selected after inspection",
            },
            "blend_policy": {
                "method": "compact_four_attribute_blend",
                "lambda": 0.5,
                "group_columns": ["age_band", "species", "health_label", "breed_tier"],
                "uses_outcomes": False,
                "same_as": "notebooks/radar_lite_rebuild.ipynb combined_fairness_guard_selection(lam=0.5)",
                "note": "Illustrative fairness-adjusted policy, distinct from the primary compact calibrated endpoint and the six-pet demo illustration.",
            },
            "bootstrap_n": args.bootstrap,
            "elapsed_seconds": round(time.time() - t0, 2),
            "notes": [
                "Compact top-300 result is computed here from the compact model OOF predictions.",
                "Uniform random intervals report random-draw variation (hypergeometric). Rescuer-cluster bootstrap intervals report uncertainty across rescuers for fixed OOF scores and do not include retraining variance; resample ties use original CSV row order as secondary key.",
                "OOF calibration uses LOFO isotonic sharing upstream training data; see calibration.notes.",
                "CJK-script slice (heuristic, n=143) remains underpredicted; language is not ethnicity and no automatic correction is applied.",
            ],
        },
        "slot_results": slot_results,
        "calibration": calibration,
    }
    out_path = Path(args.out)
    out_path.write_text(json.dumps(result, indent=2, ensure_ascii=False))
    print("wrote", out_path, "elapsed", result["meta"]["elapsed_seconds"], flush=True)
    for k in SLOTS:
        c = slot_results[str(k)]["compact_calibrated"]
        print(f"compact@{k}: precision={c['precision']:.4f} recall={c['recall']:.4f} "
              f"hits={c['long_stay_selected']} tied={c['rows_tied_at_cutoff']}", flush=True)


if __name__ == "__main__":
    main()
