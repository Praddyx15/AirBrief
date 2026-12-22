// covers: LLR-WEB-005
import { describe, expect, it } from "vitest";
import { applyWorkspacePatch, parseWorkspaceParams, workspaceHref } from "./url-state";

describe("parseWorkspaceParams", () => {
  it("reads every workspace parameter", () => {
    expect(parseWorkspaceParams(new URLSearchParams("d=abc&f=3,1&m=airspace&a=an1&t=12.34"))).toEqual({
      datasetId: "abc",
      featureIndex: 3,
      featureIndices: [3, 1],
      module: "airspace",
      analysisId: "an1",
      time: 12.34,
    });
  });

  it("is empty for an empty query", () => {
    expect(parseWorkspaceParams(new URLSearchParams())).toEqual({
      datasetId: null,
      featureIndex: null,
      featureIndices: [],
      module: null,
      analysisId: null,
      time: null,
    });
  });

  it("keeps whole, non-negative feature indices once each", () => {
    expect(parseWorkspaceParams(new URLSearchParams("f=3,1,3,x,-2, 4")).featureIndices).toEqual([3, 1, 4]);
  });

  it("drops blank ids, unknown modules and negative or unreadable times", () => {
    const params = parseWorkspaceParams(new URLSearchParams("d=%20%20&a=&m=nope&t=-1"));
    expect(params).toMatchObject({ datasetId: null, analysisId: null, module: null, time: null });
    expect(parseWorkspaceParams(new URLSearchParams("t=abc")).time).toBeNull();
    expect(parseWorkspaceParams(new URLSearchParams("t=0")).time).toBe(0);
  });
});

describe("applyWorkspacePatch", () => {
  const current = () => new URLSearchParams("d=a&f=1&m=measure&x=keep");

  it("sets what the patch gives and keeps the rest, unknown parameters too", () => {
    expect(applyWorkspacePatch(current(), { featureIndices: [2, 5] }).toString()).toBe("d=a&f=2%2C5&m=measure&x=keep");
  });

  it("removes a value patched to null or empty", () => {
    expect(applyWorkspacePatch(current(), { featureIndex: null, module: null }).toString()).toBe("d=a&x=keep");
    expect(applyWorkspacePatch(current(), { featureIndices: [] }).toString()).toBe("d=a&m=measure&x=keep");
    expect(applyWorkspacePatch(new URLSearchParams("d=a&a=an1"), { analysisId: "" }).toString()).toBe("d=a");
  });

  it("prefers featureIndices over featureIndex", () => {
    expect(applyWorkspacePatch(current(), { featureIndices: null, featureIndex: 3 }).get("f")).toBeNull();
    expect(applyWorkspacePatch(current(), { featureIndex: 7 }).get("f")).toBe("7");
  });

  it("rounds the time to 0.1 s", () => {
    expect(applyWorkspacePatch(current(), { time: 12.345 }).get("t")).toBe("12.3");
    expect(applyWorkspacePatch(new URLSearchParams("t=3"), { time: null }).toString()).toBe("");
  });
});

describe("workspaceHref", () => {
  it("builds a workspace link in the parameters' fixed order", () => {
    expect(workspaceHref({ module: "airspace", datasetId: "abc" })).toBe("/w/view?d=abc&m=airspace");
    expect(workspaceHref({ datasetId: "x", featureIndices: [1, 2] }, "/report")).toBe("/report?d=x&f=1%2C2");
  });

  it("is the bare path without parameters", () => {
    expect(workspaceHref({})).toBe("/w/view");
    expect(workspaceHref({ datasetId: null })).toBe("/w/view");
  });
});
