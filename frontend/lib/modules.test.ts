// covers: LLR-WEB-007
import { describe, expect, it } from "vitest";
import { analysisParamsSummary } from "./modules";
import type { AnalysisKind, AnalysisSummary } from "./types";

const line = (kind: AnalysisKind, summary: Partial<AnalysisSummary> | null) =>
  analysisParamsSummary({ kind, summary: summary && { version: 1, ...summary } }, "metric", { p4rtk: { name: "P4 RTK" } });

describe("the one-line summary of a run", () => {
  it("reads the stored summary, without params or result", () => {
    expect(line("survey", { camera: "p4rtk", altitude_agl_m: 100, front_overlap_pct: 80, side_overlap_pct: 70 })).toMatch(
      /^P4 RTK · 100\sm AGL · 80\/70\s?% overlap$/,
    );
    expect(line("flight_audit", { ceiling_agl_m: 120, flight_name: "survey.bin", zone_profile: "dgca_2021" })).toMatch(/120\sm.* · survey\.bin$/);
    expect(line("show", { drone_count: 40 })).toBe("40 drones");
  });

  it("names custom rules and a per-feature run", () => {
    const text = line("airspace", { altitude_agl_m: 60, grid: false, custom_zone_rules: true, per_feature: true, batch_feature_count: 3 });
    expect(text).toContain("60");
    expect(text).toContain("(3)");
    expect(text).not.toContain("conservative");
  });

  it("copes with a run that has no summary", () => {
    expect(line("evtol_corridor", null)).not.toContain("undefined");
  });
});
