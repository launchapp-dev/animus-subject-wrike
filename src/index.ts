import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectCreateRequest, type SubjectListParams, type SubjectPatch, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-wrike";
const VERSION = "0.1.0";
const SUBJECT_KIND = "wrike.task";

interface Config {
  baseUrl: string;
  token: string;
  folderId?: string;
  spaceId?: string;
  query?: string;
  customStatusMap: Record<SubjectStatus, string | undefined>;
}

interface WrikeTask {
  id: string;
  accountId?: string;
  title?: string;
  description?: string;
  briefDescription?: string;
  status?: "Active" | "Deferred" | "Completed" | "Cancelled" | string;
  customStatusId?: string;
  importance?: "High" | "Normal" | "Low" | string;
  createdDate?: string;
  updatedDate?: string;
  completedDate?: string;
  dates?: { type?: string; start?: string; due?: string; duration?: number };
  permalink?: string;
  responsibleIds?: string[];
  parentIds?: string[];
  superParentIds?: string[];
  authorIds?: string[];
  customFields?: Array<{ id?: string; value?: string }>;
}

interface WrikeResponse<T> {
  kind?: string;
  data?: T[];
  nextPageToken?: string;
}

const TASK_FIELDS = ["responsibleIds", "parentIds", "superParentIds", "description", "briefDescription", "customFields", "authorIds"];

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function readConfig(): Config {
  const token = optionalEnv("WRIKE_ACCESS_TOKEN") ?? optionalEnv("WRIKE_TOKEN");
  if (!token) throw new Error("WRIKE_ACCESS_TOKEN or WRIKE_TOKEN is required");
  return {
    baseUrl: (optionalEnv("WRIKE_BASE_URL") ?? "https://www.wrike.com/api/v4").replace(/\/+$/, ""),
    token,
    folderId: optionalEnv("WRIKE_FOLDER_ID"),
    spaceId: optionalEnv("WRIKE_SPACE_ID"),
    query: optionalEnv("WRIKE_QUERY"),
    customStatusMap: {
      ready: optionalEnv("WRIKE_READY_CUSTOM_STATUS_ID"),
      "in-progress": optionalEnv("WRIKE_IN_PROGRESS_CUSTOM_STATUS_ID"),
      blocked: optionalEnv("WRIKE_BLOCKED_CUSTOM_STATUS_ID"),
      done: optionalEnv("WRIKE_DONE_CUSTOM_STATUS_ID"),
      cancelled: optionalEnv("WRIKE_CANCELLED_CUSTOM_STATUS_ID"),
    },
  };
}

function taskId(id: string): string {
  return `${SUBJECT_KIND}:${id}`;
}

function parseTaskId(id: string): string {
  const raw = id.startsWith(`${SUBJECT_KIND}:`) ? id.slice(`${SUBJECT_KIND}:`.length) : id;
  if (/^[A-Za-z0-9_-]+$/.test(raw)) return raw;
  throw new Error(`expected id '${SUBJECT_KIND}:<task-id>', got '${id}'`);
}

function toIso(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : undefined;
}

function nativeStatusFor(config: Config, status: SubjectStatus | undefined): string | undefined {
  if (!status) return undefined;
  const custom = config.customStatusMap[status];
  if (custom) return custom;
  if (status === "done") return "Completed";
  if (status === "cancelled") return "Cancelled";
  if (status === "blocked") return "Deferred";
  return "Active";
}

function statusFromTask(config: Config, task: WrikeTask): SubjectStatus {
  for (const [status, customStatusId] of Object.entries(config.customStatusMap) as Array<[SubjectStatus, string | undefined]>) {
    if (customStatusId && task.customStatusId === customStatusId) return status;
  }
  if (task.status === "Completed") return "done";
  if (task.status === "Cancelled") return "cancelled";
  if (task.status === "Deferred") return "blocked";
  return task.responsibleIds && task.responsibleIds.length > 0 ? "in-progress" : "ready";
}

function priorityFromTask(task: WrikeTask): number | undefined {
  if (task.importance === "High") return 1;
  if (task.importance === "Normal") return 3;
  if (task.importance === "Low") return 5;
  return undefined;
}

function nativeImportanceFor(priority: number | undefined): string | undefined {
  if (priority === undefined) return undefined;
  if (priority <= 2) return "High";
  if (priority >= 5) return "Low";
  return "Normal";
}

function labelsFromTask(task: WrikeTask): string[] {
  return [...new Set([...(task.parentIds ?? []), ...(task.superParentIds ?? [])])];
}

function subjectFromTask(config: Config, task: WrikeTask): Subject {
  const created = toIso(task.createdDate) ?? toIso(task.updatedDate) ?? new Date().toISOString();
  const updated = toIso(task.updatedDate) ?? created;
  return {
    id: taskId(task.id),
    kind: SUBJECT_KIND,
    title: task.title ?? task.id,
    description: task.description ?? task.briefDescription,
    status: statusFromTask(config, task),
    created_at: created,
    updated_at: updated,
    labels: labelsFromTask(task),
    assignee: task.responsibleIds?.[0],
    url: task.permalink,
    native_status: task.customStatusId ?? task.status,
    priority: priorityFromTask(task),
    custom: {
      wrike_id: task.id,
      account_id: task.accountId,
      status: task.status,
      custom_status_id: task.customStatusId,
      importance: task.importance,
      responsible_ids: task.responsibleIds,
      parent_ids: task.parentIds,
      super_parent_ids: task.superParentIds,
      author_ids: task.authorIds,
      dates: task.dates,
      completed_at: toIso(task.completedDate),
      custom_fields: task.customFields,
    },
  };
}

function matchesFilters(config: Config, task: WrikeTask, params: SubjectListParams): boolean {
  const subject = subjectFromTask(config, task);
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

function dateRange(value: string): string {
  return JSON.stringify({ start: value });
}

function listParams(config: Config, params: SubjectListParams): Record<string, string | undefined> {
  return {
    title: config.query,
    pageSize: String(Math.max(1, Math.min(params.limit ?? 100, 1000))),
    nextPageToken: params.cursor ?? undefined,
    sortField: "UpdatedDate",
    sortOrder: "Desc",
    fields: JSON.stringify(TASK_FIELDS),
    updatedDate: params.updated_since ? dateRange(params.updated_since) : undefined,
    responsibles: params.assignee?.length === 1 ? params.assignee[0] : undefined,
  };
}

function listPath(config: Config): string {
  if (config.folderId) return `/folders/${encodeURIComponent(config.folderId)}/tasks`;
  if (config.spaceId) return `/spaces/${encodeURIComponent(config.spaceId)}/tasks`;
  return "/tasks";
}

function createPath(config: Config, custom: Record<string, unknown>): string {
  const folderId = typeof custom.folder_id === "string" ? custom.folder_id : config.folderId;
  if (!folderId) throw new Error("WRIKE_FOLDER_ID or custom.folder_id is required to create a Wrike task");
  return `/folders/${encodeURIComponent(folderId)}/tasks`;
}

function createParams(config: Config, params: SubjectCreateRequest): Record<string, string | undefined> {
  const custom = params.custom ?? {};
  const assignees = params.assignee ? [params.assignee] : undefined;
  return {
    title: params.title,
    description: params.description,
    status: nativeStatusFor(config, params.status) && !nativeStatusFor(config, params.status)?.startsWith("IE") ? nativeStatusFor(config, params.status) : undefined,
    customStatus: nativeStatusFor(config, params.status)?.startsWith("IE") ? nativeStatusFor(config, params.status) : undefined,
    importance: typeof custom.importance === "string" ? custom.importance : nativeImportanceFor(params.priority),
    responsibles: assignees ? JSON.stringify(assignees) : undefined,
    dates: typeof custom.dates === "object" && custom.dates ? JSON.stringify(custom.dates) : undefined,
  };
}

function updateParams(config: Config, patch: SubjectPatch): Record<string, string | undefined> {
  const custom = patch.custom ?? {};
  const native = nativeStatusFor(config, patch.status);
  return {
    title: typeof custom.title === "string" ? custom.title : undefined,
    description: typeof custom.description === "string" ? custom.description : undefined,
    status: native && !native.startsWith("IE") ? native : undefined,
    customStatus: native?.startsWith("IE") ? native : undefined,
    importance: typeof custom.importance === "string" ? custom.importance : typeof custom.priority === "number" ? nativeImportanceFor(custom.priority) : undefined,
    addResponsibles: patch.assignee ? JSON.stringify([patch.assignee]) : undefined,
    removeResponsibles: patch.assignee === null ? JSON.stringify((custom.current_responsible_ids as string[] | undefined) ?? []) : undefined,
    dates: typeof custom.dates === "object" && custom.dates ? JSON.stringify(custom.dates) : undefined,
  };
}

class WrikeClient {
  constructor(private readonly config: Config) {}

  async request<T>(path: string, init: RequestInit = {}, params: Record<string, string | undefined> = {}): Promise<T> {
    const url = new URL(`${this.config.baseUrl}${path}`);
    for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, value);
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.config.token}`);
    headers.set("Accept", "application/json");
    const response = await fetch(url, { ...init, headers });
    const text = await response.text();
    if (!response.ok) throw new Error(`Wrike API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    if (!text) return undefined as T;
    return JSON.parse(text) as T;
  }

  async list(params: SubjectListParams): Promise<WrikeResponse<WrikeTask>> {
    return this.request<WrikeResponse<WrikeTask>>(listPath(this.config), {}, listParams(this.config, params));
  }

  async get(id: string): Promise<WrikeTask> {
    const result = await this.request<WrikeResponse<WrikeTask>>(`/tasks/${encodeURIComponent(id)}`, {}, { fields: JSON.stringify(TASK_FIELDS) });
    const task = result.data?.[0];
    if (!task) throw new Error(`Wrike task not found: ${id}`);
    return task;
  }

  async create(params: SubjectCreateRequest): Promise<WrikeTask> {
    const result = await this.request<WrikeResponse<WrikeTask>>(createPath(this.config, params.custom ?? {}), { method: "POST" }, createParams(this.config, params));
    const task = result.data?.[0];
    if (!task) throw new Error("Wrike create response did not include a task");
    return task;
  }

  async update(id: string, patch: SubjectPatch): Promise<WrikeTask> {
    const params = updateParams(this.config, patch);
    if (Object.values(params).some((value) => value !== undefined)) await this.request<WrikeResponse<WrikeTask>>(`/tasks/${encodeURIComponent(id)}`, { method: "PUT" }, params);
    if (patch.comment) await this.comment(id, patch.comment);
    return this.get(id);
  }

  async comment(id: string, text: string): Promise<void> {
    await this.request(`/tasks/${encodeURIComponent(id)}/comments`, { method: "POST" }, { text });
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: WrikeClient; config: Config } | null = null;
  const runtime = (): { client: WrikeClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new WrikeClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const result = await client.list(params);
      const tasks = (result.data ?? []).filter((task) => matchesFilters(config, task, params));
      return {
        subjects: tasks.map((task) => subjectFromTask(config, task)),
        next_cursor: result.nextPageToken ?? null,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      return subjectFromTask(config, await client.get(parseTaskId(params.id)));
    },
    async create(params) {
      const { client, config } = runtime();
      return subjectFromTask(config, await client.create(params));
    },
    async update(params) {
      const { client, config } = runtime();
      return subjectFromTask(config, await client.update(parseTaskId(params.id), params.patch));
    },
    async status(params) {
      const { client, config } = runtime();
      return subjectFromTask(config, await client.update(parseTaskId(params.id), { status: params.status }));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: true,
        supports_pagination: true,
        native_status_values: ["Active", "Deferred", "Completed", "Cancelled"],
        status_dispatch_hints: [
          { native_status: "Active", status: "ready" },
          { native_status: "Deferred", status: "blocked" },
          { native_status: "Completed", status: "done" },
          { native_status: "Cancelled", status: "cancelled" },
        ],
        custom_fields: ["wrike_id", "account_id", "status", "custom_status_id", "importance", "responsible_ids", "parent_ids", "super_parent_ids", "author_ids", "dates", "completed_at", "custom_fields"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.request("/version");
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export { WrikeClient, createParams, listParams, listPath, matchesFilters, nativeImportanceFor, nativeStatusFor, parseTaskId, priorityFromTask, statusFromTask, subjectFromTask, toIso, updateParams };

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "Wrike tasks subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "WRIKE_ACCESS_TOKEN", description: "Wrike OAuth access token or personal access token. WRIKE_TOKEN is accepted as an alias.", required: true, sensitive: true },
    { name: "WRIKE_BASE_URL", description: "Wrike API base URL. Defaults to https://www.wrike.com/api/v4.", required: false },
    { name: "WRIKE_FOLDER_ID", description: "Folder/project id used for scoped list calls and required for create calls unless custom.folder_id is provided.", required: false },
    { name: "WRIKE_SPACE_ID", description: "Optional space id used for scoped list calls when WRIKE_FOLDER_ID is not set.", required: false },
    { name: "WRIKE_QUERY", description: "Optional title contains filter applied to list calls.", required: false },
    { name: "WRIKE_READY_CUSTOM_STATUS_ID", description: "Optional custom status id mapped to Animus ready.", required: false },
    { name: "WRIKE_IN_PROGRESS_CUSTOM_STATUS_ID", description: "Optional custom status id mapped to Animus in-progress.", required: false },
    { name: "WRIKE_BLOCKED_CUSTOM_STATUS_ID", description: "Optional custom status id mapped to Animus blocked.", required: false },
    { name: "WRIKE_DONE_CUSTOM_STATUS_ID", description: "Optional custom status id mapped to Animus done.", required: false },
    { name: "WRIKE_CANCELLED_CUSTOM_STATUS_ID", description: "Optional custom status id mapped to Animus cancelled.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
