// covers: LLR-WEB-001
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAX_TYPED_POINTS, formatLatLon, parseCoordinateText, swapCoordinateText, type LonLat } from "./coords";

/** The table `tests/core/test_geo_parse.py` reads too: both parsers must give these answers. */
interface CoordinateCases {
  max_points: number;
  points: { text: string; points: LonLat[]; notes: string[] }[];
  errors: { text: string; message: string; line?: number }[];
  formatted: { lon: number; lat: number; decimals?: number; text: string }[];
}

const cases = JSON.parse(
  readFileSync(new URL("../../tests/fixtures/coords.json", import.meta.url), "utf8"),
) as CoordinateCases;

describe("parseCoordinateText reads the shared cases as the API does", () => {
  it.each(cases.points)("$text", ({ text, points, notes }) => {
    expect(parseCoordinateText(text)).toEqual({
      ok: true,
      points: points.map(([lon, lat]) => [expect.closeTo(lon, 9), expect.closeTo(lat, 9)]),
      notes: notes.map((code) => expect.objectContaining({ code })),
    });
  });

  it.each(cases.errors)("refuses $text", ({ text, message, line }) => {
    const parsed = parseCoordinateText(text);
    expect(parsed).toMatchObject({ ok: false, error: expect.stringContaining(message) });
    if (line !== undefined) expect(parsed).toMatchObject({ line });
  });

  it("refuses more points than the API takes", () => {
    expect(MAX_TYPED_POINTS).toBe(cases.max_points);
    expect(parseCoordinateText("1, 1\n".repeat(MAX_TYPED_POINTS + 1))).toEqual({
      ok: false,
      error: "At most 10,000 points can be typed or pasted; upload a file instead.",
      line: null,
    });
  });
});

describe("formatLatLon", () => {
  it.each(cases.formatted)("writes $text", ({ lon, lat, decimals, text }) => {
    expect(formatLatLon(lon, lat, decimals)).toBe(text);
  });
});

describe("swapCoordinateText", () => {
  it("swaps the two values of every point and keeps the separators", () => {
    expect(swapCoordinateText("12.9716, 77.5946\n13.1 77.2")).toBe("77.5946, 12.9716\n77.2 13.1");
    expect(swapCoordinateText("1, 2; 3,4")).toBe("2, 1; 4,3");
  });

  it("leaves a point it cannot split in two as typed", () => {
    expect(swapCoordinateText("12 58 17.8 N 77 35 40.6 E")).toBe("12 58 17.8 N 77 35 40.6 E");
  });
});
