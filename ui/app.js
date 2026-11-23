"use strict";

(function () {
  const DOC_TYPE_LABELS = {
    "quotation-moq": "MOQ 报价单",
    quotation: "标准报价单",
    "quotation-tier": "阶梯区间报价单",
    quote: "标准报价单",
    pi: "形式发票 (PI)",
    contract: "销售合同 (SC)",
    ci: "商业发票 (CI)",
    inv: "发票 (INV)",
    invoice: "发票 (INV)",
    pl: "装箱单 (PL)",
    packing: "装箱单 (PL)",
    customs: "报关草单",
    authorization: "出口授权书",
  };

  const ORDER_STAGE_LABELS = {
    draft: "草稿 (Draft)",
    sent: "已发客户 (Sent)",
    production: "生产备货 (Production)",
    completed: "已完结 (Completed)",
  };

  const CUSTOMER_STAGE_LABELS = {
    new: "新询盘 (New)",
    quoted: "报价沟通 (Quoted)",
    sampling: "样品评估 (Sampling)",
    won: "成交复购 (Won)",
  };

  const INQUIRY_FIELD_DEFS = [
    { key: "company", label: "客户公司名称 (Company)" },
    { key: "contact", label: "联系人 (Contact)" },
    { key: "email", label: "业务邮箱 (Email)" },
    { key: "phone", label: "电话 / WhatsApp" },
    { key: "country", label: "国家 / 地区 (Country)" },
    { key: "website", label: "企业网址 (Website)" },
    { key: "address", label: "公司地址 (Address)" },
    { key: "model", label: "主询盘型号 (Primary SKU)" },
    { key: "specification", label: "规格与定制要求 (Spec)" },
    { key: "quantity", label: "数量 (Quantity)" },
    { key: "targetPrice", label: "客户目标价 (Target Price)" },
    { key: "incoterm", label: "贸易条款 (Incoterm)" },
    { key: "leadTime", label: "期望交期 (Lead Time)" },
    { key: "paymentTerms", label: "付款方式 (Payment)" },
  ];

  const state = {
    view: "dashboard",
    bootstrap: null,
    customers: [],
    products: [],
    inquiries: [],
    documents: [],
    packings: [],
    todos: [],
    letterheads: [],
    company: {},
    profile: {},
    ai: {},
    themes: [],
    languages: [],
    currentDoc: null,
    currentPacking: null,
    currentInquiry: {
      rawText: "",
      websiteUrl: "",
      sources: [],
      analysis: null,
      confirmedFields: {},
      selectedCustomerId: "",
    },
    editingProductRanges: [],
    editingProductImage: "",
    batchBindDataUrl: "",
    previewZoom: 72,
  };

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function todayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  function plusDaysIso(days) {
    return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  }

  function formatMoney(amount, currency = "USD") {
    const num = Number(amount || 0);
    const symbolMap = { USD: "$", RMB: "¥", CNY: "¥", EUR: "€", GBP: "£", AUD: "A$" };
    const sym = symbolMap[currency] || `${currency} `;
    return `${sym}${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function showToast(message, isError = false) {
    const container = $("toastContainer");
    if (!container) return;
    const el = document.createElement("div");
    el.className = `toast${isError ? " error-status" : ""}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3600);
  }

  function makeDefaultProductSvg(sku = "SKU", label = "Etrady Demo") {
    const safeSku = escapeHtml(String(sku || "SKU").slice(0, 14));
    const safeLabel = escapeHtml(String(label || "Demo Product").slice(0, 22));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">
      <rect width="160" height="160" rx="18" fill="#eef4ff"/>
      <rect x="24" y="26" width="112" height="76" rx="10" fill="#1f4b99" opacity="0.14"/>
      <circle cx="80" cy="64" r="24" fill="#1f6feb" opacity="0.85"/>
      <text x="80" y="124" text-anchor="middle" font-family="Arial,sans-serif" font-size="15" font-weight="700" fill="#18233a">${safeSku}</text>
      <text x="80" y="142" text-anchor="middle" font-family="Arial,sans-serif" font-size="10" fill="#5c6f8c">${safeLabel}</text>
    </svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error || new Error("读取文件失败"));
      reader.readAsDataURL(file);
    });
  }

  function pickLocalImageDataUrl() {
    return new Promise(resolve => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/png,image/jpeg,image/webp,image/svg+xml";
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return resolve("");
        try {
          const dataUrl = await readFileAsDataUrl(file);
          resolve(dataUrl);
        } catch (err) {
          showToast(`读取图片失败：${err.message}`, true);
          resolve("");
        }
      };
      input.click();
    });
  }

  // === Navigation & View Management ===
  const VIEW_TITLES = {
    dashboard: ["工作台", "制单快捷入口、今日跟进待办与订单推进看板"],
    order: ["外贸业务单据工作台", "支持 10 类外贸单据、20 套配色主题、8 语种、阶梯价与所见即所得 A4 预览"],
    inquiry: ["AI 询盘工作台", "多来源提取、四类来源核对、多商品识别、冲突解决与一键转报价单"],
    packing: ["装箱数据录入与混装拼箱", "支持同规格多箱与多 SKU 混装拼箱，自动校验毛净重体积与单据一致性"],
    customers: ["客户档案库与 CRM 跟进", "本机管理客户资料、跟进阶段、下次跟进提醒与互动时间轴"],
    products: ["产品库与多币种阶梯价", "维护 SKU 图片、批量绑图、CSV 导入、USD/RMB 三档价与数量区间价"],
    history: ["历史业务单据与装箱单", "检索本机全部历史单据，一键载入编辑、转换下游单据或导出 PDF"],
    profile: ["个人资料", "配置业务员签名信息与联系方式"],
    settings: ["企业设置与多抬头主体", "管理多个公司抬头主体、企业 Logo、收款银行与本机 JSON 备份恢复"],
    ai: ["AI 模型与 WTransor 0.1.9 翻译设置", "配置离线规则、本地 Ollama 或在线大模型，以及 WhatsApp 自动翻译开关"],
  };

  function switchView(viewName) {
    if (!VIEW_TITLES[viewName]) return;
    state.view = viewName;
    document.querySelectorAll(".nav-item[data-view]").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });
    document.querySelectorAll(".view-section").forEach(sec => {
      sec.classList.toggle("active", sec.id === `view-${viewName}`);
    });
    const [title, subtitle] = VIEW_TITLES[viewName];
    if ($("topbarTitle")) $("topbarTitle").textContent = title;
    if ($("topbarSubtitle")) $("topbarSubtitle").textContent = subtitle;

    if (viewName === "order") {
      refreshOrderPreview();
    } else if (viewName === "packing") {
      refreshPackingPreview();
    }
  }

  // === Bootstrap & State Sync ===
  function applyStateFromBackend(data) {
    if (!data) return;
    state.bootstrap = data;
    state.customers = Array.isArray(data.customers) ? data.customers : [];
    state.products = Array.isArray(data.products) ? data.products : [];
    state.inquiries = Array.isArray(data.inquiries) ? data.inquiries : [];
    state.documents = Array.isArray(data.documents) ? data.documents : [];
    state.packings = Array.isArray(data.packings) ? data.packings : [];
    state.todos = Array.isArray(data.todos) ? data.todos : [];
    state.letterheads = Array.isArray(data.letterheads) ? data.letterheads : [];
    state.company = data.company || {};
    state.profile = data.profile || {};
    state.ai = data.ai || {};
    if (Array.isArray(data.themes) && data.themes.length) state.themes = data.themes;
    if (Array.isArray(data.languages) && data.languages.length) state.languages = data.languages;

    updateSidebarBadges();
    renderDashboard();
    populateOrderSelectors();
    renderCustomersView();
    renderProductsView();
    renderHistoryView();
    renderProfileView();
    renderCompanySettingsView();
    renderAiSettingsView();
  }

  function updateSidebarBadges() {
    if ($("navInquiryBadge")) $("navInquiryBadge").textContent = String(state.inquiries.length);
    if ($("navCustomersBadge")) $("navCustomersBadge").textContent = String(state.customers.length);
    if ($("navProductsBadge")) $("navProductsBadge").textContent = String(state.products.length);
    if ($("navHistoryBadge")) $("navHistoryBadge").textContent = String(state.documents.length);

    const pName = state.profile?.name || state.company?.sellerContact || "Alex Rivera";
    const pRole = state.profile?.role || "Regional Sales Director";
    if ($("sidebarUserName")) $("sidebarUserName").textContent = pName;
    if ($("sidebarUserRole")) $("sidebarUserRole").textContent = pRole;
    if ($("sidebarUserAvatar")) $("sidebarUserAvatar").textContent = pName.trim().slice(0, 1).toUpperCase() || "A";

    const modeMap = {
      rules: "本地规则",
      local: "本机模型",
      online: `在线 · ${state.ai?.provider || "AI"}`,
    };
    if ($("sidebarAiModeBadge")) {
      $("sidebarAiModeBadge").textContent = modeMap[state.ai?.mode] || "本地规则";
    }
  }

  // === 1. Dashboard View ===
  function renderDashboard() {
    if ($("statTotalOrders")) $("statTotalOrders").textContent = String(state.documents.length);
    const totalUsd = state.documents.reduce((sum, doc) => {
      const amt = Number(doc.totals?.totalAmount ?? doc.totalAmount ?? 0);
      const curr = doc.currency || "USD";
      const rate = curr === "RMB" || curr === "CNY" ? 1 / Number(doc.exchangeRate || 7.18) : 1;
      return sum + amt * rate;
    }, 0);
    if ($("statTotalAmount")) $("statTotalAmount").textContent = formatMoney(totalUsd, "USD");
    if ($("statTotalCustomers")) $("statTotalCustomers").textContent = String(state.customers.length);
    const followUpCount = state.customers.filter(c => c.stage !== "won").length;
    if ($("statCustomersSub")) $("statCustomersSub").textContent = `${followUpCount} 家跟进中客户`;
    if ($("statTotalProducts")) $("statTotalProducts").textContent = String(state.products.length);
    if ($("statProductsSub")) $("statProductsSub").textContent = `${state.inquiries.length} 条已归档询盘`;

    // Recent Orders
    const recentWrap = $("dashboardRecentOrders");
    if (recentWrap) {
      const recent = state.documents.slice(0, 6);
      if (!recent.length) {
        recentWrap.innerHTML = `<div class="empty-state">暂无历史单据，点击上方「快速制单」按钮立即创建。</div>`;
      } else {
        recentWrap.innerHTML = recent
          .map(doc => {
            const typeLabel = DOC_TYPE_LABELS[doc.type] || doc.type;
            const total = formatMoney(doc.totals?.totalAmount ?? doc.totalAmount ?? 0, doc.currency || "USD");
            const buyer = doc.buyer?.company || doc.customer?.company || "未填写买方";
            return `<div class="recent-order-item" data-open-doc-id="${escapeHtml(doc.id)}">
              <div>
                <strong>${escapeHtml(doc.docNo || doc.number || "未编号")} · ${escapeHtml(typeLabel)}</strong>
                <div class="text-muted">${escapeHtml(buyer)} · ${escapeHtml(doc.date || doc.issueDate || "")}</div>
              </div>
              <div style="text-align:right">
                <strong>${escapeHtml(total)}</strong>
                <div class="text-muted">${escapeHtml(ORDER_STAGE_LABELS[doc.stage || "draft"] || "草稿")}</div>
              </div>
            </div>`;
          })
          .join("");
        recentWrap.querySelectorAll("[data-open-doc-id]").forEach(el => {
          el.addEventListener("click", () => {
            const found = state.documents.find(d => d.id === el.dataset.openDocId);
            if (found) {
              loadDocumentIntoEditor(found);
              switchView("order");
            }
          });
        });
      }
    }

    // Todo list
    const todoWrap = $("dashboardTodoList");
    if (todoWrap) {
      if (!state.todos.length) {
        todoWrap.innerHTML = `<div class="empty-state">今日暂无待办事项</div>`;
      } else {
        todoWrap.innerHTML = state.todos
          .map(
            item => `<div class="todo-row${item.done ? " done" : ""}">
              <input type="checkbox" data-todo-toggle="${escapeHtml(item.id)}" ${item.done ? "checked" : ""} />
              <div class="todo-copy">
                <b>${escapeHtml(item.title || item.text || "")}</b>
                ${item.dueDate ? `<small>截止：${escapeHtml(item.dueDate)}</small>` : ""}
              </div>
              <button type="button" data-todo-del="${escapeHtml(item.id)}" title="删除">×</button>
            </div>`
          )
          .join("");
        todoWrap.querySelectorAll("[data-todo-toggle]").forEach(chk => {
          chk.addEventListener("change", async () => {
            const next = state.todos.map(t => (t.id === chk.dataset.todoToggle ? { ...t, done: chk.checked } : t));
            const res = await window.etrady.run("todos", next);
            applyStateFromBackend(res);
          });
        });
        todoWrap.querySelectorAll("[data-todo-del]").forEach(btn => {
          btn.addEventListener("click", async () => {
            const next = state.todos.filter(t => t.id !== btn.dataset.todoDel);
            const res = await window.etrady.run("todos", next);
            applyStateFromBackend(res);
          });
        });
      }
    }

    // Order pipeline
    const orderPipe = $("dashboardOrderPipeline");
    if (orderPipe) {
      const stages = ["draft", "sent", "production", "completed"];
      orderPipe.innerHTML = stages
        .map(st => {
          const items = state.documents.filter(d => (d.stage || "draft") === st);
          return `<div class="pipeline-col">
            <div class="pipeline-col-head">
              <span>${escapeHtml(ORDER_STAGE_LABELS[st])}</span>
              <span class="badge badge-blue">${items.length}</span>
            </div>
            <div class="pipeline-items">
              ${
                items
                  .slice(0, 4)
                  .map(
                    d => `<div class="pipeline-chip" data-pipe-doc="${escapeHtml(d.id)}">
                      <strong>${escapeHtml(d.docNo || d.number || "")}</strong>
                      <div class="text-muted">${escapeHtml(d.buyer?.company || d.customer?.company || "")}</div>
                    </div>`
                  )
                  .join("") || `<div class="text-muted">暂无单据</div>`
              }
            </div>
          </div>`;
        })
        .join("");
      orderPipe.querySelectorAll("[data-pipe-doc]").forEach(chip => {
        chip.addEventListener("click", () => {
          const found = state.documents.find(d => d.id === chip.dataset.pipeDoc);
          if (found) {
            loadDocumentIntoEditor(found);
            switchView("order");
          }
        });
      });
    }

    // Customer pipeline
    const custPipe = $("dashboardCustomerPipeline");
    if (custPipe) {
      const stages = ["new", "quoted", "sampling", "won"];
      custPipe.innerHTML = stages
        .map(st => {
          const items = state.customers.filter(c => (c.stage || "new") === st);
          return `<div class="pipeline-col">
            <div class="pipeline-col-head">
              <span>${escapeHtml(CUSTOMER_STAGE_LABELS[st])}</span>
              <span class="badge badge-green">${items.length}</span>
            </div>
            <div class="pipeline-items">
              ${
                items
                  .slice(0, 4)
                  .map(
                    c => `<div class="pipeline-chip" data-pipe-cust="${escapeHtml(c.id)}">
                      <strong>${escapeHtml(c.company)}</strong>
                      <div class="text-muted">${escapeHtml(c.contact || "")} · ${escapeHtml(c.country || "")}</div>
                    </div>`
                  )
                  .join("") || `<div class="text-muted">暂无客户</div>`
              }
            </div>
          </div>`;
        })
        .join("");
      custPipe.querySelectorAll("[data-pipe-cust]").forEach(chip => {
        chip.addEventListener("click", () => {
          const found = state.customers.find(c => c.id === chip.dataset.pipeCust);
          if (found) {
            populateCustomerForm(found);
            switchView("customers");
          }
        });
      });
    }
  }

  // === 2. Trade Document & Order Workspace ===
  function createDefaultOrderDoc(type = "quotation") {
    const firstCust = state.customers[0] || {
      company: "Harbour Sends Pty Ltd",
      contact: "Liam Carter",
      country: "Australia",
      email: "liam@harboursends.example",
      phone: "+61 2 8000 4921",
      website: "https://harboursends.example",
      address: "Unit 6, 48 Pier Street, Sydney NSW 2000, Australia",
    };
    const sampleItems = state.products.slice(0, 2).map(p => productToOrderItem(p, p.moq || 100, "USD", "range"));
    if (!sampleItems.length) {
      sampleItems.push({
        sku: "TV-210",
        name: "Aurora Smart Desk Lamp",
        nameZh: "极光智能护眼台灯",
        specification: "Aluminum alloy body, Type-C PD 18W, 3000K-6000K stepless dimming",
        hsCode: "9405.42.00",
        unit: "PCS",
        moq: 100,
        quantity: 200,
        unitPrice: 17.5,
        usdBig: 16.8,
        usdReg: 18.5,
        usdSample: 24.0,
        rmbBig: 119,
        rmbReg: 132,
        rmbSample: 168,
        unitsPerCarton: 10,
        grossWeightKg: 9.2,
        netWeightKg: 8.0,
        lengthCm: 48,
        widthCm: 36,
        heightCm: 32,
        image: makeDefaultProductSvg("TV-210", "Aurora Desk Lamp"),
        priceRanges: [
          { minQty: 1, maxQty: 99, usdPrice: 24.0, rmbPrice: 168 },
          { minQty: 100, maxQty: 499, usdPrice: 18.5, rmbPrice: 132 },
          { minQty: 500, maxQty: 999999, usdPrice: 16.8, rmbPrice: 119 },
        ],
      });
    }
    const prefixMap = {
      "quotation-moq": "QM",
      quotation: "QT",
      "quotation-tier": "QT-TIER",
      pi: "PI",
      contract: "SC",
      ci: "CI",
      inv: "INV",
      pl: "PL",
      customs: "CD",
      authorization: "AUTH",
    };
    const prefix = prefixMap[type] || "ET";
    return {
      id: "",
      type,
      docNo: `${prefix}-${todayIso().replace(/-/g, "")}-01`,
      date: todayIso(),
      validUntil: plusDaysIso(15),
      stage: "draft",
      letterheadId: state.company?.id || state.letterheads[0]?.id || "lh-default",
      language: "en",
      theme: state.themes[0]?.id || "classic-navy",
      currency: state.company?.defaultCurrency || "USD",
      priceTier: "range",
      referenceCurrency: "RMB",
      exchangeRate: 7.18,
      incoterm: state.company?.defaultIncoterm || "FOB",
      portOfLoading: state.company?.defaultPort || "Shenzhen, China",
      portOfDestination: "Sydney, Australia",
      leadTime: "18-22 working days after deposit",
      paymentTerms: state.company?.defaultPaymentTerms || "30% T/T deposit, 70% balance before shipment",
      warranty: "12 months limited warranty, export master cartons",
      showImages: true,
      showHsCode: true,
      showMoq: true,
      showStamp: true,
      showBank: true,
      buyer: {
        company: firstCust.company || "",
        contact: firstCust.contact || "",
        country: firstCust.country || "",
        email: firstCust.email || "",
        phone: firstCust.phone || "",
        website: firstCust.website || "",
        address: firstCust.address || "",
      },
      items: sampleItems,
      freight: 0,
      insurance: 0,
      otherFee: 0,
      discount: 0,
      notes: "1. Prices are based on standard export master carton packing.\n2. CE / RoHS / SAA compliance certificates available upon shipment.",
    };
  }

  function computeItemUnitPrice(item, currency = "USD", priceTier = "range") {
    const qty = Math.max(1, Number(item.quantity || item.moq || 1));
    const isRmb = currency === "RMB" || currency === "CNY";
    const ranges = Array.isArray(item.priceRanges) ? item.priceRanges : [];
    if (priceTier === "range" && ranges.length) {
      const matched =
        ranges.find(r => qty >= Number(r.minQty || 1) && qty <= Number(r.maxQty || 9999999)) ||
        ranges[ranges.length - 1];
      if (matched) {
        const p = isRmb ? Number(matched.rmbPrice || matched.price || 0) : Number(matched.usdPrice || matched.price || 0);
        if (p > 0) return p;
      }
    }
    if (priceTier === "big") {
      return isRmb ? Number(item.rmbBig || item.unitPrice || 0) : Number(item.usdBig || item.unitPrice || 0);
    }
    if (priceTier === "sample") {
      return isRmb ? Number(item.rmbSample || item.unitPrice || 0) : Number(item.usdSample || item.unitPrice || 0);
    }
    return isRmb ? Number(item.rmbReg || item.unitPrice || 0) : Number(item.usdReg || item.unitPrice || 0);
  }

  function productToOrderItem(prod, quantity = 100, currency = "USD", priceTier = "range") {
    const qty = Number(quantity || prod.moq || 100);
    const item = {
      productId: prod.id || "",
      sku: prod.sku || prod.model || "SKU-01",
      name: prod.name || "Export Product",
      nameZh: prod.nameZh || prod.name || "",
      specification: prod.specification || prod.spec || "",
      hsCode: prod.hsCode || "8543.70.99",
      unit: prod.unit || "PCS",
      moq: Number(prod.moq || 100),
      quantity: qty,
      usdBig: Number(prod.usdBig || prod.unitPrice || 16.8),
      usdReg: Number(prod.usdReg || prod.unitPrice || 18.5),
      usdSample: Number(prod.usdSample || prod.unitPrice || 24.0),
      rmbBig: Number(prod.rmbBig || 119),
      rmbReg: Number(prod.rmbReg || 132),
      rmbSample: Number(prod.rmbSample || 168),
      unitsPerCarton: Number(prod.unitsPerCarton || 10),
      grossWeightKg: Number(prod.grossWeightKg || 9.2),
      netWeightKg: Number(prod.netWeightKg || 8.0),
      lengthCm: Number(prod.lengthCm || 48),
      widthCm: Number(prod.widthCm || 36),
      heightCm: Number(prod.heightCm || 32),
      image: prod.image || makeDefaultProductSvg(prod.sku || "SKU", prod.name || "Product"),
      priceRanges: Array.isArray(prod.priceRanges) && prod.priceRanges.length
        ? prod.priceRanges.map(r => ({ ...r }))
        : [
            { minQty: 1, maxQty: 99, usdPrice: Number(prod.usdSample || 24), rmbPrice: Number(prod.rmbSample || 168) },
            { minQty: 100, maxQty: 499, usdPrice: Number(prod.usdReg || 18.5), rmbPrice: Number(prod.rmbReg || 132) },
            { minQty: 500, maxQty: 999999, usdPrice: Number(prod.usdBig || 16.8), rmbPrice: Number(prod.rmbBig || 119) },
          ],
    };
    item.unitPrice = computeItemUnitPrice(item, currency, priceTier);
    return item;
  }

  function populateOrderSelectors() {
    // Letterheads
    const lhSelect = $("orderLetterheadSelect");
    if (lhSelect) {
      lhSelect.innerHTML = state.letterheads
        .map(
          lh =>
            `<option value="${escapeHtml(lh.id)}">${escapeHtml(lh.sellerName || lh.name || "Default Seller")}${
              lh.sellerNameZh ? ` (${escapeHtml(lh.sellerNameZh)})` : ""
            }</option>`
        )
        .join("");
      if (state.currentDoc?.letterheadId) {
        lhSelect.value = state.currentDoc.letterheadId;
      }
    }

    // Languages (8 languages)
    const langSelect = $("orderLanguageSelect");
    if (langSelect) {
      const langs = state.languages.length
        ? state.languages
        : [
            { id: "en", name: "English (英文)" },
            { id: "zh", name: "中文 / 双语" },
            { id: "es", name: "Español (西班牙语)" },
            { id: "fr", name: "Français (法语)" },
            { id: "de", name: "Deutsch (德语)" },
            { id: "pt", name: "Português (葡萄牙语)" },
            { id: "ru", name: "Русский (俄语)" },
            { id: "ar", name: "العربية (阿拉伯语)" },
          ];
      langSelect.innerHTML = langs.map(l => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`).join("");
      if (state.currentDoc?.language) langSelect.value = state.currentDoc.language;
    }

    // Themes (20 color themes)
    const themeSelect = $("orderThemeSelect");
    if (themeSelect) {
      const themes = state.themes.length
        ? state.themes
        : [{ id: "classic-navy", name: "经典深海蓝 (Classic Navy)", primary: "#1f4b99" }];
      themeSelect.innerHTML = themes
        .map(t => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)} (${escapeHtml(t.primary)})</option>`)
        .join("");
      if (state.currentDoc?.theme) themeSelect.value = state.currentDoc.theme;
    }

    // Customer quick-picker
    const custPicker = $("orderCustomerPicker");
    if (custPicker) {
      custPicker.innerHTML =
        `<option value="">— 从客户库快速带入 (${state.customers.length}) —</option>` +
        state.customers
          .map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.company)} · ${escapeHtml(c.contact || "")}</option>`)
          .join("");
    }

    // Product quick-picker
    const prodPicker = $("orderProductPicker");
    if (prodPicker) {
      prodPicker.innerHTML =
        `<option value="">＋ 从产品库选择添加 SKU (${state.products.length})...</option>` +
        state.products
          .map(
            p =>
              `<option value="${escapeHtml(p.id)}">${escapeHtml(p.sku)} · ${escapeHtml(p.name)} (${formatMoney(
                p.usdReg || p.unitPrice || 0,
                "USD"
              )})</option>`
          )
          .join("");
    }
  }

  function loadDocumentIntoEditor(doc) {
    const base = createDefaultOrderDoc(doc.type || "quotation");
    state.currentDoc = {
      ...base,
      ...doc,
      buyer: {
        ...base.buyer,
        ...(doc.buyer || doc.customer || {}),
      },
      items: Array.isArray(doc.items) && doc.items.length
        ? doc.items.map(it => ({
            ...it,
            image: it.image || makeDefaultProductSvg(it.sku || "SKU", it.name || "Item"),
            priceRanges: Array.isArray(it.priceRanges) ? it.priceRanges : [],
          }))
        : base.items,
    };
    syncOrderFormFromState();
    refreshOrderPreview();
  }

  function syncOrderFormFromState() {
    const doc = state.currentDoc;
    if (!doc) return;

    document.querySelectorAll("#docTypeTabs .doc-type-tab").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.docType === doc.type);
    });

    if ($("orderLetterheadSelect")) $("orderLetterheadSelect").value = doc.letterheadId || state.company?.id || "";
    if ($("orderLanguageSelect")) $("orderLanguageSelect").value = doc.language || "en";
    if ($("orderThemeSelect")) $("orderThemeSelect").value = doc.theme || "classic-navy";
    if ($("orderDocNo")) $("orderDocNo").value = doc.docNo || doc.number || "";
    if ($("orderDate")) $("orderDate").value = doc.date || doc.issueDate || todayIso();
    if ($("orderValidUntil")) $("orderValidUntil").value = doc.validUntil || plusDaysIso(15);
    if ($("orderStageSelect")) $("orderStageSelect").value = doc.stage || "draft";
    if ($("orderStatusChip")) $("orderStatusChip").textContent = ORDER_STAGE_LABELS[doc.stage || "draft"] || "草稿";

    if ($("toggleShowImages")) $("toggleShowImages").checked = doc.showImages !== false;
    if ($("toggleShowHsCode")) $("toggleShowHsCode").checked = doc.showHsCode !== false;
    if ($("toggleShowMoq")) $("toggleShowMoq").checked = doc.showMoq !== false;
    if ($("toggleShowStamp")) $("toggleShowStamp").checked = doc.showStamp !== false;
    if ($("toggleShowBank")) $("toggleShowBank").checked = doc.showBank !== false;

    if ($("buyerCompany")) $("buyerCompany").value = doc.buyer?.company || "";
    if ($("buyerContact")) $("buyerContact").value = doc.buyer?.contact || "";
    if ($("buyerCountry")) $("buyerCountry").value = doc.buyer?.country || "";
    if ($("buyerEmail")) $("buyerEmail").value = doc.buyer?.email || "";
    if ($("buyerPhone")) $("buyerPhone").value = doc.buyer?.phone || "";
    if ($("buyerWebsite")) $("buyerWebsite").value = doc.buyer?.website || "";
    if ($("buyerAddress")) $("buyerAddress").value = doc.buyer?.address || "";

    if ($("orderCurrency")) $("orderCurrency").value = doc.currency || "USD";
    if ($("orderPriceTier")) $("orderPriceTier").value = doc.priceTier || "range";
    if ($("orderRefCurrency")) $("orderRefCurrency").value = doc.referenceCurrency ?? "RMB";
    if ($("orderExchangeRate")) $("orderExchangeRate").value = doc.exchangeRate || 7.18;
    if ($("orderIncoterm")) $("orderIncoterm").value = doc.incoterm || "FOB";
    if ($("orderPortOfLoading")) $("orderPortOfLoading").value = doc.portOfLoading || "";
    if ($("orderPortOfDestination")) $("orderPortOfDestination").value = doc.portOfDestination || "";
    if ($("orderLeadTime")) $("orderLeadTime").value = doc.leadTime || "";
    if ($("orderPaymentTerms")) $("orderPaymentTerms").value = doc.paymentTerms || "";
    if ($("orderWarranty")) $("orderWarranty").value = doc.warranty || "";

    if ($("orderFreight")) $("orderFreight").value = Number(doc.freight || 0);
    if ($("orderInsurance")) $("orderInsurance").value = Number(doc.insurance || 0);
    if ($("orderOtherFee")) $("orderOtherFee").value = Number(doc.otherFee || 0);
    if ($("orderDiscount")) $("orderDiscount").value = Number(doc.discount || 0);
    if ($("orderNotes")) $("orderNotes").value = doc.notes || "";

    renderOrderItemsList();
  }

  function readOrderHeaderFromInputs() {
    const doc = state.currentDoc;
    if (!doc) return;
    doc.letterheadId = $("orderLetterheadSelect")?.value || doc.letterheadId;
    doc.language = $("orderLanguageSelect")?.value || "en";
    doc.theme = $("orderThemeSelect")?.value || "classic-navy";
    doc.docNo = $("orderDocNo")?.value.trim() || doc.docNo;
    doc.number = doc.docNo;
    doc.date = $("orderDate")?.value || todayIso();
    doc.issueDate = doc.date;
    doc.validUntil = $("orderValidUntil")?.value || "";
    doc.stage = $("orderStageSelect")?.value || "draft";
    if ($("orderStatusChip")) $("orderStatusChip").textContent = ORDER_STAGE_LABELS[doc.stage] || "草稿";

    doc.showImages = Boolean($("toggleShowImages")?.checked);
    doc.showHsCode = Boolean($("toggleShowHsCode")?.checked);
    doc.showMoq = Boolean($("toggleShowMoq")?.checked);
    doc.showStamp = Boolean($("toggleShowStamp")?.checked);
    doc.showBank = Boolean($("toggleShowBank")?.checked);

    doc.buyer = {
      company: $("buyerCompany")?.value.trim() || "",
      contact: $("buyerContact")?.value.trim() || "",
      country: $("buyerCountry")?.value.trim() || "",
      email: $("buyerEmail")?.value.trim() || "",
      phone: $("buyerPhone")?.value.trim() || "",
      website: $("buyerWebsite")?.value.trim() || "",
      address: $("buyerAddress")?.value.trim() || "",
    };
    doc.customer = { ...doc.buyer };

    doc.currency = $("orderCurrency")?.value || "USD";
    doc.priceTier = $("orderPriceTier")?.value || "range";
    doc.referenceCurrency = $("orderRefCurrency")?.value || "";
    doc.exchangeRate = Number($("orderExchangeRate")?.value || 7.18);
    doc.incoterm = $("orderIncoterm")?.value || "FOB";
    doc.portOfLoading = $("orderPortOfLoading")?.value.trim() || "";
    doc.portOfDestination = $("orderPortOfDestination")?.value.trim() || "";
    doc.leadTime = $("orderLeadTime")?.value.trim() || "";
    doc.paymentTerms = $("orderPaymentTerms")?.value.trim() || "";
    doc.warranty = $("orderWarranty")?.value.trim() || "";

    doc.freight = Number($("orderFreight")?.value || 0);
    doc.insurance = Number($("orderInsurance")?.value || 0);
    doc.otherFee = Number($("orderOtherFee")?.value || 0);
    doc.discount = Number($("orderDiscount")?.value || 0);
    doc.notes = $("orderNotes")?.value || "";
  }

  function renderOrderItemsList() {
    const container = $("orderItemsContainer");
    const doc = state.currentDoc;
    if (!container || !doc) return;

    if (!doc.items.length) {
      container.innerHTML = `<div class="empty-state">尚未添加商品行，请从上方产品库下拉选择或点击「＋ 新增空白行」</div>`;
      return;
    }

    container.innerHTML = doc.items
      .map((item, idx) => {
        const lineTotal = (Number(item.quantity || 0) * Number(item.unitPrice || 0)).toFixed(2);
        const cartons = Math.max(1, Math.ceil(Number(item.quantity || 1) / Math.max(1, Number(item.unitsPerCarton || 10))));
        const thumb = item.image || makeDefaultProductSvg(item.sku || `SKU-${idx + 1}`, item.name || "Product");
        const rangesSummary = (item.priceRanges || [])
          .map(r => `${r.minQty}-${r.maxQty === 999999 ? "+" : r.maxQty}: $${r.usdPrice}/¥${r.rmbPrice}`)
          .join(" | ");
        return `<div class="order-item-card" data-item-idx="${idx}">
          <div class="order-item-top">
            <img src="${escapeHtml(thumb)}" class="order-item-thumb" data-item-pick-img="${idx}" title="点击更换该行产品图片" alt="SKU" />
            <div>
              <label class="text-muted">型号 (SKU)</label>
              <input type="text" class="form-input form-input-sm" data-item-field="sku" data-idx="${idx}" value="${escapeHtml(item.sku || "")}" />
            </div>
            <div>
              <label class="text-muted">英文/中文品名</label>
              <input type="text" class="form-input form-input-sm" data-item-field="name" data-idx="${idx}" value="${escapeHtml(item.name || "")}" />
            </div>
            <div>
              <label class="text-muted">数量 (${escapeHtml(item.unit || "PCS")})</label>
              <input type="number" class="form-input form-input-sm" data-item-field="quantity" data-idx="${idx}" value="${Number(item.quantity || 0)}" />
            </div>
            <div>
              <label class="text-muted">单价 (${escapeHtml(doc.currency)})</label>
              <input type="number" step="0.01" class="form-input form-input-sm" data-item-field="unitPrice" data-idx="${idx}" value="${Number(item.unitPrice || 0)}" />
            </div>
            <div>
              <label class="text-muted">小计 (${escapeHtml(doc.currency)})</label>
              <div style="font-weight:800;color:#1f4b99;padding-top:5px">${formatMoney(lineTotal, doc.currency)}</div>
            </div>
            <div>
              <button type="button" class="btn btn-danger-outline btn-xs" data-item-remove="${idx}">删除</button>
            </div>
          </div>
          <div class="order-item-sub">
            <div>
              <label class="text-muted">规格描述 (Specification)</label>
              <input type="text" class="form-input form-input-sm" data-item-field="specification" data-idx="${idx}" value="${escapeHtml(item.specification || "")}" />
            </div>
            <div>
              <label class="text-muted">HS 编码 / MOQ</label>
              <div style="display:grid;grid-template-columns:1.2fr .8fr;gap:4px">
                <input type="text" class="form-input form-input-sm" data-item-field="hsCode" data-idx="${idx}" value="${escapeHtml(item.hsCode || "")}" placeholder="HS Code" />
                <input type="number" class="form-input form-input-sm" data-item-field="moq" data-idx="${idx}" value="${Number(item.moq || 100)}" placeholder="MOQ" />
              </div>
            </div>
            <div>
              <label class="text-muted">每箱数 / 折合箱数 (${cartons} CTNS)</label>
              <input type="number" class="form-input form-input-sm" data-item-field="unitsPerCarton" data-idx="${idx}" value="${Number(item.unitsPerCarton || 10)}" />
            </div>
            <div>
              <label class="text-muted">单箱毛重/净重 (kg)</label>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px">
                <input type="number" step="0.1" class="form-input form-input-sm" data-item-field="grossWeightKg" data-idx="${idx}" value="${Number(item.grossWeightKg || 9.2)}" title="毛重 G.W." />
                <input type="number" step="0.1" class="form-input form-input-sm" data-item-field="netWeightKg" data-idx="${idx}" value="${Number(item.netWeightKg || 8.0)}" title="净重 N.W." />
              </div>
            </div>
            <div>
              <label class="text-muted">阶梯区间价</label>
              <div class="text-muted" style="font-size:10px;max-width:170px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${escapeHtml(rangesSummary)}">${escapeHtml(rangesSummary || "默认三档")}</div>
            </div>
          </div>
        </div>`;
      })
      .join("");

    // Bind item field changes
    container.querySelectorAll("[data-item-field]").forEach(input => {
      input.addEventListener("input", () => {
        const idx = Number(input.dataset.idx);
        const field = input.dataset.itemField;
        const item = doc.items[idx];
        if (!item) return;
        if (["quantity", "unitPrice", "moq", "unitsPerCarton", "grossWeightKg", "netWeightKg"].includes(field)) {
          item[field] = Number(input.value || 0);
          if (field === "quantity" && doc.priceTier === "range") {
            item.unitPrice = computeItemUnitPrice(item, doc.currency, doc.priceTier);
          }
        } else {
          item[field] = input.value;
        }
        refreshOrderPreview();
      });
      input.addEventListener("change", () => {
        renderOrderItemsList();
      });
    });

    // Bind image change on thumbnail click
    container.querySelectorAll("[data-item-pick-img]").forEach(img => {
      img.addEventListener("click", async () => {
        const idx = Number(img.dataset.itemPickImg);
        const dataUrl = await pickLocalImageDataUrl();
        if (dataUrl && doc.items[idx]) {
          doc.items[idx].image = dataUrl;
          renderOrderItemsList();
          refreshOrderPreview();
        }
      });
    });

    // Bind remove
    container.querySelectorAll("[data-item-remove]").forEach(btn => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.itemRemove);
        doc.items.splice(idx, 1);
        renderOrderItemsList();
        refreshOrderPreview();
      });
    });
  }

  let previewTimer = null;
  function refreshOrderPreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(async () => {
      readOrderHeaderFromInputs();
      const doc = state.currentDoc;
      if (!doc) return;
      try {
        const res = await window.etrady.run("previewDocument", doc);
        const paper = $("documentPaper");
        if (paper && res) {
          if (res.theme) {
            paper.style.setProperty("--doc", res.theme.primary || "#1f4b99");
            paper.style.setProperty("--doc-alt", res.theme.secondary || "#dce5f0");
            paper.style.setProperty("--doc-soft", res.theme.soft || "#f4f7fb");
            paper.style.setProperty("--doc-header-text", res.theme.headerText || "#ffffff");
          }
          paper.innerHTML = res.bodyHtml || res.html || "";
        }
        const metaLabel = $("previewMetaLabel");
        if (metaLabel && res?.calculated) {
          const calc = res.calculated;
          const totalStr = formatMoney(calc.totals?.totalAmount ?? calc.totalAmount ?? 0, doc.currency);
          metaLabel.textContent = `${DOC_TYPE_LABELS[doc.type] || doc.type} · 共 ${doc.items.length} 项 SKU · 合计 ${totalStr} · ${calc.totals?.totalCartons || 0} 箱 (${calc.totals?.totalCbm || 0} CBM)`;
        }
        renderOrderValidationBox(res?.calculated);
      } catch (err) {
        showToast(`预览渲染出错：${err.message}`, true);
      }
    }, 60);
  }

  function renderOrderValidationBox(calculated) {
    const box = $("orderValidationBox");
    if (!box || !calculated) return;
    const issues = [];
    (calculated.items || []).forEach((it, idx) => {
      if (Number(it.unitPrice || 0) <= 0) {
        issues.push(`第 ${idx + 1} 行 (${it.sku}) 单价为 0 或未填写`);
      }
      if (Number(it.grossWeightKg || 0) < Number(it.netWeightKg || 0)) {
        issues.push(`第 ${idx + 1} 行 (${it.sku}) 单箱毛重 (${it.grossWeightKg}kg) 小于单箱净重 (${it.netWeightKg}kg)`);
      }
    });
    if (Array.isArray(calculated.packingIssues) && calculated.packingIssues.length) {
      issues.push(...calculated.packingIssues);
    }
    if (issues.length) {
      box.className = "validation-box has-error";
      box.innerHTML = `<strong>⚠ 单据与装箱数据校验提醒 (${issues.length} 项)：</strong><br/>` + issues.map(i => `• ${escapeHtml(i)}`).join("<br/>");
    } else {
      const t = calculated.totals || {};
      box.className = "validation-box is-ok";
      box.innerHTML = `✓ 价格、毛净重与体积校验通过：商品小计 <b>${formatMoney(t.subtotal || 0, calculated.currency)}</b>，总计 <b>${formatMoney(
        t.totalAmount || 0,
        calculated.currency
      )}</b> · 总箱数 <b>${t.totalCartons || 0} CTNS</b> · 总毛重 <b>${t.totalGrossWeight || 0} kg</b> · 总净重 <b>${
        t.totalNetWeight || 0
      } kg</b> · 总体积 <b>${t.totalCbm || 0} CBM</b>`;
    }
  }

  // === 3. Upgraded AI Inquiry Workbench ===
  const SIMPLE_DEMO_INQUIRY_TEXT = `From: Liam Carter <liam@harboursends.example>
Company: Harbour Sends Pty Ltd
Phone / WhatsApp: +61 2 8000 4921
Country: Australia
Website: https://harboursends.example
Address: Unit 6, 48 Pier Street, Sydney NSW 2000, Australia

Hi Alex,
We are looking to order your Aurora Smart Desk Lamp for our Q3 retail promotion in Sydney:
- Model: TV-210 x 300 PCS (Aluminum alloy body, Type-C PD 18W, SAA AU plug, custom laser logo)
Target Price: USD 17.50 / PC
Incoterm: FOB Shenzhen
Lead Time: Within 20 working days
Payment Terms: 30% T/T deposit, 70% before shipment.
Please send us your formal quotation and confirm if AU SAA plug is available.`;

  const MULTI_CONFLICT_DEMO_TEXT = `[WhatsApp 聊天摘录 · 2026-03-18 10:15]
Liam Carter (Harbour Sends Pty Ltd):
Hi Alex, please quote our 3 models for the Sydney showroom rollout:
1) TV-210 | 300 PCS | Aurora Smart Desk Lamp, AU plug, 3000K-6000K dimming
2) TV-360 | 150 PCS | Magnetic Foldable Travel Lamp, matte black gift box
3) TV-520 | 80 PCS | RGB Studio Fill Light Bar, dual tripod kit
Company: Harbour Sends Pty Ltd
Contact: Liam Carter
Email: liam@harboursends.example
Phone: +61 2 8000 4921
Country: Australia
Website: https://harboursends.example
Quantity: 300 PCS
Incoterm: FOB Shenzhen
Target Price: USD 17.20
Lead Time: 18 working days`;

  const MULTI_CONFLICT_ATTACHMENT_SOURCE = {
    id: "src-conflict-eml",
    type: "attachment",
    title: "采购部补充邮件 RFQ_HarbourSends_Rev2.eml",
    origin: "raw",
    content: `From: procurement@harboursends.example
Subject: Updated RFQ - Harbour Sends Pty Ltd (Sydney Warehouse)
Company: Harbour Sends Pty Ltd
Contact: Liam Carter
Email: procurement@harboursends.example
Country: Australia
Quantity: 500 PCS
Incoterm: CIF Sydney
Payment Terms: 30% T/T deposit, 70% against B/L copy
Items:
- TV-210 x 500 PCS (Aurora Smart Desk Lamp, SAA plug)
- TV-360 x 150 PCS (Magnetic Foldable Travel Lamp)
- TV-520 x 80 PCS (RGB Studio Fill Light Bar)`,
  };

  function renderInquirySourcesList() {
    const wrap = $("inquirySourcesList");
    const countEl = $("inquirySourceCount");
    const sources = state.currentInquiry.sources || [];
    if (countEl) countEl.textContent = String(sources.length);
    if (!wrap) return;
    if (!sources.length) {
      wrap.innerHTML = `<div class="text-muted">尚未导入外部附件或网页资料（可直接粘贴文本或点击上方「导入邮件/附件」/「载入多商品+冲突演示样本」）</div>`;
      return;
    }
    wrap.innerHTML = sources
      .map((s, idx) => {
        const badgeClass = s.origin === "public_web" ? "src-public" : "src-raw";
        const badgeLabel = s.origin === "public_web" ? "公开资料" : "原文附件";
        return `<div class="inquiry-source-item">
          <div class="label-row">
            <div><span class="src-badge ${badgeClass}">${badgeLabel}</span> <strong>${escapeHtml(s.title || s.name || `来源 #${idx + 1}`)}</strong></div>
            <button type="button" class="btn btn-ghost btn-xs" data-remove-inq-src="${idx}">移除</button>
          </div>
          <div class="text-muted" style="max-height:54px;overflow:hidden;white-space:pre-line">${escapeHtml(
            String(s.content || s.text || "").slice(0, 260)
          )}</div>
        </div>`;
      })
      .join("");
    wrap.querySelectorAll("[data-remove-inq-src]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.currentInquiry.sources.splice(Number(btn.dataset.removeInqSrc), 1);
        renderInquirySourcesList();
      });
    });
  }

  async function runInquiryExtraction() {
    const rawText = $("inquiryRawText")?.value.trim() || "";
    const websiteUrl = $("inquiryWebsiteUrl")?.value.trim() || "";
    state.currentInquiry.rawText = rawText;
    state.currentInquiry.websiteUrl = websiteUrl;

    const allSources = [];
    if (rawText) {
      allSources.push({
        id: "src-pasted-text",
        type: "text",
        title: "粘贴的询盘消息 / 邮件正文",
        origin: "raw",
        content: rawText,
      });
    }
    allSources.push(...(state.currentInquiry.sources || []));

    if (!allSources.length) {
      showToast("请先输入询盘内容、载入演示样本或导入附件", true);
      return;
    }

    try {
      const analysis = await window.etrady.run("analyzeInquiry", {
        text: rawText,
        websiteUrl,
        sources: allSources,
      });
      state.currentInquiry.analysis = analysis;
      // Default confirm non-empty fields
      const confirmed = {};
      INQUIRY_FIELD_DEFS.forEach(({ key }) => {
        const val = analysis?.draft?.[key] ?? analysis?.fields?.[key]?.value ?? "";
        if (String(val || "").trim()) confirmed[key] = true;
      });
      state.currentInquiry.confirmedFields = confirmed;
      renderInquiryAnalysisResult();
      showToast("询盘提取与多来源冲突核对完成");
    } catch (err) {
      showToast(`询盘提取失败：${err.message}`, true);
    }
  }

  function getSourceBadgeHtml(originType) {
    const map = {
      raw: ["src-raw", "原文"],
      whatsapp: ["src-raw", "原文 · WhatsApp"],
      attachment: ["src-raw", "原文 · 附件"],
      public_web: ["src-public", "公开资料"],
      public: ["src-public", "公开资料"],
      model_grounded: ["src-model", "模型引证"],
      model: ["src-model", "模型引证"],
      inferred: ["src-inferred", "AI 推断"],
      ai_inferred: ["src-inferred", "AI 推断"],
    };
    const [cls, label] = map[originType] || ["src-raw", "原文"];
    return `<span class="src-badge ${cls}">${label}</span>`;
  }

  function renderInquiryAnalysisResult() {
    const analysis = state.currentInquiry.analysis;
    if (!analysis) return;

    const draft = analysis.draft || {};
    const fieldsMeta = analysis.fields || {};
    const conflictsMap = {};
    (analysis.conflicts || []).forEach(c => {
      conflictsMap[c.field] = c;
    });

    // 1. Customer Deduplication Banner
    const dedupeBox = $("inquiryDedupeBox");
    if (dedupeBox) {
      const dupes = analysis.duplicates || [];
      if (dupes.length) {
        const top = dupes[0];
        state.currentInquiry.selectedCustomerId = top.customer?.id || top.id || "";
        dedupeBox.classList.remove("hidden");
        dedupeBox.innerHTML = `<div>
          <strong>🔍 客户去重提醒：检测到本机客户库已有高度匹配档案「${escapeHtml(top.customer?.company || top.company || "")}」</strong>
          <div>匹配原因：${escapeHtml((top.reasons || [top.reason || "公司名/邮箱一致"]).join("、"))} · 保存时将自动合并更新现有客户档案，避免重复建档。</div>
        </div>
        <label class="checkbox-pill">
          <input id="inquiryMergeExistingCustCheck" type="checkbox" checked />
          合并更新已有客户 (${escapeHtml(top.customer?.company || top.company || "")})
        </label>`;
      } else {
        state.currentInquiry.selectedCustomerId = "";
        dedupeBox.classList.add("hidden");
        dedupeBox.innerHTML = "";
      }
    }

    // 2. Field-by-field cards with 4-way source badge & conflict candidate pickers
    const grid = $("inquiryFieldsGrid");
    if (grid) {
      grid.innerHTML = INQUIRY_FIELD_DEFS.map(({ key, label }) => {
        const val = draft[key] ?? fieldsMeta[key]?.value ?? "";
        const fMeta = fieldsMeta[key] || {};
        const origin = fMeta.sourceType || fMeta.origin || (val ? "raw" : "inferred");
        const conflict = conflictsMap[key];
        const isConfirmed = Boolean(state.currentInquiry.confirmedFields[key]);
        const candidates = conflict?.values || conflict?.candidates || fMeta.candidates || [];

        return `<div class="inquiry-field-card${conflict ? " has-conflict" : ""}">
          <div class="inquiry-field-head">
            <label class="inquiry-field-title">
              <input type="checkbox" data-inq-confirm="${escapeHtml(key)}" ${isConfirmed ? "checked" : ""} />
              <span>${escapeHtml(label)}</span>
            </label>
            <div>
              ${conflict ? `<span class="src-badge src-conflict">⚡ 多来源冲突</span>` : ""}
              ${val ? getSourceBadgeHtml(origin) : `<span class="badge badge-warn">缺失</span>`}
            </div>
          </div>
          <input type="text" class="form-input form-input-sm" data-inq-input="${escapeHtml(key)}" value="${escapeHtml(val)}" placeholder="未提取到，可手工补充..." />
          ${
            fMeta.sourceLabel || fMeta.evidence
              ? `<div class="text-muted">来源依据：${escapeHtml(fMeta.sourceLabel || "")} ${
                  fMeta.evidence ? `“${escapeHtml(String(fMeta.evidence).slice(0, 75))}”` : ""
                }</div>`
              : ""
          }
          ${
            candidates.length > 1
              ? `<div class="conflict-candidates">
                  ${candidates
                    .map(
                      cand =>
                        `<button type="button" class="conflict-choice-btn" data-conflict-field="${escapeHtml(
                          key
                        )}" data-conflict-val="${escapeHtml(cand.value ?? cand)}">采用：${escapeHtml(
                          cand.value ?? cand
                        )} (${escapeHtml(cand.source || cand.title || "来源")})</button>`
                    )
                    .join("")}
                </div>`
              : ""
          }
        </div>`;
      }).join("");

      grid.querySelectorAll("[data-inq-confirm]").forEach(chk => {
        chk.addEventListener("change", () => {
          state.currentInquiry.confirmedFields[chk.dataset.inqConfirm] = chk.checked;
        });
      });

      grid.querySelectorAll("[data-inq-input]").forEach(inp => {
        inp.addEventListener("input", () => {
          const k = inp.dataset.inqInput;
          if (state.currentInquiry.analysis?.draft) {
            state.currentInquiry.analysis.draft[k] = inp.value;
          }
          state.currentInquiry.confirmedFields[k] = Boolean(inp.value.trim());
        });
      });

      grid.querySelectorAll("[data-conflict-field]").forEach(btn => {
        btn.addEventListener("click", () => {
          const k = btn.dataset.conflictField;
          const v = btn.dataset.conflictVal;
          if (state.currentInquiry.analysis?.draft) {
            state.currentInquiry.analysis.draft[k] = v;
          }
          state.currentInquiry.confirmedFields[k] = true;
          renderInquiryAnalysisResult();
          showToast(`已采用字段「${k}」的值：${v}`);
        });
      });
    }

    // 3. Multi-product items table
    renderInquiryItemsTable();

    // 4. Missing fields, pending questions & reply draft
    const missingWrap = $("inquiryMissingList");
    if (missingWrap) {
      const missing = analysis.missingFields || [];
      missingWrap.innerHTML = missing.length
        ? missing.map(m => `<span class="badge badge-warn">待补充：${escapeHtml(m)}</span>`).join("")
        : `<span class="badge badge-green">✓ 核心询盘要素齐全</span>`;
    }

    const qWrap = $("inquiryQuestionsList");
    if (qWrap) {
      const qs = analysis.questions || analysis.pendingQuestions || [];
      qWrap.innerHTML = qs.length
        ? qs.map((q, i) => `<div>${i + 1}. ${escapeHtml(q)}</div>`).join("")
        : `<div>暂无额外待确认问题，可直接生成报价单草稿。</div>`;
    }

    if ($("inquiryReplyDraft")) {
      $("inquiryReplyDraft").value = analysis.replyDraft || "";
    }
  }

  function renderInquiryItemsTable() {
    const wrap = $("inquiryItemsTableWrap");
    const analysis = state.currentInquiry.analysis;
    if (!wrap || !analysis) return;

    if (!Array.isArray(analysis.items) || !analysis.items.length) {
      const d = analysis.draft || {};
      analysis.items = [
        {
          sku: d.model || "TV-210",
          name: d.productName || "Aurora Smart Desk Lamp",
          specification: d.specification || "",
          quantity: Number(String(d.quantity || "100").replace(/[^\d.]/g, "")) || 100,
          unit: "PCS",
          unitPrice: 18.5,
          sourceType: "raw",
        },
      ];
    }

    wrap.innerHTML = `<table class="data-table">
      <thead>
        <tr>
          <th>匹配产品库 SKU</th>
          <th>品名</th>
          <th>规格要求</th>
          <th>询盘数量</th>
          <th>建议单价 (USD)</th>
          <th>来源</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        ${analysis.items
          .map((it, idx) => {
            const matchedProd = state.products.find(
              p => p.sku.toLowerCase() === String(it.sku || it.model || "").toLowerCase()
            );
            const unitPrice = it.unitPrice || (matchedProd ? computeItemUnitPrice(matchedProd, "USD", "range") : 18.5);
            it.unitPrice = unitPrice;
            if (matchedProd && !it.name) it.name = matchedProd.name;
            return `<tr>
              <td><input type="text" class="form-input form-input-sm" data-inq-item-field="sku" data-idx="${idx}" value="${escapeHtml(
              it.sku || it.model || ""
            )}" /></td>
              <td><input type="text" class="form-input form-input-sm" data-inq-item-field="name" data-idx="${idx}" value="${escapeHtml(
              it.name || matchedProd?.name || ""
            )}" /></td>
              <td><input type="text" class="form-input form-input-sm" data-inq-item-field="specification" data-idx="${idx}" value="${escapeHtml(
              it.specification || matchedProd?.specification || ""
            )}" /></td>
              <td><input type="number" class="form-input form-input-sm" data-inq-item-field="quantity" data-idx="${idx}" value="${Number(
              it.quantity || 100
            )}" /></td>
              <td><input type="number" step="0.01" class="form-input form-input-sm" data-inq-item-field="unitPrice" data-idx="${idx}" value="${Number(
              unitPrice
            )}" /></td>
              <td>${getSourceBadgeHtml(it.sourceType || "raw")}</td>
              <td><button type="button" class="btn btn-danger-outline btn-xs" data-inq-item-del="${idx}">删除</button></td>
            </tr>`;
          })
          .join("")}
      </tbody>
    </table>`;

    wrap.querySelectorAll("[data-inq-item-field]").forEach(inp => {
      inp.addEventListener("input", () => {
        const idx = Number(inp.dataset.idx);
        const f = inp.dataset.inqItemField;
        const row = analysis.items[idx];
        if (!row) return;
        row[f] = ["quantity", "unitPrice"].includes(f) ? Number(inp.value || 0) : inp.value;
      });
    });

    wrap.querySelectorAll("[data-inq-item-del]").forEach(btn => {
      btn.addEventListener("click", () => {
        analysis.items.splice(Number(btn.dataset.inqItemDel), 1);
        renderInquiryItemsTable();
      });
    });
  }

  async function confirmAndSaveInquiry(convertToQuote = false) {
    const analysis = state.currentInquiry.analysis;
    if (!analysis) {
      showToast("请先执行智能提取并核对字段", true);
      return;
    }
    const draft = analysis.draft || {};
    const mergeExisting = $("inquiryMergeExistingCustCheck")
      ? $("inquiryMergeExistingCustCheck").checked
      : Boolean(state.currentInquiry.selectedCustomerId);

    const payload = {
      customerId: mergeExisting ? state.currentInquiry.selectedCustomerId : "",
      customer: {
        id: mergeExisting ? state.currentInquiry.selectedCustomerId : "",
        company: draft.company || "New Inquiry Customer",
        contact: draft.contact || "",
        email: draft.email || "",
        phone: draft.phone || "",
        country: draft.country || "",
        website: draft.website || "",
        address: draft.address || "",
        incoterm: draft.incoterm || "FOB",
        stage: convertToQuote ? "quoted" : "new",
        source: "AI 询盘工作台",
      },
      inquiry: {
        ...analysis,
        draft,
        items: analysis.items || [],
        confirmedFields: state.currentInquiry.confirmedFields,
        replyDraft: $("inquiryReplyDraft")?.value || analysis.replyDraft || "",
      },
      createQuote: convertToQuote,
    };

    try {
      const res = await window.etrady.run("confirmInquiry", payload);
      applyStateFromBackend(res);
      if (convertToQuote) {
        // Build multi-product quotation draft from confirmed inquiry items
        const newDoc = createDefaultOrderDoc("quotation");
        newDoc.buyer = {
          company: payload.customer.company,
          contact: payload.customer.contact,
          country: payload.customer.country,
          email: payload.customer.email,
          phone: payload.customer.phone,
          website: payload.customer.website,
          address: payload.customer.address,
        };
        newDoc.incoterm = (draft.incoterm || "FOB").split(/\s+/)[0].toUpperCase() || "FOB";
        if (draft.leadTime) newDoc.leadTime = draft.leadTime;
        if (draft.paymentTerms) newDoc.paymentTerms = draft.paymentTerms;

        const mappedItems = (analysis.items || []).map(it => {
          const matchedProd = state.products.find(
            p => p.sku.toLowerCase() === String(it.sku || it.model || "").toLowerCase()
          );
          if (matchedProd) {
            const orderIt = productToOrderItem(matchedProd, Number(it.quantity || 100), newDoc.currency, newDoc.priceTier);
            if (it.specification) orderIt.specification = it.specification;
            if (it.unitPrice) orderIt.unitPrice = Number(it.unitPrice);
            return orderIt;
          }
          return {
            sku: it.sku || it.model || "CUSTOM-SKU",
            name: it.name || "Custom Inquiry Item",
            specification: it.specification || "",
            hsCode: "8543.70.99",
            unit: it.unit || "PCS",
            moq: 100,
            quantity: Number(it.quantity || 100),
            unitPrice: Number(it.unitPrice || 18.5),
            unitsPerCarton: 10,
            grossWeightKg: 9.0,
            netWeightKg: 8.0,
            lengthCm: 46,
            widthCm: 35,
            heightCm: 30,
            image: makeDefaultProductSvg(it.sku || "SKU", it.name || "Item"),
            priceRanges: [],
          };
        });
        if (mappedItems.length) newDoc.items = mappedItems;

        loadDocumentIntoEditor(newDoc);
        switchView("order");
        showToast(`已保存客户与询盘，并生成含 ${newDoc.items.length} 款商品的报价单草稿`);
      } else {
        showToast("已确认并保存客户档案与询盘记录");
      }
    } catch (err) {
      showToast(`保存询盘失败：${err.message}`, true);
    }
  }

  // === 4. Standalone & Mixed-Carton Packing Workspace ===
  function createDefaultPacking() {
    return {
      id: "",
      docNo: `PL-${todayIso().replace(/-/g, "")}-01`,
      invoiceNo: state.currentDoc?.docNo || `CI-${todayIso().replace(/-/g, "")}-01`,
      date: todayIso(),
      buyerCompany: state.currentDoc?.buyer?.company || "Harbour Sends Pty Ltd",
      fromPort: state.currentDoc?.portOfLoading || "Shenzhen, China",
      toPort: state.currentDoc?.portOfDestination || "Sydney, Australia",
      vessel: "Ocean Express V.2604",
      theme: state.currentDoc?.theme || "classic-navy",
      groups: [
        {
          id: "grp-1",
          name: "标准整箱组 #1 (Aurora 台灯整箱)",
          sameCarton: false,
          cartons: 20,
          lengthCm: 48,
          widthCm: 36,
          heightCm: 32,
          grossPerCartonKg: 9.2,
          netPerCartonKg: 8.0,
          items: [
            {
              sku: "TV-210",
              name: "Aurora Smart Desk Lamp",
              specification: "Aluminum alloy, Type-C PD 18W",
              unitsPerCarton: 10,
              totalQty: 200,
              unitNetWeightKg: 0.8,
            },
          ],
        },
        {
          id: "grp-2",
          name: "混装/拼箱组 #2 (尾箱多 SKU 混装)",
          sameCarton: true,
          cartons: 1,
          lengthCm: 54,
          widthCm: 42,
          heightCm: 38,
          grossPerCartonKg: 12.6,
          netPerCartonKg: 11.0,
          items: [
            {
              sku: "TV-360",
              name: "Magnetic Foldable Travel Lamp",
              specification: "Matte black gift box",
              unitsPerCarton: 12,
              totalQty: 12,
              unitNetWeightKg: 0.55,
            },
            {
              sku: "TV-520",
              name: "RGB Studio Fill Light Bar",
              specification: "Dual tripod kit",
              unitsPerCarton: 8,
              totalQty: 8,
              unitNetWeightKg: 0.55,
            },
          ],
        },
      ],
    };
  }

  function syncPackingFromOrder() {
    const doc = state.currentDoc;
    if (!doc || !doc.items.length) {
      showToast("当前业务单据没有商品明细", true);
      return;
    }
    const groups = [];
    const trailingMixedItems = [];

    doc.items.forEach((it, idx) => {
      const qty = Math.max(1, Number(it.quantity || 1));
      const upc = Math.max(1, Number(it.unitsPerCarton || 10));
      const fullCartons = Math.floor(qty / upc);
      const remainder = qty % upc;

      if (fullCartons > 0) {
        groups.push({
          id: `grp-full-${idx + 1}`,
          name: `${it.sku} 标准整箱 (${fullCartons} 箱)`,
          sameCarton: false,
          cartons: fullCartons,
          lengthCm: Number(it.lengthCm || 48),
          widthCm: Number(it.widthCm || 36),
          heightCm: Number(it.heightCm || 32),
          grossPerCartonKg: Number(it.grossWeightKg || 9.2),
          netPerCartonKg: Number(it.netWeightKg || 8.0),
          items: [
            {
              sku: it.sku,
              name: it.name,
              specification: it.specification || "",
              unitsPerCarton: upc,
              totalQty: fullCartons * upc,
              unitNetWeightKg: Number((Number(it.netWeightKg || 8.0) / upc).toFixed(2)),
            },
          ],
        });
      }
      if (remainder > 0) {
        const unitNw = Number((Number(it.netWeightKg || 8.0) / upc).toFixed(2));
        trailingMixedItems.push({
          sku: it.sku,
          name: it.name,
          specification: it.specification || "",
          unitsPerCarton: remainder,
          totalQty: remainder,
          unitNetWeightKg: unitNw,
        });
      }
    });

    if (trailingMixedItems.length) {
      const mixedNet = trailingMixedItems.reduce((s, i) => s + Number(i.totalQty) * Number(i.unitNetWeightKg || 0.5), 0);
      groups.push({
        id: "grp-mixed-tail",
        name: `尾箱混装/拼箱 (${trailingMixedItems.length} 款 SKU 共装 1 箱)`,
        sameCarton: true,
        cartons: 1,
        lengthCm: 52,
        widthCm: 40,
        heightCm: 36,
        grossPerCartonKg: Number((mixedNet + 1.4).toFixed(2)),
        netPerCartonKg: Number(mixedNet.toFixed(2)),
        items: trailingMixedItems,
      });
    }

    state.currentPacking = {
      id: state.currentPacking?.id || "",
      docNo: `PL-${(doc.docNo || "2026").replace(/^[A-Z]+-/, "")}`,
      invoiceNo: doc.docNo || "CI-2026-01",
      date: doc.date || todayIso(),
      buyerCompany: doc.buyer?.company || "",
      fromPort: doc.portOfLoading || "Shenzhen, China",
      toPort: doc.portOfDestination || "Sydney, Australia",
      vessel: state.currentPacking?.vessel || "Ocean Express V.2604",
      theme: doc.theme || "classic-navy",
      groups,
    };

    syncPackingFormFromState();
    refreshPackingPreview();
  }

  function syncPackingFormFromState() {
    const p = state.currentPacking;
    if (!p) return;
    if ($("packingDocNo")) $("packingDocNo").value = p.docNo || "";
    if ($("packingInvoiceNo")) $("packingInvoiceNo").value = p.invoiceNo || "";
    if ($("packingDate")) $("packingDate").value = p.date || todayIso();
    if ($("packingBuyerCompany")) $("packingBuyerCompany").value = p.buyerCompany || "";
    if ($("packingFromPort")) $("packingFromPort").value = p.fromPort || "";
    if ($("packingToPort")) $("packingToPort").value = p.toPort || "";
    if ($("packingVessel")) $("packingVessel").value = p.vessel || "";
    renderPackingGroupsList();
  }

  function readPackingHeaderFromInputs() {
    const p = state.currentPacking;
    if (!p) return;
    p.docNo = $("packingDocNo")?.value.trim() || p.docNo;
    p.invoiceNo = $("packingInvoiceNo")?.value.trim() || p.invoiceNo;
    p.date = $("packingDate")?.value || todayIso();
    p.buyerCompany = $("packingBuyerCompany")?.value.trim() || "";
    p.fromPort = $("packingFromPort")?.value.trim() || "";
    p.toPort = $("packingToPort")?.value.trim() || "";
    p.vessel = $("packingVessel")?.value.trim() || "";
    p.theme = state.currentDoc?.theme || p.theme || "classic-navy";
  }

  function renderPackingGroupsList() {
    const container = $("packingGroupsContainer");
    const p = state.currentPacking;
    if (!container || !p) return;

    container.innerHTML = p.groups
      .map((grp, gIdx) => {
        const isMixed = Boolean(grp.sameCarton);
        return `<div class="packing-group-card ${isMixed ? "is-mixed" : "is-regular"}">
          <div class="label-row">
            <div style="display:flex;align-items:center;gap:8px">
              <span class="badge ${isMixed ? "badge-warn" : "badge-blue"}">${
          isMixed ? "拼箱/混装 (Rowspan 共箱)" : "同规格整箱"
        }</span>
              <input type="text" class="form-input form-input-sm" style="width:240px" data-pg-field="name" data-gidx="${gIdx}" value="${escapeHtml(
          grp.name || ""
        )}" />
            </div>
            <div style="display:flex;align-items:center;gap:8px">
              <label class="checkbox-pill">
                <input type="checkbox" data-pg-mixed="${gIdx}" ${isMixed ? "checked" : ""} />
                混装模式 (多 SKU 共装)
              </label>
              <button type="button" class="btn btn-outline btn-xs" data-pg-add-item="${gIdx}">＋箱内商品</button>
              <button type="button" class="btn btn-danger-outline btn-xs" data-pg-del="${gIdx}">删除箱组</button>
            </div>
          </div>

          <div class="form-grid-4">
            <div class="form-group">
              <label>箱数 (Cartons)</label>
              <input type="number" class="form-input form-input-sm" data-pg-field="cartons" data-gidx="${gIdx}" value="${Number(
          grp.cartons || 1
        )}" />
            </div>
            <div class="form-group">
              <label>外箱尺寸 L×W×H (cm)</label>
              <div class="dim-inputs">
                <input type="number" class="form-input form-input-sm" data-pg-field="lengthCm" data-gidx="${gIdx}" value="${Number(
          grp.lengthCm || 48
        )}" />
                <input type="number" class="form-input form-input-sm" data-pg-field="widthCm" data-gidx="${gIdx}" value="${Number(
          grp.widthCm || 36
        )}" />
                <input type="number" class="form-input form-input-sm" data-pg-field="heightCm" data-gidx="${gIdx}" value="${Number(
          grp.heightCm || 32
        )}" />
              </div>
            </div>
            <div class="form-group">
              <label>单箱毛重 G.W./CTN (kg)</label>
              <input type="number" step="0.1" class="form-input form-input-sm" data-pg-field="grossPerCartonKg" data-gidx="${gIdx}" value="${Number(
          grp.grossPerCartonKg || 9.2
        )}" />
            </div>
            <div class="form-group">
              <label>单箱净重 N.W./CTN (kg)</label>
              <input type="number" step="0.1" class="form-input form-input-sm" data-pg-field="netPerCartonKg" data-gidx="${gIdx}" value="${Number(
          grp.netPerCartonKg || 8.0
        )}" />
            </div>
          </div>

          <table class="packing-items-table">
            <thead>
              <tr>
                <th>SKU 型号</th>
                <th>品名</th>
                <th>规格说明</th>
                <th>每箱装数 (PCS/CTN)</th>
                <th>该组总数量 (PCS)</th>
                <th>单件净重 (kg)</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${(grp.items || [])
                .map(
                  (it, iIdx) => `<tr>
                    <td><input type="text" data-pg-item="sku" data-gidx="${gIdx}" data-iidx="${iIdx}" value="${escapeHtml(
                    it.sku || ""
                  )}" /></td>
                    <td><input type="text" data-pg-item="name" data-gidx="${gIdx}" data-iidx="${iIdx}" value="${escapeHtml(
                    it.name || ""
                  )}" /></td>
                    <td><input type="text" data-pg-item="specification" data-gidx="${gIdx}" data-iidx="${iIdx}" value="${escapeHtml(
                    it.specification || ""
                  )}" /></td>
                    <td><input type="number" data-pg-item="unitsPerCarton" data-gidx="${gIdx}" data-iidx="${iIdx}" value="${Number(
                    it.unitsPerCarton || 10
                  )}" /></td>
                    <td class="packing-item-total">${Number(grp.cartons || 1) * Number(it.unitsPerCarton || 1)} PCS</td>
                    <td><input type="number" step="0.01" data-pg-item="unitNetWeightKg" data-gidx="${gIdx}" data-iidx="${iIdx}" value="${Number(
                    it.unitNetWeightKg || 0.5
                  )}" /></td>
                    <td><button type="button" class="btn btn-danger-outline btn-xs" data-pg-item-del="${gIdx}:${iIdx}">×</button></td>
                  </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>`;
      })
      .join("");

    // Bind group fields
    container.querySelectorAll("[data-pg-field]").forEach(inp => {
      inp.addEventListener("input", () => {
        const gIdx = Number(inp.dataset.gidx);
        const f = inp.dataset.pgField;
        const grp = p.groups[gIdx];
        if (!grp) return;
        grp[f] = f === "name" ? inp.value : Number(inp.value || 0);
        if (f === "cartons") {
          (grp.items || []).forEach(it => {
            it.totalQty = Number(grp.cartons || 1) * Number(it.unitsPerCarton || 1);
          });
        }
        refreshPackingPreview();
      });
      inp.addEventListener("change", () => renderPackingGroupsList());
    });

    container.querySelectorAll("[data-pg-mixed]").forEach(chk => {
      chk.addEventListener("change", () => {
        const gIdx = Number(chk.dataset.pgMixed);
        if (p.groups[gIdx]) {
          p.groups[gIdx].sameCarton = chk.checked;
          renderPackingGroupsList();
          refreshPackingPreview();
        }
      });
    });

    container.querySelectorAll("[data-pg-add-item]").forEach(btn => {
      btn.addEventListener("click", () => {
        const gIdx = Number(btn.dataset.pgAddItem);
        const grp = p.groups[gIdx];
        if (!grp) return;
        grp.items.push({
          sku: `TV-${300 + grp.items.length}`,
          name: "Mixed Accessory SKU",
          specification: "Standard export pack",
          unitsPerCarton: 10,
          totalQty: Number(grp.cartons || 1) * 10,
          unitNetWeightKg: 0.4,
        });
        if (grp.items.length > 1) grp.sameCarton = true;
        renderPackingGroupsList();
        refreshPackingPreview();
      });
    });

    container.querySelectorAll("[data-pg-del]").forEach(btn => {
      btn.addEventListener("click", () => {
        p.groups.splice(Number(btn.dataset.pgDel), 1);
        renderPackingGroupsList();
        refreshPackingPreview();
      });
    });

    container.querySelectorAll("[data-pg-item]").forEach(inp => {
      inp.addEventListener("input", () => {
        const gIdx = Number(inp.dataset.gidx);
        const iIdx = Number(inp.dataset.iidx);
        const f = inp.dataset.pgItem;
        const grp = p.groups[gIdx];
        const it = grp?.items?.[iIdx];
        if (!it) return;
        if (["unitsPerCarton", "unitNetWeightKg"].includes(f)) {
          it[f] = Number(inp.value || 0);
          it.totalQty = Number(grp.cartons || 1) * Number(it.unitsPerCarton || 1);
        } else {
          it[f] = inp.value;
        }
        refreshPackingPreview();
      });
      inp.addEventListener("change", () => renderPackingGroupsList());
    });

    container.querySelectorAll("[data-pg-item-del]").forEach(btn => {
      btn.addEventListener("click", () => {
        const [gIdx, iIdx] = btn.dataset.pgItemDel.split(":").map(Number);
        p.groups[gIdx]?.items?.splice(iIdx, 1);
        renderPackingGroupsList();
        refreshPackingPreview();
      });
    });
  }

  let packingPreviewTimer = null;
  function refreshPackingPreview() {
    clearTimeout(packingPreviewTimer);
    packingPreviewTimer = setTimeout(async () => {
      readPackingHeaderFromInputs();
      if (!state.currentPacking) return;
      try {
        const res = await window.etrady.run("previewPacking", {
          packing: state.currentPacking,
          order: state.currentDoc,
        });
        const paper = $("packingInlineDocumentPaper");
        if (paper && res) {
          paper.innerHTML = res.bodyHtml || res.html || "";
        }
        const calc = res?.calculated || {};
        const badge = $("packingSummaryBadge");
        if (badge) {
          badge.textContent = `${calc.totalCartons || 0} 箱 · ${calc.totalQuantity || 0} PCS · 毛重 ${
            calc.totalGrossWeight || 0
          } kg · 净重 ${calc.totalNetWeight || 0} kg · ${calc.totalCbm || 0} CBM`;
        }
        const vbox = $("packingValidationBox");
        if (vbox) {
          const issues = res?.issues || calc.issues || [];
          if (issues.length) {
            vbox.className = "validation-box has-error";
            vbox.innerHTML =
              `<strong>⚠ 混装与跨单据一致性校验提醒 (${issues.length} 项)：</strong><br/>` +
              issues.map(i => `• ${escapeHtml(i)}`).join("<br/>");
          } else {
            vbox.className = "validation-box is-ok";
            vbox.innerHTML = `✓ 装箱组与当前订单 SKU 数量、毛净重 (G.W. ≥ N.W.) 及 CBM 体积核对一致。`;
          }
        }
      } catch (err) {
        showToast(`装箱单预览失败：${err.message}`, true);
      }
    }, 60);
  }

  // === 5. Customers Library View ===
  function renderCustomersView() {
    const wrap = $("customersTableWrap");
    if (!wrap) return;
    const q = ($("customerSearchInput")?.value || "").trim().toLowerCase();
    const st = $("customerStageFilter")?.value || "";

    const filtered = state.customers.filter(c => {
      if (st && (c.stage || "new") !== st) return false;
      if (!q) return true;
      return [c.company, c.contact, c.country, c.email, c.phone].some(v =>
        String(v || "")
          .toLowerCase()
          .includes(q)
      );
    });

    if (!filtered.length) {
      wrap.innerHTML = `<div class="empty-state">未找到匹配的客户档案</div>`;
      return;
    }

    wrap.innerHTML = `<table class="data-table">
      <thead>
        <tr>
          <th>客户公司</th>
          <th>联系人</th>
          <th>国家/地区</th>
          <th>邮箱 / WhatsApp</th>
          <th>跟进阶段</th>
          <th>下次跟进</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        ${filtered
          .map(
            c => `<tr>
              <td><strong>${escapeHtml(c.company)}</strong></td>
              <td>${escapeHtml(c.contact || "-")}</td>
              <td>${escapeHtml(c.country || "-")}</td>
              <td>${escapeHtml(c.email || c.phone || "-")}</td>
              <td><span class="badge badge-blue">${escapeHtml(CUSTOMER_STAGE_LABELS[c.stage || "new"] || c.stage)}</span></td>
              <td>${escapeHtml(c.nextFollowUp || "-")}</td>
              <td class="row-actions">
                <button type="button" data-cust-edit="${escapeHtml(c.id)}">编辑/跟进</button>
                <button type="button" data-cust-quote="${escapeHtml(c.id)}">新建报价</button>
              </td>
            </tr>`
          )
          .join("")}
      </tbody>
    </table>`;

    wrap.querySelectorAll("[data-cust-edit]").forEach(btn => {
      btn.addEventListener("click", () => {
        const found = state.customers.find(c => c.id === btn.dataset.custEdit);
        if (found) populateCustomerForm(found);
      });
    });

    wrap.querySelectorAll("[data-cust-quote]").forEach(btn => {
      btn.addEventListener("click", () => {
        const found = state.customers.find(c => c.id === btn.dataset.custQuote);
        if (found) {
          const doc = createDefaultOrderDoc("quotation");
          doc.buyer = {
            company: found.company || "",
            contact: found.contact || "",
            country: found.country || "",
            email: found.email || "",
            phone: found.phone || "",
            website: found.website || "",
            address: found.address || "",
          };
          loadDocumentIntoEditor(doc);
          switchView("order");
        }
      });
    });
  }

  function populateCustomerForm(cust = {}) {
    if ($("custId")) $("custId").value = cust.id || "";
    if ($("custCompany")) $("custCompany").value = cust.company || "";
    if ($("custContact")) $("custContact").value = cust.contact || "";
    if ($("custCountry")) $("custCountry").value = cust.country || "";
    if ($("custSource")) $("custSource").value = cust.source || "WhatsApp";
    if ($("custEmail")) $("custEmail").value = cust.email || "";
    if ($("custPhone")) $("custPhone").value = cust.phone || "";
    if ($("custWebsite")) $("custWebsite").value = cust.website || "";
    if ($("custIncoterm")) $("custIncoterm").value = cust.incoterm || "FOB";
    if ($("custStage")) $("custStage").value = cust.stage || "new";
    if ($("custNextFollowUp")) $("custNextFollowUp").value = cust.nextFollowUp || "";
    if ($("custAddress")) $("custAddress").value = cust.address || "";
    if ($("custNotes")) $("custNotes").value = cust.notes || "";
    if ($("custNewLogNote")) $("custNewLogNote").value = "";

    const logsWrap = $("custLogsList");
    if (logsWrap) {
      const logs = Array.isArray(cust.logs) ? cust.logs : [];
      logsWrap.innerHTML = logs.length
        ? logs
            .map(
              l =>
                `<div><strong>${escapeHtml(String(l.date || "").slice(0, 10))}</strong> · ${escapeHtml(
                  l.note || l.text || ""
                )}</div>`
            )
            .join("")
        : `<div class="text-muted">暂无历史跟进记录</div>`;
    }
  }

  // === 6. Products Library View ===
  function renderProductsView() {
    const wrap = $("productsTableWrap");
    if (!wrap) return;
    const q = ($("productSearchInput")?.value || "").trim().toLowerCase();
    const filtered = state.products.filter(p => {
      if (!q) return true;
      return [p.sku, p.name, p.nameZh, p.category, p.hsCode].some(v =>
        String(v || "")
          .toLowerCase()
          .includes(q)
      );
    });

    wrap.innerHTML = `<table class="data-table">
      <thead>
        <tr>
          <th>图片</th>
          <th>SKU 型号</th>
          <th>品名 (英/中)</th>
          <th>USD 三档 (大客/常规/样品)</th>
          <th>RMB 三档 (大客/常规/样品)</th>
          <th>装箱规格</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        ${filtered
          .map(p => {
            const thumb = p.image || makeDefaultProductSvg(p.sku, p.name);
            return `<tr>
              <td><img src="${escapeHtml(thumb)}" style="width:42px;height:42px;border-radius:6px;object-fit:cover;border:1px solid #dce5f1" alt="SKU" /></td>
              <td><strong>${escapeHtml(p.sku)}</strong><div class="text-muted">HS: ${escapeHtml(p.hsCode || "-")}</div></td>
              <td><strong>${escapeHtml(p.name)}</strong><div class="text-muted">${escapeHtml(p.nameZh || "")}</div></td>
              <td>$${Number(p.usdBig || 0).toFixed(2)} / <b>$${Number(p.usdReg || p.unitPrice || 0).toFixed(2)}</b> / $${Number(
              p.usdSample || 0
            ).toFixed(2)}</td>
              <td>¥${Number(p.rmbBig || 0).toFixed(0)} / <b>¥${Number(p.rmbReg || 0).toFixed(0)}</b> / ¥${Number(
              p.rmbSample || 0
            ).toFixed(0)}</td>
              <td>${Number(p.unitsPerCarton || 10)} PCS/箱 · ${Number(p.grossWeightKg || 0)}kg</td>
              <td class="row-actions">
                <button type="button" data-prod-edit="${escapeHtml(p.id)}">编辑</button>
                <button type="button" data-prod-add-order="${escapeHtml(p.id)}">加入当前单据</button>
              </td>
            </tr>`;
          })
          .join("")}
      </tbody>
    </table>`;

    wrap.querySelectorAll("[data-prod-edit]").forEach(btn => {
      btn.addEventListener("click", () => {
        const found = state.products.find(p => p.id === btn.dataset.prodEdit);
        if (found) populateProductForm(found);
      });
    });

    wrap.querySelectorAll("[data-prod-add-order]").forEach(btn => {
      btn.addEventListener("click", () => {
        const found = state.products.find(p => p.id === btn.dataset.prodAddOrder);
        if (found && state.currentDoc) {
          state.currentDoc.items.push(
            productToOrderItem(found, found.moq || 100, state.currentDoc.currency, state.currentDoc.priceTier)
          );
          renderOrderItemsList();
          refreshOrderPreview();
          showToast(`已将 ${found.sku} 加入当前业务单据`);
        }
      });
    });

    renderBatchBindChecklist();
  }

  function renderBatchBindChecklist() {
    const list = $("batchProductChecklist");
    if (!list) return;
    list.innerHTML = state.products
      .map(
        p => `<label class="checkbox-pill">
          <input type="checkbox" data-batch-sku-id="${escapeHtml(p.id)}" />
          <span><b>${escapeHtml(p.sku)}</b> · ${escapeHtml(p.name)}</span>
        </label>`
      )
      .join("");
    if ($("batchImagePreview") && !state.batchBindDataUrl) {
      $("batchImagePreview").src = makeDefaultProductSvg("SERIES", "Batch Image");
    }
  }

  function populateProductForm(prod = {}) {
    if ($("prodId")) $("prodId").value = prod.id || "";
    if ($("prodSku")) $("prodSku").value = prod.sku || "";
    if ($("prodCategory")) $("prodCategory").value = prod.category || "Smart Lighting";
    if ($("prodHsCode")) $("prodHsCode").value = prod.hsCode || "9405.42.00";
    if ($("prodName")) $("prodName").value = prod.name || "";
    if ($("prodNameZh")) $("prodNameZh").value = prod.nameZh || "";
    if ($("prodSpec")) $("prodSpec").value = prod.specification || prod.spec || "";
    if ($("prodUnit")) $("prodUnit").value = prod.unit || "PCS";
    if ($("prodMoq")) $("prodMoq").value = Number(prod.moq || 100);
    if ($("prodUnitsPerCarton")) $("prodUnitsPerCarton").value = Number(prod.unitsPerCarton || 10);
    if ($("prodLengthCm")) $("prodLengthCm").value = Number(prod.lengthCm || 48);
    if ($("prodWidthCm")) $("prodWidthCm").value = Number(prod.widthCm || 36);
    if ($("prodHeightCm")) $("prodHeightCm").value = Number(prod.heightCm || 32);
    if ($("prodGrossWeightKg")) $("prodGrossWeightKg").value = Number(prod.grossWeightKg || 9.2);
    if ($("prodNetWeightKg")) $("prodNetWeightKg").value = Number(prod.netWeightKg || 8.0);
    if ($("prodUnitNetWeightKg")) $("prodUnitNetWeightKg").value = Number(prod.unitNetWeightKg || 0.8);

    if ($("prodUsdBig")) $("prodUsdBig").value = Number(prod.usdBig || 16.8);
    if ($("prodUsdReg")) $("prodUsdReg").value = Number(prod.usdReg || prod.unitPrice || 18.5);
    if ($("prodUsdSample")) $("prodUsdSample").value = Number(prod.usdSample || 24.0);
    if ($("prodRmbBig")) $("prodRmbBig").value = Number(prod.rmbBig || 119);
    if ($("prodRmbReg")) $("prodRmbReg").value = Number(prod.rmbReg || 132);
    if ($("prodRmbSample")) $("prodRmbSample").value = Number(prod.rmbSample || 168);

    state.editingProductImage = prod.image || makeDefaultProductSvg(prod.sku || "SKU", prod.name || "Product");
    if ($("prodImagePreview")) $("prodImagePreview").src = state.editingProductImage;

    state.editingProductRanges =
      Array.isArray(prod.priceRanges) && prod.priceRanges.length
        ? prod.priceRanges.map(r => ({ ...r }))
        : [
            { minQty: 1, maxQty: 99, usdPrice: Number(prod.usdSample || 24), rmbPrice: Number(prod.rmbSample || 168) },
            { minQty: 100, maxQty: 499, usdPrice: Number(prod.usdReg || 18.5), rmbPrice: Number(prod.rmbReg || 132) },
            { minQty: 500, maxQty: 999999, usdPrice: Number(prod.usdBig || 16.8), rmbPrice: Number(prod.rmbBig || 119) },
          ];
    renderProductPriceRangesEditor();
  }

  function renderProductPriceRangesEditor() {
    const wrap = $("prodPriceRangesList");
    if (!wrap) return;
    wrap.innerHTML = state.editingProductRanges
      .map(
        (r, idx) => `<div class="price-range-row">
          <input type="number" class="form-input form-input-sm" data-pr-field="minQty" data-idx="${idx}" value="${Number(
          r.minQty || 1
        )}" placeholder="最小数量" />
          <input type="number" class="form-input form-input-sm" data-pr-field="maxQty" data-idx="${idx}" value="${Number(
          r.maxQty || 999
        )}" placeholder="最大数量" />
          <input type="number" step="0.01" class="form-input form-input-sm" data-pr-field="usdPrice" data-idx="${idx}" value="${Number(
          r.usdPrice || 0
        )}" placeholder="USD 单价" />
          <input type="number" step="0.01" class="form-input form-input-sm" data-pr-field="rmbPrice" data-idx="${idx}" value="${Number(
          r.rmbPrice || 0
        )}" placeholder="RMB 单价" />
          <button type="button" class="btn btn-danger-outline btn-xs" data-pr-del="${idx}">×</button>
        </div>`
      )
      .join("");

    wrap.querySelectorAll("[data-pr-field]").forEach(inp => {
      inp.addEventListener("input", () => {
        const idx = Number(inp.dataset.idx);
        const f = inp.dataset.prField;
        if (state.editingProductRanges[idx]) {
          state.editingProductRanges[idx][f] = Number(inp.value || 0);
        }
      });
    });
    wrap.querySelectorAll("[data-pr-del]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.editingProductRanges.splice(Number(btn.dataset.prDel), 1);
        renderProductPriceRangesEditor();
      });
    });
  }

  // === 7. History Documents & Packing Lists View ===
  function renderHistoryView() {
    const wrap = $("historyTableWrap");
    if (wrap) {
      const q = ($("historySearchInput")?.value || "").trim().toLowerCase();
      const typeFilter = $("historyTypeFilter")?.value || "";
      const filtered = state.documents.filter(d => {
        if (typeFilter && d.type !== typeFilter) return false;
        if (!q) return true;
        return [d.docNo, d.number, d.buyer?.company, d.customer?.company, d.type].some(v =>
          String(v || "")
            .toLowerCase()
            .includes(q)
        );
      });

      if (!filtered.length) {
        wrap.innerHTML = `<div class="empty-state">暂无匹配的业务单据</div>`;
      } else {
        wrap.innerHTML = `<table class="data-table">
          <thead>
            <tr>
              <th>单据编号</th>
              <th>单据类型</th>
              <th>买方客户</th>
              <th>币种 / 总金额</th>
              <th>日期</th>
              <th>阶段</th>
              <th>操作与单据流转</th>
            </tr>
          </thead>
          <tbody>
            ${filtered
              .map(d => {
                const total = formatMoney(d.totals?.totalAmount ?? d.totalAmount ?? 0, d.currency || "USD");
                return `<tr>
                  <td><strong>${escapeHtml(d.docNo || d.number || "-")}</strong></td>
                  <td><span class="badge badge-blue">${escapeHtml(DOC_TYPE_LABELS[d.type] || d.type)}</span></td>
                  <td>${escapeHtml(d.buyer?.company || d.customer?.company || "-")}</td>
                  <td><strong>${escapeHtml(total)}</strong></td>
                  <td>${escapeHtml(d.date || d.issueDate || "-")}</td>
                  <td>${escapeHtml(ORDER_STAGE_LABELS[d.stage || "draft"] || "草稿")}</td>
                  <td class="row-actions">
                    <button type="button" data-hist-open="${escapeHtml(d.id)}">编辑预览</button>
                    <button type="button" data-hist-convert="${escapeHtml(d.id)}:pi">转 PI</button>
                    <button type="button" data-hist-convert="${escapeHtml(d.id)}:contract">转合同</button>
                    <button type="button" data-hist-convert="${escapeHtml(d.id)}:ci">转 CI</button>
                    <button type="button" data-hist-convert="${escapeHtml(d.id)}:pl">转装箱单</button>
                    <button type="button" class="danger" data-hist-del="${escapeHtml(d.id)}">删除</button>
                  </td>
                </tr>`;
              })
              .join("")}
          </tbody>
        </table>`;

        wrap.querySelectorAll("[data-hist-open]").forEach(btn => {
          btn.addEventListener("click", () => {
            const found = state.documents.find(d => d.id === btn.dataset.histOpen);
            if (found) {
              loadDocumentIntoEditor(found);
              switchView("order");
            }
          });
        });

        wrap.querySelectorAll("[data-hist-convert]").forEach(btn => {
          btn.addEventListener("click", () => {
            const [id, targetType] = btn.dataset.histConvert.split(":");
            const found = state.documents.find(d => d.id === id);
            if (found) {
              const converted = {
                ...found,
                id: "",
                type: targetType,
                docNo: `${targetType.toUpperCase()}-${todayIso().replace(/-/g, "")}-${Math.floor(10 + Math.random() * 89)}`,
                date: todayIso(),
              };
              loadDocumentIntoEditor(converted);
              switchView("order");
              showToast(`已基于原单据数据一致转换为「${DOC_TYPE_LABELS[targetType] || targetType}」`);
            }
          });
        });

        wrap.querySelectorAll("[data-hist-del]").forEach(btn => {
          btn.addEventListener("click", async () => {
            const res = await window.etrady.run("deleteEntity", { table: "documents", id: btn.dataset.histDel });
            applyStateFromBackend(res);
            showToast("已删除该历史单据");
          });
        });
      }
    }

    const packWrap = $("historyPackingTableWrap");
    if (packWrap) {
      if (!state.packings.length) {
        packWrap.innerHTML = `<div class="empty-state">暂无独立保存的混装/装箱方案</div>`;
      } else {
        packWrap.innerHTML = `<table class="data-table">
          <thead>
            <tr>
              <th>装箱单号</th>
              <th>关联发票号</th>
              <th>买方客户</th>
              <th>箱组数</th>
              <th>日期</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            ${state.packings
              .map(
                p => `<tr>
                  <td><strong>${escapeHtml(p.docNo || "-")}</strong></td>
                  <td>${escapeHtml(p.invoiceNo || "-")}</td>
                  <td>${escapeHtml(p.buyerCompany || "-")}</td>
                  <td>${(p.groups || []).length} 个箱组</td>
                  <td>${escapeHtml(p.date || "-")}</td>
                  <td class="row-actions">
                    <button type="button" data-pack-open="${escapeHtml(p.id)}">载入混装编辑器</button>
                  </td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>`;
        packWrap.querySelectorAll("[data-pack-open]").forEach(btn => {
          btn.addEventListener("click", () => {
            const found = state.packings.find(p => p.id === btn.dataset.packOpen);
            if (found) {
              state.currentPacking = JSON.parse(JSON.stringify(found));
              syncPackingFormFromState();
              switchView("packing");
            }
          });
        });
      }
    }
  }

  // === 8. Profile, 9. Company Letterheads & 10. AI Settings ===
  function renderProfileView() {
    const p = state.profile || {};
    if ($("profName")) $("profName").value = p.name || "Alex Rivera";
    if ($("profRole")) $("profRole").value = p.role || "Regional Sales Director";
    if ($("profEmail")) $("profEmail").value = p.email || "alex.rivera@northstar-demo.example";
    if ($("profPhone")) $("profPhone").value = p.phone || "+86 755 8000 1024";
    if ($("profSignature")) $("profSignature").value = p.signature || "Alex Rivera · Authorized Signatory";
  }

  function renderCompanySettingsView() {
    const sel = $("settingsLetterheadSelect");
    if (sel) {
      sel.innerHTML = state.letterheads
        .map(lh => `<option value="${escapeHtml(lh.id)}">${escapeHtml(lh.sellerName || lh.name || "Company")}</option>`)
        .join("");
      if (state.company?.id) sel.value = state.company.id;
    }
    const c = state.company || {};
    if ($("compLetterheadId")) $("compLetterheadId").value = c.id || "lh-default";
    if ($("compLogoPreview")) {
      $("compLogoPreview").src = c.logoDataUrl || c.logo || "./assets/etrady-logo.png";
    }
    if ($("compSellerName")) $("compSellerName").value = c.sellerName || "";
    if ($("compSellerNameZh")) $("compSellerNameZh").value = c.sellerNameZh || "";
    if ($("compSellerContact")) $("compSellerContact").value = c.sellerContact || "";
    if ($("compSellerPhone")) $("compSellerPhone").value = c.sellerPhone || "";
    if ($("compSellerEmail")) $("compSellerEmail").value = c.sellerEmail || "";
    if ($("compSellerWebsite")) $("compSellerWebsite").value = c.sellerWebsite || "";
    if ($("compSellerAddress")) $("compSellerAddress").value = c.sellerAddress || "";
    if ($("compBankName")) $("compBankName").value = c.bankName || "";
    if ($("compBeneficiary")) $("compBeneficiary").value = c.beneficiary || c.sellerName || "";
    if ($("compAccountNo")) $("compAccountNo").value = c.accountNo || "";
    if ($("compSwift")) $("compSwift").value = c.swift || "";
    if ($("compBankAddress")) $("compBankAddress").value = c.bankAddress || "";
    if ($("compDefaultCurrency")) $("compDefaultCurrency").value = c.defaultCurrency || "USD";
    if ($("compDefaultIncoterm")) $("compDefaultIncoterm").value = c.defaultIncoterm || "FOB";
    if ($("compDefaultPort")) $("compDefaultPort").value = c.defaultPort || "Shenzhen, China";
    if ($("compDefaultPaymentTerms")) {
      $("compDefaultPaymentTerms").value = c.defaultPaymentTerms || "30% T/T deposit, 70% before shipment";
    }
    if ($("kbFolderPathInput")) {
      $("kbFolderPathInput").value = state.bootstrap?.kb?.folderPath || "";
    }
  }

  function renderAiSettingsView() {
    const ai = state.ai || {};
    if ($("aiModeSelect")) $("aiModeSelect").value = ai.mode || "rules";
    if ($("aiProviderSelect")) $("aiProviderSelect").value = ai.provider || "deepseek";
    if ($("aiModelInput")) $("aiModelInput").value = ai.model || "deepseek-chat";
    if ($("aiEndpointInput")) $("aiEndpointInput").value = ai.endpoint || "https://api.deepseek.com/v1";
    if ($("aiKeyStatusLabel")) {
      $("aiKeyStatusLabel").textContent = ai.hasKey ? "✓ 已安全存储密钥" : "未配置密钥";
    }
    if ($("aiApiKeyInput")) $("aiApiKeyInput").value = "";
    if ($("aiOnlineConsentCheck")) $("aiOnlineConsentCheck").checked = Boolean(ai.onlineConsent);
    if ($("aiTranslationEnabledCheck")) $("aiTranslationEnabledCheck").checked = ai.translationEnabled !== false;
    if ($("aiAutoIncomingCheck")) $("aiAutoIncomingCheck").checked = ai.autoIncoming !== false;
    if ($("aiAutoOutgoingCheck")) $("aiAutoOutgoingCheck").checked = ai.autoOutgoing !== false;
    if ($("aiNativeLangSelect")) $("aiNativeLangSelect").value = ai.nativeLang || "zh-CN";
    if ($("aiTargetLangSelect")) $("aiTargetLangSelect").value = ai.target || "auto";
    if ($("aiProxyInput")) $("aiProxyInput").value = ai.proxy || "";
  }

  // === Event Binding ===
  function bindEvents() {
    // Sidebar & Quick view jumps
    document.querySelectorAll(".nav-item[data-view]").forEach(btn => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });
    document.querySelectorAll("[data-view-jump]").forEach(el => {
      el.addEventListener("click", () => switchView(el.dataset.viewJump));
    });

    // Quick create document buttons on Dashboard & Sidebar & Topbar
    document.querySelectorAll("[data-quick-doc]").forEach(btn => {
      btn.addEventListener("click", () => {
        const doc = createDefaultOrderDoc(btn.dataset.quickDoc);
        loadDocumentIntoEditor(doc);
        switchView("order");
      });
    });

    $("quickNewDocBtn")?.addEventListener("click", () => {
      loadDocumentIntoEditor(createDefaultOrderDoc("quotation"));
      switchView("order");
    });
    $("topNewDocBtn")?.addEventListener("click", () => {
      loadDocumentIntoEditor(createDefaultOrderDoc("quotation"));
      switchView("order");
    });
    $("quickInquiryBtn")?.addEventListener("click", () => switchView("inquiry"));
    $("quickWhatsappBtn")?.addEventListener("click", () => window.etrady.run("openWhatsapp"));
    $("topWhatsappBtn")?.addEventListener("click", () => window.etrady.run("openWhatsapp"));
    $("aiOpenWhatsappBtn")?.addEventListener("click", () => window.etrady.run("openWhatsapp"));

    // Backup & Restore buttons
    const handleExportBackup = async () => {
      const res = await window.etrady.run("backup");
      if (res?.filePath) showToast(`已导出本机 JSON 备份：${res.filePath}`);
    };
    const handleRestoreBackup = async () => {
      const res = await window.etrady.run("restore");
      if (res?.customers) {
        applyStateFromBackend(res);
        showToast("已从 JSON 备份恢复本机数据");
      }
    };
    $("topBackupBtn")?.addEventListener("click", handleExportBackup);
    $("topRestoreBtn")?.addEventListener("click", handleRestoreBackup);
    $("settingsExportBackupBtn")?.addEventListener("click", handleExportBackup);
    $("settingsRestoreBackupBtn")?.addEventListener("click", handleRestoreBackup);

    // Todo add form
    $("todoAddForm")?.addEventListener("submit", async e => {
      e.preventDefault();
      const title = $("todoInput")?.value.trim() || "";
      const dueDate = $("todoDueDate")?.value || "";
      if (!title) return;
      const next = [{ id: `todo-${Date.now()}`, title, dueDate, done: false }, ...state.todos];
      const res = await window.etrady.run("todos", next);
      $("todoInput").value = "";
      applyStateFromBackend(res);
    });

    // Order View Tabs & Inputs
    document.querySelectorAll("#docTypeTabs .doc-type-tab").forEach(tab => {
      tab.addEventListener("click", () => {
        if (!state.currentDoc) state.currentDoc = createDefaultOrderDoc(tab.dataset.docType);
        state.currentDoc.type = tab.dataset.docType;
        document.querySelectorAll("#docTypeTabs .doc-type-tab").forEach(b => b.classList.toggle("active", b === tab));
        refreshOrderPreview();
      });
    });

    const orderInputs = [
      "orderLetterheadSelect",
      "orderLanguageSelect",
      "orderThemeSelect",
      "orderDocNo",
      "orderDate",
      "orderValidUntil",
      "orderStageSelect",
      "toggleShowImages",
      "toggleShowHsCode",
      "toggleShowMoq",
      "toggleShowStamp",
      "toggleShowBank",
      "buyerCompany",
      "buyerContact",
      "buyerCountry",
      "buyerEmail",
      "buyerPhone",
      "buyerWebsite",
      "buyerAddress",
      "orderCurrency",
      "orderPriceTier",
      "orderRefCurrency",
      "orderExchangeRate",
      "orderIncoterm",
      "orderPortOfLoading",
      "orderPortOfDestination",
      "orderLeadTime",
      "orderPaymentTerms",
      "orderWarranty",
      "orderFreight",
      "orderInsurance",
      "orderOtherFee",
      "orderDiscount",
      "orderNotes",
    ];
    orderInputs.forEach(id => {
      $(id)?.addEventListener("input", () => {
        if (id === "orderCurrency" || id === "orderPriceTier") {
          readOrderHeaderFromInputs();
          (state.currentDoc?.items || []).forEach(it => {
            it.unitPrice = computeItemUnitPrice(it, state.currentDoc.currency, state.currentDoc.priceTier);
          });
          renderOrderItemsList();
        }
        refreshOrderPreview();
      });
      $(id)?.addEventListener("change", () => refreshOrderPreview());
    });

    $("orderCustomerPicker")?.addEventListener("change", e => {
      const found = state.customers.find(c => c.id === e.target.value);
      if (found && state.currentDoc) {
        state.currentDoc.buyer = {
          company: found.company || "",
          contact: found.contact || "",
          country: found.country || "",
          email: found.email || "",
          phone: found.phone || "",
          website: found.website || "",
          address: found.address || "",
        };
        syncOrderFormFromState();
        refreshOrderPreview();
      }
    });

    $("orderSaveCustomerBtn")?.addEventListener("click", async () => {
      readOrderHeaderFromInputs();
      const b = state.currentDoc?.buyer || {};
      if (!b.company) {
        showToast("请先填写买方客户公司名称", true);
        return;
      }
      const res = await window.etrady.run("customer", {
        ...b,
        stage: "quoted",
        source: "业务单据直接建档",
      });
      applyStateFromBackend(res);
      showToast(`已将「${b.company}」保存到客户库`);
    });

    $("orderProductPicker")?.addEventListener("change", e => {
      const found = state.products.find(p => p.id === e.target.value);
      if (found && state.currentDoc) {
        state.currentDoc.items.push(
          productToOrderItem(found, found.moq || 100, state.currentDoc.currency, state.currentDoc.priceTier)
        );
        e.target.value = "";
        renderOrderItemsList();
        refreshOrderPreview();
      }
    });

    $("orderAddCustomItemBtn")?.addEventListener("click", () => {
      if (!state.currentDoc) return;
      const n = state.currentDoc.items.length + 1;
      state.currentDoc.items.push({
        sku: `TV-CUSTOM-${n}`,
        name: `Custom Export Item #${n}`,
        specification: "Standard export configuration",
        hsCode: "9405.42.00",
        unit: "PCS",
        moq: 100,
        quantity: 100,
        unitPrice: 15.0,
        unitsPerCarton: 10,
        grossWeightKg: 8.5,
        netWeightKg: 7.5,
        lengthCm: 45,
        widthCm: 35,
        heightCm: 30,
        image: makeDefaultProductSvg(`TV-C${n}`, `Custom #${n}`),
        priceRanges: [],
      });
      renderOrderItemsList();
      refreshOrderPreview();
    });

    $("orderResetBtn")?.addEventListener("click", () => {
      loadDocumentIntoEditor(createDefaultOrderDoc(state.currentDoc?.type || "quotation"));
      showToast("已重置为空白单据草稿");
    });

    $("orderLoadDemoBtn")?.addEventListener("click", () => {
      const demo = createDefaultOrderDoc(state.currentDoc?.type || "quotation");
      demo.items = state.products.slice(0, 3).map((p, idx) =>
        productToOrderItem(p, (idx + 1) * 120, demo.currency, demo.priceTier)
      );
      loadDocumentIntoEditor(demo);
      showToast("已载入多商品示例单据");
    });

    $("orderLoadLongTableBtn")?.addEventListener("click", () => {
      const longDoc = createDefaultOrderDoc(state.currentDoc?.type || "quotation");
      longDoc.docNo = `QT-LONG-${todayIso().replace(/-/g, "")}`;
      const baseProducts = state.products.length ? state.products : longDoc.items;
      const rows = [];
      for (let i = 1; i <= 26; i++) {
        const template = baseProducts[(i - 1) % baseProducts.length];
        const row = productToOrderItem(template, 50 + (i % 5) * 40, longDoc.currency, longDoc.priceTier);
        row.sku = `${template.sku || "TV"}-BATCH-${String(i).padStart(2, "0")}`;
        row.name = `${template.name || "Smart Lamp"} (Series #${i})`;
        rows.push(row);
      }
      longDoc.items = rows;
      loadDocumentIntoEditor(longDoc);
      showToast("已生成 26 行商品长表格样本，可用于验证多页 PDF 自动分页与表头重复");
    });

    $("orderSyncToPackingBtn")?.addEventListener("click", () => {
      readOrderHeaderFromInputs();
      syncPackingFromOrder();
      switchView("packing");
      showToast("已将当前单据商品自动拆分为整箱与尾箱混装方案");
    });

    $("orderSaveBtn")?.addEventListener("click", async () => {
      readOrderHeaderFromInputs();
      const res = await window.etrady.run("document", state.currentDoc);
      applyStateFromBackend(res);
      if (res.documents?.[0]) {
        state.currentDoc.id = res.documents[0].id;
      }
      showToast(`已保存单据：${state.currentDoc.docNo}`);
    });

    const handleExportOrderPdf = async () => {
      readOrderHeaderFromInputs();
      try {
        const res = await window.etrady.run("pdf", state.currentDoc);
        if (res?.filePath) {
          showToast(`已生成并导出 PDF (${res.bytes} bytes)：\n${res.filePath}`);
        }
      } catch (err) {
        showToast(`PDF 导出失败：${err.message}`, true);
      }
    };
    $("orderExportPdfBtn")?.addEventListener("click", handleExportOrderPdf);
    $("previewExportPdfBtn")?.addEventListener("click", handleExportOrderPdf);

    // Preview zoom
    const applyZoom = () => {
      const paper = $("documentPaper");
      if (paper) {
        paper.style.zoom = `${state.previewZoom / 100}`;
      }
      if ($("previewZoomValue")) $("previewZoomValue").textContent = `${state.previewZoom}%`;
    };
    $("previewZoomOutBtn")?.addEventListener("click", () => {
      state.previewZoom = Math.max(60, state.previewZoom - 10);
      applyZoom();
    });
    $("previewZoomInBtn")?.addEventListener("click", () => {
      state.previewZoom = Math.min(130, state.previewZoom + 10);
      applyZoom();
    });

    // Inquiry Workbench Events
    $("inquiryLoadSimpleDemoBtn")?.addEventListener("click", () => {
      if ($("inquiryRawText")) $("inquiryRawText").value = SIMPLE_DEMO_INQUIRY_TEXT;
      if ($("inquiryWebsiteUrl")) $("inquiryWebsiteUrl").value = "https://harboursends.example";
      state.currentInquiry.sources = [];
      renderInquirySourcesList();
      runInquiryExtraction();
    });

    $("inquiryLoadMultiConflictDemoBtn")?.addEventListener("click", () => {
      if ($("inquiryRawText")) $("inquiryRawText").value = MULTI_CONFLICT_DEMO_TEXT;
      if ($("inquiryWebsiteUrl")) $("inquiryWebsiteUrl").value = "https://harboursends.example";
      state.currentInquiry.sources = [{ ...MULTI_CONFLICT_ATTACHMENT_SOURCE }];
      renderInquirySourcesList();
      runInquiryExtraction();
    });

    $("inquiryImportFilesBtn")?.addEventListener("click", async () => {
      try {
        const res = await window.etrady.run("importFiles");
        if (Array.isArray(res) && res.length) {
          res.forEach(f => {
            state.currentInquiry.sources.push({
              id: f.id || `file-${Date.now()}`,
              type: "attachment",
              title: f.name || f.filePath || "导入附件",
              origin: "raw",
              content: f.text || f.content || "",
            });
          });
          renderInquirySourcesList();
          runInquiryExtraction();
        }
      } catch (err) {
        showToast(`导入附件失败：${err.message}`, true);
      }
    });

    $("inquiryFetchWebBtn")?.addEventListener("click", async () => {
      const url = $("inquiryWebsiteUrl")?.value.trim();
      if (!url) {
        showToast("请先输入客户官网或公开企业页面 URL", true);
        return;
      }
      try {
        const res = await window.etrady.run("enrichWebsite", { url });
        if (res) {
          state.currentInquiry.sources.push({
            id: `web-${Date.now()}`,
            type: "website",
            title: res.title || `公开网页 (${url})`,
            origin: "public_web",
            content: res.text || res.summary || `Company: ${res.company || ""}\nWebsite: ${url}`,
          });
          renderInquirySourcesList();
          runInquiryExtraction();
        }
      } catch (err) {
        showToast(`抓取公开网页失败：${err.message}`, true);
      }
    });

    $("inquiryClearSourcesBtn")?.addEventListener("click", () => {
      state.currentInquiry.sources = [];
      renderInquirySourcesList();
    });

    $("inquiryAnalyzeBtn")?.addEventListener("click", () => runInquiryExtraction());

    $("inquiryCheckAllBtn")?.addEventListener("click", () => {
      INQUIRY_FIELD_DEFS.forEach(({ key }) => {
        state.currentInquiry.confirmedFields[key] = true;
      });
      renderInquiryAnalysisResult();
    });

    $("inquiryAddItemBtn")?.addEventListener("click", () => {
      if (!state.currentInquiry.analysis) {
        state.currentInquiry.analysis = { draft: {}, items: [] };
      }
      state.currentInquiry.analysis.items.push({
        sku: "TV-210",
        name: "Aurora Smart Desk Lamp",
        specification: "Standard export spec",
        quantity: 100,
        unit: "PCS",
        unitPrice: 18.5,
        sourceType: "raw",
      });
      renderInquiryItemsTable();
    });

    $("inquiryCopyReplyBtn")?.addEventListener("click", async () => {
      const text = $("inquiryReplyDraft")?.value || "";
      if (text && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        showToast("已复制建议外贸回复草稿");
      }
    });

    $("inquirySaveOnlyBtn")?.addEventListener("click", () => confirmAndSaveInquiry(false));
    $("inquiryConvertToQuoteBtn")?.addEventListener("click", () => confirmAndSaveInquiry(true));

    // Packing View Events
    $("packingSyncFromOrderBtn")?.addEventListener("click", () => {
      syncPackingFromOrder();
      showToast("已从当前业务单据同步商品与箱组");
    });

    $("packingAddRegularGroupBtn")?.addEventListener("click", () => {
      if (!state.currentPacking) state.currentPacking = createDefaultPacking();
      const idx = state.currentPacking.groups.length + 1;
      state.currentPacking.groups.push({
        id: `grp-${Date.now()}`,
        name: `标准同规格箱组 #${idx}`,
        sameCarton: false,
        cartons: 10,
        lengthCm: 48,
        widthCm: 36,
        heightCm: 32,
        grossPerCartonKg: 9.2,
        netPerCartonKg: 8.0,
        items: [
          {
            sku: "TV-210",
            name: "Aurora Smart Desk Lamp",
            specification: "Standard export carton",
            unitsPerCarton: 10,
            totalQty: 100,
            unitNetWeightKg: 0.8,
          },
        ],
      });
      renderPackingGroupsList();
      refreshPackingPreview();
    });

    $("packingAddMixedGroupBtn")?.addEventListener("click", () => {
      if (!state.currentPacking) state.currentPacking = createDefaultPacking();
      const idx = state.currentPacking.groups.length + 1;
      state.currentPacking.groups.push({
        id: `grp-mix-${Date.now()}`,
        name: `混装/拼箱组 #${idx} (多款共箱)`,
        sameCarton: true,
        cartons: 1,
        lengthCm: 54,
        widthCm: 42,
        heightCm: 38,
        grossPerCartonKg: 11.5,
        netPerCartonKg: 10.0,
        items: [
          {
            sku: "TV-210",
            name: "Aurora Smart Desk Lamp",
            specification: "Mixed tail carton item A",
            unitsPerCarton: 6,
            totalQty: 6,
            unitNetWeightKg: 0.8,
          },
          {
            sku: "TV-360",
            name: "Magnetic Foldable Travel Lamp",
            specification: "Mixed tail carton item B",
            unitsPerCarton: 10,
            totalQty: 10,
            unitNetWeightKg: 0.52,
          },
        ],
      });
      renderPackingGroupsList();
      refreshPackingPreview();
    });

    ["packingDocNo", "packingInvoiceNo", "packingDate", "packingBuyerCompany", "packingFromPort", "packingToPort", "packingVessel"].forEach(
      id => {
        $(id)?.addEventListener("input", () => refreshPackingPreview());
      }
    );

    $("packingSaveBtn")?.addEventListener("click", async () => {
      readPackingHeaderFromInputs();
      const res = await window.etrady.run("packing", state.currentPacking);
      applyStateFromBackend(res);
      showToast(`已保存装箱方案：${state.currentPacking.docNo}`);
    });

    const handleExportPackingPdf = async () => {
      readPackingHeaderFromInputs();
      try {
        const res = await window.etrady.run("packingPdf", {
          packing: state.currentPacking,
          order: state.currentDoc,
        });
        if (res?.filePath) {
          showToast(`已导出横向 A4 装箱单 PDF：\n${res.filePath}`);
        }
      } catch (err) {
        showToast(`装箱单 PDF 导出失败：${err.message}`, true);
      }
    };
    $("packingExportPdfBtn")?.addEventListener("click", handleExportPackingPdf);
    $("packingPreviewExportBtn")?.addEventListener("click", handleExportPackingPdf);

    // Customers Events
    $("customerSearchInput")?.addEventListener("input", () => renderCustomersView());
    $("customerStageFilter")?.addEventListener("change", () => renderCustomersView());
    $("customerNewBtn")?.addEventListener("click", () => populateCustomerForm({}));
    $("customerQuoteJumpBtn")?.addEventListener("click", () => {
      const company = $("custCompany")?.value.trim();
      if (!company) {
        showToast("请先选择或填写客户信息", true);
        return;
      }
      const doc = createDefaultOrderDoc("quotation");
      doc.buyer = {
        company,
        contact: $("custContact")?.value.trim() || "",
        country: $("custCountry")?.value.trim() || "",
        email: $("custEmail")?.value.trim() || "",
        phone: $("custPhone")?.value.trim() || "",
        website: $("custWebsite")?.value.trim() || "",
        address: $("custAddress")?.value.trim() || "",
      };
      loadDocumentIntoEditor(doc);
      switchView("order");
    });

    $("customerForm")?.addEventListener("submit", async e => {
      e.preventDefault();
      const existing = state.customers.find(c => c.id === $("custId")?.value);
      const logs = Array.isArray(existing?.logs) ? [...existing.logs] : [];
      const newLog = $("custNewLogNote")?.value.trim();
      if (newLog) {
        logs.unshift({ date: todayIso(), note: newLog });
      }
      const payload = {
        id: $("custId")?.value || "",
        company: $("custCompany")?.value.trim() || "",
        contact: $("custContact")?.value.trim() || "",
        country: $("custCountry")?.value.trim() || "",
        source: $("custSource")?.value.trim() || "WhatsApp",
        email: $("custEmail")?.value.trim() || "",
        phone: $("custPhone")?.value.trim() || "",
        website: $("custWebsite")?.value.trim() || "",
        incoterm: $("custIncoterm")?.value.trim() || "FOB",
        stage: $("custStage")?.value || "new",
        nextFollowUp: $("custNextFollowUp")?.value || "",
        address: $("custAddress")?.value.trim() || "",
        notes: $("custNotes")?.value || "",
        logs,
      };
      const res = await window.etrady.run("customer", payload);
      applyStateFromBackend(res);
      const saved = state.customers.find(c => c.company === payload.company) || payload;
      populateCustomerForm(saved);
      showToast(`已保存客户档案：${payload.company}`);
    });

    $("custDeleteBtn")?.addEventListener("click", async () => {
      const id = $("custId")?.value;
      if (!id) return;
      const res = await window.etrady.run("deleteEntity", { table: "customers", id });
      applyStateFromBackend(res);
      populateCustomerForm({});
      showToast("已删除该客户档案");
    });

    // Products Events
    $("productSearchInput")?.addEventListener("input", () => renderProductsView());
    $("productNewBtn")?.addEventListener("click", () => populateProductForm({}));
    $("productToggleBatchBindBtn")?.addEventListener("click", () => {
      $("imageBindPanel")?.classList.toggle("hidden");
    });

    $("batchPickImageBtn")?.addEventListener("click", async () => {
      const dataUrl = await pickLocalImageDataUrl();
      if (dataUrl) {
        state.batchBindDataUrl = dataUrl;
        if ($("batchImagePreview")) $("batchImagePreview").src = dataUrl;
      }
    });

    $("batchApplyImageBtn")?.addEventListener("click", async () => {
      const ids = Array.from(document.querySelectorAll("[data-batch-sku-id]:checked")).map(
        el => el.dataset.batchSkuId
      );
      if (!ids.length) {
        showToast("请先勾选需要绑定图片的产品 SKU", true);
        return;
      }
      const img = state.batchBindDataUrl || makeDefaultProductSvg("SERIES", "Shared Photo");
      const res = await window.etrady.run("batchBindImage", { productIds: ids, imageDataUrl: img });
      applyStateFromBackend(res);
      showToast(`已将图片批量绑定到 ${ids.length} 个产品 SKU`);
    });

    $("productImportCsvBtn")?.addEventListener("click", async () => {
      try {
        const res = await window.etrady.run("importCsvProducts");
        if (res?.products) {
          applyStateFromBackend(res);
          showToast(`CSV 产品导入完成，当前产品库共 ${res.products.length} 款 SKU`);
        }
      } catch (err) {
        showToast(`CSV 导入失败：${err.message}`, true);
      }
    });

    $("prodUploadImageBtn")?.addEventListener("click", async () => {
      const dataUrl = await pickLocalImageDataUrl();
      if (dataUrl) {
        state.editingProductImage = dataUrl;
        if ($("prodImagePreview")) $("prodImagePreview").src = dataUrl;
      }
    });

    $("prodResetImageBtn")?.addEventListener("click", () => {
      const sku = $("prodSku")?.value.trim() || "SKU";
      const name = $("prodName")?.value.trim() || "Product";
      state.editingProductImage = makeDefaultProductSvg(sku, name);
      if ($("prodImagePreview")) $("prodImagePreview").src = state.editingProductImage;
    });

    $("prodAddRangeTierBtn")?.addEventListener("click", () => {
      state.editingProductRanges.push({ minQty: 1000, maxQty: 999999, usdPrice: 15.5, rmbPrice: 110 });
      renderProductPriceRangesEditor();
    });

    $("productForm")?.addEventListener("submit", async e => {
      e.preventDefault();
      const sku = $("prodSku")?.value.trim() || "";
      const name = $("prodName")?.value.trim() || "";
      const payload = {
        id: $("prodId")?.value || "",
        sku,
        category: $("prodCategory")?.value.trim() || "Smart Lighting",
        hsCode: $("prodHsCode")?.value.trim() || "9405.42.00",
        name,
        nameZh: $("prodNameZh")?.value.trim() || "",
        specification: $("prodSpec")?.value || "",
        unit: $("prodUnit")?.value.trim() || "PCS",
        moq: Number($("prodMoq")?.value || 100),
        unitsPerCarton: Number($("prodUnitsPerCarton")?.value || 10),
        lengthCm: Number($("prodLengthCm")?.value || 48),
        widthCm: Number($("prodWidthCm")?.value || 36),
        heightCm: Number($("prodHeightCm")?.value || 32),
        grossWeightKg: Number($("prodGrossWeightKg")?.value || 9.2),
        netWeightKg: Number($("prodNetWeightKg")?.value || 8.0),
        unitNetWeightKg: Number($("prodUnitNetWeightKg")?.value || 0.8),
        usdBig: Number($("prodUsdBig")?.value || 16.8),
        usdReg: Number($("prodUsdReg")?.value || 18.5),
        usdSample: Number($("prodUsdSample")?.value || 24.0),
        unitPrice: Number($("prodUsdReg")?.value || 18.5),
        rmbBig: Number($("prodRmbBig")?.value || 119),
        rmbReg: Number($("prodRmbReg")?.value || 132),
        rmbSample: Number($("prodRmbSample")?.value || 168),
        image: state.editingProductImage || makeDefaultProductSvg(sku, name),
        priceRanges: state.editingProductRanges,
      };
      const res = await window.etrady.run("product", payload);
      applyStateFromBackend(res);
      showToast(`已保存产品 SKU：${sku}`);
    });

    $("prodDeleteBtn")?.addEventListener("click", async () => {
      const id = $("prodId")?.value;
      if (!id) return;
      const res = await window.etrady.run("deleteEntity", { table: "products", id });
      applyStateFromBackend(res);
      populateProductForm({});
      showToast("已删除该产品 SKU");
    });

    // History Filters
    $("historySearchInput")?.addEventListener("input", () => renderHistoryView());
    $("historyTypeFilter")?.addEventListener("change", () => renderHistoryView());

    // Profile Form
    $("profileForm")?.addEventListener("submit", async e => {
      e.preventDefault();
      const payload = {
        name: $("profName")?.value.trim() || "",
        role: $("profRole")?.value.trim() || "",
        email: $("profEmail")?.value.trim() || "",
        phone: $("profPhone")?.value.trim() || "",
        signature: $("profSignature")?.value.trim() || "",
      };
      const res = await window.etrady.run("profile", payload);
      applyStateFromBackend(res);
      showToast("个人资料与签名设置已保存");
    });

    // Company Letterheads & Settings
    $("settingsLetterheadSelect")?.addEventListener("change", async e => {
      const res = await window.etrady.run("selectLetterhead", e.target.value);
      applyStateFromBackend(res);
    });

    $("settingsNewLetterheadBtn")?.addEventListener("click", () => {
      const newId = `lh-${Date.now()}`;
      if ($("compLetterheadId")) $("compLetterheadId").value = newId;
      if ($("compSellerName")) $("compSellerName").value = "Northstar Pacific Trading Co., Limited";
      if ($("compSellerNameZh")) $("compSellerNameZh").value = "北辰远洋贸易（香港）有限公司（演示抬头）";
      showToast("已切换为新抬头草稿，修改后点击保存即可新增主体");
    });

    $("settingsDeleteLetterheadBtn")?.addEventListener("click", async () => {
      const id = $("compLetterheadId")?.value;
      if (!id || state.letterheads.length <= 1) {
        showToast("至少需要保留一个企业抬头主体", true);
        return;
      }
      const res = await window.etrady.run("deleteLetterhead", id);
      applyStateFromBackend(res);
      showToast("已删除该抬头主体");
    });

    $("compUploadLogoBtn")?.addEventListener("click", async () => {
      const dataUrl = await pickLocalImageDataUrl();
      if (dataUrl && $("compLogoPreview")) {
        $("compLogoPreview").src = dataUrl;
        state.company.logoDataUrl = dataUrl;
      }
    });

    $("compResetLogoBtn")?.addEventListener("click", () => {
      state.company.logoDataUrl = "";
      if ($("compLogoPreview")) $("compLogoPreview").src = "./assets/etrady-logo.png";
    });

    $("companySettingsForm")?.addEventListener("submit", async e => {
      e.preventDefault();
      const payload = {
        id: $("compLetterheadId")?.value || state.company?.id || "lh-default",
        logoDataUrl: state.company?.logoDataUrl || "",
        sellerName: $("compSellerName")?.value.trim() || "",
        sellerNameZh: $("compSellerNameZh")?.value.trim() || "",
        sellerContact: $("compSellerContact")?.value.trim() || "",
        sellerPhone: $("compSellerPhone")?.value.trim() || "",
        sellerEmail: $("compSellerEmail")?.value.trim() || "",
        sellerWebsite: $("compSellerWebsite")?.value.trim() || "",
        sellerAddress: $("compSellerAddress")?.value.trim() || "",
        bankName: $("compBankName")?.value.trim() || "",
        beneficiary: $("compBeneficiary")?.value.trim() || "",
        accountNo: $("compAccountNo")?.value.trim() || "",
        swift: $("compSwift")?.value.trim() || "",
        bankAddress: $("compBankAddress")?.value.trim() || "",
        defaultCurrency: $("compDefaultCurrency")?.value || "USD",
        defaultIncoterm: $("compDefaultIncoterm")?.value.trim() || "FOB",
        defaultPort: $("compDefaultPort")?.value.trim() || "Shenzhen, China",
        defaultPaymentTerms: $("compDefaultPaymentTerms")?.value.trim() || "",
      };
      const res = await window.etrady.run("company", payload);
      applyStateFromBackend(res);
      refreshOrderPreview();
      showToast("企业抬头主体、Logo 与银行信息已保存");
    });

    $("kbPickFolderBtn")?.addEventListener("click", async () => {
      const res = await window.etrady.run("pickKbFolder");
      if (res) applyStateFromBackend(res);
    });

    // AI & WTransor 0.1.9 Settings
    $("aiProviderSelect")?.addEventListener("change", e => {
      const presets = {
        deepseek: ["https://api.deepseek.com/v1", "deepseek-chat"],
        kimi: ["https://api.moonshot.cn/v1", "moonshot-v1-8k"],
        glm: ["https://open.bigmodel.cn/api/paas/v4", "glm-4-flash"],
        openai: ["https://api.openai.com/v1", "gpt-4o-mini"],
        ollama: ["http://127.0.0.1:11434/v1", "qwen2.5:7b"],
      };
      const p = presets[e.target.value];
      if (p) {
        if ($("aiEndpointInput")) $("aiEndpointInput").value = p[0];
        if ($("aiModelInput")) $("aiModelInput").value = p[1];
      }
    });

    $("aiSettingsForm")?.addEventListener("submit", async e => {
      e.preventDefault();
      const payload = {
        mode: $("aiModeSelect")?.value || "rules",
        provider: $("aiProviderSelect")?.value || "deepseek",
        model: $("aiModelInput")?.value.trim() || "deepseek-chat",
        endpoint: $("aiEndpointInput")?.value.trim() || "https://api.deepseek.com/v1",
        apiKey: $("aiApiKeyInput")?.value.trim() || "",
        onlineConsent: Boolean($("aiOnlineConsentCheck")?.checked),
        translationEnabled: Boolean($("aiTranslationEnabledCheck")?.checked),
        autoIncoming: Boolean($("aiAutoIncomingCheck")?.checked),
        autoOutgoing: Boolean($("aiAutoOutgoingCheck")?.checked),
        nativeLang: $("aiNativeLangSelect")?.value || "zh-CN",
        target: $("aiTargetLangSelect")?.value || "auto",
        proxy: $("aiProxyInput")?.value.trim() || "",
      };
      const res = await window.etrady.run("ai", payload);
      applyStateFromBackend(res);
      showToast("AI 模型与 WTransor 0.1.9 自动翻译配置已保存");
    });

    $("aiTestTranslateBtn")?.addEventListener("click", async () => {
      const box = $("aiTestResultBox");
      try {
        const sample = "Hola Alex, necesitamos cotización para 300 lámparas TV-210 FOB Shenzhen.";
        const detected = await window.etrady.run("detectLanguage", { text: sample });
        const translated = await window.etrady.run("translate", {
          text: sample,
          direction: "incoming",
          target: $("aiNativeLangSelect")?.value || "zh-CN",
        });
        if (box) {
          box.classList.remove("hidden");
          box.className = "validation-box is-ok";
          box.innerHTML = `<strong>✓ 语种识别与收信翻译验证通过：</strong><br/>测试原句：${escapeHtml(
            sample
          )}<br/>识别语种：<b>${escapeHtml(detected?.lang || detected || "es")}</b> · 译文结果：<b>${escapeHtml(
            translated?.translation || translated?.text || ""
          )}</b>`;
        }
      } catch (err) {
        if (box) {
          box.classList.remove("hidden");
          box.className = "validation-box has-error";
          box.textContent = `测试失败：${err.message}`;
        }
      }
    });

    // Receive selected WhatsApp messages from built-in WTransor workspace
    window.etrady?.onSource?.(payload => {
      if (!payload) return;
      const text = payload.text || (payload.messages || []).map(m => `${m.sender || "Customer"}: ${m.text}`).join("\n");
      if (payload.mode === "customer") {
        switchView("customers");
        populateCustomerForm({
          company: payload.contact || "WhatsApp Customer",
          contact: payload.contact || "",
          phone: payload.phone || "",
          source: "WTransor WhatsApp 聊天提取",
          notes: text,
        });
        showToast("已从 WTransor 带入选中消息至客户档案草稿，请核对后保存");
      } else {
        switchView("inquiry");
        if ($("inquiryRawText")) $("inquiryRawText").value = text;
        state.currentInquiry.sources = [
          {
            id: `wa-${Date.now()}`,
            type: "whatsapp",
            title: `WTransor 选中消息 (${(payload.messages || []).length || 1} 条)`,
            origin: "raw",
            content: text,
          },
        ];
        renderInquirySourcesList();
        runInquiryExtraction();
        showToast("已从 WTransor 接收选中 WhatsApp 消息并完成询盘提取");
      }
    });
  }

  // === Initialize Application ===
  async function init() {
    bindEvents();
    try {
      const data = await window.etrady.run("bootstrap");
      applyStateFromBackend(data);
      state.currentDoc = state.documents[0]
        ? JSON.parse(JSON.stringify(state.documents[0]))
        : createDefaultOrderDoc("quotation");
      syncOrderFormFromState();

      state.currentPacking = state.packings[0]
        ? JSON.parse(JSON.stringify(state.packings[0]))
        : createDefaultPacking();
      syncPackingFormFromState();

      if (state.customers[0]) populateCustomerForm(state.customers[0]);
      if (state.products[0]) populateProductForm(state.products[0]);

      // Pre-load the multi-product & conflict demo in the Inquiry Workbench so it is ready to inspect
      if ($("inquiryRawText")) $("inquiryRawText").value = MULTI_CONFLICT_DEMO_TEXT;
      if ($("inquiryWebsiteUrl")) $("inquiryWebsiteUrl").value = "https://harboursends.example";
      state.currentInquiry.sources = [{ ...MULTI_CONFLICT_ATTACHMENT_SOURCE }];
      renderInquirySourcesList();
      await runInquiryExtraction();
      await refreshOrderPreview();
      await refreshPackingPreview();
    } catch (err) {
      showToast(`初始化失败：${err.message}`, true);
    }
  }

  // Expose helper for automated desktop smoke verification
  window.__etradyApp = {
    state,
    switchView,
    loadDocumentIntoEditor,
    createDefaultOrderDoc,
    refreshOrderPreview,
    refreshPackingPreview,
    runInquiryExtraction,
    confirmAndSaveInquiry,
    syncPackingFromOrder,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
