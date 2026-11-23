"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { BrowserWindow, WebContentsView, session, ipcMain, clipboard } = require("electron");
const { id } = require("./domain.cjs");

const start = "https://web.whatsapp.com/";
const toolbarHeight = 72;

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
    this.activeBridgeRequests = 0;
    this.dialogOpen = false;
    this.translation = "";
    this.testOrigin = "";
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
      if (!this.isSource(event) || !text) return { ok: false };
      clipboard.writeText(String(text).slice(0, 12000));
      return { ok: true };
    });

    ipcMain.handle("wtx:bridge", async (event, body = {}) => {
      if (!this.isSource(event)) return { ok: false, error: "页面来源无效。" };
      const type = String(body.type || "");
      const status = this.model.status();
      if (type === "settings") {
        return {
          enabled: Boolean(status.translationEnabled),
          autoIncoming: Boolean(status.autoIncoming),
          autoOutgoing: Boolean(status.autoOutgoing),
          outgoingTarget: status.target || "auto",
        };
      }
      if (type === "copy") {
        const text = typeof body.text === "string" ? body.text : "";
        if (!text || text.length > 12_000) return { ok: false, error: "没有可复制的译文。" };
        clipboard.writeText(text);
        return { ok: true };
      }
      if (type === "compactNavigation") {
        return { ok: true };
      }
      if (type === "translate" || type === "detectLanguage") {
        if (!status.translationEnabled) {
          return { ok: false, error: "请先在 WTransor 工具栏或设置中开启 AI 翻译。" };
        }
        if (this.activeBridgeRequests >= 3) {
          return { ok: false, error: "正在翻译，请稍候再试。" };
        }
        this.activeBridgeRequests += 1;
        try {
          if (type === "detectLanguage") {
            const sourceLanguage = await this.model.detectLanguage({
              text: body.text,
              context: body.context,
              confirmed: true,
            });
            return { ok: true, sourceLanguage };
          }
          const out = await this.model.translateRich({
            text: body.text,
            target: body.targetLanguage || "ZH",
            source: body.sourceLanguage || "auto",
            context: body.context || "",
            confirmed: true,
          });
          this.translation = out.text;
          return { ok: true, text: out.text, sourceLanguage: out.sourceLanguage };
        } catch (error) {
          return { ok: false, error: error?.message || "翻译失败，请稍后重试。" };
        } finally {
          this.activeBridgeRequests -= 1;
        }
      }
      return { ok: false, error: "未知的翻译桥接请求。" };
    });
  }

  allowedFrame(url) {
    try {
      const origin = new URL(url).origin;
      if (origin === "https://web.whatsapp.com") return true;
      if (this.testOrigin && origin === this.testOrigin) return true;
      return false;
    } catch {
      return false;
    }
  }

  isSource(event) {
    return mainFrame(event, this.view?.webContents) && this.allowedFrame(event.senderFrame.url);
  }

  configuration() {
    return { ...this.state, ...this.model.status() };
  }

  publish(phase, error = "") {
    this.state = { phase, error };
    this.layout();
    this.window?.webContents.send("wtx:state", this.configuration());
  }

  notifyViewSettings() {
    if (this.view && !this.view.webContents.isDestroyed()) {
      this.view.webContents.send("wtx:settings-changed", this.configuration());
    }
    this.window?.webContents.send("wtx:state", this.configuration());
  }

  layout() {
    if (!this.window || !this.view) return;
    const [width, height] = this.window.getContentSize();
    const visible = this.state.phase === "ready" && !this.dialogOpen;
    this.view.setBounds({
      x: 0,
      y: toolbarHeight,
      width: visible ? width : 0,
      height: visible ? Math.max(0, height - toolbarHeight) : 0,
    });
  }

  async open(parent, customUrl = "") {
    if (this.window && !this.window.isDestroyed()) {
      this.window.focus();
      if (customUrl) await this.load(customUrl);
      return;
    }
    const waSession = session.fromPartition("persist:etrady-public-whatsapp");
    if (!this.configuredSession) {
      const permissions = new Set(["clipboard-sanitized-write", "notifications"]);
      waSession.setPermissionRequestHandler((_wc, name, callback, details) => callback(permissions.has(name) && this.allowedFrame(details.requestingUrl || "")));
      waSession.setPermissionCheckHandler((_wc, name, origin) => permissions.has(name) && this.allowedFrame(origin));
      waSession.on("will-download", event => event.preventDefault());
      this.configuredSession = true;
    }
    const win = new BrowserWindow({
      parent,
      width: 1240,
      height: 840,
      minWidth: 910,
      minHeight: 600,
      show: false,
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
    const restrict = (event, url) => { if (!this.allowedFrame(typeof url === "string" ? url : event.url)) event.preventDefault(); };
    wc.on("will-navigate", restrict);
    wc.on("will-redirect", restrict);
    wc.on("will-attach-webview", event => event.preventDefault());
    wc.on("did-fail-load", (_event, code, reason, _url, main) => {
      if (this.view === view && main && code !== -3) {
        this.publish("error", "无法连接 WhatsApp Web（" + reason + "）。请开启系统代理/VPN，或点击「代理 / 翻译设置」配置本机代理（如 http://127.0.0.1:7890）后重试。");
      }
    });
    wc.on("render-process-gone", () => { if (this.view === view) this.publish("error", "WhatsApp 页面已中断，请重新加载。"); });
    await win.loadFile(path.join(__dirname, "../ui/whatsapp.html"));
    if (!win.isDestroyed()) win.show();
    void this.load(customUrl);
  }

  async load(targetUrl = "") {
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
      await wc.loadURL(targetUrl || start);
      if (this.attempt !== attempt || this.view !== view || this.state.phase === "error" || !this.allowedFrame(wc.getURL())) return;
      await wc.insertCSS(this.style);
      if (this.view === view && this.attempt === attempt) {
        this.publish("ready");
        this.notifyViewSettings();
      }
    } catch {
      if (this.view === view && this.attempt === attempt && this.state.phase !== "error") {
        this.publish("error", "无法加载 WhatsApp Web，请检查网络或本机代理后重试。");
      }
    }
  }

  async capture(kind, captureId, fallbackToConversation = false) {
    if (this.state.phase !== "ready" || !this.view) throw new Error("请先打开 WhatsApp 对话。");
    const wc = this.view.webContents;
    const text = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.captureJob = null;
        reject(new Error("读取 WhatsApp 内容超时，请重新加载。"));
      }, 3500);
      this.captureJob = {
        id: captureId,
        resolve: value => {
          clearTimeout(timeout);
          this.captureJob = null;
          resolve(value);
        },
      };
      wc.send("wtx:capture", { id: captureId, kind, fallbackToConversation });
    });
    if (!text) {
      throw new Error(kind === "draft" ? "请先在 WhatsApp 输入框写草稿。" : "请用鼠标划选一段聊天消息，再点此按钮。");
    }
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
      const patch = {};
      if (input.proxy !== undefined) patch.proxy = input.proxy;
      if (input.target !== undefined) patch.target = input.target;
      if (input.translationEnabled !== undefined) patch.translationEnabled = input.translationEnabled;
      if (input.autoIncoming !== undefined) patch.autoIncoming = input.autoIncoming;
      if (input.autoOutgoing !== undefined) patch.autoOutgoing = input.autoOutgoing;
      this.model.update(patch);
      this.dialogOpen = false;
      this.layout();
      if (before.proxy !== this.model.status().proxy) void this.load();
      else this.notifyViewSettings();
      return this.configuration();
    }
    if (!["selected", "draft", "inquiry", "customer"].includes(op)) throw new Error("未知的 WhatsApp 操作。");
    if (this.active) throw new Error("正在处理上一条请求。");
    this.active = true;
    const view = this.view;
    try {
      const status = this.model.status();
      if (op === "draft" && status.translationEnabled && this.state.phase === "ready" && view) {
        view.webContents.send("wtx:translate-draft");
        view.webContents.focus();
        return { translated: true, mode: "composer-preview" };
      }
      const captureId = id();
      const transfer = op === "inquiry" || op === "customer";
      if (transfer && input.confirmed !== true) throw new Error("请先确认将所选消息转入 Etrady。");
      const mode = status.mode;
      if (!transfer && mode === "online" && input.confirmed !== true && !status.translationEnabled) {
        throw new Error("请先确认此次在线翻译。");
      }
      if (!transfer && mode === "rules") throw new Error("请先在 Etrady「AI 设置」中配置本地或在线模型。");
      const text = await this.capture(transfer ? "collect" : op, captureId, Boolean(input.fallbackToConversation));
      if (transfer) {
        await this.transfer({ kind: "whatsapp", label: "WhatsApp · 用户选中消息", text }, op);
        return { transferred: true, op, length: text.length };
      }
      const target = op === "selected" ? "zh" : (status.target === "auto" ? "en" : status.target);
      const translation = await this.model.translate(text, target, input.confirmed === true || Boolean(status.translationEnabled));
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
