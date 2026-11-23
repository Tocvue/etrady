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
        profile: { name: "", nameEn: "", nameZh: "", title: "", email: "", phone: "", website: "" },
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
      logo: typeof input?.logo === "string" && input.logo.length <= 2_500_000 ? input.logo.trim() : (this.data.seller?.logo || ""),
      stamp: typeof input?.stamp === "string" && input.stamp.length <= 2_500_000 ? input.stamp.trim() : (this.data.seller?.stamp || ""),
      defaults: {
        payment: domain.trim(input?.defaultPayment ?? input?.defaults?.payment ?? this.data.seller?.defaults?.payment ?? "", 500),
        lead: domain.trim(input?.defaultLeadTime ?? input?.defaults?.lead ?? this.data.seller?.defaults?.lead ?? "", 500),
        packing: domain.trim(input?.defaultPacking ?? input?.defaults?.packing ?? this.data.seller?.defaults?.packing ?? "", 500),
        incoterm: domain.trim(input?.defaultIncoterm ?? input?.defaults?.incoterm ?? this.data.seller?.defaults?.incoterm ?? "", 300),
        notes: domain.trim(input?.defaultNotes ?? input?.defaults?.notes ?? this.data.seller?.defaults?.notes ?? "", 2000),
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

  previewCsvProducts(csvText) {
    const rows = parseCsv(csvText);
    if (rows.length < 2) {
      return { ok: false, presentFields: [], toCreate: [], toUpdate: [], conflicts: [], errors: ["CSV 文件未包含产品数据行。"], totalRows: 0 };
    }
    const headers = (rows.shift() || []).map(x => x.trim().toLowerCase());
    const colMap = {
      sku: ["code", "sku", "型号", "内部编码"],
      model: ["model", "对外型号"],
      name: ["name", "product", "产品名称", "品名"],
      spec: ["spec", "specification", "规格", "规格说明"],
      description: ["description", "english description", "外贸描述"],
      fitting: ["fitting", "standard fitting", "标准配件"],
      unit: ["unit", "单位"],
      price: ["price", "unit price", "单价"],
      currency: ["currency", "币种"],
      usdBig: ["usd_big", "usdbig", "美金大客户价"],
      usdReg: ["usd_reg", "usdreg", "美金常规价", "常规批发价"],
      usdSample: ["usd_sample", "usdsample", "美金样品价"],
      rmbBig: ["rmb_big", "rmbbig", "人民币大客户价"],
      rmbReg: ["rmb_reg", "rmbreg", "人民币常规价"],
      rmbSample: ["rmb_sample", "rmbsample", "人民币样品价"],
      hs: ["hs code", "hs", "hscode", "hs编码"],
      origin: ["origin", "原产国", "原产地"],
      moq: ["moq", "起订量"],
      netKg: ["net weight", "net", "netkg", "单件净重"],
      grossKg: ["gross weight", "gross", "grosskg", "单件毛重"],
      lengthCm: ["length", "length cm", "箱长"],
      widthCm: ["width", "width cm", "箱宽"],
      heightCm: ["height", "height cm", "箱高"],
      unitsPerCarton: ["per carton", "carton qty", "unitspercarton", "每箱数量"],
    };

    const indexFor = field => headers.findIndex(h => (colMap[field] || []).includes(h));
    const presentFields = Object.keys(colMap).filter(field => indexFor(field) >= 0);

    const toCreate = [];
    const toUpdate = [];
    const errors = [];
    const seenSkusInCsv = new Set();

    rows.forEach((col, rowIdx) => {
      const lineNo = rowIdx + 2;
      const rawByField = {};
      for (const field of presentFields) {
        const idx = indexFor(field);
        rawByField[field] = idx >= 0 ? (col[idx] ?? "").trim() : "";
      }

      const skuVal = domain.trim(rawByField.sku || rawByField.model || "", 120);
      const modelVal = domain.trim(rawByField.model || rawByField.sku || "", 120);
      const nameVal = domain.trim(rawByField.name || "", 240);

      if (!skuVal && !modelVal && !nameVal) {
        errors.push(`第 ${lineNo} 行：缺少 SKU/型号与产品名称。`);
        return;
      }

      const skuKey = (skuVal || modelVal).toLowerCase();
      if (skuKey) {
        if (seenSkusInCsv.has(skuKey)) {
          errors.push(`第 ${lineNo} 行：CSV 文件内存在重复 SKU「${skuVal || modelVal}」。`);
          return;
        }
        seenSkusInCsv.add(skuKey);
      }

      // Build ONLY explicitly provided fields — never fabricate origin="China" or unitsPerCarton=1!
      const provided = {};
      if (skuVal) { provided.sku = skuVal; provided.code = skuVal; }
      if (modelVal) provided.model = modelVal;
      if (nameVal) provided.name = nameVal;
      for (const field of presentFields) {
        if (["sku", "model", "name"].includes(field)) continue;
        const val = rawByField[field];
        if (val !== "") {
          provided[field] = val;
          if (field === "hs") provided.hsCode = val;
        }
      }
      if (provided.price === undefined && provided.usdReg !== undefined) {
        provided.price = provided.usdReg;
      }

      const existing = skuKey
        ? this.data.products.find(p => (p.sku || p.code || p.model || "").toLowerCase() === skuKey)
        : null;

      try {
        if (existing) {
          // Merge ONLY columns explicitly present and non-empty in CSV so absent columns NEVER overwrite existing fields
          const mergedCandidate = { ...existing, ...provided };
          const validated = domain.product(mergedCandidate);
          toUpdate.push({
            lineNo,
            existingId: existing.id,
            sku: validated.sku,
            name: validated.name,
            existingName: existing.name,
            updatedFields: Object.keys(provided),
            preservedMissingFields: ["origin", "hs", "spec", "unitsPerCarton", "netKg", "grossKg", "lengthCm", "widthCm", "heightCm"]
              .filter(f => !presentFields.includes(f) && existing[f] !== "" && existing[f] != null),
            record: validated,
          });
        } else {
          const validated = domain.product({
            sku: skuVal || modelVal,
            code: skuVal || modelVal,
            model: modelVal || skuVal,
            name: nameVal || modelVal || skuVal,
            ...provided,
          });
          toCreate.push({
            lineNo,
            sku: validated.sku,
            name: validated.name,
            record: validated,
          });
        }
      } catch (err) {
        errors.push(`第 ${lineNo} 行（${skuVal || nameVal || "未知"}）：${err.message}`);
      }
    });

    if (!errors.length && !toCreate.length && !toUpdate.length) {
      errors.push("未能在 CSV 中识别到含型号/SKU 和名称的产品行。");
    }

    return {
      ok: errors.length === 0 && (toCreate.length + toUpdate.length > 0),
      presentFields,
      toCreate,
      toUpdate,
      conflicts: toUpdate,
      errors,
      totalRows: rows.length,
    };
  }

  importCsvProducts(csvText, { conflictStrategy = "update" } = {}) {
    const preview = this.previewCsvProducts(csvText);
    if (preview.errors.length) {
      throw new Error("CSV 导入校验失败（未写入任何数据）：\n" + preview.errors.join("\n"));
    }
    if (conflictStrategy === "abort" && preview.conflicts.length) {
      throw new Error(`检测到 ${preview.conflicts.length} 条重复 SKU 冲突，已中止导入（未写入任何数据）。`);
    }
    return this.change(next => {
      let imported = 0;
      let updated = 0;
      let skipped = 0;
      for (const item of preview.toCreate) {
        next.products.push({ ...item.record, id: domain.id() });
        imported++;
      }
      for (const item of preview.toUpdate) {
        if (conflictStrategy === "skip") {
          skipped++;
          continue;
        }
        const idx = next.products.findIndex(p => p.id === item.existingId);
        if (idx >= 0) {
          next.products[idx] = {
            ...next.products[idx],
            ...item.record,
            image: next.products[idx].image || item.record.image || "",
            priceRanges: next.products[idx].priceRanges?.length ? next.products[idx].priceRanges : item.record.priceRanges,
            priceTiers: next.products[idx].priceTiers?.length ? next.products[idx].priceTiers : item.record.priceTiers,
            id: next.products[idx].id,
          };
          updated++;
        }
      }
      return { imported, updated, skipped, total: next.products.length, presentFields: preview.presentFields };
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

  exportBackup({ includeKb = true } = {}) {
    const safe = structuredClone(this.data);
    delete safe.secret;
    if (!includeKb) {
      safe.kb = { dir: "", files: [], indexedAt: 0 };
    }
    return {
      ...safe,
      exportedAt: new Date().toISOString(),
      app: "Etrady Public",
      version: "0.3.0",
      manifest: {
        includesKb: Boolean(includeKb),
        excludedSensitive: [
          "preferences.json (AI API keys stored via OS safeStorage)",
          "persist:etrady-public-whatsapp (WhatsApp Web login cookies & session)",
        ],
        counts: {
          letterheads: (safe.letterheads || []).length,
          customers: (safe.customers || []).length,
          products: (safe.products || []).length,
          inquiries: (safe.inquiries || []).length,
          documents: (safe.documents || []).length,
          packingLists: (safe.packingLists || []).length,
          todos: (safe.todos || []).length,
          kbFiles: (safe.kb?.files || []).length,
        },
      },
    };
  }

  restoreBackup(rawSnapshot, { keepExistingBackup = true } = {}) {
    const snapshot = typeof rawSnapshot === "string" ? JSON.parse(rawSnapshot) : rawSnapshot;
    if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.customers) || !Array.isArray(snapshot.products)) {
      throw new Error("备份文件格式无效：缺少客户或产品列表。");
    }
    let preRestoreBackupPath = "";
    if (keepExistingBackup) {
      const backupsDir = path.join(this.dir, "backups");
      fs.mkdirSync(backupsDir, { recursive: true, mode: 0o700 });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      preRestoreBackupPath = path.join(backupsDir, `pre-restore-${stamp}.json`);
      atomicWrite(preRestoreBackupPath, JSON.stringify(this.exportBackup({ includeKb: true }), null, 2));
    }
    const restored = this.change(next => {
      next.schema = 1;
      next.currency = /^[A-Z]{3}$/.test(String(snapshot.currency || "").toUpperCase()) ? String(snapshot.currency).toUpperCase() : "USD";
      next.seller = snapshot.seller && typeof snapshot.seller === "object" ? structuredClone(snapshot.seller) : (snapshot.company ? structuredClone(snapshot.company) : {});
      next.letterheads = Array.isArray(snapshot.letterheads) && snapshot.letterheads.length
        ? structuredClone(snapshot.letterheads)
        : (next.seller?.company ? [structuredClone(next.seller)] : []);
      next.profile = snapshot.profile && typeof snapshot.profile === "object"
        ? structuredClone(snapshot.profile)
        : { name: "", nameEn: "", nameZh: "", title: "", email: "", phone: "", website: "" };
      next.customers = structuredClone(snapshot.customers);
      next.products = structuredClone(snapshot.products);
      next.inquiries = Array.isArray(snapshot.inquiries) ? structuredClone(snapshot.inquiries) : [];
      next.documents = Array.isArray(snapshot.documents)
        ? structuredClone(snapshot.documents)
        : (Array.isArray(snapshot.orders) ? structuredClone(snapshot.orders) : []);
      next.packingLists = Array.isArray(snapshot.packingLists) ? structuredClone(snapshot.packingLists) : [];
      next.todos = Array.isArray(snapshot.todos) ? structuredClone(snapshot.todos) : [];
      next.kb = snapshot.kb && typeof snapshot.kb === "object"
        ? {
            dir: domain.trim(snapshot.kb.dir, 500),
            files: Array.isArray(snapshot.kb.files) ? structuredClone(snapshot.kb.files) : [],
            indexedAt: Number(snapshot.kb.indexedAt || 0),
          }
        : { dir: "", files: [], indexedAt: 0 };
      next.counters = snapshot.counters && typeof snapshot.counters === "object" ? structuredClone(snapshot.counters) : {};
      return next;
    });
    Object.defineProperty(restored, "_preRestoreBackupPath", {
      value: preRestoreBackupPath,
      enumerable: false,
    });
    return restored;
  }
}

module.exports = { Store, atomicWrite, parseCsv };
