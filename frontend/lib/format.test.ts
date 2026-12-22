// covers: LLR-WEB-003
import { describe, expect, it } from "vitest";
import {
  BIGHA_PRESETS,
  M2_PER_GUNTHA,
  areaParts,
  describeProjection,
  formatArea,
  formatBearing,
  formatBytes,
  formatClock,
  formatCoord,
  formatDate,
  formatDuration,
  formatHeight,
  formatLength,
  formatLocalArea,
  formatMethod,
  formatNumber,
  formatPercent,
  formatRelative,
  formatSpeed,
  formatUtcOffset,
  inputDecimals,
  inputUnit,
  localizeUnits,
  parseNumberText,
  plural,
  roundTo,
  stepDecimals,
} from "./format";

// Values and units are joined with a narrow no-break space (U+202F).
const NNBSP = " ";

describe("formatNumber", () => {
  it("picks the decimals from the magnitude", () => {
    expect(formatNumber(1234.5678)).toBe("1,235");
    expect(formatNumber(56.78)).toBe("56.8");
    expect(formatNumber(5.678)).toBe("5.68");
    expect(formatNumber(0.12345)).toBe("0.123");
    expect(formatNumber(0)).toBe("0");
  });

  it("writes a real minus sign", () => {
    expect(formatNumber(-3.5)).toBe("−3.5");
  });

  it("shows a dash for a missing or non-finite value", () => {
    expect(formatNumber(null)).toBe("—");
    expect(formatNumber(undefined)).toBe("—");
    expect(formatNumber(Number.NaN)).toBe("—");
    expect(formatNumber(Number.POSITIVE_INFINITY)).toBe("—");
  });

  it("follows the options", () => {
    expect(formatNumber(2, { decimals: 2 })).toBe("2.00");
    expect(formatNumber(1234.5678, { maximumFractionDigits: 2 })).toBe("1,234.57");
    expect(formatNumber(12_345, { compact: true })).toBe("12.3K");
    expect(formatNumber(4_560_000, { compact: true })).toBe("4.6M");
    expect(formatNumber(5, { signed: true })).toBe("+5");
    expect(formatNumber(-5, { signed: true })).toBe("−5");
    expect(formatNumber(0, { signed: true })).toBe("0");
  });
});

describe("plural", () => {
  it("is singular for exactly one", () => {
    expect(plural(1, "feature")).toBe("1 feature");
    expect(plural(0, "feature")).toBe("0 features");
    expect(plural(50_000, "feature")).toBe("50,000 features");
    expect(plural(2, "battery", "batteries")).toBe("2 batteries");
  });
});

describe("areas, lengths, heights and speeds", () => {
  it("steps metric areas up from m² to ha to km²", () => {
    expect(areaParts(2500)).toEqual({ value: "2,500", unit: "m²", text: `2,500${NNBSP}m²` });
    expect(formatArea(25_000)).toBe(`2.5${NNBSP}ha`);
    expect(formatArea(2_500_000)).toBe(`2.5${NNBSP}km²`);
  });

  it("steps imperial areas up from ft² to acres to mi²", () => {
    expect(formatArea(100, "imperial")).toBe(`1,076${NNBSP}ft²`);
    expect(formatArea(20_234, "imperial")).toBe(`5${NNBSP}ac`);
    expect(formatArea(5_000_000, "imperial")).toBe(`1.93${NNBSP}mi²`);
  });

  it("writes lengths in m or km, ft or mi", () => {
    expect(formatLength(850)).toBe(`850${NNBSP}m`);
    expect(formatLength(1250)).toBe(`1.25${NNBSP}km`);
    expect(formatLength(100, "imperial")).toBe(`328${NNBSP}ft`);
    expect(formatLength(5000, "imperial")).toBe(`3.11${NNBSP}mi`);
  });

  it("writes heights in whole m or ft, never km", () => {
    expect(formatHeight(120.4)).toBe(`120${NNBSP}m`);
    expect(formatHeight(2500)).toBe(`2,500${NNBSP}m`);
    expect(formatHeight(120, "imperial")).toBe(`394${NNBSP}ft`);
  });

  it("writes speeds in m/s or mph, or the unit asked for", () => {
    expect(formatSpeed(12.5)).toBe(`12.5${NNBSP}m/s`);
    expect(formatSpeed(12.5, "imperial")).toBe(`28${NNBSP}mph`);
    expect(formatSpeed(25, "metric", { as: "kmh" })).toBe(`90${NNBSP}km/h`);
    expect(formatSpeed(10, "metric", { as: "kn" })).toBe(`19.4${NNBSP}kn`);
  });

  it("leaves the unit out of a missing value", () => {
    expect(areaParts(null)).toEqual({ value: "—", unit: "", text: "—" });
    expect(formatLength(undefined)).toBe("—");
    expect(formatHeight(null, "imperial")).toBe("—");
  });
});

describe("formatPercent", () => {
  it("takes percent by default and fractions when asked", () => {
    expect(formatPercent(12.345)).toBe("12.3%");
    expect(formatPercent(0.05)).toBe("0.05%");
    expect(formatPercent(150)).toBe("150%");
    expect(formatPercent(0.25, { fraction: true })).toBe("25%");
    expect(formatPercent(null)).toBe("—");
  });
});

describe("durations and clocks", () => {
  it("writes seconds, minutes and hours", () => {
    expect(formatDuration(5.25)).toBe(`5.3${NNBSP}s`);
    expect(formatDuration(42)).toBe(`42${NNBSP}s`);
    expect(formatDuration(245)).toBe(`4${NNBSP}min 05${NNBSP}s`);
    expect(formatDuration(4020)).toBe(`1${NNBSP}h 07${NNBSP}min`);
    expect(formatDuration(4025, { precise: true })).toBe(`1${NNBSP}h 07${NNBSP}min 05${NNBSP}s`);
    expect(formatDuration(-90)).toBe(`−1${NNBSP}min 30${NNBSP}s`);
  });

  it("writes a playback clock", () => {
    expect(formatClock(5)).toBe("0:05.0");
    expect(formatClock(65.25)).toBe("1:05.3");
    expect(formatClock(3725)).toBe("1:02:05");
    expect(formatClock(-3)).toBe("0:00.0");
  });
});

describe("formatBytes", () => {
  it("counts in steps of 1024, up to GB", () => {
    expect(formatBytes(512)).toBe(`512${NNBSP}B`);
    expect(formatBytes(1536)).toBe(`1.5${NNBSP}KB`);
    expect(formatBytes(1_468_006)).toBe(`1.4${NNBSP}MB`);
    expect(formatBytes(5 * 1024 ** 4)).toBe(`5,120${NNBSP}GB`);
  });
});

describe("formatCoord", () => {
  it("writes decimal degrees, latitude first unless asked", () => {
    expect(formatCoord(77.5946, 12.9716)).toBe(`12.97160°${NNBSP}N, 77.59460°${NNBSP}E`);
    expect(formatCoord(77.5946, 12.9716, { order: "lonlat" })).toBe(`77.59460°${NNBSP}E, 12.97160°${NNBSP}N`);
    expect(formatCoord(-74.006, -33.86, { precision: 2 })).toBe(`33.86°${NNBSP}S, 74.01°${NNBSP}W`);
    expect(formatCoord(null, 12)).toBe("—");
  });

  it("writes degrees, minutes and seconds", () => {
    expect(formatCoord(77.5946, 12.9716, { format: "dms" })).toBe("12°58′17.8″N, 77°35′40.6″E");
    expect(formatCoord(-74.0061, 40.7128, { format: "dms" })).toBe("40°42′46.1″N, 74°00′22.0″W");
    expect(formatCoord(77.5946, 12.9716, { format: "dms", precision: 0 })).toBe("12°58′18″N, 77°35′41″E");
  });

  it("carries seconds that round to 60 into the minutes and degrees", () => {
    expect(formatCoord(10.99999, 0.5, { format: "dms" })).toBe("0°30′00.0″N, 11°00′00.0″E");
  });
});

describe("formatBearing", () => {
  it("writes three digits within 0–359°", () => {
    expect(formatBearing(45)).toBe("045°");
    expect(formatBearing(-90)).toBe("270°");
    expect(formatBearing(359.6)).toBe("000°");
    expect(formatBearing(720.2)).toBe("000°");
  });
});

describe("dates", () => {
  it("writes UTC dates with or without the time", () => {
    expect(formatDate("2026-10-08T14:05:00Z", { utc: true })).toBe("8 Oct 2026, 14:05 UTC");
    expect(formatDate("2026-10-08T14:05:00Z", { utc: true, withTime: false })).toBe("8 Oct 2026");
    expect(formatDate("")).toBe("—");
    expect(formatDate("not a date")).toBe("—");
  });

  it("says how long ago, then falls back to the date after a week", () => {
    const now = Date.parse("2026-10-08T12:00:00Z");
    expect(formatRelative(now - 10_000, now)).toBe("just now");
    expect(formatRelative(now - 3 * 60_000, now)).toBe("3 min ago");
    expect(formatRelative(now - 2 * 3_600_000, now)).toBe("2 h ago");
    expect(formatRelative(now - 30 * 3_600_000, now)).toBe("yesterday");
    expect(formatRelative(now - 3 * 86_400_000, now)).toBe("3 days ago");
    const tenDaysAgo = new Date(now - 10 * 86_400_000);
    expect(formatRelative(tenDaysAgo, now)).toBe(formatDate(tenDaysAgo, { withTime: false }));
    expect(formatRelative("x", now)).toBe("—");
  });

  it("writes UTC offsets in hours and minutes", () => {
    expect(formatUtcOffset(330)).toBe("UTC+05:30");
    expect(formatUtcOffset(-210)).toBe("UTC−03:30");
    expect(formatUtcOffset(0)).toBe("UTC+00:00");
    expect(formatUtcOffset(null)).toBe("—");
  });
});

describe("inputs in the user's units", () => {
  it("converts metric inputs to their imperial units", () => {
    const feet = inputUnit("m", "imperial");
    expect(feet?.unit).toBe("ft");
    expect(feet?.toDisplay(0.3048)).toBeCloseTo(1, 12);
    expect(feet?.fromDisplay(1)).toBeCloseTo(0.3048, 12);
    const mph = inputUnit("km/h", "imperial");
    expect(mph?.unit).toBe("mph");
    expect(mph?.toDisplay(1.609344)).toBeCloseTo(1, 12);
    expect(inputUnit("ha", "imperial")?.toDisplay(1)).toBeCloseTo(2.471054, 6);
  });

  it("keeps metric, camera and unknown units as declared", () => {
    expect(inputUnit("m", "metric")).toBeNull();
    expect(inputUnit("mm", "imperial")).toBeNull();
    expect(inputUnit(undefined, "imperial")).toBeNull();
  });

  it("counts the decimals of a step and of a converted value", () => {
    expect([0.25, 5, 0.1, 1e-7, undefined, Number.NaN].map(stepDecimals)).toEqual([2, 0, 1, 7, 0, 0]);
    expect(inputDecimals(0)).toBe(0);
    expect(inputDecimals(150)).toBe(0);
    expect(inputDecimals(12.3)).toBe(1);
    expect(inputDecimals(3.2)).toBe(2);
    expect(inputDecimals(150, 0.25)).toBe(2);
  });

  it("rounds without binary noise", () => {
    expect(roundTo(0.1 + 0.2, 2)).toBe(0.3);
    expect(roundTo(123.456, -1)).toBe(123);
    expect(roundTo(1 / 3, 20)).toBe(0.333333333333);
  });
});

describe("parseNumberText", () => {
  it.each([
    ["1200", 1200],
    ["-12.5", -12.5],
    ["−4", -4],
    ["1e3", 1000],
    ["12.", 12],
    [".5", 0.5],
    ["1,200", 1200],
    ["12,345.6", 12_345.6],
    ["1,200.", 1200],
    ["1,00,000", 100_000],
    ["12,34,567.5", 1_234_567.5],
    ["1 200", 1200],
    ["1 200", 1200],
    ["1 200", 1200],
    ["2,5", 2.5],
    ["0,25", 0.25],
  ])("reads %j as %d", (text, value) => {
    expect(parseNumberText(text)).toEqual({ kind: "number", value });
  });

  it("knows an empty field", () => {
    expect(parseNumberText("  ")).toEqual({ kind: "empty" });
  });

  it.each(["-", ".", "12,", "1,200,", "1,200,0", "1,2,3", "1 2", "1e"])("waits for the rest of %j", (text) => {
    expect(parseNumberText(text).kind).toBe("partial");
  });

  it("refuses what it would have to guess, saying how to write it", () => {
    const comma = "Use a dot for decimals (2.5) and commas only between thousands (1,200).";
    expect(parseNumberText("0,500")).toEqual({ kind: "invalid", message: comma });
    expect(parseNumberText("1234,567")).toEqual({ kind: "invalid", message: comma });
    expect(parseNumberText("10,0000")).toEqual({ kind: "invalid", message: comma });
    expect(parseNumberText("abc")).toEqual({ kind: "invalid", message: "Enter a number, for example 1200 or 2.5." });
    expect(parseNumberText("1e999")).toEqual({ kind: "invalid", message: "Enter a number, for example 1200 or 2.5." });
  });
});

describe("localizeUnits", () => {
  it("converts metric quantities in API text to imperial", () => {
    expect(localizeUnits("allows 120 m AGL within 300 m", "imperial")).toBe(`allows 394${NNBSP}ft AGL within 984${NNBSP}ft`);
    expect(localizeUnits("2 km, 3 ha, 1,500 m², 12 m/s, 36 km/h, 2 km²", "imperial")).toBe(
      `1.24${NNBSP}mi, 7.41${NNBSP}ac, 16,146${NNBSP}ft², 26.8${NNBSP}mph, 22.4${NNBSP}mph, 494${NNBSP}ac`,
    );
  });

  it("leaves other units, words and metric text alone", () => {
    expect(localizeUnits("5 min, 8.8 mm, 9.8 m/s²", "imperial")).toBe("5 min, 8.8 mm, 9.8 m/s²");
    expect(localizeUnits("allows 120 m AGL", "metric")).toBe("allows 120 m AGL");
  });
});

describe("names of methods and projections", () => {
  it("makes a method readable", () => {
    expect(formatMethod("local-projection")).toBe("Local projection");
    expect(formatMethod("geodesic_ellipsoid")).toBe("Geodesic ellipsoid");
    expect(formatMethod(null)).toBe("—");
  });

  it("describes a PROJ string and keeps an authority code", () => {
    expect(describeProjection("EPSG:32643")).toBe("EPSG:32643");
    expect(describeProjection("+proj=laea +lat_0=12.96 +lon_0=77.56 +units=m")).toBe("Local equal-area (LAEA) at 12.96° N, 77.56° E");
    expect(describeProjection("+proj=tmerc +lat_0=-33.865 +lon_0=-151.2")).toBe("Local Transverse Mercator at 33.87° S, 151.2° W");
    expect(describeProjection("+proj=utm +zone=43 +datum=WGS84")).toBe("UTM zone 43N");
    expect(describeProjection("+proj=utm +zone=19 +south")).toBe("UTM zone 19S");
    expect(describeProjection("+proj=merc")).toBe("PROJ merc");
    expect(describeProjection(null)).toBe("—");
  });
});

describe("local area units", () => {
  it("has a guntha of 1/40 acre and bigha presets from their customary units", () => {
    expect(M2_PER_GUNTHA).toBeCloseTo(101.17141056, 8);
    // 14,400 ft², 16 guntha and 27,225 ft²
    expect(BIGHA_PRESETS.map((b) => b.m2)).toEqual([
      expect.closeTo(1337.803776, 6),
      expect.closeTo(1618.74256896, 6),
      expect.closeTo(2529.285264, 6),
    ]);
  });

  it("writes an area in acres, guntha, hectares or the user's bigha", () => {
    expect(formatLocalArea(20_234, "acre", 1000)).toBe(`5${NNBSP}ac`);
    expect(formatLocalArea(20_234, "guntha", 1000)).toBe(`200${NNBSP}guntha`);
    expect(formatLocalArea(20_234, "ha", 1000)).toBe(`2.02${NNBSP}ha`);
    expect(formatLocalArea(20_234, "bigha", 14_400 * 0.3048 ** 2)).toBe(`15.12${NNBSP}bigha`);
  });

  it("shows a dash without a usable bigha size", () => {
    expect(formatLocalArea(100, "bigha", 0)).toBe("—");
  });
});
