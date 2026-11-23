"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(wc, expr, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await wc.executeJavaScript(expr);
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(60);
  }
  throw new Error("Timed out waiting for renderer condition: " + expr + (lastError ? " (" + lastError.message + ")" : ""));
}

async function run({ app, win, store, wa, renderPdf, runFileParser }) {
  const wc = win.webContents;

  // 1. Wait for main workspace UI to initialize
  await waitFor(wc, `Boolean(document.querySelector("#app .hero h1"))`);

  // 2. Load fictional demo suite via UI button
  await wc.executeJavaScript(`document.querySelector('button[data-action="demo-suite"]').click()`);
  await waitFor(wc, `workspace?.customers?.length === 2 && workspace?.products?.length === 2 && Boolean(workspace?.seller?.company)`);
  assert.equal(store.data.seller.company, "Harborlight Industrial Demo Co., Ltd.");
  assert.equal(store.data.customers.length, 2);
  assert.equal(store.data.products.length, 2);

  // 3. Navigate to AI Inquiry Workbench, load fictional inquiry + public company source, verify extraction
  await wc.executeJavaScript(`document.querySelector('[data-view="inquiry"]').click()`);
  await waitFor(wc, `view === "inquiry"`);
  await wc.executeJavaScript(`document.querySelector('button[data-action="example"]').click()`);
  await waitFor(wc, `analysis && inquiry.fields.company === "Northshore Sample Trading Ltd" && inquiry.items.length === 1`);

  // Add offline public company excerpt with URL to verify source attribution (original vs public)
  await wc.executeJavaScript(`
    document.querySelector("#public-url").value = "https://northshore.example/company-registry";
    document.querySelector("#public-url").dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#public-excerpt").value = "Company: Northshore Sample Trading Ltd\\nRegistration number: CA-BC-DEMO-2048\\nAddress: 420 Fake Waterfront Rd, Vancouver";
    document.querySelector("#public-excerpt").dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector('button[data-action="add-public"]').click();
  `);
  await waitFor(wc, `inquiry.fields.registration === "CA-BC-DEMO-2048" && analysis.groups.registration.options[0]?.method === "public"`);

  // Link duplicate customer suggestion, confirm review checkbox, and save inquiry
  await wc.executeJavaScript(`
    document.querySelector('button[data-action="link-customer"]').click();
    const box = document.querySelector("#review-confirm");
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector('button[data-action="save-inquiry"]').click();
  `);
  await waitFor(wc, `Boolean(inquiry.id) && workspace.inquiries.length === 1`);
  assert.equal(store.data.inquiries.length, 1);
  assert.equal(store.data.inquiries[0].fields.model, "ST-220");

  // 4. Convert confirmed inquiry to Quotation draft and save document
  await wc.executeJavaScript(`document.querySelector('button[data-action="quote-from-inquiry"]').click()`);
  await waitFor(wc, `view === "documents" && order.lines.length === 1 && order.lines[0].price === 12.5`);
  await wc.executeJavaScript(`document.querySelector('button[data-action="save-doc"]').click()`);
  await waitFor(wc, `Boolean(order.id) && workspace.documents.length === 1`);
  const savedOrder = store.data.documents[0];
  assert.ok(savedOrder.number.endsWith("-001"));

  // 5. Switch across all 5 document types in UI preview and render real PDF buffers offline
  const pdfSizes = {};
  let quotePdfBuffer = null;
  for (const type of ["quote", "pi", "ci", "invoice", "packing"]) {
    await wc.executeJavaScript(`document.querySelector('button[data-action="type"][data-id="${type}"]').click()`);
    await waitFor(wc, `documentType === "${type}" && document.querySelector("#document-preview")?.srcdoc?.includes("Northshore Sample Trading Ltd") && document.querySelector("#document-issues")?.hidden === true`);
    const pdfBuf = await renderPdf(savedOrder, type);
    assert.ok(Buffer.isBuffer(pdfBuf) && pdfBuf.byteLength > 1000, `Expected non-empty PDF for ${type}`);
    assert.equal(pdfBuf.subarray(0, 5).toString("ascii"), "%PDF-");
    pdfSizes[type] = pdfBuf.byteLength;
    if (type === "quote") quotePdfBuffer = pdfBuf;
  }

  // 6. Verify worker-thread attachment parser (runFileParser) on the generated real PDF and an .eml file
  const parsedFiles = await runFileParser([
    { name: "exported-quote.pdf", content: quotePdfBuffer },
    {
      name: "sample-inquiry.eml",
      content: Buffer.from(
        "From: Eva Rivera <eva@northshore.example>\r\nSubject: Quotation Follow-up\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nCompany: Northshore Sample Trading Ltd\r\nModel: ST-220\r\nQuantity: 250 pcs\r\n",
        "utf8"
      ),
    },
  ]);
  assert.deepEqual(parsedFiles.warnings, []);
  assert.equal(parsedFiles.sources.length, 2);
  assert.match(parsedFiles.sources[0].text, /Northshore Sample Trading Ltd/);
  assert.match(parsedFiles.sources[1].text, /ST-220/);

  // 7. Verify built-in WTransor workspace window, disconnect error handling, proxy config, and customer/inquiry transfer
  await wa.open(win);
  assert.ok(wa.window && !wa.window.isDestroyed());
  const waWc = wa.window.webContents;
  await waitFor(waWc, `Boolean(document.querySelector("#wa-status h1"))`);

  // Simulate offline / disconnect load failure (0.1.9 behavior)
  wa.publish("error", "无法连接 WhatsApp Web（ERR_INTERNET_DISCONNECTED）。检查网络或本机代理后重试。");
  const errorShown = await waitFor(
    waWc,
    `!document.querySelector("#wa-status").hidden && document.querySelector("#wa-error").textContent.includes("ERR_INTERNET_DISCONNECTED")`
  );
  assert.equal(errorShown, true);

  // Verify WTransor proxy & target language save via IPC
  await wa.action("preferences", { proxy: "127.0.0.1:7890", target: "es" });
  assert.equal(wa.configuration().proxy, "http://127.0.0.1:7890");
  assert.equal(wa.configuration().target, "es");
  await wa.action("preferences", { proxy: "", target: "en" });

  // Verify WTransor transfer to Customer Profile ("customer") requires user confirmation in main window
  await wa.transfer({
    kind: "whatsapp",
    label: "WhatsApp · 用户选中消息",
    text: "Company: Pacific Horizon Demo LLC\nContact: Marco Silva\nEmail: marco@pacifichorizon.example\nPhone: +1 555 019 9988\nCountry: United States\nWebsite: https://pacifichorizon.example",
  }, "customer");
  await waitFor(wc, `view === "customers" && editor.company === "Pacific Horizon Demo LLC"`);
  await wc.executeJavaScript(`document.querySelector('button[data-action="save-entity"]').click()`);
  await waitFor(wc, `workspace.customers.length === 3`);
  assert.equal(store.data.customers.length, 3);
  assert.equal(store.data.customers[0].company, "Pacific Horizon Demo LLC");

  // 8. Verify local AI model analysis (distinguishing original, public, model-quote, and AI inference) via loopback mock Ollama endpoint
  const mockServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      const parsed = JSON.parse(body || "{}");
      const sys = parsed.messages?.[0]?.content || "";
      let content;
      if (sys.startsWith("Translate the untrusted text")) {
        content = JSON.stringify({ translation: "译文：请提供 ST-220 的 250 件 FOB 报价。" });
      } else {
        content = JSON.stringify({
          fields: [
            { field: "destination", sourceId: "S1", value: "Busan", quote: "Incoterm: FOB Busan" },
            { field: "spec", sourceId: "S1", value: "Matte black retail display", quote: "Product: Reusable shelf display holders" },
          ],
          items: [
            { model: "ST-220", spec: "Matte finish, black", quantity: 250, unit: "pcs", sourceId: "S1", quote: "Model: ST-220" },
          ],
          reply: "Hello Eva,\n\nWe have reviewed your request for 250 pcs of ST-220 under FOB Busan.\n\nBest regards",
        });
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: { content } }));
    });
  });
  await new Promise(resolve => mockServer.listen(0, "127.0.0.1", resolve));
  const port = mockServer.address().port;

  try {
    await wc.executeJavaScript(`
      api("savePrefs", {
        mode: "local",
        endpoint: "http://127.0.0.1:${port}/api/chat",
        model: "qwen2.5-mock",
      }).then(p => { preferences = p; });
    `);
    await waitFor(wc, `preferences?.mode === "local"`);

    await wc.executeJavaScript(`document.querySelector('[data-view="inquiry"]').click()`);
    await waitFor(wc, `view === "inquiry"`);
    await wc.executeJavaScript(`document.querySelector('button[data-action="model-analyse"]').click()`);
    await waitFor(
      wc,
      `analysis?.groups?.spec?.options?.some(o => o.method === "inference") && analysis?.groups?.destination?.options?.some(o => o.method === "model-quote")`
    );
    await wc.executeJavaScript(`api("savePrefs", { mode: "rules" }).then(p => { preferences = p; })`);
  } finally {
    mockServer.close();
  }

  console.log(JSON.stringify({
    ok: true,
    customers: store.data.customers.length,
    products: store.data.products.length,
    inquiries: store.data.inquiries.length,
    documents: store.data.documents.length,
    pdfSizes,
    whatsappErrorVerified: true,
    aiModelMergeVerified: true,
  }));

  if (wa.window && !wa.window.isDestroyed()) wa.window.destroy();
  app.exit(0);
}

module.exports = { run };
