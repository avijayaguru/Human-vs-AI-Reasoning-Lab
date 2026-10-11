#!/usr/bin/env python3
"""
Reproducible descriptive analysis of a Reasoning Lab research export.

    python3 analysis/analyze.py exports/study-v1-2026-11-01.csv [--funnel exports/study-v1-2026-11-01-funnel.csv] [--out analysis/out]

Reads ONLY the de-identified export (see analysis/DATA_DICTIONARY.md). Produces:
  1. first-response accuracy by objective-task domain (human and AI), first exposures only
  2. paired outcomes: both correct / human only / AI only / neither
  3. rubric coverage: share of each task's requirements explicitly stated in each explanation
  4. completion and dropout per task family (needs --funnel)
  5. post-AI revisions: corrections and harmful switches (descriptive only)
  6. participant-clustered bootstrap intervals for human accuracy

Participant counts are always reported separately from attempt counts.

Interpretation limits (also printed with the results):
  * All participants were compared with ONE frozen AI baseline per task, so AI "accuracy"
    here is a property of those fixed outputs and says nothing about run-to-run variance.
  * Attempts are clustered by participant and by task. The bootstrap below resamples
    participants only; a mixed-effects model (participant + task random effects) should be
    chosen with a mentor before any inferential claim.
  * Self-selected volunteers: descriptive findings, not population estimates.
  * Before/after revision changes are descriptive unless compared with a randomised control.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
import pandas as pd

REQUIRED = {
    "participant_key", "attempt_key", "category", "task_family", "study_arm", "first_exposure",
    "human_status", "ai_status", "paired_outcome", "human_constraints_stated", "ai_constraints_stated",
    "constraints_total", "revision_count", "first_revision_status", "study_version",
}
LIMITS = [
    "One frozen AI baseline per task: AI results do not measure run-to-run variation.",
    "Attempts are clustered within participants and tasks; intervals below resample participants only.",
    "Self-selected participants: descriptive only, not population estimates.",
    "Revision changes are descriptive; causal claims need a randomised control condition.",
]


def load(path: str) -> pd.DataFrame:
    df = pd.read_csv(path)
    missing = REQUIRED - set(df.columns)
    if missing:
        sys.exit(f"Export is missing columns: {sorted(missing)}")
    df["first_exposure"] = df["first_exposure"].astype(str).str.lower().isin(["true", "1"])
    return df


def counts_header(df: pd.DataFrame) -> dict:
    return {"participants": int(df["participant_key"].nunique()), "attempts": int(len(df))}


def accuracy_by_domain(df: pd.DataFrame) -> pd.DataFrame:
    d = df[df["first_exposure"] & (df["human_status"] != "unverified") & (df["ai_status"] != "unverified")]
    g = d.groupby("category")
    out = pd.DataFrame({
        "participants": g["participant_key"].nunique(),
        "attempts": g.size(),
        "human_correct": g["human_status"].apply(lambda s: int((s == "correct").sum())),
        "ai_correct": g["ai_status"].apply(lambda s: int((s == "correct").sum())),
        "tasks": g["task_family"].nunique(),
    })
    out["human_accuracy"] = (out["human_correct"] / out["attempts"]).round(3)
    out["ai_accuracy_on_same_attempts"] = (out["ai_correct"] / out["attempts"]).round(3)
    return out.reset_index()


def paired_outcomes(df: pd.DataFrame) -> pd.DataFrame:
    d = df[df["first_exposure"]]
    t = pd.crosstab(d["category"], d["paired_outcome"])
    for col in ["both_correct", "human_only_correct", "ai_only_correct", "neither_correct", "unverified"]:
        if col not in t.columns:
            t[col] = 0
    t = t[["both_correct", "human_only_correct", "ai_only_correct", "neither_correct", "unverified"]]
    t["participants"] = d.groupby("category")["participant_key"].nunique()
    return t.reset_index()


def by_arm(df: pd.DataFrame) -> pd.DataFrame:
    """H1 descriptive view: matched variants with vs without the practical constraint."""
    d = df[df["first_exposure"] & (df["category"] == "community")]
    if d.empty:
        return pd.DataFrame()
    t = pd.crosstab([d["task_family"], d["study_arm"]], d["paired_outcome"])
    t["participants"] = d.groupby(["task_family", "study_arm"])["participant_key"].nunique()
    return t.reset_index()


def rubric_coverage(df: pd.DataFrame) -> pd.DataFrame:
    d = df[df["first_exposure"] & df["human_constraints_stated"].notna()].copy()
    d["human_coverage"] = d["human_constraints_stated"] / d["constraints_total"]
    d["ai_coverage"] = d["ai_constraints_stated"] / d["constraints_total"]
    g = d.groupby("category")
    return pd.DataFrame({
        "participants": g["participant_key"].nunique(),
        "attempts": g.size(),
        "human_mean_coverage": g["human_coverage"].mean().round(3),
        "ai_mean_coverage": g["ai_coverage"].mean().round(3),
        "human_alternatives_median": g["human_alternatives_count"].median() if "human_alternatives_count" in d else np.nan,
        "ai_alternatives_median": g["ai_alternatives_count"].median() if "ai_alternatives_count" in d else np.nan,
    }).reset_index()


def revisions(df: pd.DataFrame) -> pd.DataFrame:
    d = df[df["revision_count"] > 0]
    if d.empty:
        return pd.DataFrame(columns=["category", "revised", "corrections", "harmful_switches", "participants"])
    corr = (d["human_status"] == "incorrect") & (d["first_revision_status"] == "correct")
    harm = (d["human_status"] == "correct") & (d["first_revision_status"] == "incorrect")
    g = d.assign(corr=corr, harm=harm).groupby("category")
    return pd.DataFrame({
        "revised": g.size(),
        "corrections": g["corr"].sum().astype(int),
        "harmful_switches": g["harm"].sum().astype(int),
        "participants": g["participant_key"].nunique(),
    }).reset_index()


def cluster_bootstrap(df: pd.DataFrame, reps: int = 2000, seed: int = 20261010) -> pd.DataFrame:
    """Percentile CI for human first-response accuracy, resampling participants (not attempts)."""
    rng = np.random.default_rng(seed)
    rows = []
    d = df[df["first_exposure"] & (df["human_status"] != "unverified")]
    for cat, sub in d.groupby("category"):
        per = sub.groupby("participant_key")["human_status"].agg(lambda s: ((s == "correct").sum(), len(s)))
        arr = np.array(per.tolist())
        if len(arr) < 5:
            rows.append({"category": cat, "participants": len(arr), "estimate": np.nan, "ci_low": np.nan, "ci_high": np.nan, "note": "too few participants"})
            continue
        est = arr[:, 0].sum() / arr[:, 1].sum()
        boots = []
        for _ in range(reps):
            idx = rng.integers(0, len(arr), len(arr))
            s = arr[idx]
            boots.append(s[:, 0].sum() / s[:, 1].sum())
        lo, hi = np.percentile(boots, [2.5, 97.5])
        rows.append({"category": cat, "participants": len(arr), "estimate": round(est, 3), "ci_low": round(lo, 3), "ci_high": round(hi, 3), "note": "participant-cluster bootstrap"})
    return pd.DataFrame(rows)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("export_csv")
    ap.add_argument("--funnel")
    ap.add_argument("--out", default="analysis/out")
    a = ap.parse_args()

    df = load(a.export_csv)
    synthetic = "synthetic" in df.columns and df["synthetic"].astype(str).str.lower().isin(["true", "1"]).any()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)

    banner = "SYNTHETIC TEST DATA — NOT RESULTS" if synthetic else f"Study {', '.join(map(str, df['study_version'].unique()))}"
    print(f"\n=== {banner} ===")
    print(counts_header(df))

    tables = {
        "accuracy_by_domain": accuracy_by_domain(df),
        "paired_outcomes": paired_outcomes(df),
        "matched_variants_community": by_arm(df),
        "rubric_coverage": rubric_coverage(df),
        "revisions": revisions(df),
        "human_accuracy_cluster_bootstrap": cluster_bootstrap(df),
    }
    if a.funnel:
        f = pd.read_csv(a.funnel)
        f["completion_rate"] = (f["submitted"] / f["started"]).round(3)
        f["dropout"] = f["started"] - f["submitted"]
        tables["completion_funnel"] = f

    for name, t in tables.items():
        print(f"\n--- {name} ---")
        print("(no rows)" if t.empty else t.to_string(index=False))
        t.to_csv(out / f"{name}.csv", index=False)

    print("\nLimitations:")
    for l in LIMITS:
        print(f"  - {l}")
    if synthetic:
        print("\nThese numbers come from synthetic data generated to test the pipeline. Do not report them.")


if __name__ == "__main__":
    main()
