import type { SaveReason } from "../session.js";

export interface ToySDK {
  getCloudStorage(keys?: string[]): Promise<Record<string, string>>;
  setCloudStorage(items: Record<string, string>): Promise<void>;
}

type Head = { owner: string; revision: string; bank: number; count: number; savedAt?: number };
type Cache = { base: string; pending?: string; dirty: boolean; data: string };
const META = "dd_meta";
const PART_SIZE = 1024;
const MAX_PARTS = 63;
export const CLOUD_BYTES = MAX_PARTS * PART_SIZE * 3 / 4;
const TIMEOUT = 8000;

export class InvalidCloud extends Error {}
class TooLarge extends Error {}
class Timeout extends Error {}

export function explainError(error: unknown): string {
  if (error instanceof InvalidCloud) return "云端存档不完整，已停止同步。请重新连接或联系作者。";
  if (error instanceof TooLarge) return "已超出云存档容量，上次云存档保持不变。请保留本机数据。";
  if (error instanceof Timeout) return "云存档请求超时，请检查网络后重试。";
  const issue = error as { type?: string; code?: number } | null;
  if (issue?.type === "not_logged_in" || issue?.code === -101) return "请先登录 B 站账号，再重新连接。";
  if (issue?.code === 307044) return "云存档请求过于频繁，请稍后重试。";
  if (issue?.type === "network_error" || issue?.type === "timeout") return "网络连接异常，请检查网络后重试。";
  if (issue?.type === "unsupported") return "当前环境不支持云存档写入，请使用已发布的 Toy 链接。";
  if (error instanceof DOMException && error.name === "QuotaExceededError") return "本机存储空间不足，请保留旧存档并释放空间。";
  if (error instanceof SyntaxError || error instanceof DOMException && error.name === "SecurityError")
    return "本机存档无法读取，请检查浏览器存储权限。";
  return "存档连接失败，请稍后重试。" + (typeof issue?.code === "number" ? `（错误码 ${issue.code}）` : "");
}

async function timed<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([request, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Timeout()), TIMEOUT);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

function parseHead(value: string): Head {
  let head: Head;
  try { head = JSON.parse(value); } catch { throw new InvalidCloud(); }
  const id = (s: unknown) => typeof s === "string" && /^[a-f0-9-]{36}$/.test(s);
  if (!head || !id(head.owner) || !id(head.revision) || ![0, 1].includes(head.bank)
    || !Number.isInteger(head.count) || head.count < 0 || head.count > MAX_PARTS) throw new InvalidCloud();
  return head;
}

const partKey = (bank: number, i: number) => `dd_${bank}_${i}`;

// Intern complete portraits, including custom names and old frame paths. No catalog
// lookup on read: historical entries survive renames and catalog updates.
function pack(data: string): string {
  if (data.length < 65536) return data;
  const state = JSON.parse(data);
  if (!state?.showcase?.length) return data;
  const portraits: unknown[] = [];
  const ids = new Map<string, number>();
  function intern(portrait: unknown) {
    const key = JSON.stringify(portrait);
    const id = ids.get(key);
    if (id !== undefined) return id;
    ids.set(key, portraits.length);
    return portraits.push(portrait) - 1;
  }
  const body = JSON.stringify(state, (key, value) => {
    if (key === "ancestors") return value.map(intern);
    if (key === "partner") return intern(value);
    return value;
  });
  return "DD2\n" + JSON.stringify(portraits) + "\n" + body;
}

function unpack(text: string): string {
  if (!text.startsWith("DD2\n")) return text;
  const end = text.indexOf("\n", 4);
  const portraits = JSON.parse(text.slice(4, end));
  if (!Array.isArray(portraits)) throw new InvalidCloud();
  const lookup = (id: number) => {
    if (!Number.isInteger(id) || !portraits[id]) throw new InvalidCloud();
    return portraits[id];
  };
  return JSON.stringify(JSON.parse(text.slice(end + 1), (key, value) => {
    if (key === "ancestors") return value.map(lookup);
    if (key === "partner") return lookup(value);
    return value;
  }));
}

export async function compressSave(data: string) {
  const stream = new Blob([pack(data)]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Values contain only base64 ASCII so character count equals byte count.
async function encode(data: string) {
  const bytes = await compressSave(data);
  if (bytes.length > CLOUD_BYTES) throw new TooLarge();
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const encoded = btoa(binary);
  return Array.from({ length: Math.ceil(encoded.length / PART_SIZE) },
    (_, i) => encoded.slice(i * PART_SIZE, (i + 1) * PART_SIZE));
}

async function decode(head: Head, items: Record<string, string>) {
  if (!head.count) return undefined;
  try {
    let encoded = "";
    for (let i = 0; i < head.count; i++) {
      const part = items[partKey(head.bank, i)];
      if (!part || part.length > PART_SIZE) throw new InvalidCloud();
      encoded += part;
    }
    const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return unpack(await new Response(stream).text());
  } catch {
    throw new InvalidCloud();
  }
}

type Hooks = {
  validate: (data: string) => void;
  choose: (local: string, remote: string) => Promise<"local" | "remote">;
  status: (message: string, detail?: string) => void;
  lock: (message: string) => void;
};

export class ToyCloud {
  private cache?: Cache;
  private stopped = false;
  private busy = false;
  private dueAt = Date.now() + 60000;
  private earliest = 0;
  private failures = 0;
  private localOK = true;
  private issue?: string;

  private constructor(private sdk: ToySDK, private storage: Storage, private hooks: Hooks, private head: Head) {}

  get key() { return "digidrop.toy." + this.head.owner; }
  get data() { return this.cache?.data; }
  get lastSync() { return this.head.savedAt; }
  get localAvailable() { return this.localOK; }
  get syncing() { return this.busy; }

  static async open(sdk: ToySDK, storage: Storage, hooks: Hooks) {
    const items = await timed(sdk.getCloudStorage());
    if (!items || typeof items !== "object" || Array.isArray(items)) throw new InvalidCloud();
    let head: Head;
    if (META in items) {
      head = parseHead(items[META]);
    } else {
      if (Object.keys(items).some(k => k.startsWith("dd_"))) throw new InvalidCloud();
      // A random per-save ID isolates accounts without requesting profile access.
      head = { owner: crypto.randomUUID(), revision: crypto.randomUUID(), bank: 0, count: 0 };
      await timed(sdk.setCloudStorage({ [META]: JSON.stringify(head) }));
    }
    const cloud = new ToyCloud(sdk, storage, hooks, head);
    const remote = await decode(head, items);
    if (remote !== undefined) {
      try { hooks.validate(remote); } catch { throw new InvalidCloud(); }
    }
    const raw = storage.getItem(cloud.key);
    const local: Cache | null = raw === null ? null : JSON.parse(raw);
    if (local) {
      if (typeof local.data !== "string" || typeof local.dirty !== "boolean" || typeof local.base !== "string") {
        throw new SyntaxError("本机存档无效");
      }
      try { hooks.validate(local.data); } catch { throw new SyntaxError("本机存档无效"); }
    }
    let resumeLocal = local?.dirty ?? false;
    if (local?.dirty && remote !== undefined && local.base !== head.revision && local.pending !== head.revision) {
      resumeLocal = await hooks.choose(local.data, remote) === "local";
      if (!resumeLocal) storage.setItem(cloud.key + ".backup", raw!);
    }
    const data = resumeLocal ? local!.data : remote;
    if (data !== undefined) {
      cloud.cache = { data, base: head.revision, dirty: resumeLocal };
      if (resumeLocal) cloud.dueAt = 0;
      cloud.persist();
    }
    hooks.status(!cloud.localOK ? "本地保存失败" : resumeLocal ? "本地待同步" : "云存档已连接");
    return cloud;
  }

  private persist() {
    try {
      this.storage.setItem(this.key, JSON.stringify(this.cache));
      this.localOK = true;
    } catch {
      this.localOK = false;
    }
  }

  stop() { this.stopped = true; }

  async checkImport(data: string) {
    if ((await compressSave(data)).length > CLOUD_BYTES) return "文件超出云存档容量，无法导入当前账号。";
  }

  replace(data: string) {
    if (this.stopped) return "同步已暂停，请刷新页面后再导入。";
    if (this.busy) return "云同步中，请稍后重试。";
    // Resume through the usual account and revision checks on the next load.
    const next: Cache = { data, base: this.head.revision, dirty: true, pending: this.cache?.pending };
    this.storage.setItem(this.key, JSON.stringify(next));
    this.cache = next;
    this.stop();
  }

  async save(data: string, reason: SaveReason) {
    if (this.stopped) return;
    const now = Date.now();
    const changed = data !== this.data;
    if (changed) {
      this.cache = { data, base: this.head.revision, dirty: true, pending: this.cache?.pending };
      this.persist();
    }
    if (this.busy) return;
    if (!this.cache?.dirty) {
      if (reason === "manual") this.hooks.status("云端已保存");
      return;
    }
    if (reason === "milestone") this.dueAt = Math.min(this.dueAt, now + 5000);
    if (now < this.earliest || (reason !== "manual" && reason !== "leave" && now < this.dueAt)) {
      if (reason === "manual" && now < this.earliest) {
        this.hooks.status("本地待同步", (this.issue ?? "") + `请在 ${Math.ceil((this.earliest - now) / 1000)} 秒后重试。`);
      } else if (!this.failures) {
        this.hooks.status(this.localOK ? "本地待同步" : "本地保存失败");
      }
      return;
    }
    this.busy = true;
    this.hooks.status("云同步中…");
    try {
      const parts = await encode(data);
      const latest = parseHead((await timed(this.sdk.getCloudStorage([META])))[META]);
      if (this.stopped) return;
      if (latest.owner !== this.head.owner || (latest.revision !== this.head.revision
        && latest.revision !== this.cache.pending)) {
        this.stop();
        this.hooks.lock("账号或云存档已变化，已暂停同步。请刷新页面核对进度。");
        return;
      }
      // Alternate banks so writing a new set never overwrites the previous set of chunks.
      const next = { ...latest, revision: crypto.randomUUID(), bank: 1 - latest.bank, count: parts.length, savedAt: Date.now() };
      const values: Record<string, string> = { [META]: JSON.stringify(next) };
      parts.forEach((part, i) => { values[partKey(next.bank, i)] = part; });
      this.cache.pending = next.revision;
      this.persist();
      await timed(this.sdk.setCloudStorage(values));
      if (this.stopped) return;
      this.head = next;
      this.cache.base = next.revision;
      delete this.cache.pending;
      this.cache.dirty = this.cache.data !== data;
      this.persist();
      this.failures = 0;
      this.issue = undefined;
      this.dueAt = Date.now() + 60000;
      this.earliest = Date.now() + 3000;
      this.hooks.status(this.cache.dirty ? "本地待同步" : "云端已保存");
    } catch (error) {
      if (this.stopped) return;
      if (error instanceof InvalidCloud) {
        this.stop();
        this.hooks.lock("云存档信息异常，已暂停同步。请刷新页面核对进度。");
        return;
      }
      this.earliest = Date.now() + Math.min(300000, 10000 * 2 ** this.failures++);
      this.dueAt = this.earliest;
      this.issue = explainError(error);
      this.hooks.status(!this.localOK ? "保存失败" : error instanceof TooLarge ? "超出云容量，仅本地" : "本地已存，稍后重试", this.issue);
    } finally {
      this.busy = false;
    }
  }
}
