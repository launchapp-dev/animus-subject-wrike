import { describe, expect, it } from "vitest";
import { createParams, listParams, listPath, matchesFilters, nativeImportanceFor, nativeStatusFor, parseTaskId, priorityFromTask, statusFromTask, subjectFromTask, toIso, updateParams } from "./index.js";

const config = {
  baseUrl: "https://www.wrike.com/api/v4",
  token: "token",
  folderId: "IEABCD123I4ABCD2",
  spaceId: undefined,
  query: "launch",
  customStatusMap: {
    ready: undefined,
    "in-progress": "IESTATUSINPROGRESS",
    blocked: "IESTATUSBLOCKED",
    done: undefined,
    cancelled: undefined,
  },
};

const task = {
  id: "IEABCD123K5ABCDE",
  accountId: "IEABCD123",
  title: "Launch plan",
  description: "Prepare launch checklist.",
  status: "Active",
  customStatusId: "IESTATUSINPROGRESS",
  importance: "High",
  createdDate: "2026-01-01T00:00:00Z",
  updatedDate: "2026-01-02T00:00:00Z",
  completedDate: undefined,
  dates: { type: "Planned", start: "2026-01-01", due: "2026-01-10" },
  permalink: "https://www.wrike.com/open.htm?id=123",
  responsibleIds: ["KUAAAA"],
  parentIds: ["IEABCD123I4ABCD2"],
  superParentIds: ["IEABCD123I4ROOT"],
  authorIds: ["KUOWNER"],
  customFields: [{ id: "field", value: "value" }],
};

describe("Wrike task subject mapping", () => {
  it("parses canonical ids and raw ids", () => {
    expect(parseTaskId("wrike.task:IEABCD123K5ABCDE")).toBe("IEABCD123K5ABCDE");
    expect(parseTaskId("IEABCD123K5ABCDE")).toBe("IEABCD123K5ABCDE");
    expect(() => parseTaskId("wrike.task:bad/id")).toThrow(/expected id/);
  });

  it("maps status and priority", () => {
    expect(statusFromTask(config, task)).toBe("in-progress");
    expect(statusFromTask(config, { ...task, customStatusId: "IESTATUSBLOCKED" })).toBe("blocked");
    expect(statusFromTask(config, { ...task, customStatusId: undefined, status: "Completed" })).toBe("done");
    expect(nativeStatusFor(config, "blocked")).toBe("IESTATUSBLOCKED");
    expect(nativeStatusFor(config, "done")).toBe("Completed");
    expect(priorityFromTask(task)).toBe(1);
    expect(nativeImportanceFor(5)).toBe("Low");
  });

  it("builds list, create, and update parameters", () => {
    expect(listPath(config)).toBe("/folders/IEABCD123I4ABCD2/tasks");
    expect(listParams(config, { limit: 2500, cursor: "next", updated_since: "2026-01-01T00:00:00Z", assignee: ["KUAAAA"] })).toEqual({
      title: "launch",
      pageSize: "1000",
      nextPageToken: "next",
      sortField: "UpdatedDate",
      sortOrder: "Desc",
      fields: JSON.stringify(["responsibleIds", "parentIds", "superParentIds", "description", "briefDescription", "customFields", "authorIds"]),
      updatedDate: JSON.stringify({ start: "2026-01-01T00:00:00Z" }),
      responsibles: "KUAAAA",
    });
    expect(createParams(config, { kind: "wrike.task", title: "New task", description: "Details", status: "blocked", assignee: "KUAAAA", priority: 3, custom: { dates: { due: "2026-02-01" } } })).toEqual({
      title: "New task",
      description: "Details",
      status: undefined,
      customStatus: "IESTATUSBLOCKED",
      importance: "Normal",
      responsibles: JSON.stringify(["KUAAAA"]),
      dates: JSON.stringify({ due: "2026-02-01" }),
    });
    expect(updateParams(config, { status: "done", assignee: null, custom: { title: "Closed", priority: 5, current_responsible_ids: ["KUAAAA"] } })).toEqual({
      title: "Closed",
      description: undefined,
      status: "Completed",
      customStatus: undefined,
      importance: "Low",
      addResponsibles: undefined,
      removeResponsibles: JSON.stringify(["KUAAAA"]),
      dates: undefined,
    });
  });

  it("applies filters and date conversion", () => {
    expect(toIso("2026-01-01T00:00:00Z")).toBe("2026-01-01T00:00:00.000Z");
    expect(matchesFilters(config, task, { labels_all: ["IEABCD123I4ABCD2"], assignee: ["KUAAAA"] })).toBe(true);
    expect(matchesFilters(config, task, { labels_all: ["missing"] })).toBe(false);
    expect(matchesFilters(config, task, { status: ["ready"] })).toBe(false);
    expect(matchesFilters(config, task, { updated_since: "2026-02-01T00:00:00.000Z" })).toBe(false);
  });

  it("emits required Animus subject fields", () => {
    expect(subjectFromTask(config, task)).toMatchObject({
      id: "wrike.task:IEABCD123K5ABCDE",
      kind: "wrike.task",
      title: "Launch plan",
      description: "Prepare launch checklist.",
      assignee: "KUAAAA",
      native_status: "IESTATUSINPROGRESS",
      status: "in-progress",
      priority: 1,
      labels: ["IEABCD123I4ABCD2", "IEABCD123I4ROOT"],
      url: "https://www.wrike.com/open.htm?id=123",
    });
  });
});
