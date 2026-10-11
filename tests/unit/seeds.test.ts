/**
 * Acceptance test 12: every seeded key passes its validator and is ready for
 * independent human review. These are deterministic checks of the CONTENT:
 *  - logic/community keys are re-derived by enumerating every possible answer;
 *  - debugging keys are re-derived by running each reviewed patch against
 *    reviewed test cases (author-written code only, in a sandboxed vm context —
 *    participant code is never executed anywhere in this project);
 *  - fact tables shown to participants agree with the validator's attributes;
 *  - matched variants differ only in their practical constraint.
 */
import { describe, expect, it } from "vitest";
import vm from "node:vm";
import { loadProblemSeeds } from "@/lib/problems/load";
import { answerKey, enumerateAnswers, validateAnswer } from "@/lib/evaluation/validate";
import type { ProblemSeed } from "@/lib/problems/types";

const seeds = loadProblemSeeds();

function applyPatch(lines: string[], code: string, patch: { op: string; line: number; to_line?: number }): string[] {
  const out = [...lines];
  const i = patch.line - 1;
  if (patch.op === "replace") out.splice(i, 1, code);
  else if (patch.op === "insert_before") out.splice(i, 0, code);
  else out.splice(i, (patch.to_line ?? patch.line) - patch.line + 1, code);
  return out;
}

function runCases(seed: ProblemSeed, source: string): boolean {
  const v = seed.private.validator;
  if (v.engine !== "answer_key" || !v.harness) throw new Error("no harness");
  for (const c of v.harness.cases) {
    const ctx = vm.createContext({});
    try {
      const ok = vm.runInContext(`${v.harness.helpers.join("\n")}\n${source}\n;(${c.check})`, ctx, { timeout: 500 });
      if (ok !== true) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function parseCell(cell: string): string | number | boolean {
  const t = cell.trim();
  if (/^yes\b/i.test(t)) return true;
  if (/^no\b/i.test(t)) return false;
  const num = t.replace(/[$,]/g, "").replace(/\s*min$/, "");
  if (/^-?\d+(\.\d+)?$/.test(num)) return Number(num);
  return t;
}

describe("seed inventory", () => {
  it("has 12 problem families: four logic, four debugging, four community", () => {
    const families = new Map<string, string>();
    for (const s of seeds) families.set(s.family_id, s.category);
    expect(families.size).toBe(12);
    const counts = [...families.values()].reduce<Record<string, number>>((acc, c) => ({ ...acc, [c]: (acc[c] ?? 0) + 1 }), {});
    expect(counts).toEqual({ logic: 4, debugging: 4, community: 4 });
  });

  it("includes easy and moderate tasks in every category", () => {
    for (const cat of ["logic", "debugging", "community"]) {
      const diffs = new Set(seeds.filter((s) => s.category === cat).map((s) => s.difficulty));
      expect(diffs).toEqual(new Set(["easy", "moderate"]));
    }
  });

  it("has matched with/without variants for every community family", () => {
    const community = seeds.filter((s) => s.category === "community");
    const fams = new Set(community.map((s) => s.family_id));
    for (const f of fams) {
      expect(community.filter((s) => s.family_id === f).map((s) => s.variant).sort()).toEqual(["with-constraint", "without-constraint"]);
    }
  });
});

describe.each(seeds.map((s) => [s.id, s] as const))("%s", (_id, seed) => {
  const v = seed.private.validator;
  const format = seed.public.answer_format;
  const publicIds = seed.public.constraints.map((c) => c.id);

  it("links every public constraint to a rule and rubric cues, and vice versa", () => {
    if (v.engine === "rules") {
      const ruleIds = new Set(v.rules.map((r) => r.constraint_id));
      expect([...ruleIds].sort()).toEqual([...publicIds].sort());
    }
    expect(Object.keys(seed.private.rubric.constraint_cues).sort()).toEqual([...publicIds].sort());
  });

  it("keeps private content out of the public payload", () => {
    const pub = JSON.stringify(seed.public).toLowerCase();
    expect(pub).not.toContain(seed.private.reviewed_explanation.text.slice(0, 60).toLowerCase());
    expect(pub).not.toContain("expected_solutions");
    expect(pub).not.toContain("\"accepted\":");
    expect(pub).not.toContain("\"harness\":");
  });

  if (v.engine === "rules") {
    it("reviewed key equals the set of answers found by bounded enumeration", () => {
      const all = enumerateAnswers(format);
      const valid = all.filter((a) => validateAnswer(format, v, seed.private.validator_version, a).status === "correct").map(answerKey).sort();
      const expected = v.expected_solutions.map(answerKey).sort();
      expect(valid).toEqual(expected);
      expect(valid.length).toBeGreaterThan(0);
    });

    if (v.fact_table_binding && seed.public.fact_table) {
      it("fact table shown to participants matches the validator attributes", () => {
        const b = v.fact_table_binding!;
        const options = format.kind === "choice_fields" ? format.fields[0].options : format.options;
        for (const row of seed.public.fact_table!.rows) {
          const label = row[b.label_column];
          const opt = options.find((o) => o.label === label) ?? Object.keys(v.attributes).map((id) => ({ id, label: id })).find((o) => o.id === label.toLowerCase());
          expect(opt, `option for row ${label}`).toBeTruthy();
          for (const [attr, col] of Object.entries(b.columns)) {
            expect(parseCell(row[col]), `${label}.${attr}`).toEqual(v.attributes[opt!.id][attr]);
          }
        }
      });
    }
  } else {
    it("accepted fixes are exactly the patches that pass the reviewed cases", () => {
      expect(v.harness).toBeTruthy();
      const h = v.harness!;
      const code = seed.public.code!.lines;
      expect(runCases(seed, code.join("\n")), "original code must fail").toBe(false);
      const fixField = format.kind === "choice_fields" ? format.fields.find((f) => f.id === h.patch_field)! : null;
      expect(fixField).toBeTruthy();
      const passing = fixField!.options
        .filter((o) => runCases(seed, applyPatch(code, o.code!, o.patch!).join("\n")))
        .map((o) => o.id)
        .sort();
      const acceptedFixes = [...new Set(v.accepted.map((a) => a[h.patch_field]))].sort();
      expect(passing).toEqual(acceptedFixes);
    });

    it("every accepted answer validates as correct and others as incorrect", () => {
      for (const a of enumerateAnswers(format)) {
        const isAccepted = v.accepted.some((acc) => answerKey({ fields: acc }) === answerKey(a));
        expect(validateAnswer(format, v, seed.private.validator_version, a).status).toBe(isAccepted ? "correct" : "incorrect");
      }
    });
  }

  it("is marked author-checked and awaiting independent review", () => {
    expect(seed.private.review.author_checked).toBe(true);
    expect(["pending", "approved", "changes_requested"]).toContain(seed.private.review.independent_review.status);
  });
});

describe("matched variants", () => {
  const byFamily = new Map<string, ProblemSeed[]>();
  for (const s of seeds.filter((x) => x.category === "community")) byFamily.set(s.family_id, [...(byFamily.get(s.family_id) ?? []), s]);

  it.each([...byFamily.entries()])("%s differs only in its practical constraint", (_f, pair) => {
    const withC = pair.find((p) => p.variant === "with-constraint")!;
    const without = pair.find((p) => p.variant === "without-constraint")!;
    const practical = withC.public.constraints.filter((c) => c.kind === "practical").map((c) => c.id);
    expect(practical).toHaveLength(1);
    expect(without.public.constraints.map((c) => c.id)).toEqual(withC.public.constraints.map((c) => c.id).filter((id) => !practical.includes(id)));
    expect(without.public.statement).toBe(withC.public.statement);
    expect(without.public.fact_table).toEqual(withC.public.fact_table);
    expect(without.public.answer_format).toEqual(withC.public.answer_format);
    // Removing a constraint can only widen the feasible set.
    const wv = withC.private.validator;
    const ov = without.private.validator;
    if (wv.engine === "rules" && ov.engine === "rules") {
      const wide = new Set(ov.expected_solutions.map(answerKey));
      for (const s of wv.expected_solutions) expect(wide.has(answerKey(s))).toBe(true);
      expect(wide.size).toBeGreaterThan(wv.expected_solutions.length);
    }
  });
});
