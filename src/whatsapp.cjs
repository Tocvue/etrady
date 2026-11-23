"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { BrowserWindow, WebContentsView, session, ipcMain, clipboard } = require("electron");
const { id } = require("./domain.cjs");

const start = "https://web.whatsapp.com/";
const toolbarHeight = 72;
const allowedFrame = url => {
  try { return new URL(url).origin === "https://web.whatsapp.com"; } catch { return false; }
};

function lockLocal(webContents) {
  webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  webContents.on("will-navigate", event => event.preventDefault());
  webContents.on("will-attach-webview", event => event.preventDefault());
}
const mainFrame = (event, wc) => Boolean(wc && !wc.isDestroyed() && event.sender === wc && event.senderFrame && event.senderFrame === wc.mainFrame);

class WhatsApp {
  constructor(model, transfer) {
    this.model = model;
    this.transfer = transfer;
    this.window = null;
    this.view = null;
    this.captureJob = null;
    this.active = false;
    this.dialogOpen = false;
    this.translation = "";
    this.state = { phase: "idle", error: "" };
    this.style = fs.readFileSync(path.join(__dirname, "whatsapp/styles.css"), "utf8");
    ipcMain.handle("wtx:ui", async (event, op, input) => {
      if (!mainFrame(event, this.window?.webContents)) return { ok: false, error: "工作区来源无效。" };
      try { return { ok: true, value: await this.action(op, input) }; } catch (error) { return { ok: false, error: error.message }; }
    });
    ipcMain.on("wtx:captured", (event, input) => {
      if (!this.isSource(event) || !this.captureJob || input?.id !== this.captureJob.id) return;
      this.captureJob.resolve(typeof input.text === "string" ? input.text.slice(0, 24000) : "");
    });
    ipcMain.handle("wtx:copy", (event, text) => {
      if (!this.isSource(event) || !text || text !== this.translation) return { ok: false };
      clipboard.writeText(text);
      return { ok: true };
    });
  }

  isSource(event) {
    return mainFrame(event, this.view?.webContents) && allowedFrame(event.senderFrame.url);
  }

  configuration() {
    return { ...this.state, ...this.model.status() };
  }

  publish(phase, error = "") {
    this.state = { phase, error };
    this.layout();
    this.window?.webContents.send("wtx:state", this.configuration());
  }

  layout() {
    if (!this.window || !this.view) return;
    const [width, height] = this.window.getContentSize();
    const visible = this.state.phase === "ready" && !this.dialogOpen;
    this.view.setBounds({ x: 0, y: toolbarHeight, width: visible ? width : 0,
      height: visible ? Math.max(0, height - toolbarHeight) : 0 });
  }

  async open(parent) {
    if (this.window && !this.window.isDestroyed()) { this.window.focus(); return; }
    const waSession = session.fromPartition("persist:etrady-public-whatsapp");
    if (!this.configuredSession) {
      const permissions = new Set(["clipboard-sanitized-write"]);
      waSession.setPermissionRequestHandler((_wc, name, callback, details) => callback(permissions.has(name) && allowedFrame(details.requestingUrl || "")));
      waSession.setPermissionCheckHandler((_wc, name, origin) => permissions.has(name) && allowedFrame(origin));
      waSession.on("will-download", event => event.preventDefault());
      this.configuredSession = true;
    }
    const win = new BrowserWindow({
      parent, width: 1210, height: 820, minWidth: 910, minHeight: 600, show: false,
      title: "WTransor · Etrady Public",
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, "wtx-ui-preload.cjs") },
    });
    this.window = win;
    lockLocal(win.webContents);
    const view = new WebContentsView({
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, session: waSession, preload: path.join(__dirname, "whatsapp/preload.cjs") },
    });
    this.view = view;
    const wc = view.webContents;
    const platform = process.platform === "darwin" ? "Macintosh; Intel Mac OS X 10_15_7" : "Windows NT 10.0; Win64; x64";
    wc.setUserAgent("Mozilla/5.0 (" + platform + ") AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" + process.versions.chrome + " Safari/537.36");
    win.contentView.addChildView(view);
    win.on("resize", () => this.layout());
    win.on("closed", () => {
      if (!wc.isDestroyed()) wc.close({ waitForBeforeUnload: false });
      this.captureJob?.resolve("");
      this.window = null;
      this.view = null;
      this.dialogOpen = false;
      this.translation = "";
      this.state = { phase: "idle", error: "" };
    });
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    const restrict = (event, url) => { if (!allowedFrame(typeof url === "string" ? url : event.url)) event.preventDefault(); };
    wc.on("will-navigate", restrict);
    wc.on("will-redirect", restrict);
    wc.on("will-attach-webview", event => event.preventDefault());
    wc.on("did-fail-load", (_event, code, reason, _url, main) => {
      if (this.view === view && main && code !== -3) this.publish("error", "无法连接 WhatsApp Web（" + reason + "）。检查网络或本机代理后重试。");
    });
    wc.on("render-process-gone", () => { if (this.view === view) this.publish("error", "WhatsApp 页面已中断，请重新加载。"); });
    await win.loadFile(path.join(__dirname, "../ui/whatsapp.html"));
    if (!win.isDestroyed()) win.show();
    void this.load();
  }

  async load() {
    const view = this.view;
    if (!view || view.webContents.isDestroyed()) return;
    const attempt = Symbol();
    this.attempt = attempt;
    const wc = view.webContents;
    this.translation = "";
    this.publish("loading");
    try {
      const { proxy } = this.model.status();
      if (proxy) await wc.session.setProxy({ proxyRules: proxy, proxyBypassRules: "localhost,127.0.0.1" });
      else await wc.session.setProxy({ mode: "system" });
      await wc.session.closeAllConnections();
      await wc.loadURL(start);
      if (this.attempt !== attempt || this.view !== view || this.state.phase === "error" || !allowedFrame(wc.getURL())) return;
      await wc.insertCSS(this.style);
      if (this.view === view && this.attempt === attempt) this.publish("ready");
    } catch {
      if (this.view === view && this.attempt === attempt && this.state.phase !== "error") this.publish("error", "无法加载 WhatsApp Web，请检查代理后重试。");
    }
  }

  async capture(kind, captureId) {
    if (this.state.phase !== "ready" || !this.view) throw new Error("先打开 WhatsApp 对话。");
    const wc = this.view.webContents;
    const text = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.captureJob = null;
        reject(new Error("读取 WhatsApp 内容超时，请重新加载。"));
      }, 3500);
      this.captureJob = { id: captureId, resolve: value => {
        clearTimeout(timeout);
        this.captureJob = null;
        resolve(value);
      } };
      wc.send("wtx:capture", { id: captureId, kind });
    });
    if (!text) throw new Error(kind === "draft" ? "请先在 WhatsApp 输入框写草稿。" : "请用鼠标划选一段聊天消息，再点此按钮。");
    return text;
  }

  async action(op, input = {}) {
    if (op === "state") return this.configuration();
    if (op === "reload") { void this.load(); return this.configuration(); }
    if (op === "dialog") {
      this.dialogOpen = Boolean(input.open);
      this.layout();
      return this.configuration();
    }
    if (op === "preferences") {
      const before = this.model.status();
      this.model.update({ proxy: input.proxy, target: input.target });
      this.dialogOpen = false;
      this.layout();
      if (before.proxy !== this.model.status().proxy) void this.load();
      return this.configuration();
    }
    if (!["selected", "draft", "inquiry", "customer"].includes(op)) throw new Error("未知的 WhatsApp 操作。");
    if (this.active) throw new Error("正在处理上一条请求。");
    this.active = true;
    const view = this.view;
    try {
      const captureId = id();
      const transfer = op === "inquiry" || op === "customer";
      if (transfer && input.confirmed !== true) throw new Error("请先确认将所选消息转入 Etrady。");
      const mode = this.model.status().mode;
      if (!transfer && mode === "online" && input.confirmed !== true) throw new Error("请先确认此次在线翻译。");
      if (!transfer && mode === "rules") throw new Error("请在 Etrady 设置里配置本地或在线模型。");
      const text = await this.capture(transfer ? "collect" : op, captureId);
      if (transfer) {
        await this.transfer({ kind: "whatsapp", label: "WhatsApp · 用户选中消息", text }, op);
        return { transferred: true, op, length: text.length };
      }
      const target = op === "selected" ? "zh" : this.model.status().target;
      const translation = await this.model.translate(text, target, input.confirmed === true);
      if (this.view !== view || this.state.phase !== "ready") return { translated: false };
      this.translation = translation;
      view.webContents.send("wtx:result", { id: captureId, target, translation });
      view.webContents.focus();
      return { translated: true, target };
    } finally {
      this.active = false;
    }
  }
}

module.exports = { WhatsApp, lockLocal, mainFrame };

