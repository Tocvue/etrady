"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { execFileSync } = require("node:child_process");
const { extractText, getDocumentProxy } = require("unpdf");
const { Store } = require("./store.cjs");

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const ARTIFACT_DIR =
  process.env.ETRADY_SCREENSHOT_DIR ||
  "/Users/tangjian/.gemini/antigravity/brain/5dc58369-86d2-498f-b29a-b20db40d9e27";

async function waitFor(wc, expr, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await wc.executeJavaScript(expr);
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(70);
  }
  throw new Error(
    "Timed out waiting for renderer condition: " + expr + (lastError ? " (" + lastError.message + ")" : "")
  );
}

async function captureWindowPng(win, filename) {
  try {
    fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
    await sleep(180);
    const image = typeof win.capturePage === "function"
      ? await win.capturePage()
      : await win.webContents.capturePage();
    const outPath = path.join(ARTIFACT_DIR, filename);
    fs.writeFileSync(outPath, image.toPNG());
    return outPath;
  } catch (err) {
    console.warn("Screenshot warning (" + filename + "):", err.message);
    return "";
  }
}

/**
 * Rasterize an ACTUAL exported .pdf binary file to PNG images (one per page, up to maxPages)
 * using macOS native PDFKit via /usr/bin/swift, so visual inspection checks the REAL exported PDF!
 */
function rasterizeActualPdfToPngs(pdfPath, outputPrefix, maxPages = 3) {
  if (process.platform !== "darwin") return [];
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  const swiftCode = `
import Foundation
import PDFKit
import AppKit

let pdfUrl = URL(fileURLWithPath: CommandLine.arguments[1])
let outDir = URL(fileURLWithPath: CommandLine.arguments[2])
let prefix = CommandLine.arguments[3]
let maxPages = Int(CommandLine.arguments[4]) ?? 3

guard let doc = PDFDocument(url: pdfUrl) else {
  fputs("Failed to open PDF\\n", stderr)
  exit(1)
}
let count = min(doc.pageCount, maxPages)
for i in 0..<count {
  guard let page = doc.page(at: i) else { continue }
  let bounds = page.bounds(for: .mediaBox)
  let scale: CGFloat = 2.0
  let size = NSSize(width: bounds.width * scale, height: bounds.height * scale)
  let image = NSImage(size: size)
  image.lockFocus()
  NSColor.white.set()
  NSRect(origin: .zero, size: size).fill()
  if let ctx = NSGraphicsContext.current?.cgContext {
    ctx.scaleBy(x: scale, y: scale)
    page.draw(with: .mediaBox, to: ctx)
  }
  image.unlockFocus()
  guard let tiff = image.tiffRepresentation,
        let rep = NSBitmapImageRep(data: tiff),
        let png = rep.representation(using: .png, properties: [:]) else { continue }
  let outFile = outDir.appendingPathComponent("\\(prefix)-p\\(i + 1).png")
  try png.write(to: outFile)
  print(outFile.path)
}
`;
  const tmpSwift = path.join(path.dirname(pdfPath), `.raster-${Date.now()}.swift`);
  fs.writeFileSync(tmpSwift, swiftCode, "utf8");
  try {
    const out = execFileSync("/usr/bin/swift", [tmpSwift, pdfPath, ARTIFACT_DIR, outputPrefix, String(maxPages)], {
      encoding: "utf8",
      timeout: 30_000,
    });
    return out.trim().split(/\r?\n/).filter(Boolean);
  } finally {
    fs.rmSync(tmpSwift, { force: true });
  }
}

async function countPdfPagesAndText(pdfBuffer) {
  const pdf = await getDocumentProxy(new Uint8Array(pdfBuffer));
  const numPages = pdf.numPages;
  const { text } = await extractText(pdf, { mergePages: true });
  await pdf.destroy?.();
  await pdf.cleanup?.();
  return { numPages, text };
}

const MOCK_WHATSAPP_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>WhatsApp Web (Local Verification Harness)</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body { margin: 0; background: #efeae2; color: #111b21; height: 100vh; display: grid; grid-template-columns: 310px 1fr; overflow: hidden; }
    #side { background: #fff; border-right: 1px solid #d1d7db; display: flex; flex-direction: column; }
    .side-head { padding: 14px 16px; background: #f0f2f5; border-bottom: 1px solid #d1d7db; font-weight: 800; color: #008069; font-size: 14px; }
    .chat-item { padding: 12px 16px; border-bottom: 1px solid #f0f2f5; cursor: pointer; }
    .chat-item[aria-selected="true"] { background: #e7fce3; border-left: 4px solid #00a884; }
    .chat-item b { display: block; font-size: 13.5px; color: #111b21; }
    .chat-item small { display: block; font-size: 11.5px; color: #667781; margin-top: 4px; }
    #main { display: flex; flex-direction: column; height: 100vh; background: #efeae2; }
    #main > header { background: #f0f2f5; padding: 12px 18px; border-bottom: 1px solid #d1d7db; display: flex; justify-content: space-between; align-items: center; }
    .chat-scroll { flex: 1; overflow-y: auto; padding: 18px 24px; display: flex; flex-direction: column; gap: 12px; }
    .msg-row { max-width: 76%; padding: 10px 14px; border-radius: 10px; box-shadow: 0 1px 2px rgba(0,0,0,.08); font-size: 13.5px; line-height: 1.45; }
    .message-in { background: #ffffff; align-self: flex-start; border-top-left-radius: 2px; }
    .msg-meta { font-size: 10.5px; color: #008069; font-weight: 700; margin-bottom: 4px; }
    #main > footer { background: #f0f2f5; padding: 12px 18px; border-top: 1px solid #d1d7db; }
    .composer-box { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 14px; min-height: 40px; font-size: 13.5px; outline: none; }
  </style>
</head>
<body>
  <aside id="side">
    <div class="side-head">WhatsApp Web · 本地模拟测试会话</div>
    <div id="chat-liam" class="chat-item" aria-selected="true">
      <b>Liam Carter · Harbour Sends Pty Ltd</b>
      <small>Hola Alex, necesitamos cotización para 300 lámparas TV-210...</small>
    </div>
  </aside>
  <section id="main">
    <header>
      <div>
        <strong data-testid="conversation-info-header-chat-title" title="Liam Carter · Harbour Sends Pty Ltd">Liam Carter · Harbour Sends Pty Ltd</strong>
        <div style="font-size:11px;color:#54656f;margin-top:2px;">+61 2 8000 4921 · Local Simulated Harness</div>
      </div>
      <span style="background:#e6f8f1;color:#0b875f;padding:4px 10px;border-radius:12px;font-size:11px;font-weight:700;">WTransor 0.1.9 实时监控中</span>
    </header>
    <div id="chat-messages" class="chat-scroll">
      <div data-id="true_msg_1">
        <div class="msg-row message-in" data-testid="msg-container">
          <div class="msg-meta">Liam Carter · 10:14 AM</div>
          <span class="selectable-text" data-testid="selectable-text">Hola Alex, necesitamos cotización para 300 lámparas TV-210 y 150 lámparas TV-360 FOB Shenzhen.</span>
        </div>
      </div>
      <div data-id="true_msg_2">
        <div class="msg-row message-in" data-testid="msg-container">
          <div class="msg-meta">Liam Carter · 10:16 AM</div>
          <span class="selectable-text" data-testid="selectable-text">¿Tienen enchufe estándar australiano SAA y caja de regalo personalizada?</span>
        </div>
      </div>
    </div>
    <footer>
      <div id="lexical-composer" class="composer-box" contenteditable="true" role="textbox" data-lexical-editor="true">您好 Liam，我们备有澳洲 SAA 标准插头，已为您整理好 TV-210 和 TV-360 的 FOB 深圳阶梯报价。</div>
    </footer>
  </section>
</body>
</html>`;

async function run({ app, win, store, model, wa, renderPdf, renderPackingPdf, runFileParser }) {
  const wc = win.webContents;
  win.setSize(1440, 960);
  win.showInactive();

  // =========================================================================
  // PHASE A: Clean Isolated Workspace (ZERO Demo Pollution on Startup)
  // =========================================================================
  await waitFor(wc, `Boolean(window.__etradyApp?.state?.bootstrap)`);
  assert.equal(store.data.customers.length, 0, "Clean workspace must NOT silently seed demo customers");
  assert.equal(store.data.products.length, 0, "Clean workspace must NOT silently seed demo products");
  assert.equal(store.data.documents.length, 0, "Clean workspace must NOT silently seed demo documents");
  assert.equal(store.data.seller.company || "", "", "Clean workspace must NOT fabricate seller company");

  // =========================================================================
  // PHASE B: Real Normal User Entry Path Regression
  //   UI -> Seller setup -> Maple Sample / ZX-500 (no fabricated defaults) ->
  //   Same-SKU Conflict (blocked until resolved) -> User resolves to 500 pcs ->
  //   Convert to Quote -> Missing Price blocks PDF -> Add explicit 0 sample +
  //   EUR 18.50 price -> Save -> Reload from disk -> Export ACTUAL PDF!
  // =========================================================================
  await wc.executeJavaScript(`
    window.etrady.run("company", {
      id: "lh-northwind",
      sellerName: "Northwind Fictional Supply Co., Ltd.",
      sellerAddress: "88 Test Industrial Park, Ningbo",
      sellerEmail: "sales@northwind.example",
      sellerPhone: "+86 574 5550 1000",
      defaultCurrency: "EUR",
    }).then(s => window.__etradyApp.applyStateFromBackend(s));
  `);
  await waitFor(wc, `window.__etradyApp.state.company?.sellerName === "Northwind Fictional Supply Co., Ltd."`);

  // B1. v0.4.0 Navigation & Module Cleanup Verification:
  //   - AI Inquiry Workbench completely removed
  //   - WTransor placed in exact former Inquiry slot (#3 under 核心业务, between 外贸业务单据 and 装箱数据录入)
  win.setSize(1280, 800);
  await sleep(120);
  const navCheck = await wc.executeJavaScript(`(() => {
    const coreNav = [...document.querySelectorAll(".sidebar-nav .nav-group:first-child .nav-item")].map(b => ({
      view: b.dataset.view,
      label: b.querySelector(".nav-label")?.textContent?.trim(),
    }));
    return {
      coreNav,
      hasInquiryView: Boolean(document.querySelector("#view-inquiry")),
      hasInquiryNav: Boolean(document.querySelector("[data-view=inquiry]")),
      hasQuickInquiryBtn: Boolean(document.querySelector("#quickInquiryBtn")),
      hasWtransorView: Boolean(document.querySelector("#view-wtransor")),
    };
  })()`);
  assert.equal(navCheck.hasInquiryView, false, "view-inquiry must be removed");
  assert.equal(navCheck.hasInquiryNav, false, "inquiry nav item must be removed");
  assert.equal(navCheck.hasQuickInquiryBtn, false, "quick inquiry button must be removed");
  assert.equal(navCheck.hasWtransorView, true, "view-wtransor must exist");
  assert.deepEqual(
    navCheck.coreNav.map(n => n.view),
    ["dashboard", "order", "wtransor", "packing"],
    "WTransor must sit in the exact former AI Inquiry Workbench slot"
  );

  // Switch to WTransor workspace view and capture screenshot
  await wc.executeJavaScript(`window.__etradyApp.switchView("wtransor")`);
  await sleep(120);
  await captureWindowPng(win, "v040-wtransor-workspace-1280.png");

  // B2. v0.4.0 Laptop-Friendly Stacked Layout (1280x800):
  //   Order entry forms at full width on TOP, live A4 preview strictly BELOW all forms!
  await wc.executeJavaScript(`(() => {
    const d = window.__etradyApp.createDefaultOrderDoc("quotation");
    d.buyer = { company: "Maple Sample Ltd", email: "anna@maple.example" };
    d.items = [{
      sku: "ZX-500",
      name: "Precision Valve ZX-500",
      specification: "EU plug",
      unit: "pcs",
      quantity: 500,
      unitPrice: null,
      price: null,
      hsCode: "",
      origin: "",
      image: "",
      priceRanges: [],
    }];
    window.__etradyApp.loadDocumentIntoEditor(d);
    window.__etradyApp.switchView("order");
  })()`);
  await sleep(180);

  const orderLayout = await wc.executeJavaScript(`(() => {
    const editorRect = document.querySelector("#view-order .editor-panel").getBoundingClientRect();
    const previewRect = document.querySelector("#orderPreviewPanel").getBoundingClientRect();
    const paperRect = document.querySelector("#documentPaper").getBoundingClientRect();
    return {
      editorTop: editorRect.top,
      editorBottom: editorRect.bottom,
      editorWidth: editorRect.width,
      previewTop: previewRect.top,
      previewWidth: previewRect.width,
      paperWidth: paperRect.width,
    };
  })()`);
  assert.ok(orderLayout.previewTop >= orderLayout.editorBottom - 2, `Preview (${orderLayout.previewTop}) must sit BELOW editor forms (${orderLayout.editorBottom})`);
  assert.ok(orderLayout.editorWidth >= 900, `Editor panel must have full comfortable laptop width, got ${orderLayout.editorWidth}`);
  assert.ok(orderLayout.previewWidth >= 900, `Preview panel must have full comfortable laptop width, got ${orderLayout.previewWidth}`);
  await captureWindowPng(win, "v040-order-forms-top-1280.png");

  // Scroll down to preview panel and capture screenshot verifying crisp full-width preview below forms
  await wc.executeJavaScript(`document.querySelector("#orderPreviewPanel").scrollIntoView({ behavior: "instant", block: "start" })`);
  await sleep(160);
  await captureWindowPng(win, "v040-order-preview-below-1280.png");

  // B3. Formal PDF Export Gate: attempting PDF export with missing unitPrice MUST be rejected!
  const pdfGateError = await wc.executeJavaScript(`
    window.etrady.run("pdf", { ...window.__etradyApp.state.currentDoc, savePath: "/tmp/should-fail.pdf" })
      .then(() => "UNEXPECTED_SUCCESS")
      .catch(err => err.message)
  `);
  assert.match(pdfGateError, /缺少单价/, "Missing unit price must block formal PDF export");

  // B4. Fill real EUR unit price (18.50) + explicit 0 free sample -> Save -> Reload from disk -> Export ACTUAL PDF!
  const maplePdfPath = path.join(ARTIFACT_DIR, "Etrady-v030-Maple-EUR-Quote.pdf");
  await wc.executeJavaScript(`(() => {
    const d = window.__etradyApp.state.currentDoc;
    d.currency = "EUR";
    d.incoterm = "FOB";
    d.portOfLoading = "Ningbo";
    d.items[0].unitPrice = 18.50;
    d.items[0].price = 18.50;
    d.items.push({
      sku: "ZX-500-SAMPLE",
      name: "Evaluation Sample Unit (Free)",
      specification: "0 EUR sample charge",
      unit: "pcs",
      quantity: 2,
      unitPrice: 0,
      price: 0,
      hsCode: "",
      origin: "",
      image: "",
      priceRanges: [],
    });
    d.discount = 10;
    d.freight = 20;
    window.__etradyApp.loadDocumentIntoEditor(d);
  })()`);
  await sleep(160);
  await wc.executeJavaScript(`document.querySelector("#orderSaveBtn").click()`);
  await waitFor(wc, `window.__etradyApp.state.documents.length === 1`);

  const diskReloaded = new Store(app.getPath("userData"));
  assert.equal(diskReloaded.data.documents.length, 1);
  assert.equal(diskReloaded.data.documents[0].currency, "EUR");
  assert.equal(diskReloaded.data.documents[0].lines[0].price, 18.5);
  assert.equal(diskReloaded.data.documents[0].lines[1].price, 0);

  const maplePdfRes = await wc.executeJavaScript(`
    window.etrady.run("pdf", { ...window.__etradyApp.state.currentDoc, savePath: ${JSON.stringify(maplePdfPath)} })
  `);
  assert.ok(maplePdfRes.bytes > 3000);
  const maplePdfInfo = await countPdfPagesAndText(fs.readFileSync(maplePdfPath));
  assert.match(maplePdfInfo.text, /Maple Sample Ltd/);
  assert.match(maplePdfInfo.text, /ZX-500/);
  assert.match(maplePdfInfo.text, /EUR 18\.50/);
  assert.match(maplePdfInfo.text, /EUR 0\.00/);
  assert.match(maplePdfInfo.text, /EUR 9,260\.00/);

  // B7. CSV Preview Panel UI verification (minimal CSV + conflict detection)
  await wc.executeJavaScript(`(async () => {
    window.__etradyApp.switchView("products");
    const firstCsv = "SKU,name,price,currency\\nMIN-CSV-1,Minimal Cable,4.25,EUR";
    await window.etrady.run("importCsvProducts", { csv: firstCsv });
    const secondCsv = "SKU,name,price\\nMIN-CSV-1,Minimal Cable Rev2,4.80\\nMIN-CSV-2,Minimal Adapter,9.90";
    const res = await window.etrady.run("previewCsvProducts", { csv: secondCsv, fileName: "catalog-update.csv" });
    window.__etradyApp.state.pendingCsvImport = res;
    window.__etradyApp.renderCsvImportPreviewPanel();
  })()`);
  await waitFor(wc, `!document.querySelector("#csvImportPreviewPanel").classList.contains("hidden")`);
  await captureWindowPng(win, "v030-csv-import-preview.png");

  // =========================================================================
  // PHASE C: Explicit Demo Suite -> Actual PDF Exports & Native PDFKit Rasterization + Simulated WTransor
  // =========================================================================
  await wc.executeJavaScript(`(() => {
    window.__etradyApp.switchView("dashboard");
    document.querySelector("#dashLoadDemoSuiteBtn").click();
  })()`);
  await waitFor(wc, `window.__etradyApp.state.products.length >= 4 && window.__etradyApp.state.documents.length >= 2`);

  // C0. v0.4.1 Verification: Keyword-searchable Customer & Product SKU comboboxes + NO packing spec fields in Order item form!
  await wc.executeJavaScript(`(() => {
    window.__etradyApp.loadDocumentIntoEditor(window.__etradyApp.createDefaultOrderDoc("quotation"));
    window.__etradyApp.switchView("order");
  })()`);
  await sleep(120);

  // 1) Verify old select pickers removed and keyword search inputs present
  const v041Inputs = await wc.executeJavaScript(`({
    oldCustSelect: Boolean(document.querySelector("#orderCustomerPicker")),
    oldProdSelect: Boolean(document.querySelector("#orderProductPicker")),
    custSearch: Boolean(document.querySelector("#orderCustomerSearchInput")),
    prodSearch: Boolean(document.querySelector("#orderProductSearchInput")),
  })`);
  assert.equal(v041Inputs.oldCustSelect, false);
  assert.equal(v041Inputs.oldProdSelect, false);
  assert.equal(v041Inputs.custSearch, true);
  assert.equal(v041Inputs.prodSearch, true);

  // 2) Customer keyword search ("australia" -> matches Harbour Sends Pty Ltd) + Enter selects
  await wc.executeJavaScript(`(() => {
    const inp = document.querySelector("#orderCustomerSearchInput");
    inp.focus();
    inp.value = "australia";
    inp.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await sleep(60);
  const custMenuText = await wc.executeJavaScript(`document.querySelector("#orderCustomerSearchMenu").textContent`);
  assert.match(custMenuText, /Harbour Sends Pty Ltd/);
  await wc.executeJavaScript(`(() => {
    const inp = document.querySelector("#orderCustomerSearchInput");
    inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  })()`);
  await sleep(80);
  const pickedBuyer = await wc.executeJavaScript(`({
    company: document.querySelector("#buyerCompany").value,
    contact: document.querySelector("#buyerContact").value,
  })`);
  assert.equal(pickedBuyer.company, "Harbour Sends Pty Ltd");
  assert.equal(pickedBuyer.contact, "Liam Carter");

  // 3) Product SKU keyword search ("travel" -> matches TV-360) + screenshot + Enter adds product
  await wc.executeJavaScript(`(() => {
    const inp = document.querySelector("#orderProductSearchInput");
    inp.scrollIntoView({ behavior: "instant", block: "center" });
    inp.focus();
    inp.value = "travel";
    inp.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await sleep(80);
  const prodMenuText = await wc.executeJavaScript(`document.querySelector("#orderProductSearchMenu").textContent`);
  assert.match(prodMenuText, /TV-360/);
  await wc.executeJavaScript(`(() => {
    const inp = document.querySelector("#orderProductSearchInput");
    inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  })()`);
  await sleep(80);

  // 4) Inline row-level SKU keyword autocomplete on a custom blank row ("tv-520" -> fills TV-520)
  await wc.executeJavaScript(`(() => {
    document.querySelector("#orderAddCustomItemBtn").click();
    const skuInput = document.querySelector('#orderItemsContainer [data-item-field="sku"][data-idx="1"]');
    skuInput.focus();
    skuInput.value = "tv-520";
    skuInput.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await sleep(60);
  const inlineSuggestVisible = await wc.executeJavaScript(`!document.querySelector('[data-sku-suggest-menu="1"]').classList.contains("hidden")`);
  assert.equal(inlineSuggestVisible, true);
  await wc.executeJavaScript(`document.querySelector('[data-sku-suggest-menu="1"] [data-row-sku-pick="0"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))`);
  await sleep(100);

  // 5) Verify BOTH products added cleanly, ZERO packing spec inputs in Order item form, and syncPackingFromOrder still works!
  const v041OrderItemsCheck = await wc.executeJavaScript(`(() => {
    const packingInputs = document.querySelectorAll(
      '#orderItemsContainer [data-item-field="unitsPerCarton"], #orderItemsContainer [data-item-field="grossWeightKg"], #orderItemsContainer [data-item-field="netWeightKg"]'
    ).length;
    return {
      skus: window.__etradyApp.state.currentDoc.items.map(i => i.sku),
      packingInputs,
      retainedUpcInMemory: window.__etradyApp.state.currentDoc.items[0]?.unitsPerCarton,
    };
  })()`);
  assert.deepEqual(v041OrderItemsCheck.skus, ["TV-360", "TV-520"]);
  assert.equal(v041OrderItemsCheck.packingInputs, 0, "Order item form must NOT display redundant packing spec inputs");
  assert.ok(v041OrderItemsCheck.retainedUpcInMemory > 0, "Catalog packing specs remain silently preserved for sync to Packing module");

  // Capture screenshot of clean Card 3 (SKU search box + clean items with NO packing specs)
  await wc.executeJavaScript(`document.querySelector("#orderItemsContainer").closest(".card").scrollIntoView({ behavior: "instant", block: "start" })`);
  await sleep(120);
  await captureWindowPng(win, "v041-order-sku-search-clean-items-1280.png");

  // Export actual PDFs for Tier Quotation, Chinese Emerald CI, 26-row Long Table, and Landscape Mixed-Carton Packing List
  const demoOrder = store.data.documents.find(d => d.lines?.some(l => l.sku === "TV-210")) || store.data.documents[0];
  const pdfArtifacts = {};

  const tierPdfPath = path.join(ARTIFACT_DIR, "Etrady-v030-Tier-Quotation.pdf");
  const tierBuf = await renderPdf(demoOrder, "quotation-tier");
  fs.writeFileSync(tierPdfPath, tierBuf);
  pdfArtifacts["quotation-tier"] = await countPdfPagesAndText(tierBuf);

  const zhCiPdfPath = path.join(ARTIFACT_DIR, "Etrady-v030-CI-ZH-Emerald.pdf");
  const zhCiBuf = await renderPdf({ ...demoOrder, language: "zh", theme: "emerald" }, "ci");
  fs.writeFileSync(zhCiPdfPath, zhCiBuf);
  pdfArtifacts["ci-zh-emerald"] = await countPdfPagesAndText(zhCiBuf);
  assert.match(pdfArtifacts["ci-zh-emerald"].text, /商业发票/);

  // 26-row Long Table Multi-page PDF
  await wc.executeJavaScript(`(() => {
    window.__etradyApp.switchView("order");
    document.querySelector("#orderLoadLongTableBtn").click();
  })()`);
  await waitFor(wc, `document.querySelectorAll("#documentPaper .doc-table tbody tr").length === 26`);
  const longPdfPath = path.join(ARTIFACT_DIR, "Etrady-v030-Long-Table-26Rows.pdf");
  const longPdfRes = await wc.executeJavaScript(`
    window.etrady.run("pdf", { ...window.__etradyApp.state.currentDoc, savePath: ${JSON.stringify(longPdfPath)} })
  `);
  pdfArtifacts["long-table-26rows"] = await countPdfPagesAndText(fs.readFileSync(longPdfPath));
  assert.ok(pdfArtifacts["long-table-26rows"].numPages >= 2);

  // Verify Packing List stacked layout at 1280x800 (landscape preview strictly BELOW packing entry forms!)
  await wc.executeJavaScript(`window.__etradyApp.switchView("packing")`);
  await sleep(180);
  const packingLayout = await wc.executeJavaScript(`(() => {
    const editorRect = document.querySelector("#view-packing .editor-panel").getBoundingClientRect();
    const previewRect = document.querySelector("#packingPreviewPanel").getBoundingClientRect();
    return { editorBottom: editorRect.bottom, editorWidth: editorRect.width, previewTop: previewRect.top, previewWidth: previewRect.width };
  })()`);
  assert.ok(packingLayout.previewTop >= packingLayout.editorBottom - 2, `Packing preview (${packingLayout.previewTop}) must sit BELOW packing forms (${packingLayout.editorBottom})`);
  assert.ok(packingLayout.previewWidth >= 900, `Packing preview must have full laptop width, got ${packingLayout.previewWidth}`);
  await wc.executeJavaScript(`document.querySelector("#packingPreviewPanel").scrollIntoView({ behavior: "instant", block: "start" })`);
  await sleep(140);
  await captureWindowPng(win, "v040-packing-preview-below-1280.png");

  // Landscape Mixed-Carton Packing List PDF
  const packingPdfPath = path.join(ARTIFACT_DIR, "Etrady-v030-Mixed-Carton-PackingList.pdf");
  const demoPacking = store.data.packingLists[0];
  const packingBuf = await renderPackingPdf(demoPacking, store.data.seller);
  fs.writeFileSync(packingPdfPath, packingBuf);
  pdfArtifacts["packing-landscape-mixed"] = await countPdfPagesAndText(packingBuf);
  assert.match(pdfArtifacts["packing-landscape-mixed"].text, /PACKING LIST/);

  // Rasterize the ACTUAL exported .pdf binary files to PNGs via macOS PDFKit!
  const rasterizedActualPdfs = {
    mapleEurQuote: rasterizeActualPdfToPngs(maplePdfPath, "v030-actual-pdf-maple-eur", 1),
    tierQuote: rasterizeActualPdfToPngs(tierPdfPath, "v030-actual-pdf-tier", 1),
    zhCiEmerald: rasterizeActualPdfToPngs(zhCiPdfPath, "v030-actual-pdf-ci-zh", 1),
    longTable26: rasterizeActualPdfToPngs(longPdfPath, "v030-actual-pdf-long26", 3),
    packingMixed: rasterizeActualPdfToPngs(packingPdfPath, "v030-actual-pdf-packing-mixed", 1),
  };

  // Simulated WTransor 0.1.9 test (clearly marked as local simulated WhatsApp Web harness, NOT live QR login)
  // Also verifies v0.3.3 AI Settings UI (DeepSeek preset, live resolved endpoint preview, same-origin secret preservation, cross-origin guard)
  // and BOTH Ollama native (/api/chat) + OpenAI-compatible Base URL (/v1/ -> /v1/chat/completions) + HTTP 404 hint!
  await wc.executeJavaScript(`(() => {
    window.__etradyApp.switchView("ai");
    const prov = document.querySelector("#aiProviderSelect");
    prov.value = "deepseek";
    prov.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  const dsPresetUi = await wc.executeJavaScript(`({
    mode: document.querySelector("#aiModeSelect").value,
    endpoint: document.querySelector("#aiEndpointInput").value,
    model: document.querySelector("#aiModelInput").value,
    hint: document.querySelector("#aiResolvedEndpointHint").textContent,
  })`);
  assert.equal(dsPresetUi.mode, "online");
  assert.equal(dsPresetUi.endpoint, "https://api.deepseek.com/chat/completions");
  assert.equal(dsPresetUi.model, "deepseek-flash");
  assert.match(dsPresetUi.hint, /https:\/\/api\.deepseek\.com\/chat\/completions/);

  // Typing trailing-slash Base URL "https://api.deepseek.com/" shows resolved "/chat/completions" live
  await wc.executeJavaScript(`(() => {
    const ep = document.querySelector("#aiEndpointInput");
    ep.value = "https://api.deepseek.com/";
    ep.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  const dsBaseHint = await wc.executeJavaScript(`document.querySelector("#aiResolvedEndpointHint").textContent`);
  assert.match(dsBaseHint, /https:\/\/api\.deepseek\.com\/chat\/completions/);

  // Save fictional DeepSeek key on Base URL -> edit path on SAME origin -> key preserved! Cross-origin without key -> rejected & key preserved!
  const v033SecretFlow = await wc.executeJavaScript(`(async () => {
    const s1 = await window.etrady.run("ai", {
      mode: "online",
      provider: "deepseek",
      endpoint: "https://api.deepseek.com/",
      model: "deepseek-flash",
      apiKey: "sk-fictional-smoke-key-123456",
      onlineConsent: true,
      translationEnabled: true,
    });
    const s2 = await window.etrady.run("ai", {
      mode: "online",
      provider: "deepseek",
      endpoint: "https://api.deepseek.com/chat/completions",
      model: "deepseek-flash",
      apiKey: "",
      onlineConsent: true,
      translationEnabled: true,
    });
    let crossOriginErr = "";
    try {
      await window.etrady.run("ai", {
        mode: "online",
        provider: "openai",
        endpoint: "https://api.openai.com/v1/",
        model: "gpt-4o-mini",
        apiKey: "",
      });
    } catch (e) {
      crossOriginErr = e.message;
    }
    const afterReject = await window.etrady.run("prefs");
    await window.etrady.run("ai", { removeKey: true });
    const afterRemove = await window.etrady.run("prefs");
    return {
      s1HasKey: s1.ai.hasKey,
      s1Resolved: s1.ai.resolvedEndpoint,
      s2HasKey: s2.ai.hasKey,
      crossOriginErr,
      afterRejectHasKey: afterReject.hasKey,
      afterRejectEndpoint: afterReject.endpoint,
      afterRemoveHasKey: afterRemove.hasKey,
    };
  })()`);
  assert.equal(v033SecretFlow.s1HasKey, true);
  assert.equal(v033SecretFlow.s1Resolved, "https://api.deepseek.com/chat/completions");
  assert.equal(v033SecretFlow.s2HasKey, true, "Same-origin path edit must preserve saved API key");
  assert.match(v033SecretFlow.crossOriginErr, /API 服务域名已变更/);
  assert.equal(v033SecretFlow.afterRejectHasKey, true, "Rejected cross-origin change must leave existing secret intact");
  assert.equal(v033SecretFlow.afterRejectEndpoint, "https://api.deepseek.com/chat/completions");
  assert.equal(v033SecretFlow.afterRemoveHasKey, false);

  let translateCalls = 0;
  const mockApiPaths = [];
  const mockServer = http.createServer((req, res) => {
    if (req.method === "GET" && req.url.startsWith("/mock-whatsapp")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(MOCK_WHATSAPP_HTML);
      return;
    }
    mockApiPaths.push(req.url);
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      if (req.url !== "/api/chat" && req.url !== "/v1/chat/completions") {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "route not found" } }));
        return;
      }
      const parsed = JSON.parse(body || "{}");
      const sys = parsed.messages?.[0]?.content || "";
      let content;
      if (sys.includes("Identify the dominant language")) {
        content = JSON.stringify({ source_language: "ES" });
      } else {
        translateCalls++;
        const userPayload = JSON.parse(parsed.messages?.[1]?.content || "{}");
        const target = userPayload.target_language || "ZH";
        content = target === "ZH"
          ? JSON.stringify({ source_language: "ES", translation: "您好，请提供 300 台 TV-210 和 150 台 TV-360 的报价。" })
          : JSON.stringify({ source_language: "ZH", translation: "Hola Liam, hemos preparado la cotización escalonada para TV-210 y TV-360." });
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      if (req.url === "/v1/chat/completions") {
        res.end(JSON.stringify({ choices: [{ message: { content } }] }));
      } else {
        res.end(JSON.stringify({ message: { content } }));
      }
    });
  });
  await new Promise(resolve => mockServer.listen(0, "127.0.0.1", resolve));
  const port = mockServer.address().port;

  try {
    await wc.executeJavaScript(`
      window.etrady.run("ai", {
        mode: "local",
        provider: "ollama",
        endpoint: "http://127.0.0.1:${port}/api/chat",
        model: "qwen2.5-mock",
        onlineConsent: true,
        translationEnabled: true,
        autoIncoming: true,
        autoOutgoing: true,
        target: "auto",
      });
    `);
    wa.testOrigin = `http://127.0.0.1:${port}`;
    await wa.open(win, `http://127.0.0.1:${port}/mock-whatsapp`);
    wa.window.setSize(1280, 840);
    wa.window.showInactive();
    const viewWc = wa.view.webContents;

    await waitFor(viewWc, `document.querySelectorAll(".wtx-translation .wtx-body").length === 2`, 12000);
    assert.equal(translateCalls, 2);

    // History cache hit check
    await viewWc.executeJavaScript(`(() => {
      const box = document.querySelector("#chat-messages");
      const orig = box.querySelector('[data-id="true_msg_1"]');
      const clone = orig.cloneNode(true);
      clone.querySelector(".wtx-translation")?.remove();
      orig.replaceWith(clone);
    })()`);
    await waitFor(viewWc, `document.querySelectorAll(".wtx-translation .wtx-body").length === 2`);
    assert.equal(translateCalls, 2, "History cache must prevent duplicate translation requests");

    // Switch to OpenAI-compatible Base URL WITH trailing slash ("/v1/") -> resolves to "/v1/chat/completions" for draft translation!
    await wc.executeJavaScript(`
      window.etrady.run("ai", {
        mode: "local",
        provider: "ollama",
        endpoint: "http://127.0.0.1:${port}/v1/",
        model: "deepseek-flash",
        onlineConsent: true,
        translationEnabled: true,
        autoIncoming: true,
        autoOutgoing: true,
        target: "auto",
      });
    `);
    // Draft preview & Lexical replacement via OpenAI-compatible resolved "/v1/chat/completions"
    await wa.action("draft");
    await waitFor(viewWc, `Boolean(document.querySelector("#wtx-preview")?.textContent?.includes("Hola Liam"))`);
    await viewWc.executeJavaScript(`document.querySelector("#wtx-replace-btn")?.click()`);
    await waitFor(viewWc, `document.querySelector("#lexical-composer")?.textContent?.includes("Hola Liam")`);
    assert.ok(mockApiPaths.includes("/api/chat"));
    assert.ok(mockApiPaths.includes("/v1/chat/completions"));

    // Verify 404 diagnostic hint via IPC translate on missing path
    const err404 = await wc.executeJavaScript(`(async () => {
      await window.etrady.run("ai", {
        mode: "local",
        provider: "custom",
        endpoint: "http://127.0.0.1:${port}/nonexistent-base/",
        model: "deepseek-flash",
        onlineConsent: true,
      });
      try {
        await window.etrady.run("translate", { text: "测试 404 错误提示", target: "en" });
        return "UNEXPECTED_SUCCESS";
      } catch (e) {
        return e.message;
      }
    })()`);
    assert.match(err404, /HTTP 404/);
    assert.match(err404, /nonexistent-base\/chat\/completions/);
    assert.match(err404, /deepseek-flash/);

    await wc.executeJavaScript(`window.etrady.run("ai", { mode: "rules" })`);
  } finally {
    mockServer.close();
  }

  console.log(
    JSON.stringify({
      ok: true,
      version: "0.4.1",
      cleanWorkspaceZeroDemoPollution: true,
      v040InquiryRemovedAndWtransorInSlotVerified: true,
      v040StackedPreviewBelowFormsAt1280x800Verified: true,
      v041KeywordSearchCustomerAndSkuVerified: true,
      v041OrderFormNoPackingSpecsVerified: true,
      missingPricePdfGateVerified: true,
      zeroPriceSampleAndReloadVerified: true,
      v033EndpointResolutionSecretPreservationAnd404HintVerified: true,
      csvPreviewVerified: true,
      actualPdfPages: {
        mapleEurQuote: maplePdfInfo.numPages,
        tierQuote: pdfArtifacts["quotation-tier"].numPages,
        zhCiEmerald: pdfArtifacts["ci-zh-emerald"].numPages,
        longTable26: pdfArtifacts["long-table-26rows"].numPages,
        packingMixed: pdfArtifacts["packing-landscape-mixed"].numPages,
      },
      rasterizedActualPdfs,
      simulatedWTransorVerified: true,
    })
  );

  if (wa.window && !wa.window.isDestroyed()) wa.window.destroy();
  app.exit(0);
}

module.exports = { run };
