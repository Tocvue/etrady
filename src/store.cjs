"use strict";

const fs = require("node:fs");
const path = require("node:path");
const domain = require("./domain.cjs");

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
    } else {
      this.data = { schema: 1, seller: {}, customers: [], products: [], inquiries: [], documents: [], counters: {}, currency: "USD" };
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
    const seller = { ...domain.pickText(input, domain.sellerFields), ...domain.contact(input) };
    const currency = domain.trim(input.currency, 3).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error("请填写三位币种代码。");
    return this.change(next => {
      next.seller = seller;
      next.currency = currency;
      return seller;
    });
  }

  putEntity(kind, input) {
    const isCustomer = kind === "customers";
    if (!isCustomer && kind !== "products") throw new Error("资料类型无效。");
    const record = isCustomer ? domain.contact(input) : domain.product(input);
    return this.change(next => {
      const previous = next[kind].find(item => item.id === input.id);
      if (input.id && !previous) throw new Error("找不到这条资料。");
      if (!isCustomer && record.sku && next.products.some(p => p.id !== input.id && p.sku.toLowerCase() === record.sku.toLowerCase())) {
        throw new Error("产品库已有相同 SKU。");
      }
      const saved = { ...record, id: previous?.id ?? domain.id() };
      if (previous) next[kind][next[kind].indexOf(previous)] = saved;
      else next[kind].unshift(saved);
      return saved;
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
        next.customers.unshift({ ...customer, id: customerId });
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
      number: previous?.number ?? "",
      buyer: previous?.customerId === order.customerId && input.refreshParties !== true ? previous.buyer : buyer || {},
      seller: previous && input.refreshParties !== true ? previous.seller : this.data.seller,
    };
  }

  saveDocument(input) {
    const order = this.prepareDocument(input);
    return this.change(next => {
      const previous = next.documents.find(item => item.id === order.id);
      if (!previous) {
        const key = order.date.replaceAll("-", "");
        next.counters[key] = (next.counters[key] || 0) + 1;
        order.number = key + "-" + String(next.counters[key]).padStart(3, "0");
        order.id = domain.id();
      }
      order.updatedAt = new Date().toISOString();
      if (previous) next.documents[next.documents.indexOf(previous)] = order;
      else next.documents.unshift(order);
      return order;
    });
  }
}

module.exports = { Store, atomicWrite };

