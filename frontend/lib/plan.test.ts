// covers: LLR-WEB-004
import { describe, expect, it } from "vitest";
import {
  PIN_CIRCLE_AREA_RATIO,
  circleRing,
  draftGeometry,
  operationCollection,
  operationFile,
  operationFileName,
  pathLengthM,
  pinCircleProblem,
  pointsBounds,
  positionSlug,
  ringAreaM2,
  sphereDistanceM,
  type PlanDraft,
} from "./plan";

function draft(fields: Partial<PlanDraft> & Pick<PlanDraft, "kind" | "vertices">): PlanDraft {
  return { geometry: null, sourceText: null, source: "map", accuracyM: null, name: "Drawn", ...fields };
}

describe("the circle that stands for a pin's radius", () => {
  it("is a closed 64-gon with 99.84 % of the circle's area", () => {
    const ring = circleRing(77.5946, 12.9716, 100);
    expect(ring).toHaveLength(65);
    expect(ring[64]).toEqual(ring[0]);
    expect(PIN_CIRCLE_AREA_RATIO).toBeCloseTo(0.998394, 6);
  });

  it("uses the WGS84 radii of curvature: M = a(1 − e²) and N = a on the equator", () => {
    // 1 km north is 1000 / 6,335,439.327 rad and 1 km east 1000 / 6,378,137 rad
    const ring = circleRing(0, 0, 1000);
    expect(ring[0]).toEqual([0, expect.closeTo(0.00904369477, 10)]);
    expect(ring[16]).toEqual([expect.closeTo(0.00898315284, 10), expect.closeTo(0, 10)]);
    expect(ring[32]).toEqual([expect.closeTo(0, 10), expect.closeTo(-0.00904369477, 10)]);
  });

  it("says why it cannot be saved: radius, poles, the ±180° meridian", () => {
    expect(pinCircleProblem(77, 13, 100)).toBeNull();
    expect(pinCircleProblem(77, 13, 0.5)).toBe("The radius must be between 1 m and 50,000 m.");
    expect(pinCircleProblem(77, 13, 60_000)).toBe("The radius must be between 1 m and 50,000 m.");
    expect(pinCircleProblem(77, 13, Number.NaN)).toBe("The radius must be between 1 m and 50,000 m.");
    expect(pinCircleProblem(0, 89.9, 1000)).toBe("The circle reaches a pole: move the pin or reduce the radius.");
    expect(pinCircleProblem(179.99, 0, 5000)).toBe("The circle crosses the ±180° meridian: move the pin or reduce the radius.");
  });
});

describe("previews on the mean sphere (R = 6,371,008.8 m)", () => {
  it("measures great-circle distances", () => {
    // one degree is R·π/180
    expect(sphereDistanceM([0, 0], [1, 0])).toBeCloseTo(111_195.08, 2);
    expect(sphereDistanceM([0, 0], [0, 1])).toBeCloseTo(111_195.08, 2);
    expect(sphereDistanceM([0, 0], [180, 0])).toBeCloseTo(20_015_114.44, 2);
    expect(sphereDistanceM([77.5, 12.9], [77.5, 12.9])).toBe(0);
  });

  it("adds up a path, closing it when asked", () => {
    expect(pathLengthM([[0, 0], [1, 0], [1, 1]])).toBeCloseTo(222_390.16, 2);
    // closed: plus the 157,249.60 m diagonal back to the start
    expect(pathLengthM([[0, 0], [1, 0], [1, 1]], true)).toBeCloseTo(379_639.76, 2);
    expect(pathLengthM([[0, 0], [1, 0]], true)).toBeCloseTo(111_195.08, 2);
    expect(pathLengthM([[0, 0]])).toBe(0);
  });

  it("measures a ring's area either way round, closed or not", () => {
    // R² · (π/180) · sin 1° for the 1° × 1° cell on the equator
    const cell = 12_363_718_145.18;
    expect(ringAreaM2([[0, 0], [1, 0], [1, 1], [0, 1]])).toBeCloseTo(cell, 1);
    expect(ringAreaM2([[0, 0], [0, 1], [1, 1], [1, 0]])).toBeCloseTo(cell, 1);
    expect(ringAreaM2([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]])).toBeCloseTo(cell, 1);
    expect(ringAreaM2([[0, 0], [1, 0]])).toBe(0);
  });
});

describe("draftGeometry", () => {
  it("is the pin's point, the line or the closed area", () => {
    expect(draftGeometry(draft({ kind: "pin", vertices: [[77.7, 13.2]] }))).toEqual({ type: "Point", coordinates: [77.7, 13.2] });
    expect(draftGeometry(draft({ kind: "line", vertices: [[0, 0], [1, 1]] }))).toEqual({ type: "LineString", coordinates: [[0, 0], [1, 1]] });
    expect(draftGeometry(draft({ kind: "area", vertices: [[0, 0], [1, 0], [1, 1]] }))).toEqual({
      type: "Polygon",
      coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]],
    });
  });

  it("is null until there are enough vertices", () => {
    expect(draftGeometry(draft({ kind: "pin", vertices: [] }))).toBeNull();
    expect(draftGeometry(draft({ kind: "line", vertices: [[0, 0]] }))).toBeNull();
    expect(draftGeometry(draft({ kind: "area", vertices: [[0, 0], [1, 0]] }))).toBeNull();
  });
});

describe("pointsBounds and positionSlug", () => {
  it("bounds a list of positions", () => {
    expect(pointsBounds([])).toBeNull();
    expect(pointsBounds([[77.7, 13.2], [77.6, 13.25], [77.65, 13.1]])).toEqual([77.6, 13.1, 77.7, 13.25]);
  });

  it("names a position with four decimals and hemisphere letters", () => {
    expect(positionSlug(77.70631, 13.19792)).toBe("13.1979 N 77.7063 E");
    expect(positionSlug(-74.00611, -33.86881)).toBe("33.8688 S 74.0061 W");
  });
});

describe("the dataset a draft is saved as", () => {
  it("is named after what was drawn, typed or pasted", () => {
    const at: [number, number][] = [[77.70631, 13.19792]];
    expect(operationFileName(draft({ kind: "pin", vertices: at }))).toBe("Pin 13.1979 N 77.7063 E.geojson");
    expect(operationFileName(draft({ kind: "pin", vertices: at, source: "location" }))).toBe("My location 13.1979 N 77.7063 E.geojson");
    expect(operationFileName(draft({ kind: "line", vertices: [] }))).toBe("Drawn line.geojson");
    expect(operationFileName(draft({ kind: "line", vertices: [], source: "coordinates" }))).toBe("Typed line.geojson");
    expect(operationFileName(draft({ kind: "area", vertices: [] }))).toBe("Drawn area.geojson");
    expect(operationFileName(draft({ kind: "area", vertices: [], source: "coordinates" }))).toBe("Typed area.geojson");
    expect(operationFileName(draft({ kind: "geometry", vertices: [], source: "paste" }))).toBe("Pasted geometry.geojson");
  });

  it("saves a pin as its point and its radius polygon", () => {
    const pin = draft({ kind: "pin", vertices: [[77.7063, 13.1979]], source: "location", accuracyM: 12.34, name: "My location" });
    const [point, circle, ...rest] = operationCollection(pin, 123.456).features;
    expect(rest).toEqual([]);
    expect(point).toEqual({
      type: "Feature",
      geometry: { type: "Point", coordinates: [77.7063, 13.1979] },
      properties: { name: "My location", radius_m: 123.46, accuracy_m: 12.3, source: "AirBrief plan", input: "location" },
    });
    expect(circle?.properties).toEqual({
      name: "Pin radius",
      radius_m: 123.46,
      note: "64-sided polygon inscribed in the 123.46 m circle around 13.19790° N, 77.70630° E",
      source: "AirBrief plan",
      input: "location",
    });
    expect(circle?.geometry).toEqual({ type: "Polygon", coordinates: [circleRing(77.7063, 13.1979, 123.456)] });
  });

  it("names the parts of a pasted collection", () => {
    const pasted = draft({
      kind: "geometry",
      vertices: [],
      source: "paste",
      name: "Pasted",
      geometry: {
        type: "GeometryCollection",
        geometries: [
          { type: "Point", coordinates: [1, 2] },
          { type: "LineString", coordinates: [[0, 0], [1, 1]] },
        ],
      },
    });
    expect(operationCollection(pasted, 100).features.map((f) => f.properties)).toEqual([
      { name: "Pasted 1", source: "AirBrief plan", input: "paste" },
      { name: "Pasted 2", source: "AirBrief plan", input: "paste" },
    ]);
  });

  it("is empty for a drawing that is not finished", () => {
    expect(operationCollection(draft({ kind: "line", vertices: [[0, 0]] }), 100)).toEqual({ type: "FeatureCollection", features: [] });
  });

  it("uploads pasted GeoJSON exactly as pasted", async () => {
    const text = '{"type": "Point", "coordinates": [1, 2], "properties": {"keep": true}}';
    const file = operationFile(draft({ kind: "geometry", vertices: [], source: "paste", geometry: { type: "Point", coordinates: [1, 2] }, sourceText: text }), 100);
    expect(file.name).toBe("Pasted geometry.geojson");
    expect(file.type).toBe("application/geo+json");
    expect(await file.text()).toBe(text);
  });

  it("uploads a drawing as its FeatureCollection", async () => {
    const line = draft({ kind: "line", vertices: [[0, 0], [1, 1]], name: "Drawn line" });
    const file = operationFile(line, 100);
    expect(file.name).toBe("Drawn line.geojson");
    expect(JSON.parse(await file.text())).toEqual(operationCollection(line, 100));
  });
});
