// covers: LLR-WEB-007
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAnalysis, listAnalyses } from "./api";
import { analysisQueryOptions, mergeStatuses, pollActiveAnalyses, queryKeys, refreshAnalysis } from "./queries";
import type { AnalysesPage, AnalysisInfo, AnalysisListItem, AnalysisStatus } from "./types";

vi.mock("./api", async (original) => ({ ...(await original<typeof import("./api")>()), listAnalyses: vi.fn(), getAnalysis: vi.fn() }));
const list = vi.mocked(listAnalyses);
const get = vi.mocked(getAnalysis);

function item(id: string, status: AnalysisStatus, fields: Partial<AnalysisListItem> = {}): AnalysisListItem {
  return {
    id,
    kind: "show",
    status,
    progress: status === "COMPLETED" ? 1 : 0.2,
    stage: null,
    dataset_id: "d1",
    summary: { version: 1 },
    error: null,
    datapack: null,
    datapack_synthetic: false,
    backend: null,
    created_at: "2026-12-01T00:00:00Z",
    started_at: null,
    finished_at: null,
    duration_ms: null,
    ...fields,
  };
}

const info = (id: string, status: AnalysisStatus, fields: Partial<AnalysisInfo> = {}): AnalysisInfo => ({
  ...item(id, status),
  feature_indices: null,
  params: { tracks: [1, 2, 3] },
  result: null,
  ...fields,
});

const page = (...items: AnalysisListItem[]): AnalysesPage => ({ items, total: items.length });

beforeEach(() => {
  list.mockReset();
  get.mockReset();
});

describe("polling a list", () => {
  it("asks for the running analyses only and updates the list on screen", async () => {
    const client = new QueryClient();
    const key = queryKeys.analyses("d1");
    client.setQueryData(key, page(item("a", "RUNNING"), item("b", "COMPLETED"), item("c", "PENDING")));
    const full = vi.fn(async () => page());
    const stop = new QueryObserver(client, { queryKey: key, queryFn: full, staleTime: Infinity }).subscribe(() => undefined);
    list.mockResolvedValue(page(item("a", "RUNNING", { progress: 0.7 }), item("c", "RUNNING")));

    await pollActiveAnalyses(client, ["a", "c"]);

    expect(list.mock.calls[0]?.[0]).toEqual({ ids: ["a", "c"] });
    const shown = client.getQueryData<AnalysesPage>(key)?.items ?? [];
    expect(shown.map((a) => [a.id, a.status, a.progress])).toEqual([["a", "RUNNING", 0.7], ["b", "COMPLETED", 1], ["c", "RUNNING", 0.2]]);
    expect(full).not.toHaveBeenCalled();
    stop();
  });

  it.each([
    ["completed", [item("a", "COMPLETED")]],
    ["failed", [item("a", "FAILED", { error: { code: "job_timeout", message: "Stopped" } })]],
    ["cancelled", [item("a", "CANCELLED")]],
    ["deleted", []],
  ])("fetches the list once more when a job is %s", async (_end, answer) => {
    const client = new QueryClient();
    const key = queryKeys.analyses("d1");
    client.setQueryData(key, page(item("a", "RUNNING")));
    const full = vi.fn(async () => page(...answer));
    const stop = new QueryObserver(client, { queryKey: key, queryFn: full, staleTime: Infinity }).subscribe(() => undefined);
    list.mockResolvedValue(page(...answer));

    await pollActiveAnalyses(client, ["a"]);
    await vi.waitFor(() => expect(client.getQueryData<AnalysesPage>(key)?.items).toEqual(answer));

    expect(full).toHaveBeenCalledTimes(1);
    stop();
  });

  it("never puts a finished analysis back to running when answers arrive out of order", () => {
    const finished = page(item("a", "FAILED"));
    expect(mergeStatuses(finished, [item("a", "RUNNING")])).toEqual(finished);
  });
});

describe("one analysis", () => {
  it("is fetched in full the first time", async () => {
    get.mockResolvedValue(info("a", "RUNNING"));
    await refreshAnalysis("a", undefined);
    expect(get).toHaveBeenCalledTimes(1);
    expect(list).not.toHaveBeenCalled();
  });

  it("only asks for the status while it runs, and keeps its params", async () => {
    list.mockResolvedValue(page(item("a", "RUNNING", { progress: 0.6, stage: "separation" })));
    const now = await refreshAnalysis("a", info("a", "RUNNING"));
    expect(now).toMatchObject({ progress: 0.6, stage: "separation", params: { tracks: [1, 2, 3] } });
    expect(get).not.toHaveBeenCalled();
  });

  it.each(["COMPLETED", "FAILED", "CANCELLED"] as const)("is fetched in full once when it turns out %s, then kept", async (status) => {
    const client = new QueryClient();
    client.setQueryData(queryKeys.analysis("a"), info("a", "RUNNING"));
    list.mockResolvedValue(page(item("a", status)));
    get.mockResolvedValue(info("a", status));

    const options = analysisQueryOptions("a");
    await client.fetchQuery(options);
    await client.fetchQuery(options);

    expect(client.getQueryData<AnalysisInfo>(queryKeys.analysis("a"))?.status).toBe(status);
    expect(get).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("gives the not-found error of a deleted one", async () => {
    list.mockResolvedValue(page());
    get.mockRejectedValue(new Error("not_found"));
    await expect(refreshAnalysis("a", info("a", "RUNNING"))).rejects.toThrow("not_found");
  });
});
