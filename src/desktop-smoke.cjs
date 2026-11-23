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

  // B1. Exact Maple Sample Ltd / ZX-500 input with EMPTY product catalog
  await wc.executeJavaScript(`(() => {
    window.__etradyApp.switchView("inquiry");
    document.querySelector("#inquiryRawText").value = "Company: Maple Sample Ltd\\nModel: ZX-500\\nQuantity: 120 pcs\\nEmail: anna@maple.example";
    document.querySelector("#inquiryWebsiteUrl").value = "";
    window.__etradyApp.state.currentInquiry.sources = [];
    document.querySelector("#inquiryAnalyzeBtn").click();
  })()`);
  await waitFor(wc, `window.__etradyApp.state.currentInquiry?.analysis?.draft?.company === "Maple Sample Ltd"`);

  const mapleUiCheck = await wc.executeJavaScript(`(() => {
    const a = window.__etradyApp.state.currentInquiry.analysis;
    return {
      draft: a.draft,
      item: a.items[0],
      itemCount: a.items.length,
    };
  })()`);
  assert.equal(mapleUiCheck.draft.company, "Maple Sample Ltd");
  assert.equal(mapleUiCheck.draft.email, "anna@maple.example");
  assert.equal(mapleUiCheck.draft.model, "ZX-500");
  assert.equal(mapleUiCheck.draft.quantity, "120 pcs");
  assert.equal(mapleUiCheck.draft.targetPrice, "", "Must NOT fabricate targetPrice");
  assert.equal(mapleUiCheck.draft.paymentTerms, "", "Must NOT fabricate paymentTerms");
  assert.equal(mapleUiCheck.draft.incoterm, "", "Must NOT fabricate incoterm");
  assert.equal(mapleUiCheck.draft.specification, "", "Must NOT fabricate specification from ZX-500");
  assert.equal(mapleUiCheck.itemCount, 1);
  assert.equal(mapleUiCheck.item.sku, "ZX-500");
  assert.equal(mapleUiCheck.item.specification, "", "ZX-500 must NOT parse 500 as specification");
  assert.equal(mapleUiCheck.item.unitPrice, null, "Empty catalog must leave unitPrice as null, NOT 18.5");
  assert.equal(mapleUiCheck.item.quantity, 120);
  assert.equal(mapleUiCheck.item.modelQuote, "Model: ZX-500");
  assert.equal(mapleUiCheck.item.quantityQuote, "Quantity: 120 pcs");

  // B2. Single-line multi-product chat ("Please quote AB-12 x 100 pcs, CD-34 x 200 pcs.")
  await wc.executeJavaScript(`(() => {
    document.querySelector("#inquiryRawText").value = "Company: Maple Sample Ltd\\nEmail: anna@maple.example\\nPlease quote AB-12 x 100 pcs, CD-34 x 200 pcs.";
    document.querySelector("#inquiryAnalyzeBtn").click();
  })()`);
  await waitFor(wc, `window.__etradyApp.state.currentInquiry?.analysis?.items?.length === 2`);
  const multiChatUi = await wc.executeJavaScript(`(() => {
    const a = window.__etradyApp.state.currentInquiry.analysis;
    return {
      qtyStatus: a.fields.quantity.status,
      items: a.items.map(i => ({ sku: i.sku, qty: i.quantity, quote: i.quote })),
    };
  })()`);
  assert.equal(multiChatUi.qtyStatus, "found");
  assert.deepEqual(multiChatUi.items, [
    { sku: "AB-12", qty: 100, quote: "AB-12 x 100 pcs" },
    { sku: "CD-34", qty: 200, quote: "CD-34 x 200 pcs" },
  ]);

  // B3. Same-SKU Conflict ("Model: ZX-500 / Quantity: 120 pcs / Model: ZX-500 / Quantity: 500 pcs")
  await wc.executeJavaScript(`(() => {
    document.querySelector("#inquiryRawText").value = "Company: Maple Sample Ltd\\nEmail: anna@maple.example\\nModel: ZX-500\\nQuantity: 120 pcs\\nModel: ZX-500\\nQuantity: 500 pcs";
    document.querySelector("#inquiryAnalyzeBtn").click();
  })()`);
  await waitFor(wc, `window.__etradyApp.state.currentInquiry?.analysis?.items?.[0]?.conflict === true`);

  const conflictUi = await wc.executeJavaScript(`(() => {
    const a = window.__etradyApp.state.currentInquiry.analysis;
    return {
      draftQty: a.draft.quantity,
      unresolved: a.fields.quantity.unresolvedConflict,
      itemQty: a.items[0].quantity,
      options: a.items[0].quantityOptions.map(o => o.quantity),
    };
  })()`);
  assert.equal(conflictUi.draftQty, "", "Conflict quantity must NOT auto-pick 120");
  assert.equal(conflictUi.unresolved, true);
  assert.equal(conflictUi.itemQty, null);
  assert.deepEqual(conflictUi.options, [120, 500]);
  await captureWindowPng(win, "v030-inquiry-conflict-unresolved.png");

  // User explicitly clicks "采用 500 pcs" (option index 1) -> syncs to item & draft -> converts to Quote!
  await wc.executeJavaScript(`document.querySelector('[data-item-resolve="0:1"]').click()`);
  await waitFor(wc, `window.__etradyApp.state.currentInquiry.analysis.items[0].quantity === 500 && window.__etradyApp.state.currentInquiry.analysis.items[0].conflict === false`);

  await wc.executeJavaScript(`document.querySelector("#inquiryConvertToQuoteBtn").click()`);
  await waitFor(wc, `window.__etradyApp.state.view === "order" && window.__etradyApp.state.currentDoc.items.length === 1`);

  // Verify converted quote has NO fabricated unitPrice (null), NO fabricated HS code, NO fabricated weights!
  const convertedCheck = await wc.executeJavaScript(`(() => {
    const d = window.__etradyApp.state.currentDoc;
    return {
      buyer: d.buyer.company,
      sku: d.items[0].sku,
      qty: d.items[0].quantity,
      unitPrice: d.items[0].unitPrice,
      hsCode: d.items[0].hsCode,
      incoterm: d.incoterm,
    };
  })()`);
  assert.equal(convertedCheck.buyer, "Maple Sample Ltd");
  assert.equal(convertedCheck.sku, "ZX-500");
  assert.equal(convertedCheck.qty, 500);
  assert.equal(convertedCheck.unitPrice, null);
  assert.equal(convertedCheck.hsCode, "");
  assert.equal(convertedCheck.incoterm, "");

  // B4. Formal PDF Export Gate: attempting PDF export with missing unitPrice MUST be rejected!
  const pdfGateError = await wc.executeJavaScript(`
    window.etrady.run("pdf", { ...window.__etradyApp.state.currentDoc, savePath: "/tmp/should-fail.pdf" })
      .then(() => "UNEXPECTED_SUCCESS")
      .catch(err => err.message)
  `);
  assert.match(pdfGateError, /缺少单价/, "Missing unit price must block formal PDF export");

  // B5. Fill real EUR unit price (18.50), add free sample row (explicit price = 0), discount = 10, freight = 20 -> Save -> Reload Store from disk -> Export ACTUAL PDF!
  const maplePdfPath = path.join(ARTIFACT_DIR, "Etrady-v030-Maple-EUR-Quote.pdf");
  await wc.executeJavaScript(`(() => {
    const d = window.__etradyApp.state.currentDoc;
    d.currency = "EUR";
    d.incoterm = "FOB";
    d.portOfLoading = "Ningbo";
    d.items[0].name = "Precision Valve ZX-500";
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

  // Reload Store directly from disk to verify persistence across app restart!
  const diskReloaded = new Store(app.getPath("userData"));
  assert.equal(diskReloaded.data.documents.length, 1);
  assert.equal(diskReloaded.data.documents[0].currency, "EUR");
  assert.equal(diskReloaded.data.documents[0].lines[0].quantity, 500);
  assert.equal(diskReloaded.data.documents[0].lines[0].price, 18.5);
  assert.equal(diskReloaded.data.documents[0].lines[1].price, 0);

  // Export ACTUAL PDF binary for Maple EUR Quote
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

  // B6. v0.3.1 E2E Cases 1-3: missing-quantity EF-56, pendingItem flush both directions, and post-spec quantity conflict
  // Case 1: "Please quote AB-12 x 100 pcs, CD-34 x 200 pcs and EF-56." -> EF-56 retained with null qty & manualReview, blocks quote conversion until filled
  await wc.executeJavaScript(`(() => {
    window.__etradyApp.switchView("inquiry");
    document.querySelector("#inquiryRawText").value = "Company: Cedar Sample Co.\\nEmail: buyer@cedar.example\\nPlease quote AB-12 x 100 pcs, CD-34 x 200 pcs and EF-56.";
    window.__etradyApp.state.currentInquiry.sources = [];
    document.querySelector("#inquiryAnalyzeBtn").click();
  })()`);
  await waitFor(wc, `window.__etradyApp.state.currentInquiry?.analysis?.items?.length === 3`);
  const case1Ui = await wc.executeJavaScript(`(() => {
    const a = window.__etradyApp.state.currentInquiry.analysis;
    return {
      items: a.items.map(i => ({ sku: i.sku, qty: i.quantity, missing: i.missingQuantity, modelQuote: i.modelQuote })),
      manualBoxVisible: !document.querySelector("#inquiryManualReviewBox").classList.contains("hidden"),
      manualBoxText: document.querySelector("#inquiryManualReviewBox").textContent,
      missingBadgeCount: document.querySelectorAll("#inquiryItemsTableWrap .badge-warn").length,
    };
  })()`);
  assert.equal(case1Ui.items.length, 3);
  assert.equal(case1Ui.items[2].sku, "EF-56");
  assert.equal(case1Ui.items[2].qty, null);
  assert.equal(case1Ui.items[2].missing, true);
  assert.match(case1Ui.items[2].modelQuote, /EF-56/);
  assert.equal(case1Ui.manualBoxVisible, true);
  assert.match(case1Ui.manualBoxText, /EF-56/);
  assert.ok(case1Ui.missingBadgeCount >= 1);
  await captureWindowPng(win, "v031-inquiry-missing-qty-ef56.png");

  // Attempting to convert to quote while EF-56 has null quantity MUST be blocked both in UI and IPC!
  await wc.executeJavaScript(`document.querySelector("#inquiryConvertToQuoteBtn").click()`);
  await sleep(150);
  const stillOnInquiry = await wc.executeJavaScript(`window.__etradyApp.state.view === "inquiry"`);
  assert.equal(stillOnInquiry, true, "Convert to quote must be blocked when EF-56 is missing quantity");

  const ipcMissingQtyErr = await wc.executeJavaScript(`(() => {
    const a = window.__etradyApp.state.currentInquiry.analysis;
    return window.etrady.run("confirmInquiry", {
      customer: { company: "Cedar Sample Co.", email: "buyer@cedar.example" },
      inquiry: a,
      createQuote: true,
    }).then(() => "UNEXPECTED_SUCCESS").catch(e => e.message);
  })()`);
  assert.match(ipcMissingQtyErr, /缺少采购数量/);

  // User manually fills EF-56 quantity = 75 -> convert to quote succeeds with all 3 items -> fill prices -> export ACTUAL PDF
  await wc.executeJavaScript(`(() => {
    const inp = document.querySelector('[data-inq-item-field="quantity"][data-idx="2"]');
    inp.value = "75";
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#inquiryConvertToQuoteBtn").click();
  })()`);
  await waitFor(wc, `window.__etradyApp.state.view === "order" && window.__etradyApp.state.currentDoc.items.length === 3`);
  const case1QuoteItems = await wc.executeJavaScript(`window.__etradyApp.state.currentDoc.items.map(i => [i.sku, i.quantity, i.unitPrice])`);
  assert.deepEqual(case1QuoteItems, [
    ["AB-12", 100, null],
    ["CD-34", 200, null],
    ["EF-56", 75, null],
  ]);

  const cedarPdfPath = path.join(ARTIFACT_DIR, "Etrady-v031-Three-Models-Quote.pdf");
  await wc.executeJavaScript(`(() => {
    const d = window.__etradyApp.state.currentDoc;
    d.items[0].unitPrice = 10; d.items[0].price = 10;
    d.items[1].unitPrice = 12; d.items[1].price = 12;
    d.items[2].unitPrice = 8; d.items[2].price = 8;
    window.__etradyApp.loadDocumentIntoEditor(d);
  })()`);
  await sleep(120);
  const cedarPdfRes = await wc.executeJavaScript(`window.etrady.run("pdf", { ...window.__etradyApp.state.currentDoc, savePath: ${JSON.stringify(cedarPdfPath)} })`);
  assert.ok(cedarPdfRes.bytes > 3000);
  const cedarPdfInfo = await countPdfPagesAndText(fs.readFileSync(cedarPdfPath));
  assert.match(cedarPdfInfo.text, /AB-12/);
  assert.match(cedarPdfInfo.text, /CD-34/);
  assert.match(cedarPdfInfo.text, /EF-56/);
  assert.match(cedarPdfInfo.text, /4,000\.00/);

  // Case 2: pendingItem flush both orders ("Model: AB-12 / Qty: 100 / Model: CD-34" and "Model: AB-12 / Model: CD-34 / Qty: 200")
  await wc.executeJavaScript(`(() => {
    window.__etradyApp.switchView("inquiry");
    document.querySelector("#inquiryRawText").value = "Company: Cedar Sample Co.\\nModel: AB-12\\nQuantity: 100 pcs\\nModel: CD-34";
    document.querySelector("#inquiryAnalyzeBtn").click();
  })()`);
  await waitFor(wc, `window.__etradyApp.state.currentInquiry?.analysis?.items?.length === 2 && window.__etradyApp.state.currentInquiry.analysis.items[1].sku === "CD-34"`);
  const case2a = await wc.executeJavaScript(`window.__etradyApp.state.currentInquiry.analysis.items.map(i => [i.sku, i.quantity, i.missingQuantity])`);
  assert.deepEqual(case2a, [["AB-12", 100, false], ["CD-34", null, true]]);

  await wc.executeJavaScript(`(() => {
    document.querySelector("#inquiryRawText").value = "Company: Cedar Sample Co.\\nModel: AB-12\\nModel: CD-34\\nQuantity: 200 pcs";
    document.querySelector("#inquiryAnalyzeBtn").click();
  })()`);
  await waitFor(wc, `window.__etradyApp.state.currentInquiry?.analysis?.items?.length === 2 && window.__etradyApp.state.currentInquiry.analysis.items[0].quantity === null && window.__etradyApp.state.currentInquiry.analysis.items[1].quantity === 200`);

  // Case 3: "Model: AB-12 / Quantity: 100 pcs / Specification: red / Quantity: 200 pcs" -> enters itemConflicts, blocks save & quote until user selects 200 pcs
  await wc.executeJavaScript(`(() => {
    document.querySelector("#inquiryRawText").value = "Company: Cedar Sample Co.\\nModel: AB-12\\nQuantity: 100 pcs\\nSpecification: red\\nQuantity: 200 pcs";
    document.querySelector("#inquiryAnalyzeBtn").click();
  })()`);
  await waitFor(wc, `window.__etradyApp.state.currentInquiry?.analysis?.items?.[0]?.conflict === true && window.__etradyApp.state.currentInquiry.analysis.items[0].specification === "red"`);
  const case3Ui = await wc.executeJavaScript(`(() => {
    const a = window.__etradyApp.state.currentInquiry.analysis;
    return {
      draftQty: a.draft.quantity,
      itemQty: a.items[0].quantity,
      spec: a.items[0].specification,
      opts: a.items[0].quantityOptions.map(o => o.quantity),
    };
  })()`);
  assert.equal(case3Ui.draftQty, "");
  assert.equal(case3Ui.itemQty, null);
  assert.equal(case3Ui.spec, "red");
  assert.deepEqual(case3Ui.opts, [100, 200]);

  const case3BlockedErr = await wc.executeJavaScript(`(() => {
    const a = window.__etradyApp.state.currentInquiry.analysis;
    return window.etrady.run("confirmInquiry", {
      customer: { company: "Cedar Sample Co." },
      inquiry: a,
      createQuote: true,
    }).then(() => "UNEXPECTED_SUCCESS").catch(e => e.message);
  })()`);
  assert.match(case3BlockedErr, /冲突/);

  // User clicks "采用 200 pcs" -> converts to quote -> verifies AB-12 / red / 200 -> fills price 15 -> exports PDF
  await wc.executeJavaScript(`(() => {
    document.querySelector('[data-item-resolve="0:1"]').click();
  })()`);
  await waitFor(wc, `window.__etradyApp.state.currentInquiry.analysis.items[0].quantity === 200 && window.__etradyApp.state.currentInquiry.analysis.items[0].conflict === false`);
  await wc.executeJavaScript(`document.querySelector("#inquiryConvertToQuoteBtn").click()`);
  await waitFor(wc, `window.__etradyApp.state.view === "order" && window.__etradyApp.state.currentDoc.items.length === 1 && window.__etradyApp.state.currentDoc.items[0].quantity === 200`);
  const case3QuoteCheck = await wc.executeJavaScript(`window.__etradyApp.state.currentDoc.items[0]`);
  assert.equal(case3QuoteCheck.sku, "AB-12");
  assert.equal(case3QuoteCheck.specification, "red");
  assert.equal(case3QuoteCheck.quantity, 200);
  assert.equal(case3QuoteCheck.unitPrice, null);

  // B6b. v0.3.2 E2E Cases: same SKU with multiple specs (same qty, partial missing qty pipe & multi-line) -> UI -> save -> quote -> ACTUAL PDF
  // v0.3.2-1: "ZX-500 | 100 pcs | EU plug" + "ZX-500 | 100 pcs | US plug" -> BOTH preserved in UI, quote, and PDF
  await wc.executeJavaScript(`(() => {
    window.__etradyApp.switchView("inquiry");
    document.querySelector("#inquiryRawText").value = "Company: Nordic Demo GmbH\\nEmail: procurement@nordic.example\\nZX-500 | 100 pcs | EU plug\\nZX-500 | 100 pcs | US plug";
    window.__etradyApp.state.currentInquiry.sources = [];
    document.querySelector("#inquiryAnalyzeBtn").click();
  })()`);
  await waitFor(wc, `window.__etradyApp.state.currentInquiry?.analysis?.items?.length === 2 && window.__etradyApp.state.currentInquiry.analysis.items[1].specification === "US plug"`);
  const v032SameQtyUi = await wc.executeJavaScript(`window.__etradyApp.state.currentInquiry.analysis.items.map(i => [i.sku, i.specification, i.quantity, Boolean(i.missingQuantity)])`);
  assert.deepEqual(v032SameQtyUi, [
    ["ZX-500", "EU plug", 100, false],
    ["ZX-500", "US plug", 100, false],
  ]);

  await wc.executeJavaScript(`document.querySelector("#inquiryConvertToQuoteBtn").click()`);
  await waitFor(wc, `window.__etradyApp.state.view === "order" && window.__etradyApp.state.currentDoc.items.length === 2 && window.__etradyApp.state.currentDoc.items[1].specification === "US plug"`);
  const v032SameQtyPdfPath = path.join(ARTIFACT_DIR, "Etrady-v032-SameSku-TwoSpecs-SameQty.pdf");
  await wc.executeJavaScript(`(() => {
    const d = window.__etradyApp.state.currentDoc;
    d.items[0].unitPrice = 14; d.items[0].price = 14;
    d.items[1].unitPrice = 15; d.items[1].price = 15;
    window.__etradyApp.loadDocumentIntoEditor(d);
  })()`);
  await sleep(120);
  const v032SameQtyPdfRes = await wc.executeJavaScript(`window.etrady.run("pdf", { ...window.__etradyApp.state.currentDoc, savePath: ${JSON.stringify(v032SameQtyPdfPath)} })`);
  assert.ok(v032SameQtyPdfRes.bytes > 3000);
  const v032SameQtyPdfInfo = await countPdfPagesAndText(fs.readFileSync(v032SameQtyPdfPath));
  assert.match(v032SameQtyPdfInfo.text, /ZX-500/);
  assert.match(v032SameQtyPdfInfo.text, /EU plug/);
  assert.match(v032SameQtyPdfInfo.text, /US plug/);
  assert.match(v032SameQtyPdfInfo.text, /2,900\.00/);
  assert.doesNotMatch(v032SameQtyPdfInfo.text, /FCA Shenzhen/, "Empty incoterm must not fabricate FCA Shenzhen in PDF clauses");

  // v0.3.2-2: "ZX-500 | 100 pcs | EU plug" + "ZX-500 | US plug" -> US plug retained as null qty, quote blocked, save-only succeeds, then fill 60 -> quote -> PDF
  await wc.executeJavaScript(`(() => {
    window.__etradyApp.switchView("inquiry");
    document.querySelector("#inquiryRawText").value = "Company: Nordic Demo GmbH\\nEmail: procurement@nordic.example\\nZX-500 | 100 pcs | EU plug\\nZX-500 | US plug";
    window.__etradyApp.state.currentInquiry.sources = [];
    document.querySelector("#inquiryAnalyzeBtn").click();
  })()`);
  await waitFor(wc, `window.__etradyApp.state.currentInquiry?.analysis?.items?.length === 2 && window.__etradyApp.state.currentInquiry.analysis.items[1].quantity === null`);
  const v032PartialUi = await wc.executeJavaScript(`(() => {
    const a = window.__etradyApp.state.currentInquiry.analysis;
    return {
      items: a.items.map(i => ({ sku: i.sku, spec: i.specification, qty: i.quantity, missing: i.missingQuantity })),
      manualText: document.querySelector("#inquiryManualReviewBox").textContent,
      manualVisible: !document.querySelector("#inquiryManualReviewBox").classList.contains("hidden"),
    };
  })()`);
  assert.deepEqual(v032PartialUi.items, [
    { sku: "ZX-500", spec: "EU plug", qty: 100, missing: false },
    { sku: "ZX-500", spec: "US plug", qty: null, missing: true },
  ]);
  assert.equal(v032PartialUi.manualVisible, true);
  assert.match(v032PartialUi.manualText, /ZX-500（US plug）/);
  await captureWindowPng(win, "v032-inquiry-same-sku-partial-missing.png");

  // Direct convert to quote MUST be blocked in UI and IPC
  await wc.executeJavaScript(`document.querySelector("#inquiryConvertToQuoteBtn").click()`);
  await sleep(150);
  assert.equal(await wc.executeJavaScript(`window.__etradyApp.state.view === "inquiry"`), true);
  const v032PartialIpcErr = await wc.executeJavaScript(`(() => {
    const a = window.__etradyApp.state.currentInquiry.analysis;
    return window.etrady.run("confirmInquiry", {
      customer: { company: "Nordic Demo GmbH", email: "procurement@nordic.example" },
      inquiry: a,
      createQuote: true,
    }).then(() => "UNEXPECTED_SUCCESS").catch(e => e.message);
  })()`);
  assert.match(v032PartialIpcErr, /ZX-500（US plug）/);

  // Save inquiry archive ONLY (createQuote: false) MUST succeed and keep US plug with null qty
  const inqCountBefore = store.data.inquiries.length;
  await wc.executeJavaScript(`document.querySelector("#inquirySaveOnlyBtn").click()`);
  await waitFor(wc, `window.__etradyApp.state.inquiries.length > ${inqCountBefore}`);
  const savedPartialInq = store.data.inquiries[0];
  assert.equal(savedPartialInq.items.length, 2);
  assert.equal(savedPartialInq.items[1].spec || savedPartialInq.items[1].specification, "US plug");
  assert.equal(savedPartialInq.items[1].quantity, null);

  // User fills US plug = 60 -> convert to quote succeeds -> fill prices -> export ACTUAL PDF
  await wc.executeJavaScript(`(() => {
    const inp = document.querySelector('[data-inq-item-field="quantity"][data-idx="1"]');
    inp.value = "60";
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#inquiryConvertToQuoteBtn").click();
  })()`);
  await waitFor(wc, `window.__etradyApp.state.view === "order" && window.__etradyApp.state.currentDoc.items.length === 2 && window.__etradyApp.state.currentDoc.items[1].quantity === 60`);
  const v032PartialPdfPath = path.join(ARTIFACT_DIR, "Etrady-v032-SameSku-PartialMissing-Resolved.pdf");
  await wc.executeJavaScript(`(() => {
    const d = window.__etradyApp.state.currentDoc;
    d.items[0].unitPrice = 14; d.items[0].price = 14;
    d.items[1].unitPrice = 16; d.items[1].price = 16;
    window.__etradyApp.loadDocumentIntoEditor(d);
  })()`);
  await sleep(120);
  const v032PartialPdfRes = await wc.executeJavaScript(`window.etrady.run("pdf", { ...window.__etradyApp.state.currentDoc, savePath: ${JSON.stringify(v032PartialPdfPath)} })`);
  assert.ok(v032PartialPdfRes.bytes > 3000);
  const v032PartialPdfInfo = await countPdfPagesAndText(fs.readFileSync(v032PartialPdfPath));
  assert.match(v032PartialPdfInfo.text, /EU plug/);
  assert.match(v032PartialPdfInfo.text, /US plug/);
  assert.match(v032PartialPdfInfo.text, /2,360\.00/);

  // v0.3.2-3: Multi-line "Model: AB-12 / Qty: 100 / Spec: red / Model: AB-12 / Spec: blue" -> no false spec conflict, fill 40 -> quote has both red & blue
  await wc.executeJavaScript(`(() => {
    window.__etradyApp.switchView("inquiry");
    document.querySelector("#inquiryRawText").value = "Company: Nordic Demo GmbH\\nModel: AB-12\\nQuantity: 100 pcs\\nSpecification: red\\nModel: AB-12\\nSpecification: blue";
    window.__etradyApp.state.currentInquiry.sources = [];
    document.querySelector("#inquiryAnalyzeBtn").click();
  })()`);
  await waitFor(wc, `window.__etradyApp.state.currentInquiry?.analysis?.items?.length === 2 && window.__etradyApp.state.currentInquiry.analysis.items[1].specification === "blue"`);
  const v032MultiLineUi = await wc.executeJavaScript(`(() => {
    const a = window.__etradyApp.state.currentInquiry.analysis;
    return {
      specConflict: Boolean(a.fields?.specification?.unresolvedConflict),
      items: a.items.map(i => [i.sku, i.specification, i.quantity, Boolean(i.missingQuantity)]),
    };
  })()`);
  assert.equal(v032MultiLineUi.specConflict, false, "Multi-line distinct specs must not trigger false field-level spec conflict");
  assert.deepEqual(v032MultiLineUi.items, [
    ["AB-12", "red", 100, false],
    ["AB-12", "blue", null, true],
  ]);
  await wc.executeJavaScript(`(() => {
    const inp = document.querySelector('[data-inq-item-field="quantity"][data-idx="1"]');
    inp.value = "40";
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#inquiryConvertToQuoteBtn").click();
  })()`);
  await waitFor(wc, `window.__etradyApp.state.view === "order" && window.__etradyApp.state.currentDoc.items.length === 2 && window.__etradyApp.state.currentDoc.items[1].specification === "blue" && window.__etradyApp.state.currentDoc.items[1].quantity === 40`);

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
    v032SameSkuTwoSpecsSameQty: rasterizeActualPdfToPngs(v032SameQtyPdfPath, "v032-actual-pdf-same-sku-same-qty", 1),
    v032SameSkuPartialMissingResolved: rasterizeActualPdfToPngs(v032PartialPdfPath, "v032-actual-pdf-same-sku-partial", 1),
    tierQuote: rasterizeActualPdfToPngs(tierPdfPath, "v030-actual-pdf-tier", 1),
    zhCiEmerald: rasterizeActualPdfToPngs(zhCiPdfPath, "v030-actual-pdf-ci-zh", 1),
    longTable26: rasterizeActualPdfToPngs(longPdfPath, "v030-actual-pdf-long26", 3),
    packingMixed: rasterizeActualPdfToPngs(packingPdfPath, "v030-actual-pdf-packing-mixed", 1),
  };

  // Simulated WTransor 0.1.9 test (clearly marked as local simulated WhatsApp Web harness, NOT live QR login)
  // Also verifies v0.3.3 AI Settings UI (DeepSeek preset, live resolved endpoint preview, same-origin secret preservation, cross-origin guard)
  // and BOTH Ollama native (/api/chat) + OpenAI-compatible Base URL (/v1/ -> /v1/chat/completions) + HTTP 404 hint!
  await wc.executeJavaScript(`(() => {
    window.__etradyApp.switchView("ai-settings");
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
      version: "0.3.3",
      cleanWorkspaceZeroDemoPollution: true,
      mapleZeroFabricationVerified: true,
      sameSkuConflictBlockedAndResolved: true,
      missingPricePdfGateVerified: true,
      zeroPriceSampleAndReloadVerified: true,
      singleLineMultiProductChatVerified: true,
      v031Case1MissingEf56BlockedAndResolved: true,
      v031Case2PendingFlushBothOrdersVerified: true,
      v031Case3PostSpecConflictBlockedAndResolved: true,
      v032SameSkuTwoSpecsSameQtyPdfVerified: true,
      v032SameSkuPartialMissingArchiveAndPdfVerified: true,
      v032MultiLineTwoSpecsPartialMissingVerified: true,
      v033EndpointResolutionSecretPreservationAnd404HintVerified: true,
      csvPreviewVerified: true,
      actualPdfPages: {
        mapleEurQuote: maplePdfInfo.numPages,
        v032SameSkuTwoSpecsSameQty: v032SameQtyPdfInfo.numPages,
        v032SameSkuPartialMissingResolved: v032PartialPdfInfo.numPages,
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
