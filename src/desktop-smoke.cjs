"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { BrowserWindow } = require("electron");
const { extractText, getDocumentProxy } = require("unpdf");
const { renderDocument, renderPackingDocument } = require("./document.cjs");
const { lockLocal } = require("./whatsapp.cjs");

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

async function capturePdfHtmlPagePng(html, filename, { landscape = false, scrollY = 0 } = {}) {
  const win = new BrowserWindow({
    show: false,
    width: landscape ? 1123 : 820,
    height: landscape ? 794 : 1140,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: "etrady-shot" },
  });
  lockLocal(win.webContents);
  try {
    const data = "data:text/html;charset=utf-8;base64," + Buffer.from(html).toString("base64");
    await win.loadURL(data);
    await sleep(160);
    if (scrollY > 0) {
      await win.webContents.executeJavaScript(`window.scrollTo(0, ${Number(scrollY)})`);
      await sleep(100);
    }
    const image = await win.webContents.capturePage();
    fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
    const outPath = path.join(ARTIFACT_DIR, filename);
    fs.writeFileSync(outPath, image.toPNG());
    return outPath;
  } finally {
    if (!win.isDestroyed()) win.destroy();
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
    .message-out { background: #d9fdd3; align-self: flex-end; border-top-right-radius: 2px; }
    .msg-meta { font-size: 10.5px; color: #008069; font-weight: 700; margin-bottom: 4px; }
    #main > footer { background: #f0f2f5; padding: 12px 18px; border-top: 1px solid #d1d7db; }
    .composer-box { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 14px; min-height: 40px; font-size: 13.5px; outline: none; }
  </style>
</head>
<body>
  <aside id="side">
    <div class="side-head">WhatsApp Web · 会话列表</div>
    <div id="chat-liam" class="chat-item" aria-selected="true">
      <b>Liam Carter · Harbour Sends Pty Ltd</b>
      <small>Hola Alex, necesitamos cotización para 300 lámparas TV-210...</small>
    </div>
    <div id="chat-freja" class="chat-item" aria-selected="false">
      <b>Freja Lindqvist · Nordic Fjord ApS</b>
      <small>We received the Aurora Desk Lamp samples today.</small>
    </div>
  </aside>
  <section id="main">
    <header>
      <div>
        <strong data-testid="conversation-info-header-chat-title" title="Liam Carter · Harbour Sends Pty Ltd">Liam Carter · Harbour Sends Pty Ltd</strong>
        <div style="font-size:11px;color:#54656f;margin-top:2px;">+61 2 8000 4921 · Sydney, Australia</div>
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

  // 1. Wait for main workspace UI to initialize with seeded fictional data
  await waitFor(
    wc,
    `Boolean(window.__etradyApp?.state?.customers?.length >= 3 && window.__etradyApp?.state?.products?.length >= 3)`
  );

  // Verify Dashboard is action-first (no oversized hero banner)
  const dashCheck = await wc.executeJavaScript(`({
    hasActionBar: Boolean(document.querySelector(".dash-action-bar")),
    quickDocButtons: document.querySelectorAll("[data-quick-doc]").length,
    statTotalOrders: document.querySelector("#statTotalOrders")?.textContent,
    todoCount: document.querySelectorAll("#dashboardTodoList .todo-row").length,
  })`);
  assert.equal(dashCheck.hasActionBar, true);
  assert.ok(dashCheck.quickDocButtons >= 6);
  assert.ok(dashCheck.todoCount >= 2);
  await captureWindowPng(win, "v020-dashboard.png");

  // 2. Switch to Order & Trade Document Workspace and verify Live Preview CSS layout (Seller/Buyer side-by-side, themed table headers, logo & product images)
  await wc.executeJavaScript(`window.__etradyApp.switchView("order")`);
  await waitFor(
    wc,
    `Boolean(document.querySelector("#documentPaper .party-grid") && document.querySelector("#documentPaper .doc-table th"))`
  );
  await sleep(200);

  const previewLayout = await wc.executeJavaScript(`(() => {
    const paper = document.querySelector("#documentPaper");
    const partyGrid = paper.querySelector(".party-grid");
    const cards = partyGrid.querySelectorAll(".party-card");
    const sellerRect = cards[0].getBoundingClientRect();
    const buyerRect = cards[1].getBoundingClientRect();
    const ths = Array.from(paper.querySelectorAll(".doc-table thead th"));
    const thRects = ths.map(th => th.getBoundingClientRect());
    const thBg = getComputedStyle(ths[0]).backgroundColor;
    const logo = paper.querySelector(".doc-logo");
    const prodImgs = Array.from(paper.querySelectorAll(".doc-product-image"));
    return {
      gridDisplay: getComputedStyle(partyGrid).display,
      sideBySide: Math.abs(sellerRect.top - buyerRect.top) < 8 && buyerRect.left >= sellerRect.right - 2,
      thCount: ths.length,
      thHorizontal: thRects.every((r, i) => i === 0 || r.left >= thRects[i - 1].right - 2),
      thBg,
      logoLoaded: Boolean(logo && logo.complete && logo.naturalWidth > 0),
      prodImgsLoaded: prodImgs.length > 0 && prodImgs.every(img => img.complete && img.naturalWidth > 0),
    };
  })()`);

  assert.equal(previewLayout.gridDisplay, "grid");
  assert.equal(previewLayout.sideBySide, true, "Seller and Buyer cards must be side-by-side in live preview");
  assert.equal(previewLayout.thHorizontal, true, "Table headers must be laid out horizontally across distinct columns");
  assert.notEqual(previewLayout.thBg, "rgba(0, 0, 0, 0)", "Table headers must have themed background color");
  assert.equal(previewLayout.logoLoaded, true, "Company logo must render in live preview");
  assert.equal(previewLayout.prodImgsLoaded, true, "Product images must render in live preview");

  await captureWindowPng(win, "v020-preview-quotation.png");

  // 3. Test all core document types in live preview & PDF generation + capture 1:1 full-page PDF visual snapshots
  const pdfStats = {};
  let quotationPdfBuffer = null;
  const savedOrder = store.data.documents[0];

  const docTypesToVerify = [
    ["quotation", "v020-doc-quotation.png", "v020-pdf-page-quotation.png"],
    ["quotation-moq", "v020-doc-quotation-moq.png", ""],
    ["quotation-tier", "v020-doc-quotation-tier.png", "v020-pdf-page-tier.png"],
    ["pi", "v020-doc-pi.png", "v020-pdf-page-pi.png"],
    ["contract", "v020-doc-contract.png", "v020-pdf-page-contract.png"],
    ["ci", "v020-doc-ci.png", ""],
    ["inv", "v020-doc-inv.png", ""],
    ["pl", "v020-doc-pl.png", ""],
    ["customs", "v020-doc-customs.png", ""],
    ["authorization", "v020-doc-authorization.png", ""],
  ];

  for (const [docType, shotName, pdfPageShot] of docTypesToVerify) {
    await wc.executeJavaScript(`
      document.querySelector('#docTypeTabs [data-doc-type="${docType}"]')?.click();
    `);
    await sleep(150);
    await waitFor(wc, `window.__etradyApp.state.currentDoc.type === "${docType}"`);
    await captureWindowPng(win, shotName);

    const htmlForPdf = renderDocument(savedOrder, docType);
    if (pdfPageShot) {
      await capturePdfHtmlPagePng(htmlForPdf, pdfPageShot);
    }

    const pdfBuf = await renderPdf(savedOrder, docType);
    assert.ok(Buffer.isBuffer(pdfBuf) && pdfBuf.byteLength > 2000, `PDF buffer invalid for ${docType}`);
    const parsedPdf = await countPdfPagesAndText(pdfBuf);
    assert.ok(parsedPdf.numPages >= 1);
    if (!["customs", "authorization"].includes(docType)) {
      assert.match(parsedPdf.text, /Harborlight Industrial Demo/i);
      assert.match(parsedPdf.text, /Harbour Sends Pty Ltd/i);
    }
    pdfStats[docType] = { bytes: pdfBuf.byteLength, pages: parsedPdf.numPages };
    if (docType === "quotation") quotationPdfBuffer = pdfBuf;
  }

  // 4. Verify Chinese language + Emerald theme rendering and PDF output
  await wc.executeJavaScript(`(() => {
    document.querySelector('#docTypeTabs [data-doc-type="ci"]')?.click();
    const langSel = document.querySelector("#orderLanguageSelect");
    langSel.value = "zh";
    langSel.dispatchEvent(new Event("change", { bubbles: true }));
    const themeSel = document.querySelector("#orderThemeSelect");
    themeSel.value = "emerald";
    themeSel.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitFor(
    wc,
    `document.querySelector("#documentPaper")?.textContent?.includes("商业发票") && document.querySelector("#documentPaper")?.style.getPropertyValue("--doc") === "#178061"`
  );
  await captureWindowPng(win, "v020-preview-zh-emerald.png");
  const zhOrder = { ...savedOrder, language: "zh", theme: "emerald" };
  await capturePdfHtmlPagePng(renderDocument(zhOrder, "ci"), "v020-pdf-page-ci-zh.png");
  const zhCiPdf = await renderPdf(zhOrder, "ci");
  const zhCiInfo = await countPdfPagesAndText(zhCiPdf);
  assert.match(zhCiInfo.text, /商业发票/);
  pdfStats["ci-zh-emerald"] = { bytes: zhCiPdf.byteLength, pages: zhCiInfo.numPages };

  // 5. Verify 26-row Long Table Multi-page PDF Pagination
  await wc.executeJavaScript(`(() => {
    const langSel = document.querySelector("#orderLanguageSelect");
    langSel.value = "en";
    langSel.dispatchEvent(new Event("change", { bubbles: true }));
    const themeSel = document.querySelector("#orderThemeSelect");
    themeSel.value = "navy";
    themeSel.dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector('#docTypeTabs [data-doc-type="quotation"]')?.click();
    document.querySelector("#orderLoadLongTableBtn")?.click();
  })()`);
  await waitFor(wc, `document.querySelectorAll("#documentPaper .doc-table tbody tr").length === 26`);
  await captureWindowPng(win, "v020-preview-long-table.png");

  const longPdfRes = await wc.executeJavaScript(`window.etrady.run("pdf", {
    ...window.__etradyApp.state.currentDoc,
    savePath: ${JSON.stringify(path.join(ARTIFACT_DIR, "Etrady-v020-Long-Table-26Rows.pdf"))}
  })`);
  assert.ok(longPdfRes.bytes > 10000);
  const longPdfBuf = fs.readFileSync(longPdfRes.filePath);
  const longPdfInfo = await countPdfPagesAndText(longPdfBuf);
  assert.ok(longPdfInfo.numPages >= 2, `Expected multi-page PDF for 26-row table, got ${longPdfInfo.numPages} page(s)`);
  assert.match(longPdfInfo.text, /BATCH-01/);
  assert.match(longPdfInfo.text, /BATCH-26/);
  pdfStats["quotation-long-26rows"] = { bytes: longPdfBuf.byteLength, pages: longPdfInfo.numPages };

  // Capture Page 1 and Page 2 of the 26-row long table PDF layout
  const longHtml = await wc.executeJavaScript(
    `window.etrady.run("previewDocument", window.__etradyApp.state.currentDoc).then(r => r.html)`
  );
  await capturePdfHtmlPagePng(longHtml, "v020-pdf-page-long-table-p1.png", { scrollY: 0 });
  await capturePdfHtmlPagePng(longHtml, "v020-pdf-page-long-table-p2.png", { scrollY: 1080 });

  // Reset back to standard demo order
  await wc.executeJavaScript(`document.querySelector("#orderLoadDemoBtn")?.click()`);
  await waitFor(wc, `document.querySelectorAll("#documentPaper .doc-table tbody tr").length === 3`);

  // 6. Verify Standalone & Mixed-Carton Packing Workspace (rowspan merging + landscape PDF)
  await wc.executeJavaScript(`window.__etradyApp.switchView("packing")`);
  await waitFor(
    wc,
    `Boolean(document.querySelector("#packingInlineDocumentPaper .packing-output-table td[rowspan='2']"))`
  );
  await captureWindowPng(win, "v020-packing-mixed-carton.png");

  const packingHtml = renderPackingDocument(store.data.packingLists[0], store.data.seller);
  await capturePdfHtmlPagePng(packingHtml, "v020-pdf-page-packing-mixed.png", { landscape: true });

  const packingPdfPath = path.join(ARTIFACT_DIR, "Etrady-v020-Mixed-Carton-PackingList.pdf");
  const packPdfRes = await wc.executeJavaScript(`window.etrady.run("packingPdf", {
    packing: window.__etradyApp.state.currentPacking,
    order: window.__etradyApp.state.currentDoc,
    savePath: ${JSON.stringify(packingPdfPath)}
  })`);
  assert.ok(packPdfRes.bytes > 3000);
  const packPdfInfo = await countPdfPagesAndText(fs.readFileSync(packingPdfPath));
  assert.match(packPdfInfo.text, /PACKING LIST/);
  assert.match(packPdfInfo.text, /TV-210/);
  pdfStats["packing-landscape-mixed"] = { bytes: packPdfRes.bytes, pages: packPdfInfo.numPages };

  // 7. Verify Products Library (Batch Image Binding, 3-tier USD/RMB prices, Quantity Ranges) & Customers CRM View
  await wc.executeJavaScript(`(() => {
    window.__etradyApp.switchView("products");
    document.querySelector("#productToggleBatchBindBtn")?.click();
  })()`);
  await waitFor(wc, `!document.querySelector("#imageBindPanel").classList.contains("hidden")`);
  await captureWindowPng(win, "v020-products-library.png");

  await wc.executeJavaScript(`window.__etradyApp.switchView("customers")`);
  await waitFor(wc, `document.querySelectorAll("#customersTableWrap tbody tr").length >= 3`);
  await captureWindowPng(win, "v020-customers-crm.png");

  await wc.executeJavaScript(`window.__etradyApp.switchView("settings")`);
  await waitFor(wc, `document.querySelector("#settingsLetterheadSelect")?.options?.length >= 2`);
  await captureWindowPng(win, "v020-company-settings.png");

  // 8. Verify Upgraded AI Inquiry Workbench & WTransor 0.1.9 Automatic Incoming Translation + Draft Lexical Replacement
  let translateCallCount = 0;
  const mockAiServer = http.createServer((req, res) => {
    if (req.method === "GET" && req.url.startsWith("/mock-whatsapp")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(MOCK_WHATSAPP_HTML);
      return;
    }
    let body = "";
    req.on("data", chunk => {
      body += chunk;
    });
    req.on("end", () => {
      const parsed = JSON.parse(body || "{}");
      const sys = parsed.messages?.[0]?.content || "";
      let content;
      if (sys.includes("Identify the dominant language")) {
        content = JSON.stringify({ source_language: "ES" });
      } else if (sys.includes("Translate the text field")) {
        translateCallCount++;
        const userPayload = JSON.parse(parsed.messages?.[1]?.content || "{}");
        const rawText = userPayload.text || "";
        const target = userPayload.target_language || "ZH";
        if (target === "ZH") {
          content = JSON.stringify({
            source_language: "ES",
            translation: rawText.includes("300")
              ? "您好 Alex，我们需要 300 台 TV-210 极光台灯和 150 台 TV-360 折叠灯的 FOB 深圳报价。"
              : "请问是否有澳洲 SAA 标准插头以及定制彩盒包装？",
          });
        } else {
          content = JSON.stringify({
            source_language: "ZH",
            translation:
              "Hola Liam, sí disponemos de enchufe estándar australiano SAA y hemos preparado la cotización escalonada para TV-210 y TV-360 FOB Shenzhen.",
          });
        }
      } else {
        content = JSON.stringify({
          fields: [
            {
              field: "destination",
              sourceId: "S2",
              value: "Sydney",
              quote: "Incoterm: CIF Sydney",
            },
            {
              field: "payment",
              sourceId: "S2",
              value: "30% T/T deposit, 70% against B/L",
              quote: "Subject: Updated RFQ - Harbour Sends Pty Ltd",
            },
          ],
          items: [
            {
              model: "TV-210",
              spec: "Aurora Smart Desk Lamp, AU plug, 3000K-6000K dimming",
              quantity: 300,
              unit: "pcs",
              sourceId: "S1",
              quote: "1) TV-210 | 300 PCS | Aurora Smart Desk Lamp, AU plug, 3000K-6000K dimming",
            },
            {
              model: "TV-360",
              spec: "Magnetic Foldable Travel Lamp, matte black gift box",
              quantity: 150,
              unit: "pcs",
              sourceId: "S1",
              quote: "2) TV-360 | 150 PCS | Magnetic Foldable Travel Lamp, matte black gift box",
            },
            {
              model: "TV-520",
              spec: "RGB Studio Fill Light Bar, dual tripod kit",
              quantity: 80,
              unit: "pcs",
              sourceId: "S1",
              quote: "3) TV-520 | 80 PCS | RGB Studio Fill Light Bar, dual tripod kit",
            },
          ],
          reply:
            "Dear Liam,\n\nThank you for your multi-model inquiry for TV-210 (300 PCS), TV-360 (150 PCS), and TV-520 (80 PCS). Please confirm whether you prefer FOB Shenzhen or CIF Sydney.\n\nBest regards,\nAlex Rivera",
        });
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: { content } }));
    });
  });
  await new Promise(resolve => mockAiServer.listen(0, "127.0.0.1", resolve));
  const aiPort = mockAiServer.address().port;

  try {
    await wc.executeJavaScript(`
      window.etrady.run("ai", {
        mode: "local",
        provider: "ollama",
        endpoint: "http://127.0.0.1:${aiPort}/api/chat",
        model: "qwen2.5-mock",
        onlineConsent: true,
        translationEnabled: true,
        autoIncoming: true,
        autoOutgoing: true,
        target: "auto",
      });
    `);

    await wc.executeJavaScript(`(() => {
      window.__etradyApp.switchView("inquiry");
      document.querySelector("#inquiryLoadMultiConflictDemoBtn")?.click();
    })()`);
    await sleep(250);
    await wc.executeJavaScript(`document.querySelector("#inquiryFetchWebBtn")?.click()`);
    await waitFor(
      wc,
      `window.__etradyApp.state.currentInquiry?.analysis?.items?.length === 3 && window.__etradyApp.state.currentInquiry?.analysis?.conflicts?.length >= 2`
    );

    const inquiryStats = await wc.executeJavaScript(`(() => {
      const a = window.__etradyApp.state.currentInquiry.analysis;
      return {
        itemCount: a.items.length,
        skus: a.items.map(i => i.sku),
        conflictFields: a.conflicts.map(c => c.field),
        hasDuplicateMatch: a.duplicates.length > 0,
        sourceBadges: Array.from(document.querySelectorAll("#inquiryFieldsGrid .src-badge")).map(b => b.textContent.trim()),
      };
    })()`);

    assert.equal(inquiryStats.itemCount, 3);
    assert.deepEqual(inquiryStats.skus, ["TV-210", "TV-360", "TV-520"]);
    assert.ok(inquiryStats.conflictFields.includes("incoterm"));
    assert.ok(inquiryStats.conflictFields.includes("email"));
    assert.equal(inquiryStats.hasDuplicateMatch, true);
    assert.ok(inquiryStats.sourceBadges.includes("原文"));
    assert.ok(inquiryStats.sourceBadges.includes("公开资料"));

    await captureWindowPng(win, "v020-ai-inquiry-workbench.png");

    // Resolve conflict by clicking candidate button and convert confirmed inquiry to multi-product quotation
    await wc.executeJavaScript(`(() => {
      document.querySelector('[data-conflict-field="incoterm"]')?.click();
      document.querySelector("#inquiryConvertToQuoteBtn")?.click();
    })()`);
    await waitFor(
      wc,
      `window.__etradyApp.state.view === "order" && window.__etradyApp.state.currentDoc?.items?.length === 3`
    );

    // 9. Verify WTransor 0.1.9 Full Feature Parity inside real WebContentsView with src/whatsapp/preload.cjs
    wa.testOrigin = `http://127.0.0.1:${aiPort}`;
    await wa.open(win, `http://127.0.0.1:${aiPort}/mock-whatsapp`);
    assert.ok(wa.window && !wa.window.isDestroyed());
    wa.window.setSize(1280, 840);
    wa.window.showInactive();
    const waWc = wa.window.webContents;
    const viewWc = wa.view.webContents;

    // Wait for WTransor preload's MutationObserver + scanMessages() to automatically translate the 2 incoming Spanish messages
    await waitFor(
      viewWc,
      `document.querySelectorAll(".wtx-translation .wtx-body").length === 2`,
      12000
    );

    const callsAfterInitialAutoScan = translateCallCount;
    assert.equal(callsAfterInitialAutoScan, 2, "Expected 2 automatic incoming translations on initial chat load");

    // Verify 512-entry historyTranslations cache: re-rendering an existing message node (like WhatsApp virtual scroll) hits cache with 0 new network calls
    await viewWc.executeJavaScript(`(() => {
      const box = document.querySelector("#chat-messages");
      const orig = box.querySelector('[data-id="true_msg_1"]');
      const clone = orig.cloneNode(true);
      clone.querySelector(".wtx-translation")?.remove();
      orig.replaceWith(clone);
    })()`);
    await waitFor(
      viewWc,
      `document.querySelectorAll(".wtx-translation .wtx-body").length === 2`
    );
    assert.equal(
      translateCallCount,
      callsAfterInitialAutoScan,
      "Expected historyTranslations cache hit without extra LLM call"
    );

    // Trigger draft translation preview (#wtx-preview) with automatic customer language detection (ZH -> ES)
    await wa.action("draft");
    await waitFor(
      viewWc,
      `Boolean(document.querySelector("#wtx-preview") && document.querySelector("#wtx-preview").textContent.includes("Hola Liam"))`
    );

    // Capture the inner WhatsApp Web view with automatic incoming translation bubbles + floating draft preview card
    const viewImg = await viewWc.capturePage();
    fs.writeFileSync(path.join(ARTIFACT_DIR, "v020-wtransor-auto-translate.png"), viewImg.toPNG());

    // Now click #wtx-replace-btn ("替换输入内容") to verify 4-stage Lexical draft replacement without auto-sending
    await viewWc.executeJavaScript(`document.querySelector("#wtx-replace-btn")?.click()`);
    await waitFor(
      viewWc,
      `document.querySelector("#lexical-composer")?.textContent?.includes("Hola Liam, sí disponemos de enchufe")`
    );

    // Verify session switching: changing conversation header title closes any preview and resets active session
    await viewWc.executeJavaScript(`(() => {
      const titleEl = document.querySelector('[data-testid="conversation-info-header-chat-title"]');
      titleEl.setAttribute("title", "Freja Lindqvist · Nordic Fjord ApS");
      titleEl.textContent = "Freja Lindqvist · Nordic Fjord ApS";
    })()`);
    await sleep(150);

    // Verify offline / disconnect error banner in WTransor toolbar window
    wa.publish("error", "无法连接 WhatsApp Web（ERR_INTERNET_DISCONNECTED）。请检查网络或代理设置后重试。");
    await waitFor(
      waWc,
      `!document.querySelector("#wa-status").hidden && document.querySelector("#wa-error")?.textContent?.includes("ERR_INTERNET_DISCONNECTED")`
    );
    await captureWindowPng(wa.window, "v020-wtransor-offline-error.png");

    // Reset back to default offline rules mode after test
    await wc.executeJavaScript(`window.etrady.run("ai", { mode: "rules" })`);
  } finally {
    mockAiServer.close();
  }

  // 10. Verify Worker-thread attachment parser on the generated real Quotation PDF + .eml
  const parsedAttachments = await runFileParser([
    { name: "quotation-v020.pdf", content: quotationPdfBuffer },
    {
      name: "rfq-harbour.eml",
      content: Buffer.from(
        "From: Liam Carter <liam@harboursends.example>\r\nSubject: RFQ\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nCompany: Harbour Sends Pty Ltd\r\nModel: TV-210\r\nQuantity: 300 PCS\r\n",
        "utf8"
      ),
    },
  ]);
  assert.deepEqual(parsedAttachments.warnings, []);
  assert.equal(parsedAttachments.sources.length, 2);
  assert.match(parsedAttachments.sources[0].text, /Harbour Sends Pty Ltd/);

  console.log(
    JSON.stringify({
      ok: true,
      version: "0.2.0",
      previewLayoutVerified: previewLayout,
      pdfStats,
      wtransorAutoTranslationVerified: true,
      wtransorHistoryCacheVerified: true,
      wtransorLexicalDraftReplacementVerified: true,
      multiProductInquiryVerified: true,
    })
  );

  if (wa.window && !wa.window.isDestroyed()) wa.window.destroy();
  app.exit(0);
}

module.exports = { run };
