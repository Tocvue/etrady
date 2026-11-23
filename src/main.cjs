"use strict";

const path = require("node:path");
const fsp = require("node:fs/promises");
const { Worker } = require("node:worker_threads");
const { app, BrowserWindow, Menu, ipcMain, dialog, safeStorage, shell } = require("electron");
const { Store, atomicWrite } = require("./store.cjs");
const { ModelConfig } = require("./model.cjs");
const domain = require("./domain.cjs");
const { renderDocument } = require("./document.cjs");
const { perFileLimit, htmlContent } = require("./import.cjs");
const { validateURL, request } = require("./network.cjs");
const { WhatsApp, lockLocal, mainFrame } = require("./whatsapp.cjs");

const testMode = !app.isPackaged && process.argv.includes("--desktop-smoke");
const openNetwork = new Set();
let workspaceWindow, store, model, wa;
app.setName("Etrady Public");
if (testMode) app.setPath("userData", require("node:fs").mkdtempSync(path.join(app.getPath("temp"), "etrady-smoke-")));
if (process.platform === "win32") app.setAppUserModelId("app.etrady.public");

function windowOptions(file, more = {}) {
  return { sandbox: true, contextIsolation: true, nodeIntegration: false, ...(file ? { preload: path.join(__dirname, file) } : {}), ...more };
}

async function renderPdf(order, type) {
  const win = new BrowserWindow({ show: false, webPreferences: windowOptions(null, { partition: "etrady-print" }) });
  lockLocal(win.webContents);
  try {
    const data = "data:text/html;charset=utf-8;base64," + Buffer.from(renderDocument(order, type)).toString("base64");
    await win.loadURL(data);
    return await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

function runFileParser(files) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "parse-worker.cjs"), {
      workerData: files, resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 48, stackSizeMb: 4 },
    });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error("附件解析超时，请缩小文件后再试。"));
    }, 30_000);
    worker.once("message", result => {
      clearTimeout(timer);
      if (result.error) reject(new Error(result.error));
      else resolve(result);
      void worker.terminate();
    });
    worker.once("error", error => { clearTimeout(timer); reject(new Error("无法读取附件：" + error.message)); });
    worker.once("exit", code => { clearTimeout(timer); if (code) reject(new Error("附件解析中断。")); });
  });
}

async function importFiles() {
  const result = await dialog.showOpenDialog(workspaceWindow, {
    title: "导入邮件或询盘附件", properties: ["openFile", "multiSelections"],
    filters: [{ name: "询盘资料", extensions: ["eml", "txt", "csv", "tsv", "pdf", "docx", "xlsx", "html", "htm"] }],
  });
  if (result.canceled) return { sources: [], warnings: [] };
  if (result.filePaths.length > 5) throw new Error("每次最多导入 5 个文件。");
  const files = [];
  let total = 0;
  for (const file of result.filePaths) {
    const stat = await fsp.stat(file);
    total += stat.size;
    if (!stat.isFile() || stat.size > perFileLimit || total > 35 * 1024 * 1024) throw new Error("单个文件上限 15 MB，每次合计上限 35 MB。");
    const content = await fsp.readFile(file);
    if (content.byteLength > perFileLimit) throw new Error("文件大于 15 MB。");
    files.push({ name: path.basename(file), content });
  }
  return runFileParser(files);
}

async function enrich(raw) {
  let url = validateURL(domain.trim(raw, 1600));
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await request(url.toString(), {
      timeout: 12_000, maxBytes: 1_500_000,
      headers: { "User-Agent": "EtradyPublic/0.1 (+user-requested company information)", Accept: "text/html,text/plain" },
    });
    if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.location) {
      const redirected = new URL(response.headers.location, url);
      redirected.hash = "";
      url = validateURL(redirected.toString());
      continue;
    }
    if (response.status !== 200) throw new Error("公开网页返回 HTTP " + response.status + "。也可以在浏览器打开后粘贴摘录。");
    const type = response.headers["content-type"] || "";
    if (!/^text\/(?:html|plain)\b/i.test(type)) throw new Error("请使用公开 HTML 网页，PDF 可以通过附件导入。");
    const html = type.includes("html") ? await htmlContent(response.text, true) : response.text;
    if (!html.trim()) throw new Error("网页没有可提取的文字，可在浏览器复制公司信息。");
    return { kind: "public", label: url.hostname, url: url.toString(), text: html.slice(0, 22_000) };
  }
  throw new Error("公开网页重定向次数过多。");
}

async function oneNetwork(label, task) {
  if (openNetwork.has(label)) throw new Error("同一操作正在进行，请稍后。");
  openNetwork.add(label);
  try { return await task(); } finally { openNetwork.delete(label); }
}

function makeDocumentFromInquiry(inquiryId) {
  const inquiry = store.data.inquiries.find(item => item.id === inquiryId);
  if (!inquiry) throw new Error("请先保存询盘。");
  const items = inquiry.items.length ? inquiry.items : inquiry.fields.model || inquiry.fields.product ? [{ model: inquiry.fields.model || inquiry.fields.product, spec: inquiry.fields.spec }] : [];
  const lines = items.map(item => {
    const matched = domain.catalogueMatches(item.model, store.data.products);
    const product = matched.length === 1 ? matched[0] : null;
    return {
      ...product, model: product?.model || item.model, spec: item.spec || product?.spec || "", unit: item.unit || product?.unit || "pcs",
      price: product?.price ?? null, productId: product?.id || "", quantity: item.quantity ?? null,
    };
  });
  const incoterm = inquiry.fields.incoterm.match(/^(EXW|FCA|CPT|CIP|DAP|DPU|DDP|FAS|FOB|CFR|CIF)\b(?:\s+(.+))?/i);
  return {
    customerId: inquiry.customerId, inquiryId, date: domain.localDate(), currency: store.data.currency, language: "en",
    incoterm: incoterm?.[1].toUpperCase() || "", namedPlace: incoterm?.[2] || "", leadTime: inquiry.fields.leadTime, payment: inquiry.fields.payment,
    destination: inquiry.fields.destination, lines,
  };
}

function handlers() {
  const actions = {
    workspace: () => store.data,
    seller: value => store.saveSeller(value),
    customer: value => store.putEntity("customers", value),
    product: value => store.putEntity("products", value),
    inquiry: value => store.saveInquiry(value),
    quoteFrom: ({ inquiryId }) => makeDocumentFromInquiry(inquiryId),
    duplicates: fields => domain.findDuplicates(fields, store.data.customers),
    analyse: value => oneNetwork("model", () => model.analyze(value.sources, store.data, value.model === true, value.confirmed === true)),
    import: () => importFiles(),
    enrich: ({ url, confirmed }) => {
      if (confirmed !== true) throw new Error("请先确认打开公开网页。");
      return oneNetwork("public", () => enrich(url));
    },
    prefs: () => model.status(),
    savePrefs: value => model.update(value),
    probeModel: () => oneNetwork("model", () => model.complete("Respond with a JSON object whose status field equals ok.", { test: "Connection test. No customer data." }, 128, true)),
    whatsapp: ({ confirmed }) => {
      if (confirmed !== true) throw new Error("请先确认打开 WhatsApp Web。");
      return wa.open(workspaceWindow);
    },
    openLink: ({ url }) => shell.openExternal(validateURL(url).toString()),
    document: value => store.saveDocument(value),
    preview: ({ input, type }) => {
      const order = store.prepareDocument(input);
      return { html: renderDocument(order, type), issues: domain.exportIssues(order, type) };
    },
    pdf: async ({ id, type }) => {
      const order = store.data.documents.find(item => item.id === id);
      if (!order) throw new Error("请先保存单据。");
      const issues = domain.exportIssues(order, type);
      if (issues.length) throw new Error(issues.join("\n"));
      const result = await dialog.showSaveDialog(workspaceWindow, {
        title: "导出 PDF", defaultPath: domain.documentTypes[type][0] + "-" + order.number + ".pdf", filters: [{ name: "PDF", extensions: ["pdf"] }],
      });
      if (result.canceled || !result.filePath) return false;
      atomicWrite(result.filePath, await renderPdf(order, type));
      return true;
    },
  };
  ipcMain.handle("etrady:action", async (event, key, input) => {
    if (!mainFrame(event, workspaceWindow?.webContents) || !Object.hasOwn(actions, key)) return { ok: false, error: "操作来源无效。" };
    try { return { ok: true, value: await actions[key](input) }; } catch (error) { return { ok: false, error: error.message || "操作失败。" }; }
  });
}

async function createWorkspace() {
  workspaceWindow = new BrowserWindow({
    width: 1320, height: 870, minWidth: 850, minHeight: 650, show: false,
    title: "Etrady Public", webPreferences: windowOptions("preload.cjs"),
  });
  const win = workspaceWindow;
  lockLocal(win.webContents);
  win.on("closed", () => { workspaceWindow = null; });
  await win.loadFile(path.join(__dirname, "../ui/index.html"));
  if (!testMode) win.show();
  return win;
}

const locked = testMode || app.requestSingleInstanceLock();
if (!locked) app.quit();
else {
  app.on("second-instance", () => {
    if (workspaceWindow?.isMinimized()) workspaceWindow.restore();
    workspaceWindow?.focus();
  });
  app.whenReady().then(async () => {
    store = new Store(app.getPath("userData"));
    model = new ModelConfig(app.getPath("userData"), safeStorage);
    wa = new WhatsApp(model, async (source, intent) => {
      if (!workspaceWindow) await createWorkspace();
      workspaceWindow.webContents.send("etrady:source", { source, intent });
      if (workspaceWindow.isMinimized()) workspaceWindow.restore();
      workspaceWindow.focus();
    });
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
      { role: "fileMenu" }, { role: "editMenu" }, { role: "windowMenu" },
    ]));
    handlers();
    const win = await createWorkspace();
    if (testMode) await require("./desktop-smoke.cjs").run({ app, win, store, wa, renderPdf, runFileParser });
    app.on("activate", () => { if (!workspaceWindow) void createWorkspace(); });
  }).catch(error => {
    if (testMode) { console.error(error); app.exit(1); }
    else { dialog.showErrorBox("Etrady Public 启动失败", error.message); app.quit(); }
  });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}

