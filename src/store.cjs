"use strict";

const fs = require("node:fs");
const path = require("node:path");
const domain = require("./domain.cjs");
const { DEFAULT_COMPANY_LOGO_SVG } = require("./document.cjs");

function atomicWrite(location, content) {
  const temp = path.join(path.dirname(location), "." + path.basename(location) + "." + domain.id());
  try {
    const fd = fs.openSync(temp, "wx", 0o600);
    try { fs.writeFileSync(fd, content); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(temp, location);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function parseCsv(text) {
  const rows = [];
  const row = [];
  let cell = "";
  let quoted = false;
  const s = String(text || "").replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const next = s[i + 1];
    if (ch === '"') {
      if (quoted && next === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (ch === "," && !quoted) {
      row.push(cell.trim());
      cell = "";
    } else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && next === "\n") i++;
      row.push(cell.trim());
      if (row.some(v => v !== "")) rows.push(row.splice(0));
      cell = "";
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some(v => v !== "")) rows.push(row);
  return rows;
}

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, "workspace.json");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (fs.existsSync(this.file)) {
      this.data = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (this.data.schema !== 1 || !["customers", "products", "inquiries", "documents"].every(name => Array.isArray(this.data[name]))) {
        throw new Error("工作区版本无法读取。原始文件已保留。");
      }
      this.data.packingLists = Array.isArray(this.data.packingLists) ? this.data.packingLists : [];
      this.data.letterheads = Array.isArray(this.data.letterheads) ? this.data.letterheads : [];
      this.data.todos = Array.isArray(this.data.todos) ? this.data.todos : [];
      this.data.profile = this.data.profile && typeof this.data.profile === "object" ? this.data.profile : {};
      this.data.kb = this.data.kb && typeof this.data.kb === "object" ? this.data.kb : { dir: "", files: [], indexedAt: 0 };
    } else {
      this.data = {
        schema: 1,
        seller: {},
        letterheads: [],
        profile: { name: "Alex Chen", nameEn: "Alex Chen", nameZh: "陈明 (Demo)", title: "Export Manager", email: "export-demo@harborlight.example", phone: "+86 574 5550 0199", website: "https://harborlight.example" },
        customers: [],
        products: [],
        inquiries: [],
        documents: [],
        packingLists: [],
        todos: [],
        kb: { dir: "", files: [], indexedAt: 0 },
        counters: {},
        currency: "USD",
      };
    }
  }

  change(fn) {
    const next = structuredClone(this.data);
    const result = fn(next);
    atomicWrite(this.file, JSON.stringify(next, null, 2));
    this.data = next;
    return result;
  }

  saveSeller(input) {
    const companyName = domain.trim(input?.company || input?.name, 500);
    const normalizedInput = { ...input, company: companyName };
    const seller = {
      ...domain.pickText(normalizedInput, domain.sellerFields),
      ...domain.contact(normalizedInput),
      name: companyName,
      logo: typeof input?.logo === "string" && input.logo.length <= 2_500_000 ? input.logo.trim() : (this.data.seller?.logo || DEFAULT_COMPANY_LOGO_SVG),
      stamp: typeof input?.stamp === "string" && input.stamp.length <= 2_500_000 ? input.stamp.trim() : (this.data.seller?.stamp || ""),
      defaults: {
        payment: domain.trim(input?.defaultPayment ?? input?.defaults?.payment ?? this.data.seller?.defaults?.payment ?? "30% T/T deposit, 70% before shipment", 500),
        lead: domain.trim(input?.defaultLeadTime ?? input?.defaults?.lead ?? this.data.seller?.defaults?.lead ?? "Within 15-21 working days upon receipt of deposit.", 500),
        packing: domain.trim(input?.defaultPacking ?? input?.defaults?.packing ?? this.data.seller?.defaults?.packing ?? "Export standard carton packing.", 500),
        incoterm: domain.fullIncoterm(input?.defaultIncoterm ?? input?.defaults?.incoterm ?? this.data.seller?.defaults?.incoterm ?? "FCA Shenzhen, China, Incoterms® 2020"),
        notes: domain.trim(input?.defaultNotes ?? input?.defaults?.notes ?? this.data.seller?.defaults?.notes ?? "All prices are subject to the seller's written confirmation.", 2000),
      },
    };
    const rawCurrency = domain.trim(input?.currency || this.data.currency || "USD", 3).toUpperCase();
    if (!/^[A-Z]{3}$/.test(rawCurrency)) throw new Error("请填写三位币种代码。");
    return this.change(next => {
      const entityId = domain.trim(input?.id, 100) || next.seller?.id || "entity_default";
      seller.id = entityId;
      next.seller = seller;
      next.currency = rawCurrency;
      next.letterheads = Array.isArray(next.letterheads) ? next.letterheads : [];
      const idx = next.letterheads.findIndex(x => x.id === entityId);
      if (idx >= 0) next.letterheads[idx] = seller;
      else next.letterheads.unshift(seller);
      return seller;
    });
  }

  selectLetterhead(id) {
    return this.change(next => {
      const found = (next.letterheads || []).find(x => x.id === id);
      if (!found) throw new Error("找不到该公司抬头。");
      next.seller = structuredClone(found);
      return next.seller;
    });
  }

  deleteLetterhead(id) {
    return this.change(next => {
      if ((next.letterheads || []).length <= 1) throw new Error("至少保留一个公司抬头。");
      next.letterheads = next.letterheads.filter(x => x.id !== id);
      if (next.seller?.id === id) next.seller = structuredClone(next.letterheads[0]);
      return next.seller;
    });
  }

  saveProfile(input) {
    const profile = {
      name: domain.trim(input?.name || input?.nameEn || "Sales", 120),
      nameEn: domain.trim(input?.nameEn, 120),
      nameZh: domain.trim(input?.nameZh, 120),
      title: domain.trim(input?.title || "Export Manager", 120),
      email: domain.trim(input?.email, 200),
      phone: domain.trim(input?.phone, 120),
      website: domain.trim(input?.website, 300),
    };
    return this.change(next => {
      next.profile = profile;
      return profile;
    });
  }

  putEntity(kind, input) {
    const isCustomer = kind === "customers";
    if (!isCustomer && kind !== "products") throw new Error("资料类型无效。");
    const record = isCustomer ? domain.contact(input) : domain.product(input);
    return this.change(next => {
      const previous = next[kind].find(item => item.id === input.id);
      if (input.id && !previous) throw new Error("找不到这条资料。");
      if (!isCustomer && record.sku && next.products.some(p => p.id !== input.id && (p.sku || p.code || "").toLowerCase() === record.sku.toLowerCase())) {
        throw new Error("产品库已有相同 SKU。");
      }
      const saved = { ...record, id: previous?.id ?? domain.id() };
      if (previous) next[kind][next[kind].indexOf(previous)] = saved;
      else next[kind].unshift(saved);
      return saved;
    });
  }

  deleteEntity(kind, id) {
    if (!["customers", "products", "inquiries", "documents", "packingLists", "todos"].includes(kind)) {
      throw new Error("资料类型无效。");
    }
    return this.change(next => {
      next[kind] = (next[kind] || []).filter(item => item.id !== id);
      return true;
    });
  }

  batchBindProductImage({ productIds, image }) {
    if (!Array.isArray(productIds) || !productIds.length) throw new Error("请先勾选要绑定图片的产品。");
    const safeImage = typeof image === "string" && image.length <= 2_500_000 ? image.trim() : "";
    const idSet = new Set(productIds);
    return this.change(next => {
      let count = 0;
      next.products = next.products.map(p => {
        if (!idSet.has(p.id)) return p;
        count++;
        return { ...p, image: safeImage };
      });
      return { count };
    });
  }

  importCsvProducts(csvText) {
    const rows = parseCsv(csvText);
    if (rows.length < 2) throw new Error("CSV 文件未包含产品数据行。");
    const headers = (rows.shift() || []).map(x => x.trim().toLowerCase());
    return this.change(next => {
      let imported = 0;
      let updated = 0;
      for (const col of rows) {
        const get = (...names) => {
          const i = headers.findIndex(x => names.includes(x));
          return i >= 0 ? col[i] || "" : "";
        };
        const sku = domain.trim(get("code", "sku", "model", "型号", "内部编码"), 120);
        const model = domain.trim(get("model", "对外型号", "sku", "code", "型号"), 120) || sku;
        const name = domain.trim(get("name", "product", "产品名称", "品名"), 240);
        if (!sku && !model && !name) continue;
        const rawProd = domain.product({
          sku: sku || model,
          code: sku || model,
          model: model || sku,
          name: name || model || sku,
          spec: get("spec", "specification", "规格", "规格说明"),
          description: get("description", "english description", "外贸描述"),
          fitting: get("fitting", "standard fitting", "标准配件"),
          unit: get("unit", "单位") || "pcs",
          price: get("price", "unit price", "单价", "usd_reg", "常规批发价"),
          currency: get("currency", "币种") || next.currency || "USD",
          usdBig: get("usd_big", "usdbig", "美金大客户价"),
          usdReg: get("usd_reg", "usdreg", "美金常规价"),
          usdSample: get("usd_sample", "usdsample", "美金样品价"),
          rmbBig: get("rmb_big", "rmbbig", "人民币大客户价"),
          rmbReg: get("rmb_reg", "rmbreg", "人民币常规价"),
          rmbSample: get("rmb_sample", "rmbsample", "人民币样品价"),
          hs: get("hs code", "hs", "hscode", "hs编码"),
          origin: get("origin", "原产国", "原产地") || "China",
          moq: get("moq", "起订量"),
          netKg: get("net weight", "net", "netkg", "单件净重"),
          grossKg: get("gross weight", "gross", "grosskg", "单件毛重"),
          lengthCm: get("length", "length cm", "箱长"),
          widthCm: get("width", "width cm", "箱宽"),
          heightCm: get("height", "height cm", "箱高"),
          unitsPerCarton: get("per carton", "carton qty", "unitspercarton", "每箱数量") || 1,
        });
        const existingIdx = next.products.findIndex(p => (p.sku || p.code || "").toLowerCase() === rawProd.sku.toLowerCase());
        if (existingIdx >= 0) {
          next.products[existingIdx] = { ...next.products[existingIdx], ...rawProd, image: next.products[existingIdx].image || rawProd.image, id: next.products[existingIdx].id };
          updated++;
        } else {
          next.products.push({ ...rawProd, id: domain.id() });
          imported++;
        }
      }
      if (!imported && !updated) throw new Error("未能在 CSV 中识别到含型号/SKU 和名称的产品行。");
      return { imported, updated, total: next.products.length };
    });
  }

  saveInquiry(input) {
    if (input.confirm !== true) throw new Error("请先确认询盘字段。");
    const inquiry = domain.normalizeInquiry(input);
    if (!inquiry.sources.length && !Object.values(inquiry.fields).some(Boolean) && !inquiry.items.length) {
      throw new Error("请先添加询盘内容。");
    }
    return this.change(next => {
      const previous = next.inquiries.find(item => item.id === input.id);
      if (input.id && !previous) throw new Error("找不到这条询盘。");
      let customerId = domain.trim(input.customerId, 100);
      if (input.customerMode === "new") {
        const customer = domain.contact(inquiry.fields);
        if (domain.findDuplicates(customer, next.customers).length && input.confirmDuplicate !== true) {
          throw new Error("客户库里已有相似客户，请关联现有客户，或确认另建。");
        }
        customerId = domain.id();
        next.customers.unshift({
          ...customer,
          id: customerId,
          crm: {
            stage: "quoting",
            ownerId: "",
            source: inquiry.sources[0]?.kind === "whatsapp" ? "WhatsApp" : "AI 询盘导入",
            nextFollowUp: "",
            closed: false,
            activities: [{ id: domain.id(), type: "follow_up", date: domain.localDate(), note: "从 AI 询盘工作台确认建档", trackingNo: "", orderNumber: "" }],
          },
        });
      } else if (customerId && !next.customers.some(customer => customer.id === customerId)) {
        throw new Error("关联的客户资料不存在。");
      }
      const saved = { ...inquiry, customerId, id: previous?.id ?? domain.id(), updatedAt: new Date().toISOString() };
      if (previous) next.inquiries[next.inquiries.indexOf(previous)] = saved;
      else next.inquiries.unshift(saved);
      return saved;
    });
  }

  prepareDocument(input) {
    const order = domain.normalizeDoc(input);
    const previous = this.data.documents.find(item => item.id === input.id);
    if (input.id && !previous) throw new Error("找不到这张单据。");
    const buyer = this.data.customers.find(item => item.id === order.customerId);
    if (order.customerId && !buyer) throw new Error("客户资料不存在。");
    return {
      ...order,
      id: previous?.id ?? "",
      number: order.number || previous?.number || "",
      buyer: previous?.customerId === order.customerId && input.refreshParties !== true && previous?.buyer?.company ? previous.buyer : buyer || {},
      seller: previous && input.refreshParties !== true && previous?.seller?.company ? previous.seller : this.data.seller,
    };
  }

  saveDocument(input) {
    const order = this.prepareDocument(input);
    return this.change(next => {
      const previous = next.documents.find(item => item.id === order.id);
      if (!previous) {
        const key = order.date.replaceAll("-", "");
        next.counters[key] = (next.counters[key] || 0) + 1;
        order.number = order.number || (key + "-" + String(next.counters[key]).padStart(3, "0"));
        order.id = domain.id();
      }
      order.updatedAt = new Date().toISOString();
      if (previous) next.documents[next.documents.indexOf(previous)] = order;
      else next.documents.unshift(order);
      return order;
    });
  }

  savePacking(input = {}) {
    const groups = (Array.isArray(input.groups) ? input.groups : []).slice(0, 60).map(g => ({
      id: domain.trim(g?.id, 80) || domain.id(),
      cartonCount: domain.numberOrNull(g?.cartonCount) ?? 1,
      netPerCarton: domain.numberOrNull(g?.netPerCarton) ?? 0,
      grossPerCarton: domain.numberOrNull(g?.grossPerCarton) ?? 0,
      length: domain.numberOrNull(g?.length) ?? 0,
      width: domain.numberOrNull(g?.width) ?? 0,
      height: domain.numberOrNull(g?.height) ?? 0,
      items: (Array.isArray(g?.items) ? g.items : []).slice(0, 40).map(item => ({
        id: domain.trim(item?.id, 80) || domain.id(),
        productId: domain.trim(item?.productId, 100),
        sku: domain.trim(item?.sku, 120),
        description: domain.trim(item?.description, 500),
        qtyPerCarton: domain.numberOrNull(item?.qtyPerCarton) ?? 1,
        unit: domain.trim(item?.unit, 30) || "pcs",
        unitNetWeight: domain.numberOrNull(item?.unitNetWeight),
      })),
    }));
    const linkedOrder = input.orderId ? this.data.documents.find(d => d.id === input.orderId) : null;
    const record = {
      id: domain.trim(input.id, 100),
      orderId: domain.trim(input.orderId, 100),
      number: domain.trim(input.number, 80),
      date: domain.trim(input.date, 20) || domain.localDate(),
      shipmentDate: domain.trim(input.shipmentDate, 20),
      shipTo: domain.trim(input.shipTo, 300),
      contact: domain.trim(input.contact, 160),
      phone: domain.trim(input.phone, 120),
      address: domain.trim(input.address, 500),
      reference: domain.trim(input.reference, 120),
      terms: domain.trim(input.terms, 500),
      language: input.language === "zh" ? "zh" : "en",
      theme: domain.themes[input.theme] ? input.theme : "navy",
      groups,
      updatedAt: new Date().toISOString(),
    };
    const issues = domain.packingIssues(record, linkedOrder);
    if (issues.length) throw new Error(issues.join("\n"));

    return this.change(next => {
      next.packingLists = Array.isArray(next.packingLists) ? next.packingLists : [];
      const previous = next.packingLists.find(x => x.id === record.id);
      if (!previous) {
        const key = "pl_" + record.date.replaceAll("-", "");
        next.counters[key] = (next.counters[key] || 0) + 1;
        record.number = record.number || ("PL" + record.date.replaceAll("-", "") + String(next.counters[key]).padStart(2, "0"));
        record.id = domain.id();
      }
      if (previous) next.packingLists[next.packingLists.indexOf(previous)] = record;
      else next.packingLists.unshift(record);
      return record;
    });
  }

  saveTodos(todos) {
    if (!Array.isArray(todos)) throw new Error("待办列表格式无效。");
    return this.change(next => {
      next.todos = todos.slice(0, 200).map(t => ({
        id: domain.trim(t?.id, 80) || domain.id(),
        text: domain.trim(t?.text, 400),
        customerId: domain.trim(t?.customerId, 100),
        dueDate: domain.trim(t?.dueDate, 20),
        done: Boolean(t?.done),
        createdAt: domain.trim(t?.createdAt, 40) || new Date().toISOString(),
      })).filter(t => t.text);
      return next.todos;
    });
  }

  saveKb(kb) {
    return this.change(next => {
      next.kb = {
        dir: domain.trim(kb?.dir, 500),
        files: (Array.isArray(kb?.files) ? kb.files : []).slice(0, 400).map(f => ({
          path: domain.trim(f?.path, 500),
          name: domain.trim(f?.name, 200),
          content: domain.trim(f?.content, 100_000),
        })),
        indexedAt: Date.now(),
      };
      return next.kb;
    });
  }

  exportBackup() {
    const safe = structuredClone(this.data);
    delete safe.secret;
    return {
      ...safe,
      exportedAt: new Date().toISOString(),
      app: "Etrady Public",
      version: "0.2.0",
    };
  }

  restoreBackup(rawSnapshot) {
    const snapshot = typeof rawSnapshot === "string" ? JSON.parse(rawSnapshot) : rawSnapshot;
    if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.customers) || !Array.isArray(snapshot.products)) {
      throw new Error("备份文件格式无效：缺少客户或产品列表。");
    }
    return this.change(next => {
      next.schema = 1;
      next.currency = /^[A-Z]{3}$/.test(String(snapshot.currency || "").toUpperCase()) ? String(snapshot.currency).toUpperCase() : "USD";
      next.seller = snapshot.seller && typeof snapshot.seller === "object" ? snapshot.seller : (snapshot.company || next.seller || {});
      next.letterheads = Array.isArray(snapshot.letterheads) && snapshot.letterheads.length ? snapshot.letterheads : (next.seller?.company ? [next.seller] : []);
      next.profile = snapshot.profile && typeof snapshot.profile === "object" ? snapshot.profile : next.profile;
      next.customers = snapshot.customers;
      next.products = snapshot.products;
      next.inquiries = Array.isArray(snapshot.inquiries) ? snapshot.inquiries : [];
      next.documents = Array.isArray(snapshot.documents) ? snapshot.documents : (Array.isArray(snapshot.orders) ? snapshot.orders : []);
      next.packingLists = Array.isArray(snapshot.packingLists) ? snapshot.packingLists : [];
      next.todos = Array.isArray(snapshot.todos) ? snapshot.todos : [];
      next.counters = snapshot.counters && typeof snapshot.counters === "object" ? snapshot.counters : {};
      return next;
    });
  }
}

module.exports = { Store, atomicWrite, parseCsv };
