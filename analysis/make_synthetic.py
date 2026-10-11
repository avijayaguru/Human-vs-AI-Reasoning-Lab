#!/usr/bin/env python3
"""
Generate a SYNTHETIC export with the real column layout, to test analysis/analyze.py
before any participant data exists. Every row has synthetic=true and the study version
'synthetic'. Never report numbers derived from this file.

    python3 analysis/make_synthetic.py analysis/out/synthetic.csv
"""
import sys
from pathlib import Path

import numpy as np
import pandas as pd

FAMILIES = {
    "logic": ["logic.study-room", "logic.relay", "logic.garden-plots", "logic.errand-route"],
    "debugging": ["debugging.average-empty", "debugging.volunteer-hours", "debugging.schedule-copy", "debugging.earliest-shift"],
    "community": ["community.venue", "community.food-bank", "community.volunteer-shifts", "community.library-inclusion"],
}


def main(path: str) -> None:
    rng = np.random.default_rng(7)
    rows = []
    for p in range(40):
        pk = f"syn{p:04d}"
        for cat, fams in FAMILIES.items():
            for fam in rng.choice(fams, size=2, replace=False):
                arm = rng.choice(["with-constraint", "without-constraint"]) if cat == "community" else "standard"
                h = rng.random() < 0.7
                ai = rng.random() < 0.75
                total = int(rng.integers(3, 6))
                rev = int(rng.random() < 0.3)
                rows.append({
                    "synthetic": True,
                    "export_version": "research-export@1",
                    "participant_key": pk,
                    "attempt_key": f"{pk}-{fam}",
                    "task_family": fam,
                    "task_version": f"{fam}@1" + (f"-{arm}" if cat == "community" else ""),
                    "category": cat,
                    "difficulty": rng.choice(["easy", "moderate"]),
                    "study_version": "synthetic",
                    "study_arm": arm,
                    "exposure": "first_exposure",
                    "first_exposure": True,
                    "human_status": "correct" if h else "incorrect",
                    "ai_status": "correct" if ai else "incorrect",
                    "paired_outcome": "both_correct" if h and ai else "human_only_correct" if h else "ai_only_correct" if ai else "neither_correct",
                    "human_constraints_stated": int(rng.integers(0, total + 1)),
                    "ai_constraints_stated": int(rng.integers(0, total + 1)),
                    "constraints_total": total,
                    "human_alternatives_count": int(rng.integers(0, 4)),
                    "ai_alternatives_count": int(rng.integers(0, 4)),
                    "confidence": int(rng.integers(0, 21)) * 5,
                    "seconds_to_submit": int(rng.integers(60, 900)),
                    "revision_count": rev,
                    "first_revision_status": (rng.choice(["correct", "incorrect"]) if rev else None),
                })
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(rows).to_csv(path, index=False)
    print(f"wrote {len(rows)} SYNTHETIC rows to {path}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "analysis/out/synthetic.csv")
