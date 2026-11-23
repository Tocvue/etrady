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
    pendingCsvImport: null,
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

  function optNum(value) {
    if (value === "" || value == null) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function numInputVal(value) {
    return value == null || value === "" ? "" : String(value);
  }

  function todayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  function plusDaysIso(days) {
    return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  }

  function formatMoney(amount, currency = "USD") {
    if (amount == null || amount === "" || !Number.isFinite(Number(amount))) return "—";
    const num = Number(amount);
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
    setTimeout(() => el.remove(), isError ? 5200 : 3600);
  }

  function makeDefaultProductSvg(sku = "SKU", label = "Product") {
    const safeSku = escapeHtml(String(sku || "SKU").slice(0, 14));
    const safeLabel = escapeHtml(String(label || "Product").slice(0, 22));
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
          resolve(await readFileAsDataUrl(file));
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
    inquiry: ["AI 询盘工作台", "多来源提取、四类来源核对、多商品识别、冲突裁决与一键转报价单"],
    packing: ["装箱数据录入与混装拼箱", "支持同规格多箱与多 SKU 混装拼箱，自动校验毛净重体积与单据一致性"],
    customers: ["客户档案库与 CRM 跟进", "本机管理客户资料、跟进阶段、下次跟进提醒与互动时间轴"],
    products: ["产品库与多币种阶梯价", "维护 SKU 图片、批量绑图、CSV 预览导入、USD/RMB 三档价与数量区间价"],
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

    if (viewName === "order") refreshOrderPreview();
    else if (viewName === "packing") refreshPackingPreview();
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

    const pName = state.profile?.name || state.company?.sellerContact || "未设置业务员";
    const pRole = state.profile?.title || state.profile?.role || "请在个人资料配置";
    if ($("sidebarUserName")) $("sidebarUserName").textContent = pName;
    if ($("sidebarUserRole")) $("sidebarUserRole").textContent = pRole;
    if ($("sidebarUserAvatar")) $("sidebarUserAvatar").textContent = pName.trim().slice(0, 1).toUpperCase() || "E";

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
      const rate = (curr === "RMB" || curr === "CNY") && Number(doc.exchangeRate) > 0 ? 1 / Number(doc.exchangeRate) : 1;
      return sum + amt * rate;
    }, 0);
    if ($("statTotalAmount")) $("statTotalAmount").textContent = formatMoney(totalUsd, "USD");
    if ($("statTotalCustomers")) $("statTotalCustomers").textContent = String(state.customers.length);
    const followUpCount = state.customers.filter(c => c.stage !== "won").length;
    if ($("statCustomersSub")) $("statCustomersSub").textContent = `${followUpCount} 家跟进中客户`;
    if ($("statTotalProducts")) $("statTotalProducts").textContent = String(state.products.length);
    if ($("statProductsSub")) $("statProductsSub").textContent = `${state.inquiries.length} 条已归档询盘`;

    const recentWrap = $("dashboardRecentOrders");
    if (recentWrap) {
      const recent = state.documents.slice(0, 6);
      if (!recent.length) {
        recentWrap.innerHTML = `<div class="empty-state">本机暂无业务单据。可点击上方「快速制单」新建空白单据，或点击「🧪 载入虚构演示样本」体验完整功能。</div>`;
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
            applyStateFromBackend(await window.etrady.run("todos", next));
          });
        });
        todoWrap.querySelectorAll("[data-todo-del]").forEach(btn => {
          btn.addEventListener("click", async () => {
            const next = state.todos.filter(t => t.id !== btn.dataset.todoDel);
            applyStateFromBackend(await window.etrady.run("todos", next));
          });
        });
      }
    }

    const orderPipe = $("dashboardOrderPipeline");
    if (orderPipe) {
      orderPipe.innerHTML = ["draft", "sent", "production", "completed"]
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

    const custPipe = $("dashboardCustomerPipeline");
    if (custPipe) {
      custPipe.innerHTML = ["new", "quoted", "sampling", "won"]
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
                      <div class="text-muted">${escapeHtml(c.contact || "")} ${c.country ? "· " + escapeHtml(c.country) : ""}</div>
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

  // === 2. Trade Document & Order Workspace (ZERO fabricated defaults!) ===
  function createDefaultOrderDoc(type = "quotation") {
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
      validUntil: "",
      stage: "draft",
      letterheadId: state.company?.id || state.letterheads[0]?.id || "",
      language: "en",
      theme: "navy",
      currency: state.company?.defaultCurrency || "USD",
      priceTier: "range",
      referenceCurrency: "",
      exchangeRate: null,
      incoterm: state.company?.defaultIncoterm || "",
      portOfLoading: state.company?.defaultPort || "",
      portOfDestination: "",
      leadTime: state.company?.defaults?.lead || "",
      paymentTerms: state.company?.defaultPaymentTerms || "",
      warranty: state.company?.defaults?.packing || "",
      showImages: true,
      showHsCode: true,
      showMoq: false,
      showStamp: false,
      showBank: true,
      buyer: {
        company: "",
        contact: "",
        country: "",
        email: "",
        phone: "",
        website: "",
        address: "",
      },
      items: [],
      freight: 0,
      insurance: 0,
      otherFee: 0,
      discount: 0,
      notes: state.company?.defaults?.notes || "",
    };
  }

  function computeItemUnitPrice(item, currency = "USD", priceTier = "range") {
    const qty = optNum(item.quantity ?? item.moq);
    const isRmb = currency === "RMB" || currency === "CNY";
    const ranges = Array.isArray(item.priceRanges) ? item.priceRanges : [];
    if (priceTier === "range" && ranges.length && qty != null && qty > 0) {
      const matched =
        ranges.find(r => qty >= (optNum(r.minQty ?? r.min) ?? 1) && (r.maxQty == null || r.maxQty >= 999999 || qty <= Number(r.maxQty ?? r.max))) ||
        ranges[ranges.length - 1];
      if (matched) {
        const p = isRmb ? optNum(matched.rmbPrice) : optNum(matched.usdPrice ?? matched.price);
        if (p != null) return p;
      }
    }
    if (priceTier === "big") {
      return isRmb ? optNum(item.rmbBig) : optNum(item.usdBig ?? item.unitPrice ?? item.price);
    }
    if (priceTier === "sample") {
      return isRmb ? optNum(item.rmbSample) : optNum(item.usdSample ?? item.unitPrice ?? item.price);
    }
    return isRmb ? optNum(item.rmbReg) : optNum(item.usdReg ?? item.unitPrice ?? item.price);
  }

  function productToOrderItem(prod, quantity = null, currency = "USD", priceTier = "range") {
    const qty = optNum(quantity ?? prod.moq);
    const item = {
      productId: prod.id || "",
      sku: prod.sku || prod.model || "",
      name: prod.name || "",
      nameZh: prod.nameZh || "",
      specification: prod.specification || prod.spec || "",
      hsCode: prod.hsCode || prod.hs || "",
      origin: prod.origin || "",
      unit: prod.unit || "pcs",
      moq: optNum(prod.moq),
      quantity: qty,
      usdBig: optNum(prod.usdBig),
      usdReg: optNum(prod.usdReg ?? prod.price),
      usdSample: optNum(prod.usdSample),
      rmbBig: optNum(prod.rmbBig),
      rmbReg: optNum(prod.rmbReg),
      rmbSample: optNum(prod.rmbSample),
      unitsPerCarton: optNum(prod.unitsPerCarton),
      grossWeightKg: optNum(prod.grossWeightKg),
      netWeightKg: optNum(prod.netWeightKg),
      netKg: optNum(prod.netKg),
      grossKg: optNum(prod.grossKg),
      lengthCm: optNum(prod.lengthCm),
      widthCm: optNum(prod.widthCm),
      heightCm: optNum(prod.heightCm),
      image: prod.image || "",
      priceRanges: Array.isArray(prod.priceRanges) ? prod.priceRanges.map(r => ({ ...r })) : [],
    };
    item.unitPrice = computeItemUnitPrice(item, currency, priceTier);
    return item;
  }

  function populateOrderSelectors() {
    const lhSelect = $("orderLetterheadSelect");
    if (lhSelect) {
      if (!state.letterheads.length) {
        lhSelect.innerHTML = `<option value="">— 未配置企业抬头（请先到企业设置填写）—</option>`;
      } else {
        lhSelect.innerHTML = state.letterheads
          .map(
            lh =>
              `<option value="${escapeHtml(lh.id)}">${escapeHtml(lh.sellerName || lh.company || "未命名抬头")}${
                lh.sellerNameZh ? ` (${escapeHtml(lh.sellerNameZh)})` : ""
              }</option>`
          )
          .join("");
        if (state.currentDoc?.letterheadId) lhSelect.value = state.currentDoc.letterheadId;
      }
    }

    const langSelect = $("orderLanguageSelect");
    if (langSelect) {
      const langs = state.languages.length
        ? state.languages
        : [
            { id: "en", name: "English (EN)" },
            { id: "zh", name: "简体中文 (ZH)" },
          ];
      langSelect.innerHTML = langs.map(l => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`).join("");
      if (state.currentDoc?.language) langSelect.value = state.currentDoc.language;
    }

    const themeSelect = $("orderThemeSelect");
    if (themeSelect) {
      const themes = state.themes.length
        ? state.themes
        : [{ id: "navy", name: "蓝 + 白", primary: "#1f4b99" }];
      themeSelect.innerHTML = themes
        .map(t => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)} (${escapeHtml(t.primary)})</option>`)
        .join("");
      if (state.currentDoc?.theme) themeSelect.value = state.currentDoc.theme;
    }

    const custPicker = $("orderCustomerPicker");
    if (custPicker) {
      custPicker.innerHTML =
        `<option value="">— 从客户库快速带入 (${state.customers.length}) —</option>` +
        state.customers
          .map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.company)} ${c.contact ? "· " + escapeHtml(c.contact) : ""}</option>`)
          .join("");
    }

    const prodPicker = $("orderProductPicker");
    if (prodPicker) {
      prodPicker.innerHTML =
        `<option value="">＋ 从产品库选择添加 SKU (${state.products.length})...</option>` +
        state.products
          .map(
            p =>
              `<option value="${escapeHtml(p.id)}">${escapeHtml(p.sku)} · ${escapeHtml(p.name)} (${
                p.usdReg != null ? formatMoney(p.usdReg, p.currency || "USD") : "待填单价"
              })</option>`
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
      items: Array.isArray(doc.items || doc.lines)
        ? (doc.items || doc.lines).map(it => ({
            ...it,
            sku: it.sku || it.model || it.code || "",
            specification: it.specification || it.spec || "",
            hsCode: it.hsCode || it.hs || "",
            unitPrice: optNum(it.unitPrice ?? it.price),
            quantity: optNum(it.quantity),
            image: it.image || "",
            priceRanges: Array.isArray(it.priceRanges) ? it.priceRanges : [],
          }))
        : [],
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
    if ($("orderThemeSelect")) $("orderThemeSelect").value = doc.theme || "navy";
    if ($("orderDocNo")) $("orderDocNo").value = doc.docNo || doc.number || "";
    if ($("orderDate")) $("orderDate").value = doc.date || doc.issueDate || todayIso();
    if ($("orderValidUntil")) $("orderValidUntil").value = doc.validUntil || "";
    if ($("orderStageSelect")) $("orderStageSelect").value = doc.stage || "draft";
    if ($("orderStatusChip")) $("orderStatusChip").textContent = ORDER_STAGE_LABELS[doc.stage || "draft"] || "草稿";

    if ($("toggleShowImages")) $("toggleShowImages").checked = doc.showImages !== false;
    if ($("toggleShowHsCode")) $("toggleShowHsCode").checked = doc.showHsCode !== false;
    if ($("toggleShowMoq")) $("toggleShowMoq").checked = Boolean(doc.showMoq);
    if ($("toggleShowStamp")) $("toggleShowStamp").checked = Boolean(doc.showStamp);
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
    if ($("orderRefCurrency")) $("orderRefCurrency").value = doc.referenceCurrency || "";
    if ($("orderExchangeRate")) $("orderExchangeRate").value = numInputVal(doc.exchangeRate);
    if ($("orderIncoterm")) {
      const sel = $("orderIncoterm");
      if (!Array.from(sel.options).some(o => o.value === "")) {
        const emptyOpt = document.createElement("option");
        emptyOpt.value = "";
        emptyOpt.textContent = "— 待确认 —";
        sel.insertBefore(emptyOpt, sel.firstChild);
      }
      sel.value = doc.incoterm || "";
    }
    if ($("orderPortOfLoading")) $("orderPortOfLoading").value = doc.portOfLoading || "";
    if ($("orderPortOfDestination")) $("orderPortOfDestination").value = doc.portOfDestination || "";
    if ($("orderLeadTime")) $("orderLeadTime").value = doc.leadTime || "";
    if ($("orderPaymentTerms")) $("orderPaymentTerms").value = doc.paymentTerms || "";
    if ($("orderWarranty")) $("orderWarranty").value = doc.warranty || "";

    if ($("orderFreight")) $("orderFreight").value = numInputVal(doc.freight ?? 0);
    if ($("orderInsurance")) $("orderInsurance").value = numInputVal(doc.insurance ?? 0);
    if ($("orderOtherFee")) $("orderOtherFee").value = numInputVal(doc.otherFee ?? 0);
    if ($("orderDiscount")) $("orderDiscount").value = numInputVal(doc.discount ?? 0);
    if ($("orderNotes")) $("orderNotes").value = doc.notes || "";

    renderOrderItemsList();
  }

  function readOrderHeaderFromInputs() {
    const doc = state.currentDoc;
    if (!doc) return;
    doc.letterheadId = $("orderLetterheadSelect")?.value || "";
    doc.language = $("orderLanguageSelect")?.value || "en";
    doc.theme = $("orderThemeSelect")?.value || "navy";
    doc.docNo = $("orderDocNo")?.value.trim() || "";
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
    doc.exchangeRate = optNum($("orderExchangeRate")?.value);
    doc.incoterm = $("orderIncoterm")?.value || "";
    doc.portOfLoading = $("orderPortOfLoading")?.value.trim() || "";
    doc.portOfDestination = $("orderPortOfDestination")?.value.trim() || "";
    doc.leadTime = $("orderLeadTime")?.value.trim() || "";
    doc.paymentTerms = $("orderPaymentTerms")?.value.trim() || "";
    doc.warranty = $("orderWarranty")?.value.trim() || "";

    doc.freight = optNum($("orderFreight")?.value) ?? 0;
    doc.insurance = optNum($("orderInsurance")?.value) ?? 0;
    doc.otherFee = optNum($("orderOtherFee")?.value) ?? 0;
    doc.discount = optNum($("orderDiscount")?.value) ?? 0;
    doc.notes = $("orderNotes")?.value || "";
  }

  function renderOrderItemsList() {
    const container = $("orderItemsContainer");
    const doc = state.currentDoc;
    if (!container || !doc) return;

    if (!doc.items.length) {
      container.innerHTML = `<div class="empty-state">尚未添加商品行，请从产品库选择或点击「＋ 新增空白行」</div>`;
      return;
    }

    container.innerHTML = doc.items
      .map((item, idx) => {
        const qtyVal = optNum(item.quantity);
        const priceVal = optNum(item.unitPrice ?? item.price);
        const lineTotal = qtyVal != null && priceVal != null ? (qtyVal * priceVal).toFixed(2) : null;
        const upc = optNum(item.unitsPerCarton);
        const cartonsText = qtyVal != null && upc && upc > 0 ? `${Math.ceil(qtyVal / upc)} CTNS` : "未填箱规";
        const thumb = item.image || "";
        const thumbHtml = thumb
          ? `<img src="${escapeHtml(thumb)}" class="order-item-thumb" data-item-pick-img="${idx}" title="点击更换该行产品图片" alt="SKU" />`
          : `<button type="button" class="order-item-thumb" style="font-size:10px;color:#5a6d8a" data-item-pick-img="${idx}" title="点击上传产品图片">＋图</button>`;
        const rangesSummary = (item.priceRanges || [])
          .map(r => `${r.minQty ?? r.min ?? 1}-${(r.maxQty ?? r.max) == null || (r.maxQty ?? r.max) >= 999999 ? "+" : (r.maxQty ?? r.max)}: ${r.usdPrice ?? r.price ?? "—"}`)
          .join(" | ");
        return `<div class="order-item-card" data-item-idx="${idx}">
          <div class="order-item-top">
            ${thumbHtml}
            <div>
              <label class="text-muted">型号 (SKU)</label>
              <input type="text" class="form-input form-input-sm" data-item-field="sku" data-idx="${idx}" value="${escapeHtml(item.sku || "")}" placeholder="待填型号" />
            </div>
            <div>
              <label class="text-muted">品名</label>
              <input type="text" class="form-input form-input-sm" data-item-field="name" data-idx="${idx}" value="${escapeHtml(item.name || "")}" placeholder="待填品名" />
            </div>
            <div>
              <label class="text-muted">数量 (${escapeHtml(item.unit || "pcs")})</label>
              <input type="number" class="form-input form-input-sm" data-item-field="quantity" data-idx="${idx}" value="${numInputVal(qtyVal)}" placeholder="待填数量" />
            </div>
            <div>
              <label class="text-muted">单价 (${escapeHtml(doc.currency)})${priceVal == null ? ' <span style="color:#bf2630">*待填</span>' : ""}</label>
              <input type="number" step="0.01" class="form-input form-input-sm" data-item-field="unitPrice" data-idx="${idx}" value="${numInputVal(priceVal)}" placeholder="待填单价" />
            </div>
            <div>
              <label class="text-muted">小计 (${escapeHtml(doc.currency)})</label>
              <div style="font-weight:800;color:${lineTotal == null ? "#bf2630" : "#1f4b99"};padding-top:5px">${lineTotal == null ? "待填单价" : formatMoney(lineTotal, doc.currency)}</div>
            </div>
            <div>
              <button type="button" class="btn btn-danger-outline btn-xs" data-item-remove="${idx}">删除</button>
            </div>
          </div>
          <div class="order-item-sub">
            <div>
              <label class="text-muted">规格描述 (Specification)</label>
              <input type="text" class="form-input form-input-sm" data-item-field="specification" data-idx="${idx}" value="${escapeHtml(item.specification || "")}" placeholder="可选" />
            </div>
            <div>
              <label class="text-muted">HS 编码 / MOQ</label>
              <div style="display:grid;grid-template-columns:1.2fr .8fr;gap:4px">
                <input type="text" class="form-input form-input-sm" data-item-field="hsCode" data-idx="${idx}" value="${escapeHtml(item.hsCode || "")}" placeholder="HS Code" />
                <input type="number" class="form-input form-input-sm" data-item-field="moq" data-idx="${idx}" value="${numInputVal(item.moq)}" placeholder="MOQ" />
              </div>
            </div>
            <div>
              <label class="text-muted">每箱数 (${cartonsText})</label>
              <input type="number" class="form-input form-input-sm" data-item-field="unitsPerCarton" data-idx="${idx}" value="${numInputVal(upc)}" placeholder="未填" />
            </div>
            <div>
              <label class="text-muted">单箱毛重/净重 (kg)</label>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px">
                <input type="number" step="0.1" class="form-input form-input-sm" data-item-field="grossWeightKg" data-idx="${idx}" value="${numInputVal(item.grossWeightKg)}" placeholder="G.W." />
                <input type="number" step="0.1" class="form-input form-input-sm" data-item-field="netWeightKg" data-idx="${idx}" value="${numInputVal(item.netWeightKg)}" placeholder="N.W." />
              </div>
            </div>
            <div>
              <label class="text-muted">阶梯区间价</label>
              <div class="text-muted" style="font-size:10px;max-width:170px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${escapeHtml(rangesSummary)}">${escapeHtml(rangesSummary || "未配置")}</div>
            </div>
          </div>
        </div>`;
      })
      .join("");

    container.querySelectorAll("[data-item-field]").forEach(input => {
      input.addEventListener("input", () => {
        const idx = Number(input.dataset.idx);
        const field = input.dataset.itemField;
        const item = doc.items[idx];
        if (!item) return;
        if (["quantity", "unitPrice", "moq", "unitsPerCarton", "grossWeightKg", "netWeightKg"].includes(field)) {
          item[field] = optNum(input.value);
          if (field === "unitPrice") item.price = item[field];
          if (field === "quantity" && doc.priceTier === "range" && item.priceRanges?.length) {
            const ranged = computeItemUnitPrice(item, doc.currency, doc.priceTier);
            if (ranged != null) {
              item.unitPrice = ranged;
              item.price = ranged;
            }
          }
        } else {
          item[field] = input.value;
        }
        refreshOrderPreview();
      });
      input.addEventListener("change", () => renderOrderItemsList());
    });

    container.querySelectorAll("[data-item-pick-img]").forEach(el => {
      el.addEventListener("click", async () => {
        const idx = Number(el.dataset.itemPickImg);
        const dataUrl = await pickLocalImageDataUrl();
        if (dataUrl && doc.items[idx]) {
          doc.items[idx].image = dataUrl;
          renderOrderItemsList();
          refreshOrderPreview();
        }
      });
    });

    container.querySelectorAll("[data-item-remove]").forEach(btn => {
      btn.addEventListener("click", () => {
        doc.items.splice(Number(btn.dataset.itemRemove), 1);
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
          const totalStr = calc.totals?.moneyComplete
            ? formatMoney(calc.totals.totalAmount, doc.currency)
            : "待补齐单价";
          metaLabel.textContent = `${DOC_TYPE_LABELS[doc.type] || doc.type} · 共 ${doc.items.length} 项 SKU · 合计 ${totalStr}`;
        }
        renderOrderValidationBox(res?.calculated, res?.issues || []);
      } catch (err) {
        showToast(`预览渲染出错：${err.message}`, true);
      }
    }, 60);
  }

  function renderOrderValidationBox(calculated, issues = []) {
    const box = $("orderValidationBox");
    if (!box || !calculated) return;
    const allIssues = [...issues];
    if (allIssues.length) {
      box.className = "validation-box has-error";
      box.innerHTML =
        `<strong>⛔ 正式单据导出门禁（存在 ${allIssues.length} 项必填缺失或错误，补齐后才可导出 PDF）：</strong><br/>` +
        allIssues.map(i => `• ${escapeHtml(i)}`).join("<br/>");
    } else {
      const t = calculated.totals || {};
      box.className = "validation-box is-ok";
      box.innerHTML = `✓ 单据校验通过（可导出正式 PDF）：商品小计 <b>${formatMoney(
        t.subtotal,
        calculated.currency
      )}</b>，总计 <b>${formatMoney(t.totalAmount, calculated.currency)}</b>${
        t.totalCartons ? ` · 总箱数 <b>${t.totalCartons} CTNS</b>` : ""
      }${t.totalGrossWeight != null ? ` · 总毛重 <b>${t.totalGrossWeight} kg</b>` : ""}${
        t.totalNetWeight != null ? ` · 总净重 <b>${t.totalNetWeight} kg</b>` : ""
      }${t.totalCbm != null ? ` · 总体积 <b>${t.totalCbm} CBM</b>` : ""}`;
    }
  }

  // === 3. Upgraded AI Inquiry Workbench (STRICT conflict & provenance handling, ZERO fabricated defaults) ===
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
Incoterm: CIF Sydney
Payment Terms: 30% T/T deposit, 70% against B/L copy
Items:
- TV-210 | 500 PCS | Aurora Smart Desk Lamp, AU plug, 3000K-6000K dimming
- TV-360 | 150 PCS | Magnetic Foldable Travel Lamp, matte black gift box
- TV-520 | 80 PCS | RGB Studio Fill Light Bar, dual tripod kit`,
  };

  function renderInquirySourcesList() {
    const wrap = $("inquirySourcesList");
    const countEl = $("inquirySourceCount");
    const sources = state.currentInquiry.sources || [];
    if (countEl) countEl.textContent = String(sources.length);
    if (!wrap) return;
    if (!sources.length) {
      wrap.innerHTML = `<div class="text-muted">尚未导入外部附件或网页资料（可直接粘贴客户消息、导入附件或从 WTransor 传入）</div>`;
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
      showToast("请先输入询盘内容、导入附件或载入演示样本", true);
      return;
    }

    try {
      const analysis = await window.etrady.run("analyzeInquiry", {
        text: rawText,
        websiteUrl,
        sources: allSources,
      });
      state.currentInquiry.analysis = analysis;
      const confirmed = {};
      INQUIRY_FIELD_DEFS.forEach(({ key }) => {
        const meta = analysis?.fields?.[key];
        const val = analysis?.draft?.[key] ?? "";
        if (String(val || "").trim() && !meta?.unresolvedConflict) confirmed[key] = true;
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

    // Customer Deduplication Banner
    const dedupeBox = $("inquiryDedupeBox");
    if (dedupeBox) {
      const dupes = analysis.duplicates || [];
      if (dupes.length) {
        const top = dupes[0];
        state.currentInquiry.selectedCustomerId = top.customer?.id || top.id || "";
        dedupeBox.classList.remove("hidden");
        dedupeBox.innerHTML = `<div>
          <strong>🔍 客户去重提醒：检测到本机客户库已有高度匹配档案「${escapeHtml(top.customer?.company || top.company || "")}」</strong>
          <div>匹配原因：${escapeHtml((top.reasons || [top.reason || "公司名/邮箱一致"]).join("、"))} · 保存时将合并更新现有客户档案。</div>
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

    // Unpaired multi-model manual review warning
    const manualBox = $("inquiryManualReviewBox");
    if (manualBox) {
      const mr = analysis.manualReview || [];
      if (mr.length) {
        manualBox.classList.remove("hidden");
        manualBox.innerHTML =
          `<strong>⚠ 需人工核对的多商品原文（系统未擅自配对数量）：</strong><br/>` +
          mr.map(m => `• ${escapeHtml(m.reason)} 原文：“${escapeHtml(m.quote)}”`).join("<br/>");
      } else {
        manualBox.classList.add("hidden");
        manualBox.innerHTML = "";
      }
    }

    // Field-by-field cards with 4-way source badge & explicit conflict candidate pickers
    const grid = $("inquiryFieldsGrid");
    if (grid) {
      grid.innerHTML = INQUIRY_FIELD_DEFS.map(({ key, label }) => {
        const val = draft[key] ?? "";
        const fMeta = fieldsMeta[key] || {};
        const origin = fMeta.sourceType || "";
        const conflict = conflictsMap[key];
        const isUnresolvedConflict = Boolean(fMeta.unresolvedConflict && !String(val).trim());
        const isConfirmed = Boolean(state.currentInquiry.confirmedFields[key]);
        const candidates = conflict?.candidates || fMeta.candidates || [];

        return `<div class="inquiry-field-card${conflict ? " has-conflict" : ""}">
          <div class="inquiry-field-head">
            <label class="inquiry-field-title">
              <input type="checkbox" data-inq-confirm="${escapeHtml(key)}" ${isConfirmed ? "checked" : ""} />
              <span>${escapeHtml(label)}</span>
            </label>
            <div>
              ${isUnresolvedConflict ? `<span class="src-badge src-conflict">⚡ 冲突待裁决</span>` : conflict ? `<span class="badge badge-green">✓ 冲突已裁决</span>` : ""}
              ${val && origin ? getSourceBadgeHtml(origin) : !isUnresolvedConflict ? `<span class="badge badge-warn">待确认</span>` : ""}
            </div>
          </div>
          <input type="text" class="form-input form-input-sm" data-inq-input="${escapeHtml(key)}" value="${escapeHtml(val)}" placeholder="${
            isUnresolvedConflict ? "存在冲突：请点击下方候选值确认" : "未在原文中发现，可人工补充..."
          }" />
          ${
            fMeta.sourceLabel || fMeta.evidence
              ? `<div class="text-muted">来源依据：${escapeHtml(fMeta.sourceLabel || "")} ${
                  fMeta.evidence ? `“${escapeHtml(String(fMeta.evidence).slice(0, 85))}”` : ""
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
                        )} (${escapeHtml(cand.source || "来源")})</button>`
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
          if (state.currentInquiry.analysis?.fields?.[k] && inp.value.trim()) {
            state.currentInquiry.analysis.fields[k].unresolvedConflict = false;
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
          if (state.currentInquiry.analysis?.fields?.[k]) {
            state.currentInquiry.analysis.fields[k].unresolvedConflict = false;
          }
          state.currentInquiry.confirmedFields[k] = true;
          // If quantity conflict resolved at top-level and there's a single conflicting item, sync it too
          if (k === "quantity") {
            const num = optNum(String(v).replaceAll(",", "").match(/\d+(?:\.\d+)?/)?.[0]);
            const conflictItems = (state.currentInquiry.analysis?.items || []).filter(i => i.conflict);
            if (num != null && conflictItems.length === 1) {
              conflictItems[0].quantity = num;
              conflictItems[0].conflict = false;
            }
          }
          renderInquiryAnalysisResult();
          showToast(`已采用字段「${k}」的值：${v}`);
        });
      });
    }

    renderInquiryItemsTable();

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
        : `<div>暂无额外待确认问题。</div>`;
    }

    if ($("inquiryReplyDraft")) {
      $("inquiryReplyDraft").value = analysis.replyDraft || "";
    }
  }

  function renderInquiryItemsTable() {
    const wrap = $("inquiryItemsTableWrap");
    const analysis = state.currentInquiry.analysis;
    if (!wrap || !analysis) return;

    const items = Array.isArray(analysis.items) ? analysis.items : [];
    if (!items.length) {
      wrap.innerHTML = `<div class="empty-state">暂未提取到明确的商品明细行，可点击上方「＋ 添加商品行」手工录入。</div>`;
      return;
    }

    wrap.innerHTML = `<table class="data-table">
      <thead>
        <tr>
          <th>型号 / SKU</th>
          <th>品名（产品库匹配）</th>
          <th>规格要求</th>
          <th>询盘数量 / 冲突裁决</th>
          <th>单价（空表示待填）</th>
          <th>来源与原文引证</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        ${items
          .map((it, idx) => {
            const hasConflict = Boolean(it.conflict && it.quantity == null);
            const hasMissingQty = !hasConflict && (it.quantity == null || it.quantity === "");
            const qtyCell = hasConflict
              ? `<div style="display:grid;gap:4px">
                  <span class="src-badge src-conflict">⚡ 数量冲突待选择</span>
                  <div class="conflict-candidates">
                    ${(it.quantityOptions || [])
                      .map(
                        (opt, oIdx) =>
                          `<button type="button" class="conflict-choice-btn" data-item-resolve="${idx}:${oIdx}">采用 ${escapeHtml(
                            opt.quantity
                          )} ${escapeHtml(opt.unit || "pcs")} (${escapeHtml(opt.sourceLabel || opt.sourceId || "来源")})</button>`
                      )
                      .join("")}
                    <button type="button" class="conflict-choice-btn" style="color:#1d5bbf;border-color:#9bbcf0" data-item-split="${idx}">拆分为 ${(it.quantityOptions || []).length} 行</button>
                  </div>
                </div>`
              : `<div style="display:grid;gap:3px">
                  ${hasMissingQty ? `<span class="badge badge-warn">⚠ 数量缺失待补</span>` : ""}
                  <input type="number" class="form-input form-input-sm" data-inq-item-field="quantity" data-idx="${idx}" value="${numInputVal(
                  it.quantity
                )}" placeholder="待人工补充数量" />
                </div>`;

            const quotesParts = [];
            if (it.modelQuote) quotesParts.push(`型号引文: “${it.modelQuote}”`);
            if (it.quantityQuote && it.quantityQuote !== it.modelQuote) quotesParts.push(`数量引文: “${it.quantityQuote}”`);
            if (it.specQuote && it.specQuote !== it.modelQuote) quotesParts.push(`规格引文: “${it.specQuote}”`);
            const quoteText = quotesParts.join(" | ") || (it.quote ? `“${it.quote}”` : "手工添加");

            return `<tr${hasConflict ? ' style="background:#fff6f6"' : hasMissingQty ? ' style="background:#fffbeb"' : ""}>
              <td><input type="text" class="form-input form-input-sm" data-inq-item-field="sku" data-idx="${idx}" value="${escapeHtml(
              it.sku || it.model || ""
            )}" placeholder="型号" /></td>
              <td><input type="text" class="form-input form-input-sm" data-inq-item-field="name" data-idx="${idx}" value="${escapeHtml(
              it.name || ""
            )}" placeholder="${it.catalogMatched ? "" : "产品库无匹配，可留空或手填"}" /></td>
              <td><input type="text" class="form-input form-input-sm" data-inq-item-field="specification" data-idx="${idx}" value="${escapeHtml(
              it.specification || ""
            )}" placeholder="无" /></td>
              <td>${qtyCell}</td>
              <td><input type="number" step="0.01" class="form-input form-input-sm" data-inq-item-field="unitPrice" data-idx="${idx}" value="${numInputVal(
              it.unitPrice
            )}" placeholder="待填单价" /></td>
              <td style="max-width:220px;font-size:11px;color:#53657e">${getSourceBadgeHtml(it.sourceType || "raw")}<div style="margin-top:3px;word-break:break-word">${escapeHtml(
              quoteText
            )}</div></td>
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
        row[f] = ["quantity", "unitPrice"].includes(f) ? optNum(inp.value) : inp.value;
        if (f === "sku") row.model = inp.value;
        if (f === "quantity") row.missingQuantity = !(row.quantity > 0);
      });
    });

    wrap.querySelectorAll("[data-item-resolve]").forEach(btn => {
      btn.addEventListener("click", () => {
        const [idx, oIdx] = btn.dataset.itemResolve.split(":").map(Number);
        const row = analysis.items[idx];
        const opt = row?.quantityOptions?.[oIdx];
        if (!row || !opt) return;
        row.quantity = opt.quantity;
        row.unit = (opt.unit || row.unit || "PCS").toUpperCase();
        row.quantityQuote = opt.quantityQuote || opt.quote || "";
        row.modelQuote = opt.modelQuote || row.modelQuote || "";
        row.quote = opt.quote || row.quote || "";
        row.sourceId = opt.sourceId || row.sourceId || "";
        row.conflict = false;
        // Re-check catalog tier price if product exists in catalog
        const matchedProd = state.products.find(
          p => (p.sku || "").toLowerCase() === String(row.sku || "").toLowerCase()
        );
        if (matchedProd) {
          row.unitPrice = computeItemUnitPrice(matchedProd, matchedProd.currency || "USD", "range");
        }
        // Sync top-level draft.quantity if all item conflicts are now resolved
        const stillHasItemConflict = analysis.items.some(i => i.conflict);
        if (!stillHasItemConflict) {
          const summaryQty = analysis.items
            .filter(i => i.quantity != null && i.quantity > 0)
            .map(i => `${i.quantity} ${(i.unit || "pcs").toLowerCase()}`)
            .join(", ");
          analysis.draft.quantity = summaryQty;
          if (analysis.fields?.quantity) {
            analysis.fields.quantity.value = summaryQty;
            analysis.fields.quantity.unresolvedConflict = false;
          }
          state.currentInquiry.confirmedFields.quantity = Boolean(summaryQty);
        }
        renderInquiryAnalysisResult();
        const specSuffix = row.specification ? `（${row.specification}）` : "";
        showToast(`已裁决型号「${row.sku}${specSuffix}」数量为 ${opt.quantity} ${opt.unit || "pcs"}`);
      });
    });

    wrap.querySelectorAll("[data-item-split]").forEach(btn => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.itemSplit);
        const row = analysis.items[idx];
        if (!row || !Array.isArray(row.quantityOptions) || row.quantityOptions.length < 2) return;
        const expanded = row.quantityOptions.map(opt => ({
          ...row,
          specification: opt.spec || row.specification || "",
          spec: opt.spec || row.spec || "",
          specQuote: opt.specQuote || row.specQuote || "",
          quantity: opt.quantity,
          unit: (opt.unit || row.unit || "PCS").toUpperCase(),
          quantityQuote: opt.quantityQuote || opt.quote || "",
          modelQuote: opt.modelQuote || row.modelQuote || "",
          quote: opt.quote || "",
          sourceId: opt.sourceId || row.sourceId || "",
          conflict: false,
          quantityOptions: [],
        }));
        analysis.items.splice(idx, 1, ...expanded);
        const stillHasItemConflict = analysis.items.some(i => i.conflict);
        if (!stillHasItemConflict) {
          const summaryQty = analysis.items
            .filter(i => i.quantity != null && i.quantity > 0)
            .map(i => `${i.quantity} ${(i.unit || "pcs").toLowerCase()}`)
            .join(", ");
          analysis.draft.quantity = summaryQty;
          if (analysis.fields?.quantity) {
            analysis.fields.quantity.value = summaryQty;
            analysis.fields.quantity.unresolvedConflict = false;
          }
          state.currentInquiry.confirmedFields.quantity = Boolean(summaryQty);
        }
        renderInquiryAnalysisResult();
        showToast(`已将「${row.sku}」拆分为 ${expanded.length} 条独立商品行`);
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

    // Frontend guard: refuse saving if any unresolved conflict remains
    const unresolvedFields = Object.entries(analysis.fields || {}).filter(
      ([k, meta]) => meta?.unresolvedConflict && !String(draft[k] || "").trim()
    );
    if (unresolvedFields.length) {
      showToast(`存在未裁决的冲突字段（${unresolvedFields.map(([k]) => k).join(", ")}），请先点击选择采用项！`, true);
      return;
    }
    const unresolvedItems = (analysis.items || []).filter(it => it.conflict && it.quantity == null);
    if (unresolvedItems.length) {
      showToast(`商品 ${unresolvedItems.map(i => i.sku).join(", ")} 存在未裁决的数量冲突，请先选择采用数量或拆分行！`, true);
      return;
    }
    if (convertToQuote) {
      const missingQtyRows = (analysis.items || []).filter(it => optNum(it.quantity) == null || !(optNum(it.quantity) > 0));
      if (missingQtyRows.length) {
        const label = missingQtyRows
          .map(i => `${i.sku || i.model || "未命名"}${i.specification ? `（${i.specification}）` : ""}`)
          .join("、");
        showToast(
          `商品「${label}」缺少采购数量，请先人工补充数量后再转为报价单（可先仅保存询盘档案待跟进）！`,
          true
        );
        return;
      }
    }
    if (!String(draft.company || "").trim()) {
      showToast("请先填写或确认客户公司名称！", true);
      return;
    }

    const mergeExisting = $("inquiryMergeExistingCustCheck")
      ? $("inquiryMergeExistingCustCheck").checked
      : Boolean(state.currentInquiry.selectedCustomerId);

    const payload = {
      customerId: mergeExisting ? state.currentInquiry.selectedCustomerId : "",
      customer: {
        id: mergeExisting ? state.currentInquiry.selectedCustomerId : "",
        company: draft.company.trim(),
        contact: draft.contact || "",
        email: draft.email || "",
        phone: draft.phone || "",
        country: draft.country || "",
        website: draft.website || "",
        address: draft.address || "",
        incoterm: draft.incoterm || "",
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
        if (draft.incoterm) {
          const m = draft.incoterm.match(/^(EXW|FCA|CPT|CIP|DAP|DPU|DDP|FAS|FOB|CFR|CIF)\b(?:\s+(.+))?/i);
          if (m) {
            newDoc.incoterm = m[1].toUpperCase();
            if (m[2]) newDoc.portOfLoading = m[2].trim();
          }
        }
        if (draft.leadTime) newDoc.leadTime = draft.leadTime;
        if (draft.paymentTerms) newDoc.paymentTerms = draft.paymentTerms;

        // Strictly carry real values or null — ZERO fabricated HS codes, weights, dimensions, or prices!
        newDoc.items = (analysis.items || []).map(it => {
          const matchedProd = state.products.find(
            p => (p.sku || "").toLowerCase() === String(it.sku || it.model || "").toLowerCase()
          );
          if (matchedProd) {
            const orderIt = productToOrderItem(matchedProd, optNum(it.quantity), newDoc.currency, newDoc.priceTier);
            if (it.specification) orderIt.specification = it.specification;
            if (optNum(it.unitPrice) != null) orderIt.unitPrice = optNum(it.unitPrice);
            return orderIt;
          }
          return {
            sku: it.sku || it.model || "",
            name: it.name || "",
            specification: it.specification || "",
            hsCode: "",
            origin: "",
            unit: it.unit || "pcs",
            moq: null,
            quantity: optNum(it.quantity),
            unitPrice: optNum(it.unitPrice),
            unitsPerCarton: null,
            grossWeightKg: null,
            netWeightKg: null,
            lengthCm: null,
            widthCm: null,
            heightCm: null,
            image: "",
            priceRanges: [],
          };
        });

        loadDocumentIntoEditor(newDoc);
        switchView("order");
        const missingPriceCount = newDoc.items.filter(i => optNum(i.unitPrice) == null).length;
        showToast(
          missingPriceCount > 0
            ? `已保存客户与询盘并生成报价草稿（含 ${newDoc.items.length} 行，其中 ${missingPriceCount} 行待填单价后才可导出正式 PDF）`
            : `已保存客户与询盘，并生成含 ${newDoc.items.length} 款商品的报价单草稿`
        );
      } else {
        showToast("已确认并保存客户档案与询盘记录");
      }
    } catch (err) {
      showToast(`保存询盘失败：${err.message}`, true);
    }
  }

  // === 4. Standalone & Mixed-Carton Packing Workspace (ZERO fabricated defaults) ===
  function createDefaultPacking() {
    return {
      id: "",
      docNo: `PL-${todayIso().replace(/-/g, "")}-01`,
      invoiceNo: state.currentDoc?.docNo || "",
      date: todayIso(),
      buyerCompany: state.currentDoc?.buyer?.company || "",
      fromPort: state.currentDoc?.portOfLoading || "",
      toPort: state.currentDoc?.portOfDestination || "",
      vessel: "",
      theme: state.currentDoc?.theme || "navy",
      groups: [],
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
      const qty = optNum(it.quantity);
      const upc = optNum(it.unitsPerCarton);
      if (qty == null || qty <= 0) return;
      if (upc == null || upc <= 0) {
        groups.push({
          id: `grp-unpacked-${idx + 1}`,
          name: `${it.sku || "商品"}（请填写每箱数量与箱规）`,
          sameCarton: false,
          cartons: null,
          lengthCm: optNum(it.lengthCm),
          widthCm: optNum(it.widthCm),
          heightCm: optNum(it.heightCm),
          grossPerCartonKg: optNum(it.grossWeightKg),
          netPerCartonKg: optNum(it.netWeightKg),
          items: [
            {
              sku: it.sku || "",
              name: it.name || "",
              specification: it.specification || "",
              unitsPerCarton: null,
              totalQty: qty,
              unitNetWeightKg: optNum(it.netKg),
            },
          ],
        });
        return;
      }

      const fullCartons = Math.floor(qty / upc);
      const remainder = qty % upc;
      const unitNw = optNum(it.netKg) ?? (optNum(it.netWeightKg) != null ? Number((Number(it.netWeightKg) / upc).toFixed(3)) : null);

      if (fullCartons > 0) {
        groups.push({
          id: `grp-full-${idx + 1}`,
          name: `${it.sku} 标准整箱 (${fullCartons} 箱)`,
          sameCarton: false,
          cartons: fullCartons,
          lengthCm: optNum(it.lengthCm),
          widthCm: optNum(it.widthCm),
          heightCm: optNum(it.heightCm),
          grossPerCartonKg: optNum(it.grossWeightKg) ?? (optNum(it.grossKg) != null ? Number((Number(it.grossKg) * upc).toFixed(3)) : null),
          netPerCartonKg: optNum(it.netWeightKg) ?? (unitNw != null ? Number((unitNw * upc).toFixed(3)) : null),
          items: [
            {
              sku: it.sku,
              name: it.name,
              specification: it.specification || "",
              unitsPerCarton: upc,
              totalQty: fullCartons * upc,
              unitNetWeightKg: unitNw,
            },
          ],
        });
      }
      if (remainder > 0) {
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
      const hasAllWeights = trailingMixedItems.every(i => optNum(i.unitNetWeightKg) != null);
      const mixedNet = hasAllWeights
        ? Number(trailingMixedItems.reduce((s, i) => s + Number(i.totalQty) * Number(i.unitNetWeightKg), 0).toFixed(3))
        : null;
      groups.push({
        id: "grp-mixed-tail",
        name: `尾箱混装/拼箱 (${trailingMixedItems.length} 款 SKU 共装 1 箱)`,
        sameCarton: true,
        cartons: 1,
        lengthCm: null,
        widthCm: null,
        heightCm: null,
        grossPerCartonKg: null,
        netPerCartonKg: mixedNet,
        items: trailingMixedItems,
      });
    }

    state.currentPacking = {
      id: state.currentPacking?.id || "",
      docNo: `PL-${(doc.docNo || todayIso().replace(/-/g, "")).replace(/^[A-Z]+-/, "")}`,
      invoiceNo: doc.docNo || "",
      date: doc.date || todayIso(),
      buyerCompany: doc.buyer?.company || "",
      fromPort: doc.portOfLoading || "",
      toPort: doc.portOfDestination || "",
      vessel: state.currentPacking?.vessel || "",
      theme: doc.theme || "navy",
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
    p.docNo = $("packingDocNo")?.value.trim() || "";
    p.invoiceNo = $("packingInvoiceNo")?.value.trim() || "";
    p.date = $("packingDate")?.value || todayIso();
    p.buyerCompany = $("packingBuyerCompany")?.value.trim() || "";
    p.fromPort = $("packingFromPort")?.value.trim() || "";
    p.toPort = $("packingToPort")?.value.trim() || "";
    p.vessel = $("packingVessel")?.value.trim() || "";
    p.theme = state.currentDoc?.theme || p.theme || "navy";
  }

  function renderPackingGroupsList() {
    const container = $("packingGroupsContainer");
    const p = state.currentPacking;
    if (!container || !p) return;
    if (!p.groups.length) {
      container.innerHTML = `<div class="empty-state">暂无箱组，可点击上方「从当前业务单据带入商品」或「新增同规格箱组 / 新增混装拼箱组」。</div>`;
      return;
    }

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
              <input type="number" class="form-input form-input-sm" data-pg-field="cartons" data-gidx="${gIdx}" value="${numInputVal(
          grp.cartons
        )}" placeholder="箱数" />
            </div>
            <div class="form-group">
              <label>外箱尺寸 L×W×H (cm)</label>
              <div class="dim-inputs">
                <input type="number" class="form-input form-input-sm" data-pg-field="lengthCm" data-gidx="${gIdx}" value="${numInputVal(
          grp.lengthCm
        )}" placeholder="L" />
                <input type="number" class="form-input form-input-sm" data-pg-field="widthCm" data-gidx="${gIdx}" value="${numInputVal(
          grp.widthCm
        )}" placeholder="W" />
                <input type="number" class="form-input form-input-sm" data-pg-field="heightCm" data-gidx="${gIdx}" value="${numInputVal(
          grp.heightCm
        )}" placeholder="H" />
              </div>
            </div>
            <div class="form-group">
              <label>单箱毛重 G.W./CTN (kg)</label>
              <input type="number" step="0.1" class="form-input form-input-sm" data-pg-field="grossPerCartonKg" data-gidx="${gIdx}" value="${numInputVal(
          grp.grossPerCartonKg
        )}" placeholder="G.W." />
            </div>
            <div class="form-group">
              <label>单箱净重 N.W./CTN (kg)</label>
              <input type="number" step="0.1" class="form-input form-input-sm" data-pg-field="netPerCartonKg" data-gidx="${gIdx}" value="${numInputVal(
          grp.netPerCartonKg
        )}" placeholder="N.W." />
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
                  )}" placeholder="SKU" /></td>
                    <td><input type="text" data-pg-item="name" data-gidx="${gIdx}" data-iidx="${iIdx}" value="${escapeHtml(
                    it.name || ""
                  )}" placeholder="品名" /></td>
                    <td><input type="text" data-pg-item="specification" data-gidx="${gIdx}" data-iidx="${iIdx}" value="${escapeHtml(
                    it.specification || ""
                  )}" placeholder="规格" /></td>
                    <td><input type="number" data-pg-item="unitsPerCarton" data-gidx="${gIdx}" data-iidx="${iIdx}" value="${numInputVal(
                    it.unitsPerCarton
                  )}" placeholder="PCS/CTN" /></td>
                    <td class="packing-item-total">${
                      optNum(grp.cartons) != null && optNum(it.unitsPerCarton) != null
                        ? `${Number(grp.cartons) * Number(it.unitsPerCarton)} PCS`
                        : "—"
                    }</td>
                    <td><input type="number" step="0.01" data-pg-item="unitNetWeightKg" data-gidx="${gIdx}" data-iidx="${iIdx}" value="${numInputVal(
                    it.unitNetWeightKg
                  )}" placeholder="单件净重" /></td>
                    <td><button type="button" class="btn btn-danger-outline btn-xs" data-pg-item-del="${gIdx}:${iIdx}">×</button></td>
                  </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>`;
      })
      .join("");

    container.querySelectorAll("[data-pg-field]").forEach(inp => {
      inp.addEventListener("input", () => {
        const gIdx = Number(inp.dataset.gidx);
        const f = inp.dataset.pgField;
        const grp = p.groups[gIdx];
        if (!grp) return;
        grp[f] = f === "name" ? inp.value : optNum(inp.value);
        if (f === "cartons") {
          (grp.items || []).forEach(it => {
            it.totalQty = grp.cartons != null && it.unitsPerCarton != null ? grp.cartons * it.unitsPerCarton : 0;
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
          sku: "",
          name: "",
          specification: "",
          unitsPerCarton: null,
          totalQty: 0,
          unitNetWeightKg: null,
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
          it[f] = optNum(inp.value);
          it.totalQty = grp.cartons != null && it.unitsPerCarton != null ? grp.cartons * it.unitsPerCarton : 0;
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
          order: state.currentDoc?.items?.length ? state.currentDoc : null,
        });
        const paper = $("packingInlineDocumentPaper");
        if (paper && res) paper.innerHTML = res.bodyHtml || res.html || "";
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
            vbox.innerHTML = `✓ 装箱组毛净重 (G.W. ≥ N.W.)、CBM 体积及 SKU 数量核对一致。`;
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
        String(v || "").toLowerCase().includes(q)
      );
    });

    if (!filtered.length) {
      wrap.innerHTML = `<div class="empty-state">暂无匹配的客户档案</div>`;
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
              <td>${escapeHtml(c.contact || "—")}</td>
              <td>${escapeHtml(c.country || "—")}</td>
              <td>${escapeHtml(c.email || c.phone || "—")}</td>
              <td><span class="badge badge-blue">${escapeHtml(CUSTOMER_STAGE_LABELS[c.stage || "new"] || c.stage)}</span></td>
              <td>${escapeHtml(c.nextFollowUp || "—")}</td>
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
    if ($("custSource")) $("custSource").value = cust.source || "";
    if ($("custEmail")) $("custEmail").value = cust.email || "";
    if ($("custPhone")) $("custPhone").value = cust.phone || "";
    if ($("custWebsite")) $("custWebsite").value = cust.website || "";
    if ($("custIncoterm")) $("custIncoterm").value = cust.incoterm || "";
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
            .map(l => `<div><strong>${escapeHtml(String(l.date || "").slice(0, 10))}</strong> · ${escapeHtml(l.note || l.text || "")}</div>`)
            .join("")
        : `<div class="text-muted">暂无历史跟进记录</div>`;
    }
  }

  // === 6. Products Library View (with CSV Preview + Conflict Panel & ZERO fabricated defaults) ===
  function renderProductsView() {
    const wrap = $("productsTableWrap");
    if (!wrap) return;
    const q = ($("productSearchInput")?.value || "").trim().toLowerCase();
    const filtered = state.products.filter(p => {
      if (!q) return true;
      return [p.sku, p.name, p.nameZh, p.category, p.hsCode].some(v =>
        String(v || "").toLowerCase().includes(q)
      );
    });

    if (!filtered.length) {
      wrap.innerHTML = `<div class="empty-state">暂无产品 SKU。可在右侧表单新增，或点击「📥 导入 CSV 产品」预览导入。</div>`;
    } else {
      wrap.innerHTML = `<table class="data-table">
        <thead>
          <tr>
            <th>图片</th>
            <th>SKU 型号</th>
            <th>品名</th>
            <th>USD 三档 (大客/常规/样品)</th>
            <th>RMB 三档 (大客/常规/样品)</th>
            <th>装箱规格</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map(p => {
              const thumb = p.image
                ? `<img src="${escapeHtml(p.image)}" style="width:42px;height:42px;border-radius:6px;object-fit:cover;border:1px solid #dce5f1" alt="SKU" />`
                : `<div style="width:42px;height:42px;border-radius:6px;background:#f3f6fb;border:1px dashed #cbd5e1;display:grid;place-items:center;font-size:10px;color:#8091a8">无图</div>`;
              const fmtU = v => (v == null ? "—" : `$${Number(v).toFixed(2)}`);
              const fmtR = v => (v == null ? "—" : `¥${Number(v).toFixed(0)}`);
              return `<tr>
                <td>${thumb}</td>
                <td><strong>${escapeHtml(p.sku)}</strong><div class="text-muted">${p.hsCode ? "HS: " + escapeHtml(p.hsCode) : "HS: —"}${p.origin ? " · " + escapeHtml(p.origin) : ""}</div></td>
                <td><strong>${escapeHtml(p.name)}</strong><div class="text-muted">${escapeHtml(p.nameZh || "")}</div></td>
                <td>${fmtU(p.usdBig)} / <b>${fmtU(p.usdReg ?? p.unitPrice)}</b> / ${fmtU(p.usdSample)}</td>
                <td>${fmtR(p.rmbBig)} / <b>${fmtR(p.rmbReg)}</b> / ${fmtR(p.rmbSample)}</td>
                <td>${p.unitsPerCarton != null ? `${p.unitsPerCarton} PCS/箱` : "未填箱规"}${p.grossWeightKg != null ? ` · ${p.grossWeightKg}kg` : ""}</td>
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
              productToOrderItem(found, optNum(found.moq), state.currentDoc.currency, state.currentDoc.priceTier)
            );
            renderOrderItemsList();
            refreshOrderPreview();
            showToast(`已将 ${found.sku} 加入当前业务单据`);
          }
        });
      });
    }

    renderBatchBindChecklist();
  }

  function renderCsvImportPreviewPanel() {
    const panel = $("csvImportPreviewPanel");
    const pending = state.pendingCsvImport;
    if (!panel) return;
    if (!pending) {
      panel.classList.add("hidden");
      return;
    }
    const { fileName, preview } = pending;
    panel.classList.remove("hidden");
    if ($("csvPreviewTitle")) {
      $("csvPreviewTitle").textContent = `📥 CSV 导入前预览：${fileName || "CSV 文件"}（尚未写入本机数据库）`;
    }
    if ($("csvPreviewSummary")) {
      $("csvPreviewSummary").textContent = `识别到 ${preview.totalRows} 行 · 将新增 ${preview.toCreate.length} 款 · 重复 SKU 冲突 ${preview.conflicts.length} 款 · 错误 ${preview.errors.length} 项 · 包含列：[${preview.presentFields.join(", ")}]（CSV 中未出现的列绝不会覆盖已有产品资料）`;
    }
    const details = $("csvPreviewDetails");
    if (details) {
      const blocks = [];
      if (preview.errors.length) {
        blocks.push(`<div class="validation-box has-error"><strong>⛔ 校验失败（存在错误行，无法导入，不会产生任何部分写入）：</strong><br/>${preview.errors.map(e => `• ${escapeHtml(e)}`).join("<br/>")}</div>`);
      }
      if (preview.conflicts.length) {
        blocks.push(`<div class="validation-box" style="background:#fff8eb;border-color:#f3d398;color:#784b08"><strong>⚡ 检测到 ${preview.conflicts.length} 个重复 SKU 冲突：</strong><br/>${preview.conflicts
          .map(
            c =>
              `• 第 ${c.lineNo} 行 <b>${escapeHtml(c.sku)}</b>（原品名：${escapeHtml(c.existingName)}）→ 仅更新列 [${escapeHtml(
                c.updatedFields.join(", ")
              )}]，保留原缺列资料 [${escapeHtml(c.preservedMissingFields.join(", ") || "无")}]`
          )
          .join("<br/>")}</div>`);
      }
      if (preview.toCreate.length) {
        blocks.push(`<div class="validation-box is-ok"><strong>✓ 将新增 ${preview.toCreate.length} 个产品（缺列字段保持为空，不自动补填原产地或每箱件数）：</strong> ${preview.toCreate
          .slice(0, 8)
          .map(c => escapeHtml(c.sku))
          .join("、")}${preview.toCreate.length > 8 ? "..." : ""}</div>`);
      }
      details.innerHTML = blocks.join("");
    }
    if ($("csvConfirmImportBtn")) {
      $("csvConfirmImportBtn").disabled = !preview.ok;
    }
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
    if ($("prodCategory")) $("prodCategory").value = prod.category || "";
    if ($("prodHsCode")) $("prodHsCode").value = prod.hsCode || prod.hs || "";
    if ($("prodName")) $("prodName").value = prod.name || "";
    if ($("prodNameZh")) $("prodNameZh").value = prod.nameZh || "";
    if ($("prodSpec")) $("prodSpec").value = prod.specification || prod.spec || "";
    if ($("prodUnit")) $("prodUnit").value = prod.unit || "";
    if ($("prodMoq")) $("prodMoq").value = numInputVal(prod.moq);
    if ($("prodUnitsPerCarton")) $("prodUnitsPerCarton").value = numInputVal(prod.unitsPerCarton);
    if ($("prodLengthCm")) $("prodLengthCm").value = numInputVal(prod.lengthCm);
    if ($("prodWidthCm")) $("prodWidthCm").value = numInputVal(prod.widthCm);
    if ($("prodHeightCm")) $("prodHeightCm").value = numInputVal(prod.heightCm);
    if ($("prodGrossWeightKg")) $("prodGrossWeightKg").value = numInputVal(prod.grossWeightKg);
    if ($("prodNetWeightKg")) $("prodNetWeightKg").value = numInputVal(prod.netWeightKg);
    if ($("prodUnitNetWeightKg")) $("prodUnitNetWeightKg").value = numInputVal(prod.unitNetWeightKg ?? prod.netKg);

    if ($("prodUsdBig")) $("prodUsdBig").value = numInputVal(prod.usdBig);
    if ($("prodUsdReg")) $("prodUsdReg").value = numInputVal(prod.usdReg ?? prod.unitPrice ?? prod.price);
    if ($("prodUsdSample")) $("prodUsdSample").value = numInputVal(prod.usdSample);
    if ($("prodRmbBig")) $("prodRmbBig").value = numInputVal(prod.rmbBig);
    if ($("prodRmbReg")) $("prodRmbReg").value = numInputVal(prod.rmbReg);
    if ($("prodRmbSample")) $("prodRmbSample").value = numInputVal(prod.rmbSample);

    state.editingProductImage = prod.image || "";
    if ($("prodImagePreview")) {
      $("prodImagePreview").src = state.editingProductImage || makeDefaultProductSvg(prod.sku || "SKU", prod.name || "无图");
    }

    state.editingProductRanges = Array.isArray(prod.priceRanges) ? prod.priceRanges.map(r => ({ ...r })) : [];
    renderProductPriceRangesEditor();
  }

  function renderProductPriceRangesEditor() {
    const wrap = $("prodPriceRangesList");
    if (!wrap) return;
    if (!state.editingProductRanges.length) {
      wrap.innerHTML = `<div class="text-muted">未配置数量阶梯区间价（点击右上角「＋ 新增区间」添加）</div>`;
      return;
    }
    wrap.innerHTML = state.editingProductRanges
      .map(
        (r, idx) => `<div class="price-range-row">
          <input type="number" class="form-input form-input-sm" data-pr-field="minQty" data-idx="${idx}" value="${numInputVal(
          r.minQty ?? r.min
        )}" placeholder="最小数量" />
          <input type="number" class="form-input form-input-sm" data-pr-field="maxQty" data-idx="${idx}" value="${numInputVal(
          r.maxQty ?? r.max
        )}" placeholder="最大数量(留空无限)" />
          <input type="number" step="0.01" class="form-input form-input-sm" data-pr-field="usdPrice" data-idx="${idx}" value="${numInputVal(
          r.usdPrice ?? r.price
        )}" placeholder="USD 单价" />
          <input type="number" step="0.01" class="form-input form-input-sm" data-pr-field="rmbPrice" data-idx="${idx}" value="${numInputVal(
          r.rmbPrice
        )}" placeholder="RMB 单价" />
          <button type="button" class="btn btn-danger-outline btn-xs" data-pr-del="${idx}">×</button>
        </div>`
      )
      .join("");

    wrap.querySelectorAll("[data-pr-field]").forEach(inp => {
      inp.addEventListener("input", () => {
        const idx = Number(inp.dataset.idx);
        const f = inp.dataset.prField;
        if (state.editingProductRanges[idx]) state.editingProductRanges[idx][f] = optNum(inp.value);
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
          String(v || "").toLowerCase().includes(q)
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
                const total = d.totals?.moneyComplete === false
                  ? "待填单价"
                  : formatMoney(d.totals?.totalAmount ?? d.totalAmount, d.currency || "USD");
                return `<tr>
                  <td><strong>${escapeHtml(d.docNo || d.number || "—")}</strong></td>
                  <td><span class="badge badge-blue">${escapeHtml(DOC_TYPE_LABELS[d.type] || d.type)}</span></td>
                  <td>${escapeHtml(d.buyer?.company || d.customer?.company || "—")}</td>
                  <td><strong>${escapeHtml(total)}</strong></td>
                  <td>${escapeHtml(d.date || d.issueDate || "—")}</td>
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
              loadDocumentIntoEditor({
                ...found,
                id: "",
                type: targetType,
                docNo: `${targetType.toUpperCase()}-${todayIso().replace(/-/g, "")}-${Math.floor(10 + Math.random() * 89)}`,
                date: todayIso(),
              });
              switchView("order");
              showToast(`已基于原单据数据一致转换为「${DOC_TYPE_LABELS[targetType] || targetType}」`);
            }
          });
        });

        wrap.querySelectorAll("[data-hist-del]").forEach(btn => {
          btn.addEventListener("click", async () => {
            applyStateFromBackend(await window.etrady.run("deleteEntity", { table: "documents", id: btn.dataset.histDel }));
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
                  <td><strong>${escapeHtml(p.docNo || "—")}</strong></td>
                  <td>${escapeHtml(p.invoiceNo || "—")}</td>
                  <td>${escapeHtml(p.buyerCompany || "—")}</td>
                  <td>${(p.groups || []).length} 个箱组</td>
                  <td>${escapeHtml(p.date || "—")}</td>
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
    if ($("profName")) $("profName").value = p.name || "";
    if ($("profRole")) $("profRole").value = p.title || p.role || "";
    if ($("profEmail")) $("profEmail").value = p.email || "";
    if ($("profPhone")) $("profPhone").value = p.phone || "";
    if ($("profSignature")) $("profSignature").value = p.signature || "";
  }

  function renderCompanySettingsView() {
    const sel = $("settingsLetterheadSelect");
    if (sel) {
      sel.innerHTML = state.letterheads.length
        ? state.letterheads.map(lh => `<option value="${escapeHtml(lh.id)}">${escapeHtml(lh.sellerName || lh.name || "未命名抬头")}</option>`).join("")
        : `<option value="">— 尚未保存抬头主体 —</option>`;
      if (state.company?.id) sel.value = state.company.id;
    }
    const c = state.company || {};
    if ($("compLetterheadId")) $("compLetterheadId").value = c.id || "";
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
    if ($("compBeneficiary")) $("compBeneficiary").value = c.beneficiary || "";
    if ($("compAccountNo")) $("compAccountNo").value = c.accountNo || "";
    if ($("compSwift")) $("compSwift").value = c.swift || "";
    if ($("compBankAddress")) $("compBankAddress").value = c.bankAddress || "";
    if ($("compDefaultCurrency")) $("compDefaultCurrency").value = c.defaultCurrency || "USD";
    if ($("compDefaultIncoterm")) $("compDefaultIncoterm").value = c.defaultIncoterm || "";
    if ($("compDefaultPort")) $("compDefaultPort").value = c.defaultPort || "";
    if ($("compDefaultPaymentTerms")) $("compDefaultPaymentTerms").value = c.defaultPaymentTerms || "";
    if ($("kbFolderPathInput")) $("kbFolderPathInput").value = state.bootstrap?.kb?.folderPath || "";
  }

  function previewResolvedEndpoint(raw, mode, provider) {
    const trimmed = String(raw || "").trim();
    if (!trimmed || mode === "rules") return "";
    try {
      const url = new URL(trimmed);
      if (url.search) return "";
      const normPath = (url.pathname || "/").replace(/\/{2,}/g, "/").replace(/\/+$/, "");
      const prov = String(provider || "custom").toLowerCase();
      const host = url.hostname.toLowerCase();
      if (mode === "local") {
        if (/\/api\/chat$/i.test(normPath)) return `${url.origin}${normPath}`;
        if (/\/api$/i.test(normPath)) return `${url.origin}${normPath}/chat`;
        if (/\/chat\/completions$/i.test(normPath) || /\/completions$/i.test(normPath)) return `${url.origin}${normPath}`;
        if (normPath === "") return (prov === "ollama" || url.port === "11434") ? `${url.origin}/api/chat` : `${url.origin}/v1/chat/completions`;
        return `${url.origin}${normPath}/chat/completions`;
      }
      if (/\/chat\/completions$/i.test(normPath) || /\/completions$/i.test(normPath) || /\/api\/chat$/i.test(normPath)) {
        return `${url.origin}${normPath}`;
      }
      if (normPath === "") {
        if (host === "api.deepseek.com" || prov === "deepseek") return `${url.origin}/chat/completions`;
        if (host === "open.bigmodel.cn" || prov === "glm") return `${url.origin}/api/paas/v4/chat/completions`;
        if (host === "api.openai.com" || host === "api.moonshot.cn" || prov === "openai" || prov === "kimi") return `${url.origin}/v1/chat/completions`;
        return `${url.origin}/chat/completions`;
      }
      return `${url.origin}${normPath}/chat/completions`;
    } catch {
      return "";
    }
  }

  function updateResolvedEndpointHint() {
    const hint = $("aiResolvedEndpointHint");
    if (!hint) return;
    const mode = $("aiModeSelect")?.value || "rules";
    const provider = $("aiProviderSelect")?.value || "deepseek";
    const raw = $("aiEndpointInput")?.value.trim() || "";
    if (mode === "rules") {
      hint.textContent = "当前为完全离线本地规则模式，不会发起模型网络请求。";
      return;
    }
    const resolved = previewResolvedEndpoint(raw, mode, provider);
    if (resolved) {
      hint.textContent = `实际请求端点：${resolved}（同域名下修改路径不会删除现有密钥）`;
    } else {
      hint.textContent = "支持填写 Base URL（如 https://api.deepseek.com/）或完整端点（如 https://api.deepseek.com/chat/completions）。";
    }
  }

  function renderAiSettingsView() {
    const ai = state.ai || {};
    if ($("aiModeSelect")) $("aiModeSelect").value = ai.mode || "rules";
    if ($("aiProviderSelect")) $("aiProviderSelect").value = ai.provider || "deepseek";
    if ($("aiModelInput")) $("aiModelInput").value = ai.model || "";
    if ($("aiEndpointInput")) $("aiEndpointInput").value = ai.endpoint || "";
    if ($("aiKeyStatusLabel")) {
      $("aiKeyStatusLabel").textContent = ai.hasKey
        ? (ai.keyOrigin ? `✓ 已安全存储密钥（绑定 ${ai.keyOrigin}）` : "✓ 已安全存储密钥")
        : "未配置密钥";
    }
    if ($("aiApiKeyInput")) $("aiApiKeyInput").value = "";
    if ($("aiOnlineConsentCheck")) $("aiOnlineConsentCheck").checked = Boolean(ai.onlineConsent);
    if ($("aiTranslationEnabledCheck")) $("aiTranslationEnabledCheck").checked = Boolean(ai.translationEnabled);
    if ($("aiAutoIncomingCheck")) $("aiAutoIncomingCheck").checked = ai.autoIncoming !== false;
    if ($("aiAutoOutgoingCheck")) $("aiAutoOutgoingCheck").checked = ai.autoOutgoing !== false;
    if ($("aiNativeLangSelect")) $("aiNativeLangSelect").value = ai.nativeLang || "zh-CN";
    if ($("aiTargetLangSelect")) $("aiTargetLangSelect").value = ai.target || "auto";
    if ($("aiProxyInput")) $("aiProxyInput").value = ai.proxy || "";
    updateResolvedEndpointHint();
  }

  // === Event Binding ===
  function bindEvents() {
    document.querySelectorAll(".nav-item[data-view]").forEach(btn => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });
    document.querySelectorAll("[data-view-jump]").forEach(el => {
      el.addEventListener("click", () => switchView(el.dataset.viewJump));
    });

    document.querySelectorAll("[data-quick-doc]").forEach(btn => {
      btn.addEventListener("click", () => {
        loadDocumentIntoEditor(createDefaultOrderDoc(btn.dataset.quickDoc));
        switchView("order");
      });
    });

    $("dashLoadDemoSuiteBtn")?.addEventListener("click", async () => {
      const res = await window.etrady.run("loadDemoSuite");
      applyStateFromBackend(res);
      if (state.documents[0]) loadDocumentIntoEditor(state.documents[0]);
      if (state.packings[0]) {
        state.currentPacking = JSON.parse(JSON.stringify(state.packings[0]));
        syncPackingFormFromState();
      }
      showToast("已显式载入虚构演示数据集（包含虚构公司抬头、客户、SKU、单据与混装方案）");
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

    // Backup & Restore with Pre-Restore Confirmation & Automatic Safety Backup
    const handleExportBackup = async () => {
      try {
        const res = await window.etrady.run("backup", { includeKb: true });
        if (res?.filePath) {
          const c = res.manifest?.counts || {};
          showToast(
            `已导出脱敏 JSON 备份（含知识库 ${c.kbFiles || 0} 个文件，已自动排除 API 密钥与 WhatsApp 登录态）：\n${res.filePath}`
          );
        }
      } catch (err) {
        showToast(`导出备份失败：${err.message}`, true);
      }
    };

    const handleRestoreBackup = async () => {
      try {
        const prev = await window.etrady.run("previewRestore");
        if (!prev || prev.canceled) return;
        const b = prev.backupCounts;
        const cur = prev.currentCounts;
        const msg = [
          `确认从备份文件恢复吗？`,
          `• 备份内容：抬头 ${b.letterheads} / 客户 ${b.customers} / 产品 ${b.products} / 询盘 ${b.inquiries} / 单据 ${b.documents} / 装箱 ${b.packingLists} / 待办 ${b.todos} / 知识库文件 ${b.kbFiles}`,
          `• 当前数据：抬头 ${cur.letterheads} / 客户 ${cur.customers} / 产品 ${cur.products} / 询盘 ${cur.inquiries} / 单据 ${cur.documents} / 装箱 ${cur.packingLists} / 待办 ${cur.todos} / 知识库文件 ${cur.kbFiles}`,
          `• 恢复前系统将自动把当前数据另存一份安全备份到本机 backups/ 目录，且不会覆盖您的 AI API 密钥或 WhatsApp 登录会话。`,
        ].join("\n");
        if (!window.confirm(msg)) return;
        const res = await window.etrady.run("restore", { snapshot: prev.snapshot });
        applyStateFromBackend(res);
        showToast(`数据已完整恢复（含知识库）。原数据安全备份已保留于：\n${res.preRestoreBackupPath || "backups/"}`);
      } catch (err) {
        showToast(`恢复备份失败：${err.message}`, true);
      }
    };
    $("topBackupBtn")?.addEventListener("click", handleExportBackup);
    $("topRestoreBtn")?.addEventListener("click", handleRestoreBackup);
    $("settingsExportBackupBtn")?.addEventListener("click", handleExportBackup);
    $("settingsRestoreBackupBtn")?.addEventListener("click", handleRestoreBackup);

    $("todoAddForm")?.addEventListener("submit", async e => {
      e.preventDefault();
      const title = $("todoInput")?.value.trim() || "";
      const dueDate = $("todoDueDate")?.value || "";
      if (!title) return;
      const next = [{ id: `todo-${Date.now()}`, title, dueDate, done: false }, ...state.todos];
      applyStateFromBackend(await window.etrady.run("todos", next));
      $("todoInput").value = "";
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

    [
      "orderLetterheadSelect", "orderLanguageSelect", "orderThemeSelect", "orderDocNo", "orderDate",
      "orderValidUntil", "orderStageSelect", "toggleShowImages", "toggleShowHsCode", "toggleShowMoq",
      "toggleShowStamp", "toggleShowBank", "buyerCompany", "buyerContact", "buyerCountry", "buyerEmail",
      "buyerPhone", "buyerWebsite", "buyerAddress", "orderCurrency", "orderPriceTier", "orderRefCurrency",
      "orderExchangeRate", "orderIncoterm", "orderPortOfLoading", "orderPortOfDestination", "orderLeadTime",
      "orderPaymentTerms", "orderWarranty", "orderFreight", "orderInsurance", "orderOtherFee", "orderDiscount",
      "orderNotes",
    ].forEach(id => {
      $(id)?.addEventListener("input", () => {
        if (id === "orderCurrency" || id === "orderPriceTier") {
          readOrderHeaderFromInputs();
          (state.currentDoc?.items || []).forEach(it => {
            const ranged = computeItemUnitPrice(it, state.currentDoc.currency, state.currentDoc.priceTier);
            if (ranged != null) {
              it.unitPrice = ranged;
              it.price = ranged;
            }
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
      if (!b.company) return showToast("请先填写买方客户公司名称", true);
      applyStateFromBackend(await window.etrady.run("customer", { ...b, stage: "quoted", source: "业务单据建档" }));
      showToast(`已将「${b.company}」保存到客户库`);
    });

    $("orderProductPicker")?.addEventListener("change", e => {
      const found = state.products.find(p => p.id === e.target.value);
      if (found && state.currentDoc) {
        state.currentDoc.items.push(
          productToOrderItem(found, optNum(found.moq), state.currentDoc.currency, state.currentDoc.priceTier)
        );
        e.target.value = "";
        renderOrderItemsList();
        refreshOrderPreview();
      }
    });

    $("orderAddCustomItemBtn")?.addEventListener("click", () => {
      if (!state.currentDoc) return;
      state.currentDoc.items.push({
        sku: "",
        name: "",
        specification: "",
        hsCode: "",
        origin: "",
        unit: "pcs",
        moq: null,
        quantity: null,
        unitPrice: null,
        unitsPerCarton: null,
        grossWeightKg: null,
        netWeightKg: null,
        lengthCm: null,
        widthCm: null,
        heightCm: null,
        image: "",
        priceRanges: [],
      });
      renderOrderItemsList();
      refreshOrderPreview();
    });

    $("orderResetBtn")?.addEventListener("click", () => {
      loadDocumentIntoEditor(createDefaultOrderDoc(state.currentDoc?.type || "quotation"));
      showToast("已重置为空白单据草稿");
    });

    $("orderLoadDemoBtn")?.addEventListener("click", async () => {
      if (!state.products.length || !state.customers.length) {
        applyStateFromBackend(await window.etrady.run("loadDemoSuite"));
      }
      if (state.documents[0]) {
        loadDocumentIntoEditor(state.documents[0]);
        showToast("已载入虚构示例单据");
      }
    });

    $("orderLoadLongTableBtn")?.addEventListener("click", async () => {
      if (!state.products.length) applyStateFromBackend(await window.etrady.run("loadDemoSuite"));
      const longDoc = state.documents[0] ? JSON.parse(JSON.stringify(state.documents[0])) : createDefaultOrderDoc("quotation");
      longDoc.id = "";
      longDoc.type = "quotation";
      longDoc.docNo = `QT-LONG-${todayIso().replace(/-/g, "")}`;
      const baseProducts = state.products;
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
      showToast("已将当前单据商品带入装箱数据录入");
    });

    $("orderSaveBtn")?.addEventListener("click", async () => {
      readOrderHeaderFromInputs();
      try {
        const res = await window.etrady.run("document", state.currentDoc);
        applyStateFromBackend(res);
        if (res.documents?.[0]) state.currentDoc.id = res.documents[0].id;
        showToast(`已保存单据：${state.currentDoc.docNo || "草稿"}`);
      } catch (err) {
        showToast(`保存单据失败：${err.message}`, true);
      }
    });

    const handleExportOrderPdf = async () => {
      readOrderHeaderFromInputs();
      try {
        const res = await window.etrady.run("pdf", state.currentDoc);
        if (res?.filePath) showToast(`已生成并导出 PDF (${res.bytes} bytes)：\n${res.filePath}`);
      } catch (err) {
        showToast(err.message, true);
      }
    };
    $("orderExportPdfBtn")?.addEventListener("click", handleExportOrderPdf);
    $("previewExportPdfBtn")?.addEventListener("click", handleExportOrderPdf);

    const applyZoom = () => {
      const paper = $("documentPaper");
      if (paper) paper.style.zoom = `${state.previewZoom / 100}`;
      if ($("previewZoomValue")) $("previewZoomValue").textContent = `${state.previewZoom}%`;
    };
    $("previewZoomOutBtn")?.addEventListener("click", () => {
      state.previewZoom = Math.max(55, state.previewZoom - 10);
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
      if (!url) return showToast("请先输入客户官网或公开企业页面 URL", true);
      try {
        const res = await window.etrady.run("enrichWebsite", { url });
        if (res) {
          state.currentInquiry.sources.push({
            id: `web-${Date.now()}`,
            type: "website",
            title: res.title || `公开网页 (${url})`,
            origin: "public_web",
            content: res.text || "",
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
        if (!state.currentInquiry.analysis?.fields?.[key]?.unresolvedConflict) {
          state.currentInquiry.confirmedFields[key] = true;
        }
      });
      renderInquiryAnalysisResult();
    });

    $("inquiryAddItemBtn")?.addEventListener("click", () => {
      if (!state.currentInquiry.analysis) state.currentInquiry.analysis = { draft: {}, items: [] };
      state.currentInquiry.analysis.items.push({
        sku: "",
        model: "",
        name: "",
        specification: "",
        quantity: null,
        unit: "PCS",
        unitPrice: null,
        sourceType: "raw",
        conflict: false,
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
      showToast("已从当前业务单据带入商品");
    });

    $("packingAddRegularGroupBtn")?.addEventListener("click", () => {
      if (!state.currentPacking) state.currentPacking = createDefaultPacking();
      const idx = state.currentPacking.groups.length + 1;
      state.currentPacking.groups.push({
        id: `grp-${Date.now()}`,
        name: `标准同规格箱组 #${idx}`,
        sameCarton: false,
        cartons: null,
        lengthCm: null,
        widthCm: null,
        heightCm: null,
        grossPerCartonKg: null,
        netPerCartonKg: null,
        items: [{ sku: "", name: "", specification: "", unitsPerCarton: null, totalQty: 0, unitNetWeightKg: null }],
      });
      renderPackingGroupsList();
      refreshPackingPreview();
    });

    $("packingAddMixedGroupBtn")?.addEventListener("click", () => {
      if (!state.currentPacking) state.currentPacking = createDefaultPacking();
      const idx = state.currentPacking.groups.length + 1;
      state.currentPacking.groups.push({
        id: `grp-mix-${Date.now()}`,
        name: `混装/拼箱组 #${idx}`,
        sameCarton: true,
        cartons: 1,
        lengthCm: null,
        widthCm: null,
        heightCm: null,
        grossPerCartonKg: null,
        netPerCartonKg: null,
        items: [
          { sku: "", name: "", specification: "", unitsPerCarton: null, totalQty: 0, unitNetWeightKg: null },
          { sku: "", name: "", specification: "", unitsPerCarton: null, totalQty: 0, unitNetWeightKg: null },
        ],
      });
      renderPackingGroupsList();
      refreshPackingPreview();
    });

    ["packingDocNo", "packingInvoiceNo", "packingDate", "packingBuyerCompany", "packingFromPort", "packingToPort", "packingVessel"].forEach(id => {
      $(id)?.addEventListener("input", () => refreshPackingPreview());
    });

    $("packingSaveBtn")?.addEventListener("click", async () => {
      readPackingHeaderFromInputs();
      try {
        applyStateFromBackend(await window.etrady.run("packing", state.currentPacking));
        showToast(`已保存装箱方案：${state.currentPacking.docNo || "装箱单"}`);
      } catch (err) {
        showToast(`保存装箱方案失败：${err.message}`, true);
      }
    });

    const handleExportPackingPdf = async () => {
      readPackingHeaderFromInputs();
      try {
        const res = await window.etrady.run("packingPdf", {
          packing: state.currentPacking,
          order: state.currentDoc?.items?.length ? state.currentDoc : null,
        });
        if (res?.filePath) showToast(`已导出横向 A4 装箱单 PDF：\n${res.filePath}`);
      } catch (err) {
        showToast(err.message, true);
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
      if (!company) return showToast("请先选择或填写客户信息", true);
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
      if (newLog) logs.unshift({ date: todayIso(), note: newLog });
      const payload = {
        id: $("custId")?.value || "",
        company: $("custCompany")?.value.trim() || "",
        contact: $("custContact")?.value.trim() || "",
        country: $("custCountry")?.value.trim() || "",
        source: $("custSource")?.value.trim() || "",
        email: $("custEmail")?.value.trim() || "",
        phone: $("custPhone")?.value.trim() || "",
        website: $("custWebsite")?.value.trim() || "",
        incoterm: $("custIncoterm")?.value.trim() || "",
        stage: $("custStage")?.value || "new",
        nextFollowUp: $("custNextFollowUp")?.value || "",
        address: $("custAddress")?.value.trim() || "",
        notes: $("custNotes")?.value || "",
        logs,
      };
      try {
        applyStateFromBackend(await window.etrady.run("customer", payload));
        populateCustomerForm(state.customers.find(c => c.company === payload.company) || payload);
        showToast(`已保存客户档案：${payload.company}`);
      } catch (err) {
        showToast(`保存客户失败：${err.message}`, true);
      }
    });

    $("custDeleteBtn")?.addEventListener("click", async () => {
      const id = $("custId")?.value;
      if (!id) return;
      applyStateFromBackend(await window.etrady.run("deleteEntity", { table: "customers", id }));
      populateCustomerForm({});
      showToast("已删除该客户档案");
    });

    // Products Events & CSV Preview/Confirm Flow
    $("productSearchInput")?.addEventListener("input", () => renderProductsView());
    $("productNewBtn")?.addEventListener("click", () => populateProductForm({}));
    $("productToggleBatchBindBtn")?.addEventListener("click", () => $("imageBindPanel")?.classList.toggle("hidden"));

    $("batchPickImageBtn")?.addEventListener("click", async () => {
      const dataUrl = await pickLocalImageDataUrl();
      if (dataUrl) {
        state.batchBindDataUrl = dataUrl;
        if ($("batchImagePreview")) $("batchImagePreview").src = dataUrl;
      }
    });

    $("batchApplyImageBtn")?.addEventListener("click", async () => {
      const ids = Array.from(document.querySelectorAll("[data-batch-sku-id]:checked")).map(el => el.dataset.batchSkuId);
      if (!ids.length) return showToast("请先勾选需要绑定图片的产品 SKU", true);
      if (!state.batchBindDataUrl) return showToast("请先选择本地图片", true);
      applyStateFromBackend(await window.etrady.run("batchBindImage", { productIds: ids, imageDataUrl: state.batchBindDataUrl }));
      showToast(`已将图片批量绑定到 ${ids.length} 个产品 SKU`);
    });

    $("productImportCsvBtn")?.addEventListener("click", async () => {
      try {
        const res = await window.etrady.run("previewCsvProducts");
        if (!res || res.canceled) return;
        state.pendingCsvImport = res;
        renderCsvImportPreviewPanel();
      } catch (err) {
        showToast(`解析 CSV 失败：${err.message}`, true);
      }
    });

    $("csvConfirmImportBtn")?.addEventListener("click", async () => {
      if (!state.pendingCsvImport?.csvText) return;
      const strategy = $("csvConflictStrategySelect")?.value || "update";
      try {
        const res = await window.etrady.run("importCsvProducts", {
          csv: state.pendingCsvImport.csvText,
          conflictStrategy: strategy,
        });
        state.pendingCsvImport = null;
        renderCsvImportPreviewPanel();
        applyStateFromBackend(res);
        const r = res.importResult || {};
        showToast(`CSV 导入完成：新增 ${r.imported || 0} 款，更新 ${r.updated || 0} 款，跳过 ${r.skipped || 0} 款`);
      } catch (err) {
        showToast(err.message, true);
      }
    });

    $("csvCancelImportBtn")?.addEventListener("click", () => {
      state.pendingCsvImport = null;
      renderCsvImportPreviewPanel();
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
      state.editingProductRanges.push({ minQty: null, maxQty: null, usdPrice: null, rmbPrice: null });
      renderProductPriceRangesEditor();
    });

    $("productForm")?.addEventListener("submit", async e => {
      e.preventDefault();
      const payload = {
        id: $("prodId")?.value || "",
        sku: $("prodSku")?.value.trim() || "",
        category: $("prodCategory")?.value.trim() || "",
        hsCode: $("prodHsCode")?.value.trim() || "",
        name: $("prodName")?.value.trim() || "",
        nameZh: $("prodNameZh")?.value.trim() || "",
        specification: $("prodSpec")?.value || "",
        unit: $("prodUnit")?.value.trim() || "",
        moq: optNum($("prodMoq")?.value),
        unitsPerCarton: optNum($("prodUnitsPerCarton")?.value),
        lengthCm: optNum($("prodLengthCm")?.value),
        widthCm: optNum($("prodWidthCm")?.value),
        heightCm: optNum($("prodHeightCm")?.value),
        grossWeightKg: optNum($("prodGrossWeightKg")?.value),
        netWeightKg: optNum($("prodNetWeightKg")?.value),
        unitNetWeightKg: optNum($("prodUnitNetWeightKg")?.value),
        usdBig: optNum($("prodUsdBig")?.value),
        usdReg: optNum($("prodUsdReg")?.value),
        usdSample: optNum($("prodUsdSample")?.value),
        unitPrice: optNum($("prodUsdReg")?.value),
        rmbBig: optNum($("prodRmbBig")?.value),
        rmbReg: optNum($("prodRmbReg")?.value),
        rmbSample: optNum($("prodRmbSample")?.value),
        image: state.editingProductImage || "",
        priceRanges: state.editingProductRanges,
      };
      try {
        applyStateFromBackend(await window.etrady.run("product", payload));
        showToast(`已保存产品 SKU：${payload.sku}`);
      } catch (err) {
        showToast(`保存产品失败：${err.message}`, true);
      }
    });

    $("prodDeleteBtn")?.addEventListener("click", async () => {
      const id = $("prodId")?.value;
      if (!id) return;
      applyStateFromBackend(await window.etrady.run("deleteEntity", { table: "products", id }));
      populateProductForm({});
      showToast("已删除该产品 SKU");
    });

    $("historySearchInput")?.addEventListener("input", () => renderHistoryView());
    $("historyTypeFilter")?.addEventListener("change", () => renderHistoryView());

    $("profileForm")?.addEventListener("submit", async e => {
      e.preventDefault();
      applyStateFromBackend(
        await window.etrady.run("profile", {
          name: $("profName")?.value.trim() || "",
          role: $("profRole")?.value.trim() || "",
          email: $("profEmail")?.value.trim() || "",
          phone: $("profPhone")?.value.trim() || "",
          signature: $("profSignature")?.value.trim() || "",
        })
      );
      showToast("个人资料与签名设置已保存");
    });

    $("settingsLetterheadSelect")?.addEventListener("change", async e => {
      if (!e.target.value) return;
      applyStateFromBackend(await window.etrady.run("selectLetterhead", e.target.value));
    });

    $("settingsNewLetterheadBtn")?.addEventListener("click", () => {
      if ($("compLetterheadId")) $("compLetterheadId").value = `lh-${Date.now()}`;
      if ($("compSellerName")) $("compSellerName").value = "";
      if ($("compSellerNameZh")) $("compSellerNameZh").value = "";
      showToast("已新建空白抬头草稿，请填写公司信息后保存");
    });

    $("settingsDeleteLetterheadBtn")?.addEventListener("click", async () => {
      const id = $("compLetterheadId")?.value;
      if (!id || state.letterheads.length <= 1) return showToast("至少需要保留一个企业抬头主体", true);
      applyStateFromBackend(await window.etrady.run("deleteLetterhead", id));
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
      try {
        applyStateFromBackend(
          await window.etrady.run("company", {
            id: $("compLetterheadId")?.value || state.company?.id || `lh-${Date.now()}`,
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
            defaultIncoterm: $("compDefaultIncoterm")?.value.trim() || "",
            defaultPort: $("compDefaultPort")?.value.trim() || "",
            defaultPaymentTerms: $("compDefaultPaymentTerms")?.value.trim() || "",
          })
        );
        refreshOrderPreview();
        showToast("企业抬头主体、Logo 与银行信息已保存");
      } catch (err) {
        showToast(`保存企业设置失败：${err.message}`, true);
      }
    });

    $("kbPickFolderBtn")?.addEventListener("click", async () => {
      const res = await window.etrady.run("pickKbFolder");
      if (res) applyStateFromBackend(res);
    });

    $("aiProviderSelect")?.addEventListener("change", e => {
      const presets = {
        deepseek: ["https://api.deepseek.com/chat/completions", "deepseek-flash", "online"],
        kimi: ["https://api.moonshot.cn/v1/chat/completions", "moonshot-v1-8k", "online"],
        glm: ["https://open.bigmodel.cn/api/paas/v4/chat/completions", "glm-4-flash", "online"],
        openai: ["https://api.openai.com/v1/chat/completions", "gpt-4o-mini", "online"],
        ollama: ["http://127.0.0.1:11434/api/chat", "qwen2.5:7b", "local"],
      };
      const p = presets[e.target.value];
      if (p) {
        if ($("aiEndpointInput")) $("aiEndpointInput").value = p[0];
        if ($("aiModelInput")) $("aiModelInput").value = p[1];
        if ($("aiModeSelect") && p[2]) $("aiModeSelect").value = p[2];
      }
      updateResolvedEndpointHint();
    });
    $("aiEndpointInput")?.addEventListener("input", updateResolvedEndpointHint);
    $("aiModeSelect")?.addEventListener("change", updateResolvedEndpointHint);

    $("aiClearKeyBtn")?.addEventListener("click", async () => {
      if (!state.ai?.hasKey) {
        showToast("当前尚未保存 API Key");
        return;
      }
      if (!window.confirm("确认清空本机钥匙串中已保存的在线模型 API Key 吗？")) return;
      try {
        applyStateFromBackend(await window.etrady.run("ai", { removeKey: true }));
        showToast("已清空本机保存的 API Key");
      } catch (err) {
        showToast(`清空密钥失败：${err.message}`, true);
      }
    });

    $("aiSettingsForm")?.addEventListener("submit", async e => {
      e.preventDefault();
      try {
        applyStateFromBackend(
          await window.etrady.run("ai", {
            mode: $("aiModeSelect")?.value || "rules",
            provider: $("aiProviderSelect")?.value || "deepseek",
            model: $("aiModelInput")?.value.trim() || "",
            endpoint: $("aiEndpointInput")?.value.trim() || "",
            apiKey: $("aiApiKeyInput")?.value.trim() || "",
            onlineConsent: Boolean($("aiOnlineConsentCheck")?.checked),
            translationEnabled: Boolean($("aiTranslationEnabledCheck")?.checked),
            autoIncoming: Boolean($("aiAutoIncomingCheck")?.checked),
            autoOutgoing: Boolean($("aiAutoOutgoingCheck")?.checked),
            nativeLang: $("aiNativeLangSelect")?.value || "zh-CN",
            target: $("aiTargetLangSelect")?.value || "auto",
            proxy: $("aiProxyInput")?.value.trim() || "",
          })
        );
        showToast("AI 模型与 WTransor 0.1.9 自动翻译配置已保存");
      } catch (err) {
        showToast(`保存 AI 设置失败：${err.message}`, true);
      }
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
          )}<br/>识别语种：<b>${escapeHtml(detected?.lang || detected || "ES")}</b> · 译文结果：<b>${escapeHtml(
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

    window.etrady?.onSource?.(payload => {
      if (!payload) return;
      const text = payload.text || (payload.messages || []).map(m => `${m.sender || "Customer"}: ${m.text}`).join("\n");
      if (payload.mode === "customer") {
        switchView("customers");
        populateCustomerForm({
          company: "",
          contact: payload.contact || "",
          phone: payload.phone || "",
          source: "WTransor WhatsApp 聊天提取",
          notes: text,
        });
        showToast("已从 WTransor 带入选中消息至客户档案草稿，请核对补充公司名后保存");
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
      else populateCustomerForm({});

      if (state.products[0]) populateProductForm(state.products[0]);
      else populateProductForm({});

      renderInquirySourcesList();
      await refreshOrderPreview();
      await refreshPackingPreview();
    } catch (err) {
      showToast(`初始化失败：${err.message}`, true);
    }
  }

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
    renderCsvImportPreviewPanel,
    applyStateFromBackend,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
