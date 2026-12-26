import { get } from "../../dom.js";
import type { Snapshot } from "../../world.js";
import { CLOUD_BYTES, compressSave, type ToyCloud } from "./cloud.js";

export const isToyPreview = (pathname: string) => /^\/toy\/preview(?:\/|$)/.test(pathname);

const kib = (bytes: number) => (bytes / 1024).toFixed(2);
const date = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

export class SaveManager {
  private dialog = document.createElement("dialog");
  private button = document.createElement("button");
  private cloud?: ToyCloud;
  private current?: () => Snapshot;
  private detail = "";
  private locked = false;
  private measurement = 0;

  constructor(private label: HTMLElement, private preview: boolean) {
    this.button.type = "button";
    this.button.className = "subtle toy-save";
    this.button.textContent = "存档管理";
    this.button.setAttribute("aria-haspopup", "dialog");
    this.button.disabled = true;
    label.after(this.button);
    this.dialog.id = "save-dialog";
    this.dialog.setAttribute("aria-labelledby", "save-title");
    this.dialog.innerHTML = `
      <div class="inspection-heading history-heading">
        <h2 id="save-title">存档管理</h2>
        <button id="save-close" class="subtle" type="button" aria-label="关闭存档管理">×</button>
      </div>
      <div class="save-body">
        <div class="save-row"><span id="save-mode"></span><strong id="save-status" role="status"></strong></div>
        <div class="save-row"><span>上次云同步</span><time id="save-time"></time></div>
        <section class="save-size">
          <div class="save-row"><span id="capacity-label">云存档容量</span><strong id="save-percent"></strong></div>
          <progress id="save-meter" aria-labelledby="capacity-label"></progress>
          <div id="save-usage" class="mono"></div>
          <p id="save-warning" role="status" hidden></p>
        </section>
        <p id="save-detail"></p>
        <div class="save-actions">
          <button id="save-reconnect" type="button" class="subtle">重新连接</button>
          <button id="save-now" type="button" class="subtle">立即同步</button>
        </div>
      </div>`;
    document.body.append(this.dialog);
    get("save-close").onclick = () => this.dialog.close();
    this.dialog.onclick = event => { if (event.target === this.dialog) this.dialog.close(); };
    this.button.onclick = () => {
      this.dialog.showModal();
      this.render();
      void this.measure();
    };
  }

  bind(save: () => void, current: () => Snapshot, cloud?: ToyCloud) {
    this.current = current;
    this.cloud = cloud;
    this.button.disabled = false;
    get("save-now").textContent = cloud ? "立即同步" : "保存到本机";
    get("save-now").onclick = () => {
      save();
      this.render();
      void this.measure();
    };
    get("save-reconnect").hidden = this.preview;
    get("save-reconnect").onclick = () => {
      if (cloud?.syncing || (cloud && !cloud.localAvailable && !this.locked)) return;
      if (!cloud && !this.locked) save();
      if (this.label.textContent !== "无法保存") location.reload();
    };
  }

  status(message: string, detail = "") {
    const changed = this.label.textContent !== message;
    if (changed) this.label.textContent = message;
    this.detail = detail;
    if (!this.dialog.open) return;
    this.render();
    if (changed && this.cloud && !this.cloud.syncing) void this.measure();
  }

  stop(message: string) {
    this.locked = true;
    this.status("同步已暂停", message);
  }

  private render() {
    const cloud = this.cloud;
    const message = this.label.textContent;
    const syncing = message === "云同步中…";
    const failed = message === "无法保存";
    get("save-mode").textContent = this.preview ? "B 站预览" : cloud ? "B 站账号" : "本机访客";
    get("save-status").textContent = message;
    const last = cloud?.lastSync;
    get("save-time").textContent = last && Number.isFinite(new Date(last).getTime()) ? date.format(last)
      : cloud ? "暂无记录" : "未启用";
    get("capacity-label").textContent = cloud ? "当前存档容量" : "预计云存档占用";
    const hint = this.preview ? "预览页不写入云端。进度只保存在本机，与正式版分开。" :
      cloud ? "进度会自动同步。更换设备前，请确认显示「云端已保存」。" : "访客进度只保存在本机，不会并入账号存档。";
    get("save-detail").textContent = failed ? "本机无法保存，请保留当前页面。" :
      (cloud && !cloud.localAvailable ? "本地备份失败，请检查存储空间。" : "") + (this.detail || hint);
    get<HTMLButtonElement>("save-now").disabled = syncing || this.locked || failed;
    get<HTMLButtonElement>("save-reconnect").disabled = syncing || failed || !!cloud && !cloud.localAvailable && !this.locked;
  }

  private async measure() {
    const id = ++this.measurement;
    const meter = get<HTMLProgressElement>("save-meter");
    const warning = get("save-warning");
    const usage = get("save-usage");
    warning.hidden = true;
    get("save-percent").textContent = "";
    meter.max = CLOUD_BYTES;
    meter.removeAttribute("value");
    usage.textContent = "正在计算…";
    try {
      const bytes = (await compressSave(JSON.stringify(this.current!()))).length;
      if (id !== this.measurement) return;
      const ratio = bytes / CLOUD_BYTES;
      meter.value = bytes;
      meter.hidden = false;
      get("save-percent").textContent = (ratio * 100).toFixed(1) + "%";
      usage.textContent = `${kib(bytes)} / ${kib(CLOUD_BYTES)} KiB`;
      warning.hidden = ratio < 0.8;
      meter.classList.toggle("is-full", !warning.hidden);
      warning.textContent = ratio > 1 ? "超过单份存档上限，无法上传。请保留本机数据。"
        : "云存档空间即将用尽，超限后新进度只能保存在本机。";
    } catch {
      if (id !== this.measurement) return;
      meter.hidden = true;
      usage.textContent = "当前环境无法估算容量";
    }
  }
}
