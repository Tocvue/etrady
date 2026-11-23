import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const domain = require("../src/domain.cjs");
const { Store } = require("../src/store.cjs");
const { renderDocument } = require("../src/document.cjs");
const { locallyExtract, mergeModel } = require("../src/inquiry.cjs");
const { extractFiles, htmlContent } = require("../src/import.cjs");
const { ModelConfig, normalizeProxy } = require("../src/model.cjs");
const { validateURL } = require("../src/network.cjs");

function makeStoreZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const contentBuf = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8");
    const crc = zlib.crc32(contentBuf) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(contentBuf.length, 18);
    localHeader.writeUInt32LE(contentBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, contentBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(contentBuf.length, 20);
    centralHeader.writeUInt32LE(contentBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + contentBuf.length;
  }

  const centralBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuffer, eocd]);
}

function makeMinimalPdf(text) {
  const parts = [];
  const offsets = [];
  const push = str => { parts.push(str); };
  const currentLength = () => Buffer.byteLength(parts.join(""), "latin1");

  push("%PDF-1.4\n");
  offsets[1] = currentLength();
  push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  offsets[2] = currentLength();
  push("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");
  offsets[3] = currentLength();
  push("3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n");
  const stream = `BT /F1 12 Tf 72 720 Td (${text.replace(/[()\\]/g, "\\$&")}) Tj ET`;
  offsets[4] = currentLength();
  push(`4 0 obj\n<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream\nendobj\n`);
  offsets[5] = currentLength();
  push("5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");
  const xrefPos = currentLength();
  push("xref\n0 6\n0000000000 65535 f \n");
  for (let i = 1; i <= 5; i++) {
    push(String(offsets[i]).padStart(10, "0") + " 00000 n \n");
  }
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);
  return Buffer.from(parts.join(""), "latin1");
}

test("Store offline persistence: seller, customer, product, inquiry confirmation, and all 5 document types", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "etrady-store-test-"));
  const store = new Store(tempDir);

  store.saveSeller({
    company: "Harborlight Industrial Demo Co., Ltd.",
    contact: "Lin Zhou",
    email: "export-demo@harborlight.example",
    phone: "+86 574 5550 0199",
    country: "China",
    website: "https://harborlight.example",
    address: "180 Demo Harbor Avenue, Ningbo",
    registration: "DEMO-CN-001",
    beneficiary: "Harborlight Industrial Demo Co., Ltd.",
    bank: "Harbor Demo Commercial Bank (Fictional)",
    account: "0000-0000-8899-DEMO",
    swift: "HDMBCH22XXX",
    currency: "USD",
  });

  const customer = store.putEntity("customers", {
    company: "Northshore Sample Trading Ltd",
    contact: "Eva Rivera",
    email: "eva@northshore.example",
    phone: "+1 555 010 2048",
    country: "Canada",
    website: "https://northshore.example",
    address: "420 Fake Waterfront Rd, Vancouver",
    registration: "CA-DEMO-2048",
  });
  assert.ok(customer.id);

  const product = store.putEntity("products", {
    sku: "ST-220",
    model: "ST-220",
    name: "Reusable Shelf Display Holder",
    spec: "Matte black, 220x140mm",
    unit: "pcs",
    price: 12.5,
    hs: "39269090",
    origin: "China",
    unitsPerCarton: 25,
    netKg: 0.36,
    grossKg: 0.42,
    lengthCm: 48,
    widthCm: 34,
    heightCm: 28,
  });
  assert.ok(product.id);

  assert.throws(() => store.putEntity("products", { sku: "st-220", name: "Duplicate SKU" }), /已有相同 SKU/);

  // Inquiry must require explicit human confirmation
  assert.throws(() => store.saveInquiry({
    confirm: false,
    fields: { company: "Northshore Sample Trading Ltd", model: "ST-220" },
    sources: [{ kind: "text", label: "粘贴", text: "Model: ST-220" }],
  }), /请先确认询盘字段/);

  // Duplicate customer guard when creating new customer from inquiry
  assert.throws(() => store.saveInquiry({
    confirm: true,
    customerMode: "new",
    fields: { company: "Northshore Sample Trading Ltd", email: "eva@northshore.example" },
    sources: [{ kind: "text", label: "粘贴", text: "Company: Northshore Sample Trading Ltd" }],
  }), /已有相似客户/);

  const savedInquiry = store.saveInquiry({
    confirm: true,
    customerMode: "existing",
    customerId: customer.id,
    fields: {
      company: "Northshore Sample Trading Ltd",
      contact: "Eva Rivera",
      email: "eva@northshore.example",
      model: "ST-220",
      quantity: "250 pcs",
      incoterm: "FOB Ningbo",
      leadTime: "21 days",
      destination: "Vancouver",
    },
    items: [{ model: "ST-220", spec: "Matte black", quantity: 250, unit: "pcs" }],
    sources: [{ kind: "text", label: "粘贴文本 1", text: "Company: Northshore Sample Trading Ltd\nModel: ST-220\nQuantity: 250 pcs" }],
    evidence: [{ field: "model", sourceId: "S1", quote: "Model: ST-220", value: "ST-220" }],
    reply: "Hello Eva, thank you for your inquiry.",
  });
  assert.ok(savedInquiry.id);
  assert.equal(savedInquiry.customerId, customer.id);

  const savedDoc = store.saveDocument({
    customerId: customer.id,
    inquiryId: savedInquiry.id,
    date: "2026-11-23",
    validUntil: "2026-12-23",
    currency: "USD",
    language: "en",
    incoterm: "FOB",
    namedPlace: "Ningbo",
    leadTime: "21 days",
    payment: "30% T/T deposit, 70% before shipment",
    originPort: "Ningbo",
    destination: "Vancouver",
    discount: 25,
    freight: 120,
    lines: [{
      ...product,
      productId: product.id,
      quantity: 250,
    }],
  });
  assert.equal(savedDoc.number, "20261123-001");

  const totals = domain.calculate(savedDoc);
  assert.equal(totals.subtotal, 3125);
  assert.equal(totals.total, 3220);
  assert.equal(totals.cartons, 10);
  assert.equal(totals.net, 90);
  assert.equal(totals.gross, 105);

  for (const type of ["quote", "pi", "ci", "invoice", "packing"]) {
    assert.deepEqual(domain.exportIssues(savedDoc, type), []);
    const htmlEn = renderDocument(savedDoc, type);
    assert.match(htmlEn, /Harborlight Industrial Demo Co\., Ltd\./);
    assert.match(htmlEn, /Northshore Sample Trading Ltd/);
    assert.match(htmlEn, /ST-220/);
    const htmlZh = renderDocument({ ...savedDoc, language: "zh" }, type);
    assert.match(htmlZh, /卖方/);
    assert.match(htmlZh, /买方/);
  }

  // Reload from disk to verify persistence
  const reloaded = new Store(tempDir);
  assert.equal(reloaded.data.customers.length, 1);
  assert.equal(reloaded.data.products.length, 1);
  assert.equal(reloaded.data.inquiries.length, 1);
  assert.equal(reloaded.data.documents.length, 1);
});

test("AI inquiry extraction: sources, public enrichment, conflict detection, missing items, deduplication, and model merge", () => {
  const existingCustomers = [{
    id: "cust-1",
    company: "Northshore Sample Trading Ltd",
    email: "eva@northshore.example",
    phone: "+1 555 010 2048",
    website: "https://northshore.example",
    registration: "CA-BC-DEMO-2048",
  }];
  const products = [{ sku: "ST-220", model: "ST-220", name: "Reusable Shelf Display Holder" }];

  const sources = [
    {
      kind: "whatsapp",
      label: "WhatsApp · 用户选中消息",
      text: [
        "Company: Northshore Sample Trading Ltd",
        "Contact: Eva Rivera",
        "Email: eva@northshore.example",
        "Phone: +1 555 010 2048",
        "Website: https://northshore.example",
        "Model: ST-220",
        "Quantity: 250 pcs",
        "Incoterm: FOB Ningbo",
        "Lead time: 21 days",
      ].join("\n"),
    },
    {
      kind: "mail",
      label: "followup.eml",
      text: [
        "From: Eva Rivera <eva@northshore.example>",
        "Subject: Updated terms",
        "Incoterm: CIF Vancouver",
        "Specification: Matte black anodized finish",
        "On Mon, Nov 20 wrote:",
        "> Quantity: 9999 pcs",
      ].join("\n"),
    },
    {
      kind: "public",
      label: "northshore.example",
      url: "https://northshore.example/about",
      text: [
        "Company: Northshore Sample Trading Ltd",
        "Country: Canada",
        "Address: 420 Fake Waterfront Rd, Vancouver",
        "Registration number: CA-BC-DEMO-2048",
        "Quantity: 50000 pcs",
      ].join("\n"),
    },
  ];

  const base = locallyExtract(sources, products, existingCustomers);

  // Public source enriches company info but never pollutes inquiry purchase quantity
  assert.equal(base.fields.country, "Canada");
  assert.equal(base.fields.registration, "CA-BC-DEMO-2048");
  assert.equal(base.groups.country.options[0].method, "public");
  assert.equal(base.fields.quantity, "250 pcs");
  assert.equal(base.items.length, 1);
  assert.equal(base.items[0].model, "ST-220");
  assert.equal(base.items[0].quantity, 250);

  // Conflict detected on Incoterm between WhatsApp and Email
  assert.equal(base.groups.incoterm.status, "conflict");
  assert.equal(base.fields.incoterm, "");
  assert.equal(base.groups.incoterm.options.length, 2);

  // Missing destination flagged
  assert.equal(base.groups.destination.status, "missing");
  assert.ok(base.questions.some(q => q.includes("交付地点")));
  assert.ok(base.questions.some(q => q.includes("贸易术语")));

  // Customer deduplication matches existing customer
  assert.equal(base.duplicates.length, 1);
  assert.equal(base.duplicates[0].id, "cust-1");
  assert.ok(base.duplicates[0].reasons.includes("company"));
  assert.ok(base.duplicates[0].reasons.includes("email"));

  // Model merge distinguishes model-quote vs inference and rejects ungrounded fabrications
  const merged = mergeModel(base, {
    fields: [
      { field: "destination", sourceId: "S2", value: "Vancouver", quote: "Incoterm: CIF Vancouver" },
      { field: "payment", sourceId: "S2", value: "T/T 30% deposit", quote: "Subject: Updated terms" },
      { field: "payment", sourceId: "S2", value: "Hallucinated L/C", quote: "Non-existent quote in source" },
    ],
    items: [
      { model: "ST-220", spec: "Matte black", quantity: 250, unit: "pcs", sourceId: "S1", quote: "Model: ST-220" },
    ],
    reply: "Hello Eva, could you confirm whether you prefer FOB Ningbo or CIF Vancouver?",
  }, existingCustomers);

  assert.equal(merged.fields.destination, "Vancouver");
  assert.equal(merged.groups.destination.options[0].method, "model-quote");
  assert.equal(merged.groups.payment.status, "inferred");
  assert.equal(merged.groups.payment.options[0].method, "inference");
  assert.equal(merged.fields.payment, "");
});

test("Attachment & email extraction: .eml, .csv, .html (with JSON-LD), .docx, .xlsx, and .pdf", async () => {
  const docxBuffer = makeStoreZip([
    {
      name: "word/document.xml",
      data: `<?xml version="1.0" encoding="UTF-8"?>
        <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
          <w:body>
            <w:p><w:r><w:t>Company: AlpenWerk Muster GmbH</w:t></w:r></w:p>
            <w:p><w:r><w:t>Model: LED-410</w:t></w:r></w:p>
            <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Quantity: 120 pcs</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
          </w:body>
        </w:document>`,
    },
  ]);

  const xlsxBuffer = makeStoreZip([
    {
      name: "xl/sharedStrings.xml",
      data: `<?xml version="1.0" encoding="UTF-8"?><sst><si><t>SKU</t></si><si><t>ST-220</t></si><si><t>Matte Finish</t></si></sst>`,
    },
    {
      name: "xl/worksheets/sheet1.xml",
      data: `<?xml version="1.0" encoding="UTF-8"?>
        <worksheet><sheetData>
          <row><c t="s"><v>0</v></c><c t="s"><v>1</v></c><c><v>250</v></c><c t="s"><v>2</v></c></row>
        </sheetData></worksheet>`,
    },
  ]);

  const pdfBuffer = makeMinimalPdf("Company: Pacific Demo Imports LLC  Model: ST-220  Quantity: 300 pcs");

  const emlContent = Buffer.from([
    "From: Lukas Meyer <lukas.meyer@alpenwerk.example>",
    "To: export-demo@harborlight.example",
    "Subject: RFQ for LED-410 track spotlights",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="BOUNDARY123"',
    "",
    "--BOUNDARY123",
    'Content-Type: text/plain; charset="utf-8"',
    "",
    "Company: AlpenWerk Muster GmbH",
    "Country: Germany",
    "Incoterm: DAP Munich",
    "",
    "--BOUNDARY123",
    'Content-Type: text/csv; name="items.csv"',
    'Content-Disposition: attachment; filename="items.csv"',
    "",
    "Model,Quantity,Spec",
    "LED-410,120 pcs,4000K CRI90",
    "--BOUNDARY123--",
    "",
  ].join("\r\n"), "utf8");

  const htmlPage = `<!doctype html><html><head>
    <script type="application/ld+json">
      {"@type":"Organization","legalName":"Northshore Sample Trading Ltd","url":"https://northshore.example","email":"eva@northshore.example","telephone":"+1 555 010 2048","vatID":"CA-BC-DEMO-2048","address":{"addressCountry":"Canada","streetAddress":"420 Fake Waterfront Rd","addressLocality":"Vancouver"}}
    </script>
  </head><body><h1>About Northshore</h1><p>Retail display fixtures distributor.</p></body></html>`;

  const parsedHtml = await htmlContent(htmlPage, true);
  assert.match(parsedHtml, /Company: Northshore Sample Trading Ltd/);
  assert.match(parsedHtml, /Registration number: CA-BC-DEMO-2048/);

  const extracted = await extractFiles([
    { name: "inquiry.eml", content: emlContent },
    { name: "spec.docx", content: docxBuffer },
    { name: "bom.xlsx", content: xlsxBuffer },
    { name: "rfq.pdf", content: pdfBuffer },
  ]);

  assert.deepEqual(extracted.warnings, []);
  assert.equal(extracted.sources.length, 5); // inquiry.eml + attached items.csv + spec.docx + bom.xlsx + rfq.pdf
  assert.match(extracted.sources[0].text, /AlpenWerk Muster GmbH/);
  assert.match(extracted.sources[1].text, /LED-410,120 pcs/);
  assert.match(extracted.sources[2].text, /Quantity: 120 pcs/);
  assert.match(extracted.sources[3].text, /ST-220 \| 250 \| Matte Finish/);
  assert.match(extracted.sources[4].text, /Pacific Demo Imports LLC/);
});

test("ModelConfig, safeStorage encryption, proxy normalization, and URL boundary validation", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "etrady-model-test-"));
  const fakeSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: plain => Buffer.from("enc:" + plain, "utf8"),
    decryptString: buf => {
      const str = buf.toString("utf8");
      assert.ok(str.startsWith("enc:"));
      return str.slice(4);
    },
  };

  const model = new ModelConfig(tempDir, fakeSafeStorage);
  assert.equal(model.status().mode, "rules");

  // Proxy validation
  assert.equal(normalizeProxy("127.0.0.1:7890"), "http://127.0.0.1:7890");
  assert.equal(normalizeProxy("socks5://127.0.0.1:7891"), "socks5://127.0.0.1:7891");
  assert.throws(() => normalizeProxy("http://192.168.1.10:7890"), /请使用本机代理/);

  // URL boundary validation
  assert.equal(validateURL("http://127.0.0.1:11434/api/chat", true).hostname, "127.0.0.1");
  assert.throws(() => validateURL("http://192.168.1.2:11434/api/chat", true), /127\.0\.0\.1/);
  assert.throws(() => validateURL("http://api.example.com/v1/chat", false), /公开的 HTTPS/);
  assert.throws(() => validateURL("https://internal.local/v1/chat", false), /公开的 HTTPS/);

  // Online mode stores encrypted secret via safeStorage and never exposes plaintext on disk or in status()
  const updated = model.update({
    mode: "online",
    endpoint: "https://api.example.com/v1/chat/completions",
    model: "gpt-4o-mini",
    key: "sk-demo-fictional-key-123456",
    proxy: "127.0.0.1:7890",
    target: "es",
  });
  assert.equal(updated.hasKey, true);
  assert.equal("secret" in updated, false);
  const rawDisk = fs.readFileSync(path.join(tempDir, "preferences.json"), "utf8");
  assert.doesNotMatch(rawDisk, /sk-demo-fictional-key-123456/);

  // Online mode refuses unconfirmed invocation
  await assert.rejects(
    () => model.complete("System prompt", { text: "hello" }, 64, false),
    /请先确认本次在线模型调用/
  );
});
