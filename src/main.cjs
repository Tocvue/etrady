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

const optNum = value => {
  if (value === "" || value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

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
  // Offline demo helper ONLY for RFC 2606 .example fictional test domains
  if (/\.example(?:\/|$)/i.test(rawStr)) {
    const host = rawStr.replace(/^https?:\/\//i, "").split("/")[0];
    const companyGuess = host.startsWith("harboursends")
      ? "Harbour Sends Pty Ltd"
      : host.startsWith("maple")
        ? "Maple Sample Ltd"
        : "";
    return {
      kind: "public",
      title: `公开企业资料 (${host})`,
      label: host,
      url: /^https?:\/\//i.test(rawStr) ? rawStr : `https://${rawStr}`,
      company: companyGuess,
      text: companyGuess === "Harbour Sends Pty Ltd"
        ? `Company: Harbour Sends Pty Ltd\nCountry: Australia\nAddress: Unit 6, 48 Pier Street, Sydney NSW 2000, Australia\nRegistration: AU-ACN-604921880-DEMO\nWebsite: https://${host}`
        : `Website: https://${host}\n${companyGuess ? `Company: ${companyGuess}\n` : ""}Note: RFC 2606 fictional test domain.`,
    };
  }
  let url = validateURL(rawStr);
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await request(url.toString(), {
      timeout: 12_000,
      maxBytes: 1_500_000,
      headers: {
        "User-Agent": "EtradyPublic/0.3 (+user-requested company information)",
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

/**
 * Explicitly triggered ONLY when user clicks "载入虚构演示样本" (never silently injected on production startup).
 */
function seedFictionalDemoWorkspace() {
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

  store.saveProfile({
    name: "Alex Rivera",
    nameEn: "Alex Rivera",
    title: "Regional Sales Director",
    email: "export-demo@harborlight.example",
    phone: "+86 755 8000 1024",
  });

  const existingC1 = store.data.customers.find(c => c.company === "Harbour Sends Pty Ltd");
  const c1 = existingC1 || store.putEntity("customers", {
    company: "Harbour Sends Pty Ltd",
    contact: "Liam Carter",
    email: "liam@harboursends.example",
    phone: "+61 2 8000 4921",
    country: "Australia",
    website: "https://harboursends.example",
    address: "Unit 6, 48 Pier Street, Sydney NSW 2000, Australia",
    registration: "AU-ACN-604921880-DEMO",
    notes: "虚构演示客户：澳洲照明渠道商。",
    crm: {
      stage: "quoted",
      source: "WhatsApp 询盘",
      nextFollowUp: domain.localDate(new Date(Date.now() + 3 * 86400000)),
      activities: [{ date: domain.localDate(), note: "已发送 TV-210 / TV-360 虚构演示阶梯报价单" }],
    },
  });

  if (!store.data.customers.some(c => c.company === "Nordic Fjord Home ApS")) {
    store.putEntity("customers", {
      company: "Nordic Fjord Home ApS",
      contact: "Freja Lindqvist",
      email: "freja@nordicfjord.example",
      phone: "+45 32 00 48 10",
      country: "Denmark",
      website: "https://nordicfjord.example",
      address: "Bredgade 42, 1260 København K, Denmark",
      registration: "DK-CVR-39104421-DEMO",
      notes: "虚构演示客户：北欧家居买手店。",
      crm: {
        stage: "sampling",
        source: "行业展会",
        nextFollowUp: domain.localDate(new Date(Date.now() + 5 * 86400000)),
        activities: [{ date: domain.localDate(), note: "样品已寄出 (DEMO #88410291)" }],
      },
    });
  }

  const upsertDemoProd = data => {
    const found = store.data.products.find(p => (p.sku || "").toUpperCase() === data.sku.toUpperCase());
    return found || store.putEntity("products", data);
  };

  const p1 = upsertDemoProd({
    sku: "TV-210",
    code: "TV-210",
    model: "TV-210",
    name: "Aurora Smart Desk Lamp",
    nameEn: "Aurora Smart Desk Lamp",
    spec: "Anodized aluminum alloy body, Type-C PD 18W, 3000K-6000K stepless dimming",
    description: "Smart LED Eye-Caring Desk Lamp",
    fitting: "AU/EU/US adapter + retail color box",
    unit: "PCS",
    currency: "USD",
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

  const p2 = upsertDemoProd({
    sku: "TV-360",
    code: "TV-360",
    model: "TV-360",
    name: "Magnetic Foldable Travel Lamp",
    nameEn: "Magnetic Foldable Travel Lamp",
    spec: "2600mAh rechargeable battery, magnetic detachable head, matte black",
    description: "Portable Rechargeable LED Reading Light",
    fitting: "USB-C braided cable + EVA pouch",
    unit: "PCS",
    currency: "USD",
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

  const p3 = upsertDemoProd({
    sku: "TV-520",
    code: "TV-520",
    model: "TV-520",
    name: "RGB Studio Fill Light Bar",
    nameEn: "RGB Studio Fill Light Bar",
    spec: "RGBWW 2700K-7500K, APP wireless control, dual tripod kit",
    description: "Ambient & Video Conferencing LED Light Bar Set",
    fitting: "Desktop tripod + remote controller",
    unit: "PCS",
    currency: "USD",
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

  let savedOrder = store.data.documents.find(d => d.number === "QT-20260318-001");
  if (!savedOrder) {
    savedOrder = store.saveDocument({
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
  }

  if (!store.data.packingLists.length) {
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
          items: [{ sku: "TV-210", description: "Aurora Smart Desk Lamp (SAA AU Plug)", qtyPerCarton: 10, unit: "PCS", unitNetWeight: 0.8 }],
        },
        {
          id: "grp-demo-2",
          cartonCount: 7,
          length: 44,
          width: 34,
          height: 28,
          netPerCarton: 8.4,
          grossPerCarton: 9.6,
          items: [{ sku: "TV-360", description: "Magnetic Foldable Travel Lamp", qtyPerCarton: 20, unit: "PCS", unitNetWeight: 0.42 }],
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
            { sku: "TV-520", description: "RGB Studio Fill Light Bar", qtyPerCarton: 7, unit: "PCS", unitNetWeight: 0.95 },
            { sku: "TV-360", description: "Magnetic Foldable Travel Lamp (Tail Mixed Pack)", qtyPerCarton: 1, unit: "PCS", unitNetWeight: 0.95 },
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
          items: [{ sku: "TV-520", description: "RGB Studio Fill Light Bar (Remaining 10 PCS)", qtyPerCarton: 10, unit: "PCS", unitNetWeight: 0.95 }],
        },
      ],
    });
  }

  if (!store.data.todos.length) {
    store.saveTodos([
      { id: "todo-1", text: "向 Harbour Sends (Liam Carter) 确认 TV-210 澳规 SAA 插头", dueDate: domain.localDate(new Date(Date.now() + 2 * 86400000)), done: false },
      { id: "todo-2", text: "跟进 Nordic Fjord 样品反馈", dueDate: domain.localDate(new Date(Date.now() + 4 * 86400000)), done: false },
    ]);
  }
}

/**
 * Normalize order input strictly: NEVER invent demo buyer, SKU, HS code, origin, price, weight, dimensions, ports or terms!
 * Strictly distinguishes explicit 0 from null (missing).
 */
function normalizeUiOrderInput(raw = {}) {
  const lhId = raw.letterheadId || store.data.seller?.id;
  const matchedSeller = (store.data.letterheads || []).find(x => x.id === lhId) || store.data.seller || {};

  const themeKey = domain.themes[raw.theme] ? raw.theme : "navy";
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
    const upc = optNum(it.unitsPerCarton ?? it.perCarton);
    const rawGrossCtn = optNum(it.grossWeightKg);
    const rawNetCtn = optNum(it.netWeightKg);
    const unitNetKg = optNum(it.netKg) ?? (rawNetCtn != null && upc && upc > 0 ? Number((rawNetCtn / upc).toFixed(4)) : null);
    const unitGrossKg = optNum(it.grossKg) ?? (rawGrossCtn != null && upc && upc > 0 ? Number((rawGrossCtn / upc).toFixed(4)) : null);

    const priceVal = optNum(it.unitPrice ?? it.price);
    const qtyVal = optNum(it.quantity);

    const priceRanges = (Array.isArray(it.priceRanges) ? it.priceRanges : []).map(r => {
      const rPrice = r.price != null
        ? optNum(r.price)
        : (currency === "RMB" || currency === "CNY" ? optNum(r.rmbPrice) : optNum(r.usdPrice));
      return {
        min: optNum(r.min ?? r.minQty) ?? 1,
        max: (r.max ?? r.maxQty) >= 999999 ? null : optNum(r.max ?? r.maxQty),
        price: rPrice,
        usdPrice: optNum(r.usdPrice ?? r.price),
        rmbPrice: optNum(r.rmbPrice),
        currency,
      };
    }).filter(r => r.price != null);

    return {
      ...it,
      sku: domain.trim(it.sku || it.model || it.code || "", 120),
      code: domain.trim(it.code || it.sku || it.model || "", 120),
      model: domain.trim(it.model || it.sku || it.code || "", 120),
      name: domain.trim(it.name || "", 240),
      spec: domain.trim(it.specification || it.spec || "", 2000),
      description: domain.trim(it.specification || it.spec || it.description || "", 2000),
      hs: domain.trim(it.hsCode || it.hs || "", 60),
      hsCode: domain.trim(it.hsCode || it.hs || "", 60),
      origin: domain.trim(it.origin || "", 100),
      unit: domain.trim(it.unit || "", 30) || "pcs",
      moq: optNum(it.moq),
      quantity: qtyVal,
      price: priceVal,
      unitPrice: priceVal,
      unitsPerCarton: upc,
      netKg: unitNetKg,
      grossKg: unitGrossKg,
      grossWeightKg: rawGrossCtn,
      netWeightKg: rawNetCtn,
      lengthCm: optNum(it.lengthCm ?? it.length),
      widthCm: optNum(it.widthCm ?? it.width),
      heightCm: optNum(it.heightCm ?? it.height),
      image: typeof it.image === "string" ? it.image : "",
      priceRanges,
      priceTiers: priceRanges,
      tierEnabled: Boolean(priceRanges.length),
    };
  });

  const incotermCodeVal = domain.incotermCode(raw.incoterm) || "";
  return {
    ...raw,
    id: raw.id || "",
    type: raw.type || "quotation",
    customerId,
    number: domain.trim(raw.docNo || raw.number || "", 80),
    docNo: domain.trim(raw.docNo || raw.number || "", 80),
    date: domain.trim(raw.date || raw.issueDate || "", 20) || domain.localDate(),
    validUntil: domain.trim(raw.validUntil || "", 20),
    stage: raw.stage || raw.status || "draft",
    status: raw.stage || raw.status || "draft",
    currency,
    referenceCurrency: domain.trim(raw.referenceCurrency || "", 3).toUpperCase(),
    exchangeRate: optNum(raw.exchangeRate),
    language: domain.languages[raw.language] ? raw.language : "en",
    theme: themeKey,
    incoterm: incotermCodeVal,
    namedPlace: domain.trim(raw.portOfLoading || raw.namedPlace || "", 200),
    originPort: domain.trim(raw.portOfLoading || raw.originPort || "", 200),
    portOfLoading: domain.trim(raw.portOfLoading || raw.originPort || "", 200),
    destination: domain.trim(raw.portOfDestination || raw.destination || "", 200),
    portOfDischarge: domain.trim(raw.portOfDestination || raw.destination || "", 200),
    portOfDestination: domain.trim(raw.portOfDestination || raw.destination || "", 200),
    leadTime: domain.trim(raw.leadTime || "", 300),
    payment: domain.trim(raw.paymentTerms || raw.payment || "", 400),
    paymentTerm: domain.trim(raw.paymentTerms || raw.paymentTerm || "", 400),
    paymentTerms: domain.trim(raw.paymentTerms || raw.payment || "", 400),
    packingTerm: domain.trim(raw.warranty || raw.packingTerm || "", 400),
    warranty: domain.trim(raw.warranty || raw.packingTerm || "", 400),
    showImages: raw.showImages !== false,
    showHsCode: raw.showHsCode !== false,
    showMoq: Boolean(raw.showMoq),
    showStamp: Boolean(raw.showStamp),
    showBank: raw.showBank !== false,
    freight: optNum(raw.freight) ?? 0,
    insurance: optNum(raw.insurance) ?? 0,
    other: optNum(raw.otherFee ?? raw.other) ?? 0,
    otherFee: optNum(raw.otherFee ?? raw.other) ?? 0,
    discount: optNum(raw.discount) ?? 0,
    notes: domain.trim(raw.notes || "", 4000),
    seller: matchedSeller,
    buyer: {
      company: domain.trim(buyer.company || "", 300),
      contact: domain.trim(buyer.contact || "", 200),
      country: domain.trim(buyer.country || "", 120),
      email: domain.trim(buyer.email || "", 200),
      phone: domain.trim(buyer.phone || "", 120),
      website: domain.trim(buyer.website || "", 300),
      address: domain.trim(buyer.address || "", 500),
      taxId: domain.trim(buyer.taxId || buyer.registration || "", 120),
    },
    lines,
    items: lines,
  };
}

function normalizeUiPackingInput(raw = {}, fallbackOrder = null) {
  const p = raw.packing || raw.input || raw || {};
  const themeKey = domain.themes[p.theme] ? p.theme : "navy";
  const groups = (Array.isArray(p.groups) ? p.groups : []).map((g, idx) => {
    const cartons = optNum(g.cartons ?? g.cartonCount);
    const netPerCarton = optNum(g.netPerCartonKg ?? g.netPerCarton);
    const grossPerCarton = optNum(g.grossPerCartonKg ?? g.grossPerCarton);
    const length = optNum(g.lengthCm ?? g.length);
    const width = optNum(g.widthCm ?? g.width);
    const height = optNum(g.heightCm ?? g.height);
    const items = (Array.isArray(g.items) ? g.items : []).map(it => {
      const qpc = optNum(it.unitsPerCarton ?? it.qtyPerCarton);
      const uNw = optNum(it.unitNetWeightKg ?? it.unitNetWeight);
      return {
        id: it.id || domain.id(),
        sku: domain.trim(it.sku || it.model || "", 120),
        name: domain.trim(it.name || it.description || "", 240),
        specification: domain.trim(it.specification || "", 300),
        description: [it.name || it.description || "", it.specification || ""].filter(Boolean).join(" · ") || domain.trim(it.sku || "", 120),
        qtyPerCarton: qpc ?? 0,
        unitsPerCarton: qpc,
        totalQty: cartons != null && qpc != null ? cartons * qpc : 0,
        unit: domain.trim(it.unit || "", 30) || "PCS",
        unitNetWeight: uNw,
        unitNetWeightKg: uNw,
      };
    });
    return {
      id: g.id || `grp-${idx + 1}`,
      name: g.name || `箱组 #${idx + 1}`,
      sameCarton: Boolean(g.sameCarton || items.length > 1),
      cartonCount: cartons ?? 0,
      cartons,
      length: length ?? 0,
      width: width ?? 0,
      height: height ?? 0,
      lengthCm: length,
      widthCm: width,
      heightCm: height,
      netPerCarton: netPerCarton ?? 0,
      grossPerCarton: grossPerCarton ?? 0,
      netPerCartonKg: netPerCarton,
      grossPerCartonKg: grossPerCarton,
      items,
    };
  });

  return {
    id: p.id || "",
    orderId: p.orderId || fallbackOrder?.id || "",
    number: domain.trim(p.docNo || p.number || "", 80),
    docNo: domain.trim(p.docNo || p.number || "", 80),
    invoiceNo: domain.trim(p.invoiceNo || p.reference || fallbackOrder?.docNo || fallbackOrder?.number || "", 120),
    reference: domain.trim(p.invoiceNo || p.reference || fallbackOrder?.docNo || fallbackOrder?.number || "", 120),
    date: domain.trim(p.date || "", 20) || domain.localDate(),
    shipTo: domain.trim(p.buyerCompany || p.shipTo || fallbackOrder?.buyer?.company || "", 300),
    buyerCompany: domain.trim(p.buyerCompany || p.shipTo || fallbackOrder?.buyer?.company || "", 300),
    contact: domain.trim(p.contact || fallbackOrder?.buyer?.contact || "", 160),
    phone: domain.trim(p.phone || fallbackOrder?.buyer?.phone || "", 120),
    address: domain.trim(p.address || fallbackOrder?.buyer?.address || "", 500),
    fromPort: domain.trim(p.fromPort || "", 160),
    toPort: domain.trim(p.toPort || "", 160),
    vessel: domain.trim(p.vessel || "", 160),
    terms: [p.fromPort ? `FROM: ${p.fromPort}` : "", p.toPort ? `TO: ${p.toPort}` : "", p.vessel || ""].filter(Boolean).join(" · ") || domain.trim(p.terms || "", 400),
    language: p.language === "zh" ? "zh" : "en",
    theme: themeKey,
    groups,
  };
}

function mapSellerToUiCompany(s = {}) {
  return {
    ...s,
    id: s.id || "",
    logoDataUrl: s.logo || "",
    logo: s.logo || "",
    sellerName: s.company || s.name || "",
    sellerNameZh: s.zhName || "",
    sellerContact: s.contact || "",
    sellerPhone: s.phone || "",
    sellerEmail: s.email || "",
    sellerWebsite: s.website || "",
    sellerAddress: s.address || "",
    bankName: typeof s.bank === "string" ? s.bank : s.bank?.name || "",
    beneficiary: s.beneficiary || "",
    accountNo: s.account || s.bank?.account || "",
    swift: s.swift || s.bank?.swift || "",
    bankAddress: s.bankAddress || s.bank?.address || "",
    defaultCurrency: store?.data?.currency || "USD",
    defaultIncoterm: domain.incotermCode(s.defaults?.incoterm) || "",
    defaultPort: domain.incotermPlace(s.defaults?.incoterm) || "",
    defaultPaymentTerms: s.defaults?.payment || "",
  };
}

function buildFrontendState() {
  const s = store.data.seller || {};
  const company = mapSellerToUiCompany(s);
  const letterheads = (store.data.letterheads || []).map(mapSellerToUiCompany);

  const customers = (store.data.customers || []).map(c => ({
    ...c,
    stage: c.stage || c.crm?.stage || "new",
    source: c.source || c.crm?.source || "",
    nextFollowUp: c.nextFollowUp || c.crm?.nextFollowUp || "",
    logs: Array.isArray(c.logs)
      ? c.logs
      : (c.crm?.activities || []).map(a => ({ date: a.date, note: a.note })),
  }));

  const products = (store.data.products || []).map(p => {
    const upc = optNum(p.unitsPerCarton);
    const netKg = optNum(p.netKg);
    const grossKg = optNum(p.grossKg);
    return {
      ...p,
      nameZh: p.nameZh || p.description || "",
      specification: p.specification || p.spec || "",
      hsCode: p.hsCode || p.hs || "",
      origin: p.origin || "",
      unitPrice: optNum(p.usdReg ?? p.price ?? p.unitPrice),
      usdBig: optNum(p.usdBig),
      usdReg: optNum(p.usdReg ?? p.price),
      usdSample: optNum(p.usdSample),
      rmbBig: optNum(p.rmbBig),
      rmbReg: optNum(p.rmbReg),
      rmbSample: optNum(p.rmbSample),
      moq: optNum(p.moq),
      unitsPerCarton: upc,
      lengthCm: optNum(p.lengthCm),
      widthCm: optNum(p.widthCm),
      heightCm: optNum(p.heightCm),
      grossWeightKg: optNum(p.grossWeightKg) ?? (grossKg != null && upc != null ? Number((grossKg * upc).toFixed(3)) : null),
      netWeightKg: optNum(p.netWeightKg) ?? (netKg != null && upc != null ? Number((netKg * upc).toFixed(3)) : null),
      unitNetWeightKg: netKg,
      image: p.image || "",
      priceRanges: (p.priceRanges || []).map(r => ({
        ...r,
        minQty: optNum(r.minQty ?? r.min) ?? 1,
        maxQty: r.max == null ? 999999 : optNum(r.maxQty ?? r.max),
        usdPrice: optNum(r.usdPrice ?? r.price),
        rmbPrice: optNum(r.rmbPrice),
      })),
    };
  });

  const documents = (store.data.documents || []).map(d => {
    const calc = domain.calculate(d);
    return {
      ...d,
      type: d.type || "quotation",
      docNo: d.docNo || d.number || "",
      stage: d.stage || d.status || "draft",
      portOfLoading: d.portOfLoading || d.originPort || d.namedPlace || "",
      portOfDestination: d.portOfDestination || d.destination || "",
      paymentTerms: d.paymentTerms || d.paymentTerm || d.payment || "",
      totals: {
        subtotal: calc.subtotal,
        totalAmount: calc.total,
        moneyComplete: calc.moneyComplete,
        totalCartons: calc.cartons ?? calc.cartonsSum ?? 0,
        totalGrossWeight: calc.gross != null ? Number(calc.gross.toFixed(2)) : null,
        totalNetWeight: calc.net != null ? Number(calc.net.toFixed(2)) : null,
        totalCbm: calc.cbm != null ? Number(calc.cbm.toFixed(3)) : null,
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

/**
 * Format inquiry analysis strictly for UI:
 * - ZERO fabricated defaults (targetPrice, paymentTerms, unitPrice, name, quantity stay "" or null when absent)
 * - ZERO auto-selection of conflict candidates (conflicts stay draft[key] = "" with unresolvedConflict: true)
 * - ZERO silent SKU merging of conflicting quantities or distinct-spec multi-rows!
 */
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
    targetPrice: rawAnalysis.fields?.targetPrice || "",
    incoterm: rawAnalysis.fields?.incoterm || "",
    leadTime: rawAnalysis.fields?.leadTime || "",
    paymentTerms: rawAnalysis.fields?.payment || "",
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
      sourceId: opt.sourceId || "",
      source: sourceTitleById.get(opt.sourceId) || opt.sourceId,
      quote: opt.quote,
      sourceType: methodToSourceType[opt.method] || "raw",
    }));

    const isConflict = grp.status === "conflict" && candidates.length > 1;
    if (isConflict) {
      // NEVER auto-pick candidates[0]! Leave empty until user explicitly selects one.
      draft[uiKey] = "";
      conflicts.push({
        field: uiKey,
        label: labels[domainKey] || uiKey,
        candidates,
      });
    }

    fields[uiKey] = {
      value: draft[uiKey],
      status: grp.status,
      unresolvedConflict: isConflict,
      sourceType: topOpt ? methodToSourceType[topOpt.method] || "raw" : "",
      sourceLabel: topOpt ? sourceTitleById.get(topOpt.sourceId) || topOpt.sourceId : "",
      evidence: topOpt?.quote || "",
      candidates,
    };
  }

  // Preserve ALL items (distinct-spec same-SKU rows AND unresolved conflict items with quantity: null & quantityOptions)
  const uiItems = (rawAnalysis.items || []).map(it => {
    const sku = domain.trim(it.model || it.sku || "", 120);
    const matchedProd = sku
      ? (store.data.products || []).find(p => (p.sku || p.model || "").toLowerCase() === sku.toLowerCase())
      : null;
    const qtyVal = optNum(it.quantity);
    let matchedPrice = null;
    if (matchedProd) {
      const rp = qtyVal != null ? domain.rangePriceFor(matchedProd, qtyVal) : null;
      matchedPrice = optNum(rp?.price ?? matchedProd.usdReg ?? matchedProd.price);
    }

    return {
      sku,
      model: sku,
      name: matchedProd?.name || "",
      specification: it.spec || "",
      quantity: it.conflict ? null : qtyVal,
      unit: (it.unit || "pcs").toUpperCase(),
      unitPrice: matchedPrice,
      currency: matchedProd?.currency || "",
      conflict: Boolean(it.conflict),
      conflictType: it.conflictType || "",
      missingQuantity: Boolean(it.missingQuantity || (!it.conflict && qtyVal == null)),
      quantityOptions: Array.isArray(it.quantityOptions)
        ? it.quantityOptions.map(opt => ({
            ...opt,
            sourceLabel: sourceTitleById.get(opt.sourceId) || opt.sourceId || "",
          }))
        : [],
      sourceId: it.sourceId || "",
      sourceLabel: sourceTitleById.get(it.sourceId) || it.sourceId || "",
      modelQuote: it.modelQuote || "",
      quantityQuote: it.quantityQuote || "",
      specQuote: it.specQuote || "",
      quote: it.quote || "",
      sourceType: "raw",
      catalogMatched: Boolean(matchedProd),
    };
  });

  const missingFields = Object.entries(rawAnalysis.groups || {})
    .filter(([k, g]) => g.status === "missing" && ["company", "email", "model", "quantity", "incoterm", "leadTime"].includes(k))
    .map(([k]) => labels[k] || k);

  return {
    ...rawAnalysis,
    draft,
    fields,
    conflicts,
    items: uiItems,
    manualReview: rawAnalysis.manualReview || [],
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
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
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
    bootstrap: () => buildFrontendState(),
    workspace: () => buildFrontendState(),
    loadDemoSuite: () => {
      seedFictionalDemoWorkspace();
      return buildFrontendState();
    },

    // Company & Letterheads
    company: value => {
      const incotermParts = [domain.trim(value?.defaultIncoterm || "", 40), domain.trim(value?.defaultPort || "", 120)].filter(Boolean).join(" ");
      store.saveSeller({
        id: value?.id || store.data.seller?.id || `lh-${Date.now()}`,
        company: value?.sellerName || value?.company || value?.name || "",
        zhName: value?.sellerNameZh || value?.zhName || "",
        contact: value?.sellerContact || value?.contact || "",
        phone: value?.sellerPhone || value?.phone || "",
        email: value?.sellerEmail || value?.email || "",
        website: value?.sellerWebsite || value?.website || "",
        address: value?.sellerAddress || value?.address || "",
        bank: value?.bankName || value?.bank || "",
        beneficiary: value?.beneficiary || "",
        account: value?.accountNo || value?.account || "",
        swift: value?.swift || "",
        bankAddress: value?.bankAddress || "",
        currency: value?.defaultCurrency || value?.currency || "USD",
        logo: value?.logoDataUrl ?? value?.logo ?? "",
        defaultIncoterm: incotermParts,
        defaultPayment: value?.defaultPaymentTerms ?? "",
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
          source: value?.source || value?.crm?.source || "",
          nextFollowUp: value?.nextFollowUp || value?.crm?.nextFollowUp || "",
          activities,
        },
      });
      return buildFrontendState();
    },
    product: value => {
      const ranges = (Array.isArray(value?.priceRanges) ? value.priceRanges : []).map(r => ({
        min: optNum(r.minQty ?? r.min) ?? 1,
        max: (r.maxQty ?? r.max) >= 999999 ? null : optNum(r.maxQty ?? r.max),
        price: optNum(r.usdPrice ?? r.price),
        currency: value?.currency || "USD",
      })).filter(r => r.price != null);
      const upc = optNum(value?.unitsPerCarton);
      const unitNw = optNum(value?.unitNetWeightKg ?? value?.netKg);
      const ctnNw = optNum(value?.netWeightKg);
      const ctnGw = optNum(value?.grossWeightKg);
      const netKg = unitNw ?? (ctnNw != null && upc && upc > 0 ? Number((ctnNw / upc).toFixed(4)) : null);
      const grossKg = optNum(value?.grossKg) ?? (ctnGw != null && upc && upc > 0 ? Number((ctnGw / upc).toFixed(4)) : null);

      store.putEntity("products", {
        ...value,
        spec: value?.specification ?? value?.spec ?? "",
        description: value?.nameZh ?? value?.description ?? "",
        price: optNum(value?.usdReg ?? value?.unitPrice ?? value?.price),
        usdBig: optNum(value?.usdBig),
        usdReg: optNum(value?.usdReg),
        usdSample: optNum(value?.usdSample),
        rmbBig: optNum(value?.rmbBig),
        rmbReg: optNum(value?.rmbReg),
        rmbSample: optNum(value?.rmbSample),
        hs: value?.hsCode ?? value?.hs ?? "",
        hsCode: value?.hsCode ?? value?.hs ?? "",
        origin: value?.origin ?? "",
        moq: optNum(value?.moq),
        unitsPerCarton: upc,
        lengthCm: optNum(value?.lengthCm),
        widthCm: optNum(value?.widthCm),
        heightCm: optNum(value?.heightCm),
        netKg,
        grossKg,
        priceRanges: ranges,
        tierEnabled: ranges.length > 0,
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
    previewCsvProducts: async input => {
      let csvText = input?.csv || "";
      let fileName = input?.fileName || "";
      if (!csvText) {
        const result = await dialog.showOpenDialog(workspaceWindow, {
          title: "选择产品 CSV 文件（将先预览并检查冲突）",
          properties: ["openFile"],
          filters: [{ name: "CSV 文件", extensions: ["csv", "txt"] }],
        });
        if (result.canceled || !result.filePaths.length) return { canceled: true };
        fileName = path.basename(result.filePaths[0]);
        csvText = await fsp.readFile(result.filePaths[0], "utf8");
      }
      const preview = store.previewCsvProducts(csvText);
      return { canceled: false, fileName, csvText, preview };
    },
    importCsvProducts: async input => {
      let csvText = input?.csv || "";
      if (!csvText) {
        const result = await dialog.showOpenDialog(workspaceWindow, {
          title: "选择产品 CSV 文件",
          properties: ["openFile"],
          filters: [{ name: "CSV 文件", extensions: ["csv", "txt"] }],
        });
        if (result.canceled || !result.filePaths.length) return { state: buildFrontendState(), result: null };
        csvText = await fsp.readFile(result.filePaths[0], "utf8");
      }
      const result = store.importCsvProducts(csvText, { conflictStrategy: input?.conflictStrategy || "update" });
      return { ...buildFrontendState(), importResult: result };
    },

    // Order & Document Live Preview, Save & PDF Export
    previewDocument: rawDoc => {
      const order = normalizeUiOrderInput(rawDoc);
      const type = order.type || "quotation";
      const calc = domain.calculate(order);
      const themeObj = domain.themes[order.theme] || domain.themes.navy;
      const issues = domain.exportIssues(order, type);
      return {
        html: renderDocument(order, type),
        bodyHtml: renderOrderBodyMarkup(order, type),
        theme: themeObj,
        issues,
        calculated: {
          ...calc,
          currency: order.currency,
          items: order.items,
          issues,
          totals: {
            subtotal: calc.subtotal,
            totalAmount: calc.total,
            moneyComplete: calc.moneyComplete,
            totalCartons: calc.cartons ?? calc.cartonsSum ?? 0,
            totalGrossWeight: calc.gross != null ? Number(calc.gross.toFixed(2)) : null,
            totalNetWeight: calc.net != null ? Number(calc.net.toFixed(2)) : null,
            totalCbm: calc.cbm != null ? Number(calc.cbm.toFixed(3)) : null,
          },
        },
      };
    },
    preview: ({ input, type }) => actions.previewDocument({ ...input, type }),
    document: rawDoc => {
      const normalized = normalizeUiOrderInput(rawDoc);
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
      // STRICT EXPORT GATE: incomplete orders (missing required prices, missing buyer/seller, invalid qty/weight) MUST NOT export as formal PDF
      const issues = domain.exportIssues(order, type);
      if (issues.length) {
        throw new Error("单据缺少必要字段，暂不能导出正式 PDF：\n" + issues.join("\n"));
      }
      const pdfBuffer = await renderPdf(order, type);
      if (rawInput?.savePath) {
        atomicWrite(rawInput.savePath, pdfBuffer);
        return { filePath: rawInput.savePath, bytes: pdfBuffer.byteLength };
      }
      const prefix = (domain.documentTypes[type] || domain.documentTypes.quotation)[0];
      const result = await dialog.showSaveDialog(workspaceWindow, {
        title: "导出 PDF",
        defaultPath: `${prefix}-${(order.docNo || order.number || "draft").replace(/^[A-Z]+-?/i, "")}.pdf`,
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
      const issues = domain.packingIssues(packing, fallbackOrder);
      if (issues.length) {
        throw new Error("装箱单数据校验未通过，无法导出正式 PDF：\n" + issues.join("\n"));
      }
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
      const inq = input?.inquiry || {};
      const draft = inq.draft || {};
      const custInput = input?.customer || {};

      // Block saving if any unresolved field conflict or item quantity conflict remains!
      const unresolvedField = Object.entries(inq.fields || {}).find(
        ([fieldKey, meta]) => meta?.unresolvedConflict && !String(draft[fieldKey] || "").trim()
      );
      if (unresolvedField) {
        throw new Error(`字段「${unresolvedField[0]}」存在尚未人工确认的多来源冲突，请先选择采用项后再保存。`);
      }
      const unresolvedItem = (inq.items || []).find(it => it.conflict && (it.quantity == null || it.quantity === ""));
      if (unresolvedItem) {
        throw new Error(`商品「${unresolvedItem.sku || unresolvedItem.model}」存在未解决的数量冲突，请先选择采用数量或明确拆分为多行。`);
      }
      if (input?.createQuote) {
        const missingQtyItems = (inq.items || []).filter(it => optNum(it.quantity) == null || !(optNum(it.quantity) > 0));
        if (missingQtyItems.length) {
          const names = missingQtyItems
            .map(it => `${it.sku || it.model || "未命名商品"}${it.specification || it.spec ? `（${it.specification || it.spec}）` : ""}`)
            .join("、");
          throw new Error(`商品「${names}」缺少采购数量，请先人工补充数量后再转为报价单（可先点击「确认保存客户与询盘档案」暂存待跟进）。`);
        }
      }

      const companyName = domain.trim(draft.company || custInput.company || "", 300);
      if (!companyName) {
        throw new Error("请先填写或确认客户公司名称后再保存。");
      }

      let customerId = input?.customerId || custInput.id || "";
      if (customerId) {
        const existingById = store.data.customers.find(c => c.id === customerId);
        store.putEntity("customers", {
          ...existingById,
          ...custInput,
          company: companyName,
          id: customerId,
          crm: {
            ...(existingById?.crm || {}),
            stage: custInput.stage || existingById?.crm?.stage || "quoted",
            source: custInput.source || existingById?.crm?.source || "AI 询盘工作台",
          },
        });
      } else {
        const existing = store.data.customers.find(c => c.company.toLowerCase() === companyName.toLowerCase());
        if (existing) {
          customerId = existing.id;
        } else {
          const savedCust = store.putEntity("customers", {
            ...custInput,
            company: companyName,
            crm: { stage: custInput.stage || "quoted", source: custInput.source || "AI 询盘工作台" },
          });
          customerId = savedCust.id;
        }
      }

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
          company: companyName,
          contact: domain.trim(draft.contact || custInput.contact || "", 200),
          email: domain.trim(draft.email || custInput.email || "", 200),
          phone: domain.trim(draft.phone || custInput.phone || "", 120),
          country: domain.trim(draft.country || custInput.country || "", 120),
          website: domain.trim(draft.website || custInput.website || "", 300),
          address: domain.trim(draft.address || custInput.address || "", 500),
          model: domain.trim(draft.model || "", 200),
          spec: domain.trim(draft.specification || "", 1000),
          quantity: domain.trim(String(draft.quantity || ""), 120),
          targetPrice: domain.trim(draft.targetPrice || "", 120),
          incoterm: domain.trim(draft.incoterm || "", 120),
          leadTime: domain.trim(draft.leadTime || "", 200),
          payment: domain.trim(draft.paymentTerms || "", 200),
        },
        items: (inq.items || []).map(it => ({
          model: domain.trim(it.sku || it.model || "", 120),
          spec: domain.trim(it.specification || it.spec || "", 500),
          quantity: optNum(it.quantity),
          unit: domain.trim(it.unit || "", 30) || "pcs",
          unitPrice: optNum(it.unitPrice),
          sourceId: domain.trim(it.sourceId || "", 20),
          modelQuote: domain.trim(it.modelQuote || "", 450),
          quantityQuote: domain.trim(it.quantityQuote || "", 450),
          specQuote: domain.trim(it.specQuote || "", 450),
          quote: domain.trim(it.quote || "", 450),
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
      const includeKb = input?.includeKb !== false;
      const snapshot = store.exportBackup({ includeKb });
      if (input?.savePath) {
        atomicWrite(input.savePath, JSON.stringify(snapshot, null, 2));
        return { filePath: input.savePath, snapshot, manifest: snapshot.manifest };
      }
      if (input?.rawOnly) return snapshot;
      const result = await dialog.showSaveDialog(workspaceWindow, {
        title: "导出本机 JSON 数据备份（不含 API 密钥与 WhatsApp 会话）",
        defaultPath: `Etrady-Backup-${domain.localDate()}.json`,
        filters: [{ name: "JSON 备份", extensions: ["json"] }],
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      atomicWrite(result.filePath, JSON.stringify(snapshot, null, 2));
      return { filePath: result.filePath, manifest: snapshot.manifest };
    },
    previewRestore: async input => {
      let snapshot = input?.snapshot || null;
      let filePath = "";
      if (!snapshot) {
        const result = await dialog.showOpenDialog(workspaceWindow, {
          title: "选择 JSON 备份文件（恢复前将先预览并自动备份现有数据）",
          properties: ["openFile"],
          filters: [{ name: "JSON 备份", extensions: ["json"] }],
        });
        if (result.canceled || !result.filePaths.length) return { canceled: true };
        filePath = result.filePaths[0];
        snapshot = JSON.parse(await fsp.readFile(filePath, "utf8"));
      }
      if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.customers) || !Array.isArray(snapshot.products)) {
        throw new Error("备份文件格式无效：缺少客户或产品列表。");
      }
      const currentSnap = store.exportBackup({ includeKb: true });
      return {
        canceled: false,
        filePath,
        snapshot,
        backupCounts: {
          letterheads: (snapshot.letterheads || []).length,
          customers: (snapshot.customers || []).length,
          products: (snapshot.products || []).length,
          inquiries: (snapshot.inquiries || []).length,
          documents: (snapshot.documents || snapshot.orders || []).length,
          packingLists: (snapshot.packingLists || []).length,
          todos: (snapshot.todos || []).length,
          kbFiles: (snapshot.kb?.files || []).length,
        },
        currentCounts: currentSnap.manifest.counts,
        excludedSensitive: [
          "本机 AI API 密钥（safeStorage 加密文件 preferences.json）",
          "WhatsApp Web 隔离登录会话（persist:etrady-public-whatsapp）",
        ],
      };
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
      const restored = store.restoreBackup(snapshot, { keepExistingBackup: true });
      return {
        ...buildFrontendState(),
        preRestoreBackupPath: restored._preRestoreBackupPath || "",
      };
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
        removeKey: Boolean(value?.removeKey),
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
    title: "Etrady 外贸智能工作台 · v0.3.3",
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
          seedFictionalDemoWorkspace,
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
