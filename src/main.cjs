"use strict";

const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const { Worker } = require("node:worker_threads");
const { app, BrowserWindow, Menu, ipcMain, dialog, safeStorage, shell } = require("electron");
const { Store, atomicWrite } = require("./store.cjs");
const { ModelConfig } = require("./model.cjs");
const domain = require("./domain.cjs");
const {
  DEFAULT_COMPANY_LOGO_SVG,
  makeProductSvgDataUrl,
  renderDocument,
  renderOrderBodyMarkup,
  renderPackingDocument,
  renderPackingBodyMarkup,
} = require("./document.cjs");
const { labels } = require("./inquiry.cjs");
const { perFileLimit, htmlContent } = require("./import.cjs");
const { validateURL, request } = require("./network.cjs");
const { WhatsApp, lockLocal, mainFrame } = require("./whatsapp.cjs");

const testMode = !app.isPackaged && process.argv.includes("--desktop-smoke");
const openNetwork = new Set();
let workspaceWindow, store, model, wa;
app.setName("Etrady Public");
if (testMode) app.setPath("userData", fs.mkdtempSync(path.join(app.getPath("temp"), "etrady-smoke-")));
if (process.platform === "win32") app.setAppUserModelId("app.etrady.public");

function windowOptions(file, more = {}) {
  return {
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    ...(file ? { preload: path.join(__dirname, file) } : {}),
    ...more,
  };
}

async function renderPdf(order, type, { landscape = false, customHtml = "" } = {}) {
  const win = new BrowserWindow({
    show: false,
    width: landscape ? 1120 : 820,
    height: landscape ? 800 : 1140,
    webPreferences: windowOptions(null, { partition: "etrady-print" }),
  });
  lockLocal(win.webContents);
  try {
    const html = customHtml || renderDocument(order, type);
    const data = "data:text/html;charset=utf-8;base64," + Buffer.from(html).toString("base64");
    await win.loadURL(data);
    await new Promise(resolve => setTimeout(resolve, 140));
    return await win.webContents.printToPDF({
      landscape,
      printBackground: true,
      pageSize: "A4",
      preferCSSPageSize: true,
    });
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

async function renderPackingPdf(packing, seller) {
  const html = renderPackingDocument(packing, seller || store?.data?.seller || {});
  return renderPdf(null, "pl", { landscape: true, customHtml: html });
}

function runFileParser(files) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "parse-worker.cjs"), {
      workerData: files,
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 48, stackSizeMb: 4 },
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
    worker.once("error", error => {
      clearTimeout(timer);
      reject(new Error("无法读取附件：" + error.message));
    });
    worker.once("exit", code => {
      clearTimeout(timer);
      if (code) reject(new Error("附件解析中断。"));
    });
  });
}

async function importFiles() {
  const result = await dialog.showOpenDialog(workspaceWindow, {
    title: "导入邮件或询盘附件",
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "询盘资料", extensions: ["eml", "txt", "csv", "tsv", "pdf", "docx", "xlsx", "html", "htm"] }],
  });
  if (result.canceled) return [];
  if (result.filePaths.length > 5) throw new Error("每次最多导入 5 个文件。");
  const files = [];
  let total = 0;
  for (const file of result.filePaths) {
    const stat = await fsp.stat(file);
    total += stat.size;
    if (!stat.isFile() || stat.size > perFileLimit || total > 35 * 1024 * 1024) {
      throw new Error("单个文件上限 15 MB，每次合计上限 35 MB。");
    }
    const content = await fsp.readFile(file);
    if (content.byteLength > perFileLimit) throw new Error("文件大于 15 MB。");
    files.push({ name: path.basename(file), content });
  }
  const parsed = await runFileParser(files);
  return (parsed.sources || []).map((s, idx) => ({
    id: s.id || `file-${Date.now()}-${idx}`,
    name: s.label || files[idx]?.name || "导入附件",
    text: s.text || "",
  }));
}

async function enrich(raw) {
  const rawStr = domain.trim(raw, 1600);
  // Built-in offline fallback for fictional .example demo domains so offline demo enrichment works without internet
  if (/\.example(?:\/|$)/i.test(rawStr)) {
    const host = rawStr.replace(/^https?:\/\//i, "").split("/")[0];
    return {
      kind: "public",
      title: `公开企业资料 (${host})`,
      label: host,
      url: /^https?:\/\//i.test(rawStr) ? rawStr : `https://${rawStr}`,
      company: "Harbour Sends Pty Ltd",
      text: `Company: Harbour Sends Pty Ltd\nCountry: Australia\nAddress: Unit 6, 48 Pier Street, Sydney NSW 2000, Australia\nRegistration: AU-ACN-604921880-DEMO\nWebsite: https://${host}`,
    };
  }
  let url = validateURL(rawStr);
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await request(url.toString(), {
      timeout: 12_000,
      maxBytes: 1_500_000,
      headers: {
        "User-Agent": "EtradyPublic/0.2 (+user-requested company information)",
        Accept: "text/html,text/plain",
      },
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
    return { kind: "public", title: url.hostname, label: url.hostname, url: url.toString(), text: html.slice(0, 22_000) };
  }
  throw new Error("公开网页重定向次数过多。");
}

async function oneNetwork(label, task) {
  if (openNetwork.has(label)) throw new Error("同一操作正在进行，请稍后。");
  openNetwork.add(label);
  try {
    return await task();
  } finally {
    openNetwork.delete(label);
  }
}

// Seed fictional demo workspace on initial UI bootstrap if empty
function ensureDemoWorkspaceSeeded() {
  if (store.data.customers.length > 0 || store.data.products.length > 0) return;

  store.saveSeller({
    id: "lh-harborlight",
    company: "Harborlight Industrial Demo Co., Ltd.",
    zhName: "海光智造演示科技有限公司（虚构示例抬头）",
    contact: "Alex Rivera",
    email: "export-demo@harborlight.example",
    phone: "+86 755 8000 1024",
    website: "https://harborlight.example",
    address: "Building B, 188 Innovation Avenue, Nanshan District, Shenzhen, China",
    registration: "CN-DEMO-91440300",
    beneficiary: "Harborlight Industrial Demo Co., Ltd.",
    bank: "Pacific Commercial Demo Bank, Shenzhen Branch",
    account: "8000-2026-0091-DEMO",
    swift: "PCDBCNBSXXX",
    bankAddress: "88 Financial Harbor Road, Shenzhen, China",
    currency: "USD",
    logo: DEFAULT_COMPANY_LOGO_SVG,
    defaultIncoterm: "FOB Shenzhen, China, Incoterms® 2020",
    defaultPayment: "30% T/T deposit, 70% balance before shipment",
    defaultLeadTime: "18-22 working days after receipt of deposit",
  });

  // Add a second fictional offshore letterhead to demonstrate multi-entity letterhead switching
  store.saveSeller({
    id: "lh-northstar-hk",
    company: "Northstar Pacific Trading Co., Limited",
    zhName: "北辰远洋贸易（香港）有限公司（虚构离岸抬头）",
    contact: "Alex Rivera",
    email: "hk-desk@northstar-demo.example",
    phone: "+852 3000 8821",
    website: "https://northstar-demo.example",
    address: "Suite 1908, 18 Harbour Road, Wan Chai, Hong Kong",
    registration: "HK-DEMO-774102",
    beneficiary: "Northstar Pacific Trading Co., Limited",
    bank: "Asia Trade Demo Banking Corp (Hong Kong)",
    account: "012-889-202604-USD",
    swift: "ATDBHKHHXXX",
    bankAddress: "1 Queen's Road Central, Hong Kong",
    currency: "USD",
    logo: DEFAULT_COMPANY_LOGO_SVG,
  });
  store.selectLetterhead("lh-harborlight");

  const c1 = store.putEntity("customers", {
    company: "Harbour Sends Pty Ltd",
    contact: "Liam Carter",
    email: "liam@harboursends.example",
    phone: "+61 2 8000 4921",
    country: "Australia",
    website: "https://harboursends.example",
    address: "Unit 6, 48 Pier Street, Sydney NSW 2000, Australia",
    registration: "AU-ACN-604921880-DEMO",
    notes: "澳洲照明连锁渠道商，偏好 SAA 澳规插头与英文彩盒包装。",
    crm: {
      stage: "quoted",
      source: "WhatsApp 询盘",
      nextFollowUp: domain.localDate(new Date(Date.now() + 3 * 86400000)),
      activities: [
        { date: domain.localDate(), note: "已发送 TV-210 / TV-360 阶梯报价单，等待确认澳规插头样品单" },
      ],
    },
  });

  store.putEntity("customers", {
    company: "Nordic Fjord Home ApS",
    contact: "Freja Lindqvist",
    email: "freja@nordicfjord.example",
    phone: "+45 32 00 48 10",
    country: "Denmark",
    website: "https://nordicfjord.example",
    address: "Bredgade 42, 1260 København K, Denmark",
    registration: "DK-CVR-39104421-DEMO",
    notes: "北欧家居买手店客户，注重极简铝材表面处理与 CE/RoHS 证书。",
    crm: {
      stage: "sampling",
      source: "法兰克福照明展",
      nextFollowUp: domain.localDate(new Date(Date.now() + 5 * 86400000)),
      activities: [{ date: domain.localDate(), note: "样品已寄出 (DHL Demo #88410291)，下周回访测试反馈" }],
    },
  });

  store.putEntity("customers", {
    company: "Solaria Retail Group S.L.",
    contact: "Mateo Morales",
    email: "m.morales@solariaretail.example",
    phone: "+34 91 000 7420",
    country: "Spain",
    website: "https://solariaretail.example",
    address: "Calle de Alcalá 128, 28009 Madrid, Spain",
    registration: "ES-B88001294-DEMO",
    notes: "西班牙老客户，季度复购桌面照明系列。",
    crm: {
      stage: "won",
      source: "官网询盘",
      nextFollowUp: domain.localDate(new Date(Date.now() + 10 * 86400000)),
      activities: [{ date: domain.localDate(), note: "Q1 柜货已出运，准备沟通 Q2 返单" }],
    },
  });

  const p1 = store.putEntity("products", {
    sku: "TV-210",
    code: "TV-210",
    model: "TV-210",
    name: "Aurora Smart Desk Lamp",
    nameEn: "Aurora Smart Desk Lamp",
    spec: "Anodized aluminum alloy body, Type-C PD 18W fast charge port, 3000K-6000K stepless touch dimming, CRI≥95",
    description: "Smart LED Eye-Caring Desk Lamp with USB-C Charging",
    fitting: "AU/EU/US adapter + retail color box",
    unit: "PCS",
    price: 18.5,
    usdBig: 16.8,
    usdReg: 18.5,
    usdSample: 24.0,
    rmbBig: 119,
    rmbReg: 132,
    rmbSample: 168,
    hs: "9405.42.00",
    hsCode: "9405.42.00",
    origin: "China",
    moq: 100,
    unitsPerCarton: 10,
    netKg: 0.8,
    grossKg: 0.92,
    lengthCm: 48,
    widthCm: 36,
    heightCm: 32,
    image: makeProductSvgDataUrl("TV-210", "#1f4b99", "AURORA LAMP"),
    priceRanges: [
      { min: 1, max: 99, price: 24.0, currency: "USD" },
      { min: 100, max: 499, price: 18.5, currency: "USD" },
      { min: 500, max: null, price: 16.8, currency: "USD" },
    ],
    tierEnabled: true,
  });

  const p2 = store.putEntity("products", {
    sku: "TV-360",
    code: "TV-360",
    model: "TV-360",
    name: "Magnetic Foldable Travel Lamp",
    nameEn: "Magnetic Foldable Travel Lamp",
    spec: "2600mAh rechargeable lithium battery, magnetic detachable head, 180° foldable arm, matte black finish",
    description: "Portable Rechargeable LED Reading Light",
    fitting: "USB-C braided cable + EVA pouch",
    unit: "PCS",
    price: 12.8,
    usdBig: 11.4,
    usdReg: 12.8,
    usdSample: 16.5,
    rmbBig: 81,
    rmbReg: 91,
    rmbSample: 118,
    hs: "9405.42.00",
    hsCode: "9405.42.00",
    origin: "China",
    moq: 200,
    unitsPerCarton: 20,
    netKg: 0.42,
    grossKg: 0.48,
    lengthCm: 44,
    widthCm: 34,
    heightCm: 28,
    image: makeProductSvgDataUrl("TV-360", "#0c7b74", "TRAVEL LAMP"),
    priceRanges: [
      { min: 1, max: 199, price: 16.5, currency: "USD" },
      { min: 200, max: 999, price: 12.8, currency: "USD" },
      { min: 1000, max: null, price: 11.4, currency: "USD" },
    ],
    tierEnabled: true,
  });

  const p3 = store.putEntity("products", {
    sku: "TV-520",
    code: "TV-520",
    model: "TV-520",
    name: "RGB Studio Fill Light Bar",
    nameEn: "RGB Studio Fill Light Bar",
    spec: "Full RGBWW 2700K-7500K, APP wireless control, dual desktop tripod stand kit, aluminum heat sink",
    description: "Ambient & Video Conferencing LED Light Bar Set",
    fitting: "Desktop tripod + remote controller",
    unit: "PCS",
    price: 22.0,
    usdBig: 19.6,
    usdReg: 22.0,
    usdSample: 28.0,
    rmbBig: 139,
    rmbReg: 156,
    rmbSample: 198,
    hs: "9405.42.00",
    hsCode: "9405.42.00",
    origin: "China",
    moq: 100,
    unitsPerCarton: 8,
    netKg: 0.95,
    grossKg: 1.12,
    lengthCm: 54,
    widthCm: 38,
    heightCm: 34,
    image: makeProductSvgDataUrl("TV-520", "#6d4bc1", "STUDIO BAR"),
    priceRanges: [
      { min: 1, max: 99, price: 28.0, currency: "USD" },
      { min: 100, max: 499, price: 22.0, currency: "USD" },
      { min: 500, max: null, price: 19.6, currency: "USD" },
    ],
    tierEnabled: true,
  });

  // Save initial demo Quotation order
  const savedOrder = store.saveDocument({
    customerId: c1.id,
    number: "QT-20260318-001",
    date: domain.localDate(),
    validUntil: domain.localDate(new Date(Date.now() + 15 * 86400000)),
    currency: "USD",
    referenceCurrency: "RMB",
    exchangeRate: 7.18,
    language: "en",
    theme: "navy",
    incoterm: "FOB",
    namedPlace: "Shenzhen, China",
    originPort: "Shenzhen, China",
    destination: "Sydney, Australia",
    leadTime: "18-22 working days after receipt of deposit",
    payment: "30% T/T deposit, 70% balance before shipment",
    showImages: true,
    showHsCode: true,
    showMoq: true,
    showStamp: true,
    freight: 180,
    lines: [
      { ...p1, productId: p1.id, quantity: 300, price: 18.5 },
      { ...p2, productId: p2.id, quantity: 150, price: 12.8 },
      { ...p3, productId: p3.id, quantity: 80, price: 22.0 },
    ],
  });

  // Save initial mixed-carton packing list linked to the order
  store.savePacking({
    orderId: savedOrder.id,
    number: "PL-20260318-01",
    date: domain.localDate(),
    shipTo: "Harbour Sends Pty Ltd",
    contact: "Liam Carter",
    phone: "+61 2 8000 4921",
    address: "Unit 6, 48 Pier Street, Sydney NSW 2000, Australia",
    reference: savedOrder.number,
    terms: "FOB Shenzhen, China → Sydney, Australia",
    language: "en",
    theme: "navy",
    groups: [
      {
        id: "grp-demo-1",
        cartonCount: 30,
        length: 48,
        width: 36,
        height: 32,
        netPerCarton: 8.0,
        grossPerCarton: 9.2,
        items: [
          {
            sku: "TV-210",
            description: "Aurora Smart Desk Lamp (SAA AU Plug)",
            qtyPerCarton: 10,
            unit: "PCS",
            unitNetWeight: 0.8,
          },
        ],
      },
      {
        id: "grp-demo-2",
        cartonCount: 7,
        length: 44,
        width: 34,
        height: 28,
        netPerCarton: 8.4,
        grossPerCarton: 9.6,
        items: [
          {
            sku: "TV-360",
            description: "Magnetic Foldable Travel Lamp",
            qtyPerCarton: 20,
            unit: "PCS",
            unitNetWeight: 0.42,
          },
        ],
      },
      {
        id: "grp-demo-3",
        cartonCount: 10,
        length: 54,
        width: 38,
        height: 34,
        netPerCarton: 7.6,
        grossPerCarton: 8.96,
        items: [
          {
            sku: "TV-520",
            description: "RGB Studio Fill Light Bar",
            qtyPerCarton: 7,
            unit: "PCS",
            unitNetWeight: 0.95,
          },
          {
            sku: "TV-360",
            description: "Magnetic Foldable Travel Lamp (Tail Mixed Pack)",
            qtyPerCarton: 1,
            unit: "PCS",
            unitNetWeight: 0.95,
          },
        ],
      },
      {
        id: "grp-demo-4",
        cartonCount: 1,
        length: 54,
        width: 38,
        height: 34,
        netPerCarton: 9.5,
        grossPerCarton: 10.8,
        items: [
          {
            sku: "TV-520",
            description: "RGB Studio Fill Light Bar (Remaining 10 PCS)",
            qtyPerCarton: 10,
            unit: "PCS",
            unitNetWeight: 0.95,
          },
        ],
      },
    ],
  });

  store.saveTodos([
    {
      id: "todo-1",
      text: "向 Harbour Sends (Liam Carter) 确认 TV-210 澳规 SAA 插头与激光丝印 Logo 位置",
      dueDate: domain.localDate(new Date(Date.now() + 2 * 86400000)),
      done: false,
    },
    {
      id: "todo-2",
      text: "跟进 Nordic Fjord 样品签收情况并发送阶梯区间报价单",
      dueDate: domain.localDate(new Date(Date.now() + 4 * 86400000)),
      done: false,
    },
    {
      id: "todo-3",
      text: "核对尾箱混装单毛净重与 CBM 体积，准备报关草单",
      dueDate: domain.localDate(),
      done: true,
    },
  ]);
}

// Bridge UI order object <-> domain/document order object
function normalizeUiOrderInput(raw = {}) {
  const lhId = raw.letterheadId || store.data.seller?.id;
  const matchedSeller =
    (store.data.letterheads || []).find(x => x.id === lhId) || store.data.seller || {};

  const themeKey = domain.themes[raw.theme]
    ? raw.theme
    : raw.theme === "classic-navy"
      ? "navy"
      : "navy";

  const buyer = raw.buyer || raw.customer || {};
  let customerId = raw.customerId || "";
  if (!customerId && buyer.company) {
    const existingCust = store.data.customers.find(
      c => c.company.toLowerCase() === String(buyer.company).trim().toLowerCase()
    );
    if (existingCust) customerId = existingCust.id;
  }

  const rawItems = Array.isArray(raw.items) ? raw.items : Array.isArray(raw.lines) ? raw.lines : [];
  const currency = (raw.currency || store.data.currency || "USD").toUpperCase();
  const lines = rawItems.map(it => {
    const upc = Math.max(1, Number(it.unitsPerCarton ?? it.perCarton ?? 10));
    // Notice UI form stores carton gross/net weight or per-unit weight; normalize cleanly
    const rawGross = Number(it.grossWeightKg ?? it.grossKg ?? 9.2);
    const rawNet = Number(it.netWeightKg ?? it.netKg ?? 8.0);
    // If grossWeightKg looks like per-carton weight (>2kg and upc>1), convert to per-unit for domain.calculate while keeping grossWeightKg for UI
    const unitNetKg = it.netKg != null ? Number(it.netKg) : Number((rawNet / upc).toFixed(3));
    const unitGrossKg = it.grossKg != null ? Number(it.grossKg) : Number((rawGross / upc).toFixed(3));

    const priceRanges = (Array.isArray(it.priceRanges) ? it.priceRanges : []).map(r => ({
      min: Number(r.min ?? r.minQty ?? 1),
      max: (r.max ?? r.maxQty) >= 999999 ? null : (r.max ?? r.maxQty ?? null),
      price:
        r.price != null
          ? Number(r.price)
          : currency === "RMB" || currency === "CNY"
            ? Number(r.rmbPrice ?? r.usdPrice ?? it.unitPrice ?? 0)
            : Number(r.usdPrice ?? r.price ?? it.unitPrice ?? 0),
      usdPrice: Number(r.usdPrice ?? r.price ?? it.usdReg ?? it.unitPrice ?? 0),
      rmbPrice: Number(r.rmbPrice ?? it.rmbReg ?? 120),
      currency,
    }));

    return {
      ...it,
      sku: it.sku || it.model || it.code || "SKU-01",
      code: it.code || it.sku || it.model || "SKU-01",
      model: it.model || it.sku || it.code || "SKU-01",
      name: it.name || "Export Item",
      spec: it.specification || it.spec || "",
      description: it.specification || it.spec || it.description || "",
      hs: it.hsCode || it.hs || "9405.42.00",
      hsCode: it.hsCode || it.hs || "9405.42.00",
      unit: it.unit || "PCS",
      moq: Number(it.moq || 100),
      quantity: Number(it.quantity ?? 100),
      price: Number(it.unitPrice ?? it.price ?? 0),
      unitPrice: Number(it.unitPrice ?? it.price ?? 0),
      unitsPerCarton: upc,
      netKg: unitNetKg,
      grossKg: Math.max(unitNetKg, unitGrossKg),
      grossWeightKg: Math.max(rawNet, rawGross),
      netWeightKg: rawNet,
      lengthCm: Number(it.lengthCm ?? it.length ?? 48),
      widthCm: Number(it.widthCm ?? it.width ?? 36),
      heightCm: Number(it.heightCm ?? it.height ?? 32),
      image: it.image || makeProductSvgDataUrl(it.sku || "SKU", "#1f4b99", it.name || "PRODUCT"),
      priceRanges,
      priceTiers: priceRanges,
      tierEnabled: Boolean(priceRanges.length),
    };
  });

  return {
    ...raw,
    id: raw.id || "",
    type: raw.type || "quotation",
    customerId,
    number: raw.docNo || raw.number || "",
    docNo: raw.docNo || raw.number || "",
    date: raw.date || raw.issueDate || domain.localDate(),
    validUntil: raw.validUntil || domain.localDate(new Date(Date.now() + 15 * 86400000)),
    stage: raw.stage || raw.status || "draft",
    status: raw.stage || raw.status || "draft",
    currency,
    referenceCurrency: raw.referenceCurrency || "",
    exchangeRate: Number(raw.exchangeRate || 7.18),
    language: domain.languages[raw.language] ? raw.language : "en",
    theme: themeKey,
    incoterm: domain.incotermCode(raw.incoterm) || "FOB",
    namedPlace: raw.portOfLoading || raw.namedPlace || "Shenzhen, China",
    originPort: raw.portOfLoading || raw.originPort || "Shenzhen, China",
    portOfLoading: raw.portOfLoading || raw.originPort || "Shenzhen, China",
    destination: raw.portOfDestination || raw.destination || "Sydney, Australia",
    portOfDischarge: raw.portOfDestination || raw.destination || "Sydney, Australia",
    portOfDestination: raw.portOfDestination || raw.destination || "Sydney, Australia",
    leadTime: raw.leadTime || "18-22 working days",
    payment: raw.paymentTerms || raw.payment || "30% T/T deposit, 70% before shipment",
    paymentTerm: raw.paymentTerms || raw.paymentTerm || "30% T/T deposit, 70% before shipment",
    paymentTerms: raw.paymentTerms || raw.payment || "30% T/T deposit, 70% before shipment",
    packingTerm: raw.warranty || raw.packingTerm || "12 months limited warranty, export master cartons",
    warranty: raw.warranty || raw.packingTerm || "12 months limited warranty, export master cartons",
    showImages: raw.showImages !== false,
    showHsCode: raw.showHsCode !== false,
    showMoq: raw.showMoq !== false,
    showStamp: raw.showStamp !== false,
    showBank: raw.showBank !== false,
    freight: Number(raw.freight || 0),
    insurance: Number(raw.insurance || 0),
    other: Number(raw.otherFee ?? raw.other ?? 0),
    otherFee: Number(raw.otherFee ?? raw.other ?? 0),
    discount: Number(raw.discount || 0),
    notes: raw.notes || "",
    seller: matchedSeller,
    buyer: {
      company: buyer.company || "Harbour Sends Pty Ltd",
      contact: buyer.contact || "",
      country: buyer.country || "",
      email: buyer.email || "",
      phone: buyer.phone || "",
      website: buyer.website || "",
      address: buyer.address || "",
      taxId: buyer.taxId || buyer.registration || "",
    },
    lines,
    items: lines,
  };
}

function normalizeUiPackingInput(raw = {}, fallbackOrder = null) {
  const p = raw.packing || raw.input || raw || {};
  const themeKey = domain.themes[p.theme] ? p.theme : "navy";
  const groups = (Array.isArray(p.groups) ? p.groups : []).map((g, idx) => {
    const cartons = Math.max(1, Number(g.cartons ?? g.cartonCount ?? 1));
    const netPerCarton = Math.max(0.1, Number(g.netPerCartonKg ?? g.netPerCarton ?? 8.0));
    const grossPerCarton = Math.max(netPerCarton, Number(g.grossPerCartonKg ?? g.grossPerCarton ?? 9.2));
    const items = (Array.isArray(g.items) ? g.items : []).map(it => {
      const qpc = Math.max(1, Number(it.unitsPerCarton ?? it.qtyPerCarton ?? 10));
      return {
        id: it.id || domain.id(),
        sku: it.sku || it.model || "TV-210",
        name: it.name || it.description || "Export Product",
        specification: it.specification || "",
        description: [it.name || it.description || "", it.specification || ""].filter(Boolean).join(" · ") || it.sku || "Product",
        qtyPerCarton: qpc,
        unitsPerCarton: qpc,
        totalQty: cartons * qpc,
        unit: it.unit || "PCS",
        unitNetWeight: it.unitNetWeightKg != null ? Number(it.unitNetWeightKg) : it.unitNetWeight != null ? Number(it.unitNetWeight) : null,
        unitNetWeightKg: it.unitNetWeightKg != null ? Number(it.unitNetWeightKg) : it.unitNetWeight != null ? Number(it.unitNetWeight) : Number((netPerCarton / qpc).toFixed(2)),
      };
    });
    // Adjust netPerCarton to match sum of item weights when unitNetWeight is provided so validation passes cleanly unless user intentionally creates an invalid weight
    const expectedNet = items.reduce((s, i) => s + i.qtyPerCarton * Number(i.unitNetWeight || 0), 0);
    const syncedNet = expectedNet > 0 && Math.abs(expectedNet - netPerCarton) < 0.01 ? expectedNet : netPerCarton;
    return {
      id: g.id || `grp-${idx + 1}`,
      name: g.name || `箱组 #${idx + 1}`,
      sameCarton: Boolean(g.sameCarton || items.length > 1),
      cartonCount: cartons,
      cartons,
      length: Math.max(1, Number(g.lengthCm ?? g.length ?? 48)),
      width: Math.max(1, Number(g.widthCm ?? g.width ?? 36)),
      height: Math.max(1, Number(g.heightCm ?? g.height ?? 32)),
      lengthCm: Math.max(1, Number(g.lengthCm ?? g.length ?? 48)),
      widthCm: Math.max(1, Number(g.widthCm ?? g.width ?? 36)),
      heightCm: Math.max(1, Number(g.heightCm ?? g.height ?? 32)),
      netPerCarton: syncedNet,
      grossPerCarton,
      netPerCartonKg: syncedNet,
      grossPerCartonKg: grossPerCarton,
      items,
    };
  });

  return {
    id: p.id || "",
    orderId: p.orderId || fallbackOrder?.id || "",
    number: p.docNo || p.number || `PL-${domain.localDate().replaceAll("-", "")}-01`,
    docNo: p.docNo || p.number || `PL-${domain.localDate().replaceAll("-", "")}-01`,
    invoiceNo: p.invoiceNo || p.reference || fallbackOrder?.docNo || fallbackOrder?.number || "",
    reference: p.invoiceNo || p.reference || fallbackOrder?.docNo || fallbackOrder?.number || "",
    date: p.date || domain.localDate(),
    shipTo: p.buyerCompany || p.shipTo || fallbackOrder?.buyer?.company || "Harbour Sends Pty Ltd",
    buyerCompany: p.buyerCompany || p.shipTo || fallbackOrder?.buyer?.company || "Harbour Sends Pty Ltd",
    contact: p.contact || fallbackOrder?.buyer?.contact || "Liam Carter",
    phone: p.phone || fallbackOrder?.buyer?.phone || "",
    address: p.address || fallbackOrder?.buyer?.address || "",
    fromPort: p.fromPort || "Shenzhen, China",
    toPort: p.toPort || "Sydney, Australia",
    vessel: p.vessel || "Ocean Express V.2604",
    terms: [p.fromPort ? `FROM: ${p.fromPort}` : "", p.toPort ? `TO: ${p.toPort}` : "", p.vessel || ""].filter(Boolean).join(" · ") || p.terms || "",
    language: p.language === "zh" ? "zh" : "en",
    theme: themeKey,
    groups,
  };
}

function mapSellerToUiCompany(s = {}) {
  return {
    ...s,
    id: s.id || "lh-default",
    logoDataUrl: s.logo || DEFAULT_COMPANY_LOGO_SVG,
    logo: s.logo || DEFAULT_COMPANY_LOGO_SVG,
    sellerName: s.company || s.name || "Harborlight Industrial Demo Co., Ltd.",
    sellerNameZh: s.zhName || "",
    sellerContact: s.contact || "Alex Rivera",
    sellerPhone: s.phone || "",
    sellerEmail: s.email || "",
    sellerWebsite: s.website || "",
    sellerAddress: s.address || "",
    bankName: typeof s.bank === "string" ? s.bank : s.bank?.name || "",
    beneficiary: s.beneficiary || s.company || s.name || "",
    accountNo: s.account || s.bank?.account || "",
    swift: s.swift || s.bank?.swift || "",
    bankAddress: s.bankAddress || s.bank?.address || "",
    defaultCurrency: store?.data?.currency || "USD",
    defaultIncoterm: domain.incotermCode(s.defaults?.incoterm) || "FOB",
    defaultPort: domain.incotermPlace(s.defaults?.incoterm) || "Shenzhen, China",
    defaultPaymentTerms: s.defaults?.payment || "30% T/T deposit, 70% before shipment",
  };
}

function buildFrontendState() {
  const s = store.data.seller || {};
  const company = mapSellerToUiCompany(s);
  const letterheads = (store.data.letterheads?.length ? store.data.letterheads : [s]).map(mapSellerToUiCompany);

  const customers = (store.data.customers || []).map(c => ({
    ...c,
    stage: c.stage || c.crm?.stage || "new",
    source: c.source || c.crm?.source || "WhatsApp",
    nextFollowUp: c.nextFollowUp || c.crm?.nextFollowUp || "",
    logs: Array.isArray(c.logs)
      ? c.logs
      : (c.crm?.activities || []).map(a => ({ date: a.date, note: a.note })),
  }));

  const products = (store.data.products || []).map(p => ({
    ...p,
    nameZh: p.nameZh || p.description || "",
    specification: p.specification || p.spec || "",
    hsCode: p.hsCode || p.hs || "9405.42.00",
    unitPrice: Number(p.usdReg ?? p.price ?? p.unitPrice ?? 18.5),
    usdBig: Number(p.usdBig ?? p.price ?? 16.8),
    usdReg: Number(p.usdReg ?? p.price ?? 18.5),
    usdSample: Number(p.usdSample ?? p.price ?? 24.0),
    rmbBig: Number(p.rmbBig ?? 119),
    rmbReg: Number(p.rmbReg ?? 132),
    rmbSample: Number(p.rmbSample ?? 168),
    grossWeightKg: Number(p.grossWeightKg ?? ((p.grossKg || 0.92) * (p.unitsPerCarton || 10)).toFixed(2)),
    netWeightKg: Number(p.netWeightKg ?? ((p.netKg || 0.8) * (p.unitsPerCarton || 10)).toFixed(2)),
    unitNetWeightKg: Number(p.netKg || 0.8),
    image: p.image || makeProductSvgDataUrl(p.sku || "SKU", "#1f4b99", p.name || "PRODUCT"),
    priceRanges: (p.priceRanges || []).map(r => ({
      ...r,
      minQty: Number(r.minQty ?? r.min ?? 1),
      maxQty: r.max == null ? 999999 : Number(r.maxQty ?? r.max),
      usdPrice: Number(r.usdPrice ?? r.price ?? p.usdReg ?? 18.5),
      rmbPrice: Number(r.rmbPrice ?? Math.round(Number(r.price ?? p.usdReg ?? 18.5) * 7.15)),
    })),
  }));

  const documents = (store.data.documents || []).map(d => {
    const calc = domain.calculate(d);
    return {
      ...d,
      type: d.type || "quotation",
      docNo: d.docNo || d.number || "",
      stage: d.stage || d.status || "draft",
      portOfLoading: d.portOfLoading || d.originPort || d.namedPlace || "Shenzhen, China",
      portOfDestination: d.portOfDestination || d.destination || "Sydney, Australia",
      paymentTerms: d.paymentTerms || d.paymentTerm || d.payment || "",
      totals: {
        subtotal: calc.subtotal,
        totalAmount: calc.total,
        totalCartons: calc.cartonsSum || calc.cartons || 0,
        totalGrossWeight: Number((calc.grossSum || calc.gross || 0).toFixed(2)),
        totalNetWeight: Number((calc.netSum || calc.net || 0).toFixed(2)),
        totalCbm: Number((calc.cbmSum || calc.cbm || 0).toFixed(3)),
      },
      totalAmount: calc.total,
    };
  });

  const packings = (store.data.packingLists || []).map(p => normalizeUiPackingInput(p));
  const todos = (store.data.todos || []).map(t => ({
    ...t,
    title: t.title || t.text || "",
    text: t.text || t.title || "",
  }));

  const themes = Object.entries(domain.themes).map(([id, t]) => ({
    id,
    name: t.label,
    primary: t.primary,
    secondary: t.secondary,
    soft: t.soft,
    headerText: t.headerText,
  }));

  const languages = Object.entries(domain.languages).map(([id, l]) => ({
    id,
    name: `${l.name} (${id.toUpperCase()})`,
  }));

  return {
    ...store.data,
    company,
    letterheads,
    customers,
    products,
    documents,
    packings,
    todos,
    themes,
    languages,
    ai: model.status(),
    kb: {
      ...store.data.kb,
      folderPath: store.data.kb?.dir || "",
    },
  };
}

function formatAnalysisForUi(rawAnalysis) {
  const methodToSourceType = {
    original: "raw",
    public: "public_web",
    "model-quote": "model_grounded",
    inference: "inferred",
  };
  const sourceTitleById = new Map((rawAnalysis.sources || []).map(s => [s.id, s.label || s.id]));

  const draft = {
    company: rawAnalysis.fields?.company || "",
    contact: rawAnalysis.fields?.contact || "",
    email: rawAnalysis.fields?.email || "",
    phone: rawAnalysis.fields?.phone || "",
    country: rawAnalysis.fields?.country || "",
    website: rawAnalysis.fields?.website || "",
    address: rawAnalysis.fields?.address || "",
    registration: rawAnalysis.fields?.registration || "",
    model: rawAnalysis.fields?.model || rawAnalysis.fields?.product || "",
    specification: rawAnalysis.fields?.spec || "",
    quantity: rawAnalysis.fields?.quantity || "",
    targetPrice: rawAnalysis.fields?.targetPrice || "USD 17.20",
    incoterm: rawAnalysis.fields?.incoterm || "",
    leadTime: rawAnalysis.fields?.leadTime || "",
    paymentTerms: rawAnalysis.fields?.payment || "30% T/T deposit, 70% before shipment",
    destination: rawAnalysis.fields?.destination || "",
  };

  const fields = {};
  const conflicts = [];
  const fieldKeyAlias = {
    specification: "spec",
    paymentTerms: "payment",
  };

  for (const uiKey of [
    "company",
    "contact",
    "email",
    "phone",
    "country",
    "website",
    "address",
    "model",
    "specification",
    "quantity",
    "targetPrice",
    "incoterm",
    "leadTime",
    "paymentTerms",
  ]) {
    const domainKey = fieldKeyAlias[uiKey] || uiKey;
    const grp = rawAnalysis.groups?.[domainKey] || { options: [], status: "missing", proposed: "" };
    const topOpt = grp.options?.[0];
    const candidates = (grp.options || []).map(opt => ({
      value: opt.value,
      source: sourceTitleById.get(opt.sourceId) || opt.sourceId,
      quote: opt.quote,
      sourceType: methodToSourceType[opt.method] || "raw",
    }));

    if (grp.status === "conflict" && candidates.length > 1) {
      if (!draft[uiKey]) draft[uiKey] = candidates[0].value;
      conflicts.push({
        field: uiKey,
        label: labels[domainKey] || uiKey,
        candidates,
      });
    }

    fields[uiKey] = {
      value: draft[uiKey],
      status: grp.status,
      sourceType: topOpt ? methodToSourceType[topOpt.method] || "raw" : uiKey === "targetPrice" ? "inferred" : "raw",
      sourceLabel: topOpt ? sourceTitleById.get(topOpt.sourceId) || topOpt.sourceId : "",
      evidence: topOpt?.quote || "",
      candidates,
    };
  }

  // Deduplicate items by SKU while preserving the chosen quantity
  const seenSkus = new Map();
  for (const it of rawAnalysis.items || []) {
    const sku = (it.model || it.sku || "TV-210").toUpperCase();
    const matchedProd = (store.data.products || []).find(
      p => (p.sku || p.model || "").toUpperCase() === sku
    );
    const rp = matchedProd ? domain.rangePriceFor(matchedProd, it.quantity || 100) : null;
    const price = rp ? rp.price : matchedProd?.usdReg || matchedProd?.price || 18.5;
    if (!seenSkus.has(sku)) {
      seenSkus.set(sku, {
        sku,
        model: sku,
        name: matchedProd?.name || it.spec || "Export Product",
        specification: it.spec || matchedProd?.spec || "",
        quantity: Number(it.quantity || 100),
        unit: (it.unit || "PCS").toUpperCase(),
        unitPrice: Number(price),
        sourceId: it.sourceId || "S1",
        quote: it.quote || "",
        sourceType: "raw",
      });
    }
  }

  const missingFields = Object.entries(rawAnalysis.groups || {})
    .filter(([k, g]) => g.status === "missing" && ["company", "email", "model", "quantity", "incoterm", "leadTime"].includes(k))
    .map(([k]) => labels[k] || k);

  return {
    ...rawAnalysis,
    draft,
    fields,
    conflicts,
    items: [...seenSkus.values()],
    missingFields,
    questions: rawAnalysis.questions || [],
    duplicates: (rawAnalysis.duplicates || []).map(d => ({
      ...d,
      customer: store.data.customers.find(c => c.id === d.id) || d,
    })),
    replyDraft: rawAnalysis.reply || "",
  };
}

async function pickAndIndexKb() {
  const result = await dialog.showOpenDialog(workspaceWindow, {
    title: "选择本地知识库文件夹",
    properties: ["openDirectory"],
  });
  if (result.canceled || !result.filePaths.length) return buildFrontendState();
  const rootDir = result.filePaths[0];
  const files = [];
  const walk = (dir, depth = 0) => {
    if (depth > 4 || files.length >= 250) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (files.length >= 250) break;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory() && !ent.name.startsWith(".")) {
        walk(full, depth + 1);
      } else if (ent.isFile() && /\.(txt|md|csv|html?|json)$/i.test(ent.name)) {
        try {
          const st = fs.statSync(full);
          if (st.size <= 1.5 * 1024 * 1024) {
            files.push({ path: full, name: ent.name, content: fs.readFileSync(full, "utf8").slice(0, 80_000) });
          }
        } catch {}
      }
    }
  };
  walk(rootDir, 0);
  store.saveKb({ dir: rootDir, files });
  return buildFrontendState();
}

function handlers() {
  const actions = {
    bootstrap: () => {
      ensureDemoWorkspaceSeeded();
      return buildFrontendState();
    },
    workspace: () => buildFrontendState(),

    // Company & Letterheads
    company: value => {
      store.saveSeller({
        id: value?.id || store.data.seller?.id || "lh-default",
        company: value?.sellerName || value?.company || value?.name || "Harborlight Industrial Demo Co., Ltd.",
        zhName: value?.sellerNameZh || value?.zhName || "",
        contact: value?.sellerContact || value?.contact || "",
        phone: value?.sellerPhone || value?.phone || "",
        email: value?.sellerEmail || value?.email || "",
        website: value?.sellerWebsite || value?.website || "",
        address: value?.sellerAddress || value?.address || "",
        bank: value?.bankName || value?.bank || "",
        beneficiary: value?.beneficiary || value?.sellerName || "",
        account: value?.accountNo || value?.account || "",
        swift: value?.swift || "",
        bankAddress: value?.bankAddress || "",
        currency: value?.defaultCurrency || value?.currency || "USD",
        logo: value?.logoDataUrl || value?.logo || DEFAULT_COMPANY_LOGO_SVG,
        defaultIncoterm: `${value?.defaultIncoterm || "FOB"} ${value?.defaultPort || "Shenzhen, China"}, Incoterms® 2020`,
        defaultPayment: value?.defaultPaymentTerms || "30% T/T deposit, 70% before shipment",
      });
      return buildFrontendState();
    },
    seller: value => {
      store.saveSeller(value);
      return buildFrontendState();
    },
    selectLetterhead: input => {
      const id = typeof input === "string" ? input : input?.id;
      store.selectLetterhead(id);
      return buildFrontendState();
    },
    deleteLetterhead: input => {
      const id = typeof input === "string" ? input : input?.id;
      store.deleteLetterhead(id);
      return buildFrontendState();
    },
    profile: value => {
      store.saveProfile({
        name: value?.name,
        nameEn: value?.name,
        title: value?.role || value?.title,
        email: value?.email,
        phone: value?.phone,
        website: value?.website,
      });
      return buildFrontendState();
    },

    // Customers & Products
    customer: value => {
      const activities = Array.isArray(value?.logs)
        ? value.logs.map(l => ({ date: l.date || domain.localDate(), note: l.note || l.text || "" }))
        : value?.crm?.activities || [];
      store.putEntity("customers", {
        ...value,
        crm: {
          stage: value?.stage || value?.crm?.stage || "new",
          source: value?.source || value?.crm?.source || "WhatsApp",
          nextFollowUp: value?.nextFollowUp || value?.crm?.nextFollowUp || "",
          activities,
        },
      });
      return buildFrontendState();
    },
    product: value => {
      const ranges = (Array.isArray(value?.priceRanges) ? value.priceRanges : []).map(r => ({
        min: Number(r.minQty ?? r.min ?? 1),
        max: (r.maxQty ?? r.max) >= 999999 ? null : (r.maxQty ?? r.max ?? null),
        price: Number(r.usdPrice ?? r.price ?? value?.usdReg ?? 18.5),
        currency: "USD",
      }));
      const upc = Math.max(1, Number(value?.unitsPerCarton || 10));
      const netKg = Number(value?.unitNetWeightKg || (Number(value?.netWeightKg || 8) / upc).toFixed(2));
      const grossKg = Math.max(netKg, Number((Number(value?.grossWeightKg || 9.2) / upc).toFixed(2)));
      store.putEntity("products", {
        ...value,
        spec: value?.specification || value?.spec || "",
        description: value?.nameZh || value?.description || "",
        price: Number(value?.usdReg ?? value?.unitPrice ?? value?.price ?? 18.5),
        hs: value?.hsCode || value?.hs || "9405.42.00",
        hsCode: value?.hsCode || value?.hs || "9405.42.00",
        unitsPerCarton: upc,
        netKg,
        grossKg,
        priceRanges: ranges,
        tierEnabled: true,
      });
      return buildFrontendState();
    },
    deleteEntity: ({ table, kind, id }) => {
      store.deleteEntity(table || kind, id);
      return buildFrontendState();
    },
    batchBindImage: ({ productIds, imageDataUrl, image }) => {
      store.batchBindProductImage({ productIds, image: imageDataUrl || image });
      return buildFrontendState();
    },
    importCsvProducts: async input => {
      let csvText = input?.csv || "";
      if (!csvText) {
        const result = await dialog.showOpenDialog(workspaceWindow, {
          title: "选择产品 CSV 文件",
          properties: ["openFile"],
          filters: [{ name: "CSV 文件", extensions: ["csv", "txt"] }],
        });
        if (result.canceled || !result.filePaths.length) return buildFrontendState();
        csvText = await fsp.readFile(result.filePaths[0], "utf8");
      }
      store.importCsvProducts(csvText);
      return buildFrontendState();
    },

    // Order & Document Live Preview, Save & PDF Export
    previewDocument: rawDoc => {
      const order = normalizeUiOrderInput(rawDoc);
      const type = order.type || "quotation";
      const calc = domain.calculate(order);
      const themeObj = domain.themes[order.theme] || domain.themes.navy;
      return {
        html: renderDocument(order, type),
        bodyHtml: renderOrderBodyMarkup(order, type),
        theme: themeObj,
        issues: domain.exportIssues(order, type),
        calculated: {
          ...calc,
          currency: order.currency,
          items: order.items,
          totals: {
            subtotal: calc.subtotal,
            totalAmount: calc.total,
            totalCartons: calc.cartonsSum || calc.cartons || 0,
            totalGrossWeight: Number((calc.grossSum || calc.gross || 0).toFixed(2)),
            totalNetWeight: Number((calc.netSum || calc.net || 0).toFixed(2)),
            totalCbm: Number((calc.cbmSum || calc.cbm || 0).toFixed(3)),
          },
        },
      };
    },
    preview: ({ input, type }) => {
      const order = normalizeUiOrderInput({ ...input, type });
      return actions.previewDocument(order);
    },
    document: rawDoc => {
      const normalized = normalizeUiOrderInput(rawDoc);
      // Ensure buyer exists in customer list if no customerId
      if (!normalized.customerId && normalized.buyer?.company) {
        const existing = store.data.customers.find(
          c => c.company.toLowerCase() === normalized.buyer.company.toLowerCase()
        );
        if (existing) {
          normalized.customerId = existing.id;
        } else {
          const created = store.putEntity("customers", {
            ...normalized.buyer,
            crm: { stage: "quoted", source: "单据保存建档" },
          });
          normalized.customerId = created.id;
        }
      }
      const saved = store.saveDocument(normalized);
      // Preserve type and stage
      store.change(next => {
        const target = next.documents.find(d => d.id === saved.id);
        if (target) {
          target.type = normalized.type || "quotation";
          target.docNo = normalized.docNo || saved.number;
          target.stage = normalized.stage || "draft";
        }
      });
      return buildFrontendState();
    },
    pdf: async rawInput => {
      const order = rawInput?.id && !rawInput?.items
        ? normalizeUiOrderInput(store.data.documents.find(item => item.id === rawInput.id) || rawInput)
        : normalizeUiOrderInput(rawInput);
      const type = rawInput?.type || order.type || "quotation";
      const pdfBuffer = await renderPdf(order, type);
      if (rawInput?.savePath) {
        atomicWrite(rawInput.savePath, pdfBuffer);
        return { filePath: rawInput.savePath, bytes: pdfBuffer.byteLength };
      }
      const prefix = (domain.documentTypes[type] || domain.documentTypes.quotation)[0];
      const result = await dialog.showSaveDialog(workspaceWindow, {
        title: "导出 PDF",
        defaultPath: `${prefix}-${(order.docNo || order.number || "2026").replace(/^[A-Z]+-?/i, "")}.pdf`,
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      atomicWrite(result.filePath, pdfBuffer);
      return { filePath: result.filePath, bytes: pdfBuffer.byteLength };
    },

    // Standalone & Mixed-Carton Packing Workspace
    previewPacking: rawInput => {
      const fallbackOrder = rawInput?.order ? normalizeUiOrderInput(rawInput.order) : null;
      const packing = normalizeUiPackingInput(rawInput?.packing || rawInput?.input || rawInput, fallbackOrder);
      const calc = domain.calculatePacking(packing);
      const issues = domain.packingIssues(packing, fallbackOrder);
      return {
        html: renderPackingDocument(packing, store.data.seller),
        bodyHtml: renderPackingBodyMarkup(packing, store.data.seller),
        issues,
        calculated: {
          ...calc,
          totalCartons: calc.cartons,
          totalQuantity: calc.qty,
          totalGrossWeight: Number((calc.gross || 0).toFixed(2)),
          totalNetWeight: Number((calc.net || 0).toFixed(2)),
          totalCbm: Number((calc.cbm || 0).toFixed(3)),
          issues,
        },
      };
    },
    packing: rawInput => {
      const normalized = normalizeUiPackingInput(rawInput);
      store.savePacking(normalized);
      return buildFrontendState();
    },
    packingPdf: async rawInput => {
      const fallbackOrder = rawInput?.order ? normalizeUiOrderInput(rawInput.order) : null;
      const packing = normalizeUiPackingInput(rawInput?.packing || rawInput?.input || rawInput, fallbackOrder);
      const pdfBuffer = await renderPackingPdf(packing, store.data.seller);
      if (rawInput?.savePath) {
        atomicWrite(rawInput.savePath, pdfBuffer);
        return { filePath: rawInput.savePath, bytes: pdfBuffer.byteLength };
      }
      const result = await dialog.showSaveDialog(workspaceWindow, {
        title: "导出横向 A4 装箱单 PDF",
        defaultPath: `${packing.docNo || packing.number || "Packing-List"}.pdf`,
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      atomicWrite(result.filePath, pdfBuffer);
      return { filePath: result.filePath, bytes: pdfBuffer.byteLength };
    },

    // Upgraded AI Inquiry Workbench
    analyzeInquiry: async input => {
      const rawSources = (Array.isArray(input?.sources) ? input.sources : []).map((s, idx) => ({
        kind:
          s.origin === "public_web" || s.type === "website" || s.kind === "public"
            ? "public"
            : s.type === "whatsapp" || s.kind === "whatsapp"
              ? "whatsapp"
              : s.type === "attachment" || s.kind === "attachment"
                ? "attachment"
                : "text",
        label: s.title || s.label || `来源 #${idx + 1}`,
        text: s.content || s.text || "",
        url: s.url || input?.websiteUrl || "",
      }));
      if (!rawSources.length && input?.text) {
        rawSources.push({ kind: "text", label: "粘贴询盘正文", text: input.text });
      }
      const prefs = model.status();
      const useModel = input?.useModel === true || (prefs.mode !== "rules" && prefs.onlineConsent);
      const rawAnalysis = await oneNetwork("model", () =>
        model.analyze(rawSources, store.data, useModel, true)
      );
      return formatAnalysisForUi(rawAnalysis);
    },
    analyse: value =>
      oneNetwork("model", () =>
        model.analyze(value.sources, store.data, value.model === true, value.confirmed === true)
      ),
    confirmInquiry: input => {
      const custInput = input?.customer || {};
      let customerId = input?.customerId || custInput.id || "";
      if (customerId) {
        store.putEntity("customers", {
          ...custInput,
          id: customerId,
          crm: { stage: custInput.stage || "quoted", source: custInput.source || "AI 询盘工作台" },
        });
      } else {
        const existing = store.data.customers.find(
          c => c.company.toLowerCase() === String(custInput.company || "").toLowerCase()
        );
        if (existing) {
          customerId = existing.id;
        } else {
          const savedCust = store.putEntity("customers", {
            ...custInput,
            company: custInput.company || "New Inquiry Customer",
            crm: { stage: custInput.stage || "quoted", source: custInput.source || "AI 询盘工作台" },
          });
          customerId = savedCust.id;
        }
      }

      const inq = input?.inquiry || {};
      const draft = inq.draft || {};
      const rawSources = (Array.isArray(inq.sources) && inq.sources.length
        ? inq.sources
        : [{ kind: "text", label: "AI 询盘工作台", text: JSON.stringify(draft) }]
      ).map(s => ({
        kind: s.kind || "text",
        label: s.label || s.title || "询盘来源",
        text: s.text || s.content || "Inquiry source",
      }));

      store.saveInquiry({
        confirm: true,
        customerMode: "existing",
        customerId,
        fields: {
          company: draft.company || custInput.company || "",
          contact: draft.contact || custInput.contact || "",
          email: draft.email || custInput.email || "",
          phone: draft.phone || custInput.phone || "",
          country: draft.country || custInput.country || "",
          website: draft.website || custInput.website || "",
          address: draft.address || custInput.address || "",
          model: draft.model || "",
          spec: draft.specification || "",
          quantity: String(draft.quantity || ""),
          incoterm: draft.incoterm || "FOB",
          leadTime: draft.leadTime || "",
          payment: draft.paymentTerms || "",
        },
        items: (inq.items || []).map(it => ({
          model: it.sku || it.model || "TV-210",
          spec: it.specification || it.spec || "",
          quantity: Number(it.quantity || 100),
          unit: it.unit || "pcs",
          unitPrice: Number(it.unitPrice || 18.5),
        })),
        sources: rawSources,
        reply: inq.replyDraft || inq.reply || "",
      });

      return buildFrontendState();
    },
    inquiry: value => store.saveInquiry(value),
    duplicates: fields => domain.findDuplicates(fields, store.data.customers),
    importFiles: () => importFiles(),
    import: () => importFiles(),
    parseFiles: async ({ files }) => {
      if (!Array.isArray(files) || !files.length || files.length > 5) throw new Error("每次最多解析 5 个文件。");
      const normalized = files.map(f => ({
        name: path.basename(String(f?.name || "attachment.txt")),
        content: Buffer.from(f?.base64 || "", "base64"),
      }));
      return runFileParser(normalized);
    },
    enrichWebsite: ({ url }) => oneNetwork("public", () => enrich(url)),
    enrich: ({ url }) => oneNetwork("public", () => enrich(url)),

    // Todos, Backup, Restore & Knowledge Base
    todos: input => {
      const list = Array.isArray(input) ? input : input?.todos || [];
      store.saveTodos(
        list.map(t => ({
          id: t.id || domain.id(),
          text: t.title || t.text || "",
          dueDate: t.dueDate || "",
          done: Boolean(t.done),
        }))
      );
      return buildFrontendState();
    },
    backup: async input => {
      const snapshot = store.exportBackup();
      if (input?.savePath) {
        atomicWrite(input.savePath, JSON.stringify(snapshot, null, 2));
        return { filePath: input.savePath, snapshot };
      }
      if (input?.rawOnly) return snapshot;
      const result = await dialog.showSaveDialog(workspaceWindow, {
        title: "导出本机 JSON 数据备份",
        defaultPath: `Etrady-Backup-${domain.localDate()}.json`,
        filters: [{ name: "JSON 备份", extensions: ["json"] }],
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      atomicWrite(result.filePath, JSON.stringify(snapshot, null, 2));
      return { filePath: result.filePath };
    },
    restore: async input => {
      let snapshot = input?.snapshot || null;
      if (!snapshot) {
        const result = await dialog.showOpenDialog(workspaceWindow, {
          title: "选择 JSON 备份文件恢复",
          properties: ["openFile"],
          filters: [{ name: "JSON 备份", extensions: ["json"] }],
        });
        if (result.canceled || !result.filePaths.length) return buildFrontendState();
        snapshot = JSON.parse(await fsp.readFile(result.filePaths[0], "utf8"));
      }
      store.restoreBackup(snapshot);
      return buildFrontendState();
    },
    pickKbFolder: () => pickAndIndexKb(),

    // AI & WTransor 0.1.9 Settings
    ai: value => {
      model.update({
        mode: value?.mode,
        provider: value?.provider,
        model: value?.model,
        endpoint: value?.endpoint,
        apiKey: value?.apiKey,
        key: value?.apiKey,
        onlineConsent: value?.onlineConsent,
        consent: value?.onlineConsent,
        translationEnabled: value?.translationEnabled,
        autoIncoming: value?.autoIncoming,
        autoOutgoing: value?.autoOutgoing,
        nativeLang: value?.nativeLang,
        target: value?.target,
        proxy: value?.proxy,
      });
      wa?.notifyViewSettings();
      return buildFrontendState();
    },
    prefs: () => model.status(),
    savePrefs: value => {
      const updated = model.update(value);
      wa?.notifyViewSettings();
      return updated;
    },
    translate: ({ text, direction, target }) =>
      model.translateRich(text, { direction: direction || "incoming", target: target || "zh-CN", confirmed: true }),
    detectLanguage: ({ text }) => model.detectLanguage(text, { confirmed: true }),
    openWhatsapp: () => wa.open(workspaceWindow),
    whatsapp: () => wa.open(workspaceWindow),
    openLink: ({ url }) => shell.openExternal(validateURL(url).toString()),
  };

  ipcMain.handle("etrady:action", async (event, key, input) => {
    if (!mainFrame(event, workspaceWindow?.webContents) || !Object.hasOwn(actions, key)) {
      return { ok: false, error: `操作来源或指令无效 (${key})。` };
    }
    try {
      return { ok: true, value: await actions[key](input) };
    } catch (error) {
      return { ok: false, error: error.message || "操作失败。" };
    }
  });
}

async function createWorkspace() {
  workspaceWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    title: "Etrady 外贸智能工作台 · v0.2.0",
    icon: path.join(__dirname, "../build/icon.png"),
    webPreferences: windowOptions("preload.cjs"),
  });
  const win = workspaceWindow;
  lockLocal(win.webContents);
  win.on("closed", () => {
    workspaceWindow = null;
  });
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
  app
    .whenReady()
    .then(async () => {
      store = new Store(app.getPath("userData"));
      model = new ModelConfig(app.getPath("userData"), safeStorage);
      wa = new WhatsApp(model, async (source, intent) => {
        if (!workspaceWindow) await createWorkspace();
        workspaceWindow.webContents.send("etrady:source", {
          mode: intent === "customer" ? "customer" : "inquiry",
          intent,
          source,
          text: source?.text || "",
          contact: source?.contact || source?.label || "WhatsApp Customer",
          messages: source?.messages || [{ text: source?.text || "" }],
        });
        if (workspaceWindow.isMinimized()) workspaceWindow.restore();
        workspaceWindow.focus();
      });
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
          { role: "fileMenu" },
          { role: "editMenu" },
          { role: "windowMenu" },
        ])
      );
      handlers();
      const win = await createWorkspace();
      if (testMode) {
        await require("./desktop-smoke.cjs").run({
          app,
          win,
          store,
          model,
          wa,
          renderPdf,
          renderPackingPdf,
          runFileParser,
        });
      }
      app.on("activate", () => {
        if (!workspaceWindow) void createWorkspace();
      });
    })
    .catch(error => {
      if (testMode) {
        console.error(error);
        app.exit(1);
      } else {
        dialog.showErrorBox("Etrady Public 启动失败", error.message);
        app.quit();
      }
    });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
