import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const domain = require("../src/domain.cjs");
const { Store } = require("../src/store.cjs");
const { renderDocument } = require("../src/document.cjs");
const { ModelConfig, PROVIDER_PRESETS, resolveEndpoint, normalizeProxy } = require("../src/model.cjs");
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


test("v0.2.0 Original Etrady feature parity: 10 doc types, 20 themes, 8 languages, tier ranges, letterheads, batch image bind, CSV import, mixed-carton validation & JSON backup", () => {
  const { renderPackingDocument, makeProductSvgDataUrl } = require("../src/document.cjs");
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "etrady-v020-parity-"));
  const store = new Store(tempDir);

  // 1. Multi-entity letterheads & custom logo
  store.saveSeller({
    id: "lh-main",
    company: "Harborlight Industrial Demo Co., Ltd.",
    zhName: "海光智造演示科技有限公司",
    address: "188 Innovation Ave, Shenzhen",
    bank: "Pacific Demo Bank",
    account: "8000-001",
    swift: "PCDBCNBS",
    currency: "USD",
  });
  store.saveSeller({
    id: "lh-hk",
    company: "Northstar Pacific Trading Co., Limited",
    zhName: "北辰远洋贸易（香港）有限公司",
    address: "18 Harbour Road, Hong Kong",
    bank: "Asia Trade Demo Bank",
    account: "012-889-USD",
    swift: "ATDBHKHH",
    currency: "USD",
  });
  assert.equal(store.data.letterheads.length, 2);
  store.selectLetterhead("lh-main");
  assert.equal(store.data.seller.company, "Harborlight Industrial Demo Co., Ltd.");

  // 2. CSV product import & batch image binding & quantity range pricing
  const csvText = [
    "SKU,Name,Spec,Unit,USD_Big,USD_Reg,USD_Sample,RMB_Big,RMB_Reg,RMB_Sample,HS Code,MOQ,Per Carton,Net Weight,Gross Weight,Length,Width,Height",
    "TV-210,Aurora Smart Desk Lamp,Aluminum PD 18W,PCS,16.80,18.50,24.00,119,132,168,9405.42.00,100,10,0.80,0.92,48,36,32",
    "TV-360,Magnetic Foldable Travel Lamp,2600mAh Rechargeable,PCS,11.40,12.80,16.50,81,91,118,9405.42.00,200,20,0.42,0.48,44,34,28",
  ].join("\n");
  const csvResult = store.importCsvProducts(csvText);
  assert.equal(csvResult.imported, 2);
  assert.equal(store.data.products.length, 2);

  const svgImg = makeProductSvgDataUrl("TV-SERIES", "#1f4b99", "SHARED PHOTO");
  const bindRes = store.batchBindProductImage({
    productIds: store.data.products.map(p => p.id),
    image: svgImg,
  });
  assert.equal(bindRes.count, 2);
  assert.ok(store.data.products.every(p => p.image === svgImg));

  // Update first product with quantity price ranges and test rangePriceFor
  const p1 = store.putEntity("products", {
    ...store.data.products[0],
    priceRanges: [
      { min: 1, max: 99, price: 24.0, currency: "USD" },
      { min: 100, max: 499, price: 18.5, currency: "USD" },
      { min: 500, max: null, price: 16.8, currency: "USD" },
    ],
    tierEnabled: true,
  });
  assert.equal(domain.rangePriceFor(p1, 50).price, 24.0);
  assert.equal(domain.rangePriceFor(p1, 300).price, 18.5);
  assert.equal(domain.rangePriceFor(p1, 600).price, 16.8);

  // 3. Verify all 20 themes and 8 languages and 10 document types render properly
  assert.equal(Object.keys(domain.themes).length, 20);
  assert.equal(Object.keys(domain.languages).length, 8);

  const customer = store.putEntity("customers", {
    company: "Harbour Sends Pty Ltd",
    contact: "Liam Carter",
    email: "liam@harboursends.example",
    country: "Australia",
    address: "Unit 6, 48 Pier Street, Sydney",
  });

  const savedOrder = store.saveDocument({
    customerId: customer.id,
    date: "2026-11-23",
    validUntil: "2026-12-08",
    currency: "USD",
    referenceCurrency: "RMB",
    exchangeRate: 7.18,
    language: "en",
    theme: "emerald",
    incoterm: "FOB",
    namedPlace: "Shenzhen",
    showImages: true,
    showHsCode: true,
    showMoq: true,
    showStamp: true,
    lines: [
      { ...p1, productId: p1.id, quantity: 300, price: 18.5 },
      { ...store.data.products[1], productId: store.data.products[1].id, quantity: 200, price: 12.8 },
    ],
  });

  for (const docType of [
    "quotation-moq",
    "quotation",
    "quotation-tier",
    "pi",
    "contract",
    "ci",
    "inv",
    "pl",
    "customs",
    "authorization",
  ]) {
    const html = renderDocument(savedOrder, docType);
    assert.match(html, /class="document-paper"/);
    assert.match(html, /--doc:\s*#178061/); // emerald theme primary color applied
  }

  for (const lang of Object.keys(domain.languages)) {
    const htmlLang = renderDocument({ ...savedOrder, language: lang }, "quotation");
    assert.match(htmlLang, /Harbour Sends Pty Ltd/);
  }

  // 4. Standalone & Mixed-Carton Packing validation (rowspan merging + weight & SKU quantity consistency checks)
  const validPacking = {
    orderId: savedOrder.id,
    number: "PL-20261123-01",
    date: "2026-11-23",
    shipTo: "Harbour Sends Pty Ltd",
    groups: [
      {
        id: "g1",
        cartonCount: 29,
        length: 48,
        width: 36,
        height: 32,
        netPerCarton: 8.0,
        grossPerCarton: 9.2,
        items: [{ sku: "TV-210", description: "Aurora Lamp", qtyPerCarton: 10, unitNetWeight: 0.8 }],
      },
      {
        id: "g2",
        cartonCount: 9,
        length: 44,
        width: 34,
        height: 28,
        netPerCarton: 8.4,
        grossPerCarton: 9.6,
        items: [{ sku: "TV-360", description: "Travel Lamp", qtyPerCarton: 20, unitNetWeight: 0.42 }],
      },
      {
        id: "g3-mixed",
        cartonCount: 1,
        length: 54,
        width: 40,
        height: 36,
        netPerCarton: 16.4,
        grossPerCarton: 18.0,
        items: [
          { sku: "TV-210", description: "Aurora Lamp Tail", qtyPerCarton: 10, unitNetWeight: 0.8 },
          { sku: "TV-360", description: "Travel Lamp Tail", qtyPerCarton: 20, unitNetWeight: 0.42 },
        ],
      },
    ],
  };
  assert.deepEqual(domain.packingIssues(validPacking, savedOrder), []);
  const packingHtml = renderPackingDocument(validPacking, store.data.seller);
  assert.match(packingHtml, /rowspan="2"/);

  // Trigger SKU quantity mismatch and gross < net weight validation errors
  const badPacking = structuredClone(validPacking);
  badPacking.groups[2].grossPerCarton = 12.0; // less than netPerCarton 16.4
  badPacking.groups[2].items[0].qtyPerCarton = 5; // TV-210 total becomes 295 instead of 300
  const badIssues = domain.packingIssues(badPacking, savedOrder);
  assert.ok(badIssues.some(msg => msg.includes("不能小于每箱净重")));
  assert.ok(badIssues.some(msg => msg.includes("与报价/发票数量（300）不一致")));

  // 5. JSON backup & restore
  const backupSnap = store.exportBackup();
  assert.equal(backupSnap.version, "0.4.0");
  assert.equal(backupSnap.products.length, 2);
  const tempDir2 = fs.mkdtempSync(path.join(os.tmpdir(), "etrady-v020-restore-"));
  const store2 = new Store(tempDir2);
  store2.restoreBackup(backupSnap);
  assert.equal(store2.data.products.length, 2);
  assert.equal(store2.data.letterheads.length, 2);
});

test("v0.2.0 WTransor 0.1.9 local language detection & auto-translation config", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "etrady-wtransor-test-"));
  const model = new ModelConfig(tempDir, null);
  assert.equal(model.status().autoIncoming, true);
  assert.equal(model.status().autoOutgoing, true);
  assert.equal(model.update({ target: "auto" }).target, "auto");

  const esLang = await model.detectLanguage("Hola, necesitamos cotización para 300 lámparas");
  assert.equal(esLang, "ES");
  const ruLang = await model.detectLanguage("Здравствуйте, пришлите прайс-лист");
  assert.equal(ruLang, "RU");
  const zhLang = await model.detectLanguage("您好，请提供极光台灯的阶梯报价");
  assert.equal(zhLang, "ZH");
});

test("v0.3.0 Zero fabricated defaults, explicit 0 vs null PDF export gate, and empty incoterm clause", () => {
  const baseOrder = {
    seller: { company: "Maple Export Test Co." },
    buyer: { company: "Maple Sample Ltd" },
    date: "2026-11-23",
    currency: "USD",
    language: "en",
    theme: "navy",
  };
  const orderMissingPrice = domain.normalizeDoc({
    ...baseOrder,
    lines: [{ sku: "ZX-500", name: "Widget", quantity: 120, price: null }],
  });
  orderMissingPrice.seller = baseOrder.seller;
  orderMissingPrice.buyer = baseOrder.buyer;
  assert.equal(orderMissingPrice.lines[0].price, null);
  assert.ok(domain.exportIssues(orderMissingPrice, "quotation").some(e => e.includes("缺少单价")));
  const missingPriceHtml = renderDocument(orderMissingPrice, "quotation");
  assert.doesNotMatch(missingPriceHtml, /USD 0\.00/);
  assert.doesNotMatch(missingPriceHtml, /FCA Shenzhen/);

  const orderZeroSample = domain.normalizeDoc({
    ...baseOrder,
    lines: [{ sku: "ZX-500", name: "Free Sample", quantity: 2, price: 0 }],
  });
  orderZeroSample.seller = baseOrder.seller;
  orderZeroSample.buyer = baseOrder.buyer;
  assert.equal(orderZeroSample.lines[0].price, 0);
  assert.deepEqual(domain.exportIssues(orderZeroSample, "quotation"), []);
  assert.match(renderDocument(orderZeroSample, "quotation"), /USD 0\.00/);
});

test("v0.3.0 Regression 4-5: minimal CSV import without fabricated origin/carton, non-destructive update, atomic rollback, and full backup/restore with KB + pre-restore safety backup", () => {
  const tempDir1 = fs.mkdtempSync(path.join(os.tmpdir(), "etrady-v030-csv-bk-1-"));
  const store1 = new Store(tempDir1);

  // 1. Minimal CSV (SKU,name,price,currency) MUST NOT fill origin="China" or unitsPerCarton=1
  const minimalCsv = "SKU,name,price,currency\nMIN-01,Minimal Sensor,12.50,EUR\nMIN-02,Free Demo Unit,0,USD";
  const prev1 = store1.previewCsvProducts(minimalCsv);
  assert.equal(prev1.ok, true);
  assert.equal(prev1.toCreate.length, 2);
  assert.equal(prev1.conflicts.length, 0);
  const res1 = store1.importCsvProducts(minimalCsv);
  assert.equal(res1.imported, 2);
  const pMin1 = store1.data.products.find(p => p.sku === "MIN-01");
  const pMin2 = store1.data.products.find(p => p.sku === "MIN-02");
  assert.equal(pMin1.origin, "");
  assert.equal(pMin1.unitsPerCarton, null);
  assert.equal(pMin1.currency, "EUR");
  assert.equal(pMin1.price, 12.5);
  assert.equal(pMin2.price, 0);

  // 2. Existing rich SKU updated by minimal CSV MUST NOT overwrite absent columns
  store1.putEntity("products", {
    sku: "RICH-900",
    name: "Original Rich Product",
    spec: "IP67 Aluminum",
    price: 40,
    currency: "USD",
    origin: "Germany",
    hs: "8504.40.99",
    unitsPerCarton: 12,
    netKg: 0.5,
    grossKg: 0.6,
    image: "data:image/svg+xml;utf8,<svg/>",
  });
  const updateCsv = "SKU,name,price\nRICH-900,Updated Rich Product,45.50";
  const prev2 = store1.previewCsvProducts(updateCsv);
  assert.equal(prev2.conflicts.length, 1);
  assert.ok(prev2.conflicts[0].preservedMissingFields.includes("origin"));
  assert.ok(prev2.conflicts[0].preservedMissingFields.includes("unitsPerCarton"));

  // Skip conflict strategy keeps original intact
  const skipRes = store1.importCsvProducts(updateCsv, { conflictStrategy: "skip" });
  assert.equal(skipRes.skipped, 1);
  assert.equal(store1.data.products.find(p => p.sku === "RICH-900").name, "Original Rich Product");

  // Update strategy updates present columns ONLY and preserves absent columns
  const updRes = store1.importCsvProducts(updateCsv, { conflictStrategy: "update" });
  assert.equal(updRes.updated, 1);
  const afterRich = store1.data.products.find(p => p.sku === "RICH-900");
  assert.equal(afterRich.name, "Updated Rich Product");
  assert.equal(afterRich.price, 45.5);
  assert.equal(afterRich.origin, "Germany");
  assert.equal(afterRich.hs, "8504.40.99");
  assert.equal(afterRich.unitsPerCarton, 12);
  assert.equal(afterRich.image, "data:image/svg+xml;utf8,<svg/>");

  // 3. Atomic failure: invalid row in CSV causes zero partial writes
  const countBeforeBad = store1.data.products.length;
  const badCsv = "SKU,name,price,currency\nGOOD-NEW-1,Good Row,10,USD\nBAD-ROW-2,Bad Row,not-a-number,USD";
  assert.throws(() => store1.importCsvProducts(badCsv), /未写入任何数据/);
  assert.equal(store1.data.products.length, countBeforeBad);
  assert.equal(store1.data.products.some(p => p.sku === "GOOD-NEW-1"), false);

  // 4. Complete backup & restore verification (letterheads, profile, customers, products+images, inquiries, documents, packingLists, todos, AND kb + automatic pre-restore backup)
  store1.saveSeller({ id: "lh-1", company: "Alpha Fictional Export Co.", bank: "Demo Bank", account: "111-222", currency: "EUR" });
  store1.saveSeller({ id: "lh-2", company: "Beta Fictional HK Ltd", bank: "HK Demo Bank", account: "333-444", currency: "USD" });
  store1.saveProfile({ name: "Jordan Tester", title: "Sales Lead", email: "jordan@alpha.example" });
  const c1 = store1.putEntity("customers", { company: "Maple Sample Ltd", email: "anna@maple.example", country: "Canada" });
  const inq1 = store1.saveInquiry({
    confirm: true,
    customerMode: "existing",
    customerId: c1.id,
    fields: { company: "Maple Sample Ltd", model: "RICH-900", quantity: "120 pcs" },
    items: [{ model: "RICH-900", quantity: 120, unit: "pcs", modelQuote: "Model: RICH-900", quantityQuote: "Quantity: 120 pcs" }],
    sources: [{ kind: "text", label: "S1", text: "Model: RICH-900\nQuantity: 120 pcs" }],
  });
  const doc1 = store1.saveDocument({
    customerId: c1.id,
    inquiryId: inq1.id,
    date: "2026-11-23",
    currency: "USD",
    lines: [{ ...afterRich, productId: afterRich.id, quantity: 120, price: 45.5 }],
  });
  store1.savePacking({
    orderId: doc1.id,
    number: "PL-TEST-01",
    date: "2026-11-23",
    shipTo: "Maple Sample Ltd",
    groups: [{
      cartonCount: 10,
      length: 50,
      width: 40,
      height: 30,
      netPerCarton: 8,
      grossPerCarton: 9,
      items: [{ sku: "RICH-900", description: "Updated Rich Product", qtyPerCarton: 12, unitNetWeight: 0.6667 }],
    }],
  });
  store1.saveTodos([{ id: "td-1", text: "Follow up Maple Sample", dueDate: "2026-12-01", done: false }]);
  store1.saveKb({
    dir: "/tmp/demo-kb",
    files: [{ path: "/tmp/demo-kb/faq.md", name: "faq.md", content: "# FAQ\nLead time is 15 days." }],
  });

  const backup = store1.exportBackup({ includeKb: true });
  assert.equal(backup.manifest.includesKb, true);
  assert.equal(backup.manifest.counts.kbFiles, 1);
  assert.ok(backup.manifest.excludedSensitive.some(s => s.includes("API keys")));

  // Restore into a second store that has existing data -> verify pre-restore safety backup created AND all 10 sections including KB restored!
  const tempDir2 = fs.mkdtempSync(path.join(os.tmpdir(), "etrady-v030-csv-bk-2-"));
  const store2 = new Store(tempDir2);
  store2.putEntity("customers", { company: "Existing Local Business Before Restore" });

  const restored = store2.restoreBackup(backup, { keepExistingBackup: true });
  assert.ok(restored._preRestoreBackupPath && fs.existsSync(restored._preRestoreBackupPath));
  const preRestoreDisk = JSON.parse(fs.readFileSync(restored._preRestoreBackupPath, "utf8"));
  assert.equal(preRestoreDisk.customers[0].company, "Existing Local Business Before Restore");

  // Reload store2 from disk to verify persistence of every section including KB
  const store2Reloaded = new Store(tempDir2);
  assert.equal(store2Reloaded.data.letterheads.length, 2);
  assert.equal(store2Reloaded.data.profile.name, "Jordan Tester");
  assert.equal(store2Reloaded.data.customers.length, 1);
  assert.equal(store2Reloaded.data.products.length, 3);
  assert.equal(store2Reloaded.data.products.find(p => p.sku === "RICH-900").image, "data:image/svg+xml;utf8,<svg/>");
  assert.equal(store2Reloaded.data.inquiries.length, 1);
  assert.equal(store2Reloaded.data.documents.length, 1);
  assert.equal(store2Reloaded.data.packingLists.length, 1);
  assert.equal(store2Reloaded.data.todos.length, 1);
  assert.equal(store2Reloaded.data.kb.dir, "/tmp/demo-kb");
  assert.equal(store2Reloaded.data.kb.files.length, 1);
  assert.equal(store2Reloaded.data.kb.files[0].name, "faq.md");
});


test("v0.3.3 Endpoint resolution: DeepSeek/OpenAI/Kimi/GLM/custom/Ollama presets, trailing slashes, no duplicate paths & malicious URL rejection", () => {
  // 1. Default presets alignment (DeepSeek official endpoint & deepseek-flash)
  assert.equal(PROVIDER_PRESETS.deepseek.endpoint, "https://api.deepseek.com/chat/completions");
  assert.equal(PROVIDER_PRESETS.deepseek.model, "deepseek-flash");
  for (const [prov, preset] of Object.entries(PROVIDER_PRESETS)) {
    const resolved = resolveEndpoint(preset.endpoint, { mode: preset.mode, provider: prov });
    assert.equal(resolved.url, preset.endpoint, `Preset ${prov} must resolve without duplicating path`);
  }

  // 2. DeepSeek Base URL, trailing slash, /v1, and full endpoint variants
  assert.equal(resolveEndpoint("https://api.deepseek.com/", { mode: "online", provider: "deepseek" }).url, "https://api.deepseek.com/chat/completions");
  assert.equal(resolveEndpoint("https://api.deepseek.com", { mode: "online", provider: "deepseek" }).url, "https://api.deepseek.com/chat/completions");
  assert.equal(resolveEndpoint("https://api.deepseek.com/", { mode: "online", provider: "custom" }).url, "https://api.deepseek.com/chat/completions");
  assert.equal(resolveEndpoint("https://api.deepseek.com/v1", { mode: "online", provider: "deepseek" }).url, "https://api.deepseek.com/v1/chat/completions");
  assert.equal(resolveEndpoint("https://api.deepseek.com/v1/", { mode: "online", provider: "deepseek" }).url, "https://api.deepseek.com/v1/chat/completions");
  assert.equal(resolveEndpoint("https://api.deepseek.com/chat/completions", { mode: "online", provider: "deepseek" }).url, "https://api.deepseek.com/chat/completions");
  assert.equal(resolveEndpoint("https://api.deepseek.com/chat/completions/", { mode: "online", provider: "deepseek" }).url, "https://api.deepseek.com/chat/completions");
  assert.equal(resolveEndpoint("https://api.deepseek.com/v1/chat/completions", { mode: "online", provider: "deepseek" }).url, "https://api.deepseek.com/v1/chat/completions");

  // 3. Other OpenAI-compatible services & custom full paths
  assert.equal(resolveEndpoint("https://api.moonshot.cn/v1", { mode: "online", provider: "kimi" }).url, "https://api.moonshot.cn/v1/chat/completions");
  assert.equal(resolveEndpoint("https://api.moonshot.cn/v1/", { mode: "online", provider: "kimi" }).url, "https://api.moonshot.cn/v1/chat/completions");
  assert.equal(resolveEndpoint("https://api.moonshot.cn", { mode: "online", provider: "kimi" }).url, "https://api.moonshot.cn/v1/chat/completions");
  assert.equal(resolveEndpoint("https://open.bigmodel.cn/api/paas/v4", { mode: "online", provider: "glm" }).url, "https://open.bigmodel.cn/api/paas/v4/chat/completions");
  assert.equal(resolveEndpoint("https://open.bigmodel.cn/api/paas/v4/chat/completions", { mode: "online", provider: "glm" }).url, "https://open.bigmodel.cn/api/paas/v4/chat/completions");
  assert.equal(resolveEndpoint("https://api.openai.com/v1/", { mode: "online", provider: "openai" }).url, "https://api.openai.com/v1/chat/completions");
  assert.equal(resolveEndpoint("https://api.openai.com", { mode: "online", provider: "openai" }).url, "https://api.openai.com/v1/chat/completions");
  assert.equal(resolveEndpoint("https://gateway.example.com/custom/v2/", { mode: "online", provider: "custom" }).url, "https://gateway.example.com/custom/v2/chat/completions");
  assert.equal(resolveEndpoint("https://gateway.example.com/openai/deployments/prod/chat/completions", { mode: "online", provider: "custom" }).url, "https://gateway.example.com/openai/deployments/prod/chat/completions");
  assert.equal(resolveEndpoint("https://gateway.example.com/v2/my/completions", { mode: "online", provider: "custom" }).url, "https://gateway.example.com/v2/my/completions");

  // 4. Ollama native & OpenAI-compatible local endpoints
  assert.deepEqual(resolveEndpoint("http://127.0.0.1:11434", { mode: "local", provider: "ollama" }), {
    url: "http://127.0.0.1:11434/api/chat",
    origin: "http://127.0.0.1:11434",
    protocol: "ollama-native",
  });
  assert.deepEqual(resolveEndpoint("http://127.0.0.1:11434/", { mode: "local", provider: "ollama" }), {
    url: "http://127.0.0.1:11434/api/chat",
    origin: "http://127.0.0.1:11434",
    protocol: "ollama-native",
  });
  assert.deepEqual(resolveEndpoint("http://127.0.0.1:11434/api/chat/", { mode: "local", provider: "ollama" }), {
    url: "http://127.0.0.1:11434/api/chat",
    origin: "http://127.0.0.1:11434",
    protocol: "ollama-native",
  });
  assert.deepEqual(resolveEndpoint("http://127.0.0.1:11434/v1/", { mode: "local", provider: "ollama" }), {
    url: "http://127.0.0.1:11434/v1/chat/completions",
    origin: "http://127.0.0.1:11434",
    protocol: "openai-chat",
  });
  assert.deepEqual(resolveEndpoint("http://127.0.0.1:11434/v1/chat/completions", { mode: "local", provider: "ollama" }), {
    url: "http://127.0.0.1:11434/v1/chat/completions",
    origin: "http://127.0.0.1:11434",
    protocol: "openai-chat",
  });
  assert.deepEqual(resolveEndpoint("http://127.0.0.1:1234", { mode: "local", provider: "custom" }), {
    url: "http://127.0.0.1:1234/v1/chat/completions",
    origin: "http://127.0.0.1:1234",
    protocol: "openai-chat",
  });
  assert.deepEqual(resolveEndpoint("http://[::1]:11434/v1", { mode: "local", provider: "ollama" }), {
    url: "http://[::1]:11434/v1/chat/completions",
    origin: "http://[::1]:11434",
    protocol: "openai-chat",
  });

  // 5. Security validation: reject non-public IPs, metadata IP, loopback, credentials, query, hash, non-HTTPS for online mode
  const badOnlineUrls = [
    "https://127.0.0.1/chat/completions",
    "https://169.254.169.254/latest/meta-data",
    "https://10.0.0.1/v1",
    "https://172.16.0.5/v1",
    "https://192.168.1.1/v1",
    "https://0.0.0.0/v1",
    "https://[::1]/v1",
    "https://[::ffff:127.0.0.1]/v1",
    "https://localhost/v1",
    "https://svc.internal/v1",
    "https://printer.local/v1",
    "https://router.home.arpa/v1",
    "http://api.deepseek.com/chat/completions",
    "https://api.deepseek.com:8443/chat/completions",
    "https://user:pass@api.deepseek.com/chat/completions",
    "https://api.deepseek.com/chat/completions?foo=bar",
    "https://api.deepseek.com/chat/completions#frag",
    "file:///etc/passwd",
  ];
  for (const bad of badOnlineUrls) {
    assert.throws(() => resolveEndpoint(bad, { mode: "online", provider: "custom" }), `Expected online rejection for ${bad}`);
  }

  const badLocalUrls = [
    "http://192.168.1.10:11434/api/chat",
    "http://10.0.0.2:11434/v1",
    "http://169.254.169.254/v1",
    "http://0.0.0.0:11434/api/chat",
    "http://api.deepseek.com/v1",
    "http://user:pass@127.0.0.1:11434/api/chat",
    "http://127.0.0.1:11434/api/chat?x=1",
  ];
  for (const bad of badLocalUrls) {
    assert.throws(() => resolveEndpoint(bad, { mode: "local", provider: "ollama" }), `Expected local rejection for ${bad}`);
  }
});

test("v0.3.3 Legacy DeepSeek base URL + secret preservation + 404 hint + live isolated local OpenAI/Ollama mock server", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "etrady-v033-model-"));
  const fakeSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: plain => Buffer.from("enc:" + plain, "utf8"),
    decryptString: buf => {
      const str = buf.toString("utf8");
      assert.ok(str.startsWith("enc:"));
      return str.slice(4);
    },
  };

  // 1. Simulate an existing v0.3.2 user config with DeepSeek Base URL "https://api.deepseek.com/" & saved encrypted key (no secretOrigin yet)
  const legacyKey = "sk-fictional-user-existing-key-9999";
  fs.writeFileSync(
    path.join(tempDir, "preferences.json"),
    JSON.stringify({
      mode: "online",
      provider: "deepseek",
      endpoint: "https://api.deepseek.com/",
      model: "deepseek-flash",
      secret: fakeSafeStorage.encryptString(legacyKey).toString("base64"),
      translationEnabled: true,
      target: "en",
    }, null, 2),
    "utf8"
  );

  const capturedRequests = [];
  let mockStatus = 200;
  let mockBody = JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ source_language: "ZH", translation: "Hello, this is a fictional draft translation." }) } }],
  });

  const model = new ModelConfig(tempDir, fakeSafeStorage, {
    requestImpl: async (url, opts) => {
      capturedRequests.push({ url, opts });
      return { status: mockStatus, headers: {}, text: mockBody };
    },
  });

  assert.equal(model.status().hasKey, true);
  assert.equal(model.status().resolvedEndpoint, "https://api.deepseek.com/chat/completions");

  // Translates immediately WITHOUT re-saving or losing the legacy saved key!
  const tr = await model.translateRich({ text: "您好，这是一条测试草稿。", target: "en", confirmed: true });
  assert.equal(tr.translation, "Hello, this is a fictional draft translation.");
  assert.equal(capturedRequests.length, 1);
  assert.equal(capturedRequests[0].url, "https://api.deepseek.com/chat/completions");
  assert.equal(capturedRequests[0].opts.headers.Authorization, `Bearer ${legacyKey}`);
  assert.equal(JSON.parse(capturedRequests[0].opts.body).model, "deepseek-flash");

  // 2. HTTP 404 produces clear actionable diagnostic hint and NEVER leaks API key
  mockStatus = 404;
  mockBody = JSON.stringify({ error: { message: `Not Found for Bearer ${legacyKey}` } });
  await assert.rejects(
    () => model.translateRich({ text: "您好，测试 404 报错提示。", target: "en", confirmed: true }),
    err => {
      assert.match(err.message, /HTTP 404/);
      assert.match(err.message, /https:\/\/api\.deepseek\.com\/chat\/completions/);
      assert.match(err.message, /deepseek-flash/);
      assert.doesNotMatch(err.message, new RegExp(legacyKey));
      return true;
    }
  );

  // 3. Secret preservation: same-origin path change & toggling rules mode NEVER wipe existing secret
  const afterPathEdit = model.update({
    mode: "online",
    provider: "deepseek",
    endpoint: "https://api.deepseek.com/chat/completions",
    model: "deepseek-flash",
    key: "",
  });
  assert.equal(afterPathEdit.hasKey, true);
  assert.equal(afterPathEdit.keyOrigin, "https://api.deepseek.com");

  model.update({ mode: "rules" });
  assert.equal(model.status().hasKey, true, "Switching temporarily to offline rules mode must not destroy saved secret");
  const backOnline = model.update({
    mode: "online",
    provider: "deepseek",
    endpoint: "https://api.deepseek.com/v1/",
    model: "deepseek-flash",
    key: "",
  });
  assert.equal(backOnline.hasKey, true);
  assert.equal(backOnline.resolvedEndpoint, "https://api.deepseek.com/v1/chat/completions");

  // 4. Cross-origin endpoint change WITHOUT new key MUST refuse & keep original config/secret completely intact!
  const diskBefore = fs.readFileSync(path.join(tempDir, "preferences.json"), "utf8");
  assert.throws(
    () => model.update({
      mode: "online",
      provider: "openai",
      endpoint: "https://api.openai.com/v1/chat/completions",
      model: "gpt-4o-mini",
      key: "",
    }),
    /API 服务域名已变更/
  );
  assert.equal(fs.readFileSync(path.join(tempDir, "preferences.json"), "utf8"), diskBefore);
  assert.equal(model.status().endpoint, "https://api.deepseek.com/v1/");
  assert.equal(model.status().hasKey, true);

  // 5. Explicit removeKey clears secret; supplying a new key on a new origin succeeds
  model.update({ removeKey: true });
  assert.equal(model.status().hasKey, false);
  model.update({
    mode: "online",
    provider: "openai",
    endpoint: "https://api.openai.com/v1/",
    model: "gpt-4o-mini",
    key: "sk-fictional-openai-new-key-8888",
  });
  assert.equal(model.status().hasKey, true);
  assert.equal(model.status().keyOrigin, "https://api.openai.com");

  // 6. Live isolated 127.0.0.1 HTTP server verifying BOTH Ollama native /api/chat AND OpenAI-compatible /v1/ -> /v1/chat/completions + 404!
  const hitPaths = [];
  const localServer = http.createServer((req, res) => {
    hitPaths.push(req.url);
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      if (req.url === "/v1/chat/completions") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ source_language: "ZH", translation: "OpenAI-compat local ok" }) } }],
        }));
      } else if (req.url === "/api/chat") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          message: { content: JSON.stringify({ source_language: "ZH", translation: "Ollama-native local ok" }) },
        }));
      } else {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "endpoint not found" } }));
      }
    });
  });
  await new Promise(resolve => localServer.listen(0, "127.0.0.1", resolve));
  const localPort = localServer.address().port;
  try {
    const localModel = new ModelConfig(fs.mkdtempSync(path.join(os.tmpdir(), "etrady-v033-local-")), fakeSafeStorage);
    localModel.update({ mode: "local", provider: "ollama", endpoint: `http://127.0.0.1:${localPort}/v1/`, model: "qwen2.5-mock" });
    const r1 = await localModel.translateRich({ text: "测试本地 OpenAI 兼容端点", target: "en", confirmed: true });
    assert.equal(r1.translation, "OpenAI-compat local ok");

    localModel.update({ mode: "local", provider: "ollama", endpoint: `http://127.0.0.1:${localPort}/v1/chat/completions`, model: "qwen2.5-mock" });
    const r2 = await localModel.translateRich({ text: "测试本地完整端点不重复路径", target: "en", confirmed: true });
    assert.equal(r2.translation, "OpenAI-compat local ok");

    localModel.update({ mode: "local", provider: "ollama", endpoint: `http://127.0.0.1:${localPort}/`, model: "qwen2.5-mock" });
    const r3 = await localModel.translateRich({ text: "测试本地 Ollama 原生根地址", target: "en", confirmed: true });
    assert.equal(r3.translation, "Ollama-native local ok");

    assert.deepEqual(hitPaths, ["/v1/chat/completions", "/v1/chat/completions", "/api/chat"]);

    localModel.update({ mode: "local", provider: "custom", endpoint: `http://127.0.0.1:${localPort}/wrong-prefix`, model: "bad-model" });
    await assert.rejects(
      () => localModel.translateRich({ text: "测试本地 404 提示", target: "en", confirmed: true }),
      err => {
        assert.match(err.message, /HTTP 404/);
        assert.match(err.message, /wrong-prefix\/chat\/completions/);
        assert.match(err.message, /bad-model/);
        return true;
      }
    );
  } finally {
    localServer.close();
  }
});
