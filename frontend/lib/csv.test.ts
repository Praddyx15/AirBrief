// covers: LLR-WEB-002
import { describe, expect, it } from "vitest";
import { csvCell, measurementsToCsv } from "./csv";
import type { MeasurementItem } from "./types";

describe("csvCell", () => {
  it("leaves plain values as they are and empties missing ones", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell(12.5)).toBe("12.5");
    expect(csvCell(-3)).toBe("-3");
    expect(csvCell(true)).toBe("true");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
  });

  it("never lets text start a spreadsheet formula", () => {
    expect(["=SUM(A1)", "+1", "-x", "@x", "\tx"].map(csvCell)).toEqual(["'=SUM(A1)", "'+1", "'-x", "'@x", "'\tx"]);
    expect(csvCell("=a,b")).toBe(`"'=a,b"`);
  });
});

describe("measurementsToCsv", () => {
  it("writes a header and one CRLF-separated row per feature, in SI units", () => {
    const item: MeasurementItem = {
      feature_index: 0,
      layer: "=plots",
      name: "Plot A, north",
      geometry_type: "Polygon",
      crs: "EPSG:32643",
      measurement: {
        status: "measured",
        reason: null,
        area_m2: 12_500.5,
        perimeter_m: 450.25,
        length_m: null,
        length_3d_m: null,
        geodesic_area_m2: 12_501,
        geodesic_perimeter_m: 450.3,
        geodesic_length_m: null,
        deviation_pct: 0.008,
        grid_area_m2: 12_500.5,
        grid_length_m: null,
        method: "local-projection",
        area_crs: "EPSG:32643",
        length_crs: null,
        utm_epsg: 32643,
        utm_zone: "43N",
        repaired: false,
        has_z: false,
        parts: {},
      },
    };
    const [header, row, ...rest] = measurementsToCsv([item]).split("\r\n");
    expect(header).toBe(
      "feature_index,layer,name,geometry_type,status,reason,area_m2,perimeter_m,length_m,length_3d_m," +
        "geodesic_area_m2,geodesic_length_m,deviation_pct,method,area_crs,length_crs,utm_zone,repaired",
    );
    expect(row).toBe(`0,'=plots,"Plot A, north",Polygon,measured,,12500.5,450.25,,,12501,,0.008,local-projection,EPSG:32643,,43N,false`);
    expect(rest).toEqual([]);
  });

  it("is only the header without items", () => {
    expect(measurementsToCsv([]).split("\r\n")).toHaveLength(1);
  });
});
