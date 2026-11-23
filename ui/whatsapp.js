"use strict";

const $ = (selector, parent = document) => parent.querySelector(selector);
const dialog = $("#wa-dialog");
const statusNode = $("#status");
let state = { phase: "loading", error: "", mode: "rules", proxy: "", target: "en", languages: [["en", "英语"], ["zh", "简体中文"]] };
let toastTimer;

function notify(message, bad = false) {
  clearTimeout(toastTimer);
  statusNode.textContent = message;
  statusNode.classList.toggle("error-status", bad);
  statusNode.hidden = false;
  toastTimer = setTimeout(() => { statusNode.hidden = true; }, bad ? 7500 : 3500);
}

async function run(op, data = {}) {
  const answer = await window.wtx.run(op, data);
  if (!answer?.ok) throw new Error(answer?.error || "操作失败。");
  return answer.value;
}

async function task(button, fn) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    return await fn();
  } catch (error) {
    notify(error.message || "操作失败。", true);
  } finally {
    if (button) button.disabled = false;
    syncButtons();
  }
}

function syncButtons() {
  const ready = state.phase === "ready";
  document.querySelectorAll("#wa-buttons [data-op]").forEach(btn => {
    btn.disabled = !ready;
  });
}

function applyState(next) {
  if (!next || typeof next !== "object") return;
  state = { ...state, ...next };
  const select = $("#wa-target");
  if (Array.isArray(state.languages) && state.languages.length) {
    select.innerHTML = state.languages.map(([code, name]) => `<option value="${code}">${name}</option>`).join("");
  }
  select.value = state.target || "en";
  if (!dialog.open) $("#wa-proxy").value = state.proxy || "";

  const card = $("#wa-status");
  const title = $("#wa-status h1");
  const detail = $("#wa-error");
  if (state.phase === "ready") {
    card.hidden = true;
  } else {
    card.hidden = false;
    if (state.phase === "error") {
      title.textContent = "无法连接 WhatsApp Web";
      detail.textContent = state.error || "连接失败，请检查网络或本机代理后重试。";
    } else {
      title.textContent = "连接 WhatsApp Web";
      detail.textContent = "正在加载 WhatsApp Web（隔离会话，仅在你选择消息并确认后处理）…";
    }
  }
  syncButtons();
}

async function openSettings() {
  await run("dialog", { open: true });
  $("#wa-proxy").value = state.proxy || "";
  $("#wa-target").value = state.target || "en";
  if (!dialog.open) dialog.showModal();
}

$("#wa-buttons").addEventListener("click", event => {
  const btn = event.target.closest("button[data-op]");
  if (!btn) return;
  const op = btn.dataset.op;
  void task(btn, async () => {
    if (op === "inquiry" || op === "customer") {
      const promptText = op === "inquiry"
        ? "确认读取你在 WhatsApp 对话中划选的消息，并送入 Etrady 询盘工作台分析？"
        : "确认读取你在 WhatsApp 对话中划选的消息，并送入 Etrady 客户档案草稿核对？";
      if (!confirm(promptText)) return;
      await run(op, { confirmed: true });
      notify(op === "inquiry" ? "已送入 Etrady 询盘工作台，请在主窗口核对保存。" : "已送入 Etrady 客户档案草稿，请在主窗口确认保存。");
      return;
    }
    if (state.mode === "rules") {
      throw new Error("请先在 Etrady 主窗口「设置」中配置本机或在线 AI 模型。");
    }
    const confirmed = state.mode === "online"
      ? confirm("此次翻译仅将所选消息或输入框草稿发送至你配置的在线模型。确定继续？")
      : true;
    if (!confirmed) return;
    await run(op, { confirmed: true });
    notify(op === "selected" ? "所选消息译文已显示在消息气泡内。" : "草稿译文已生成，请在右下角预览框确认替换或复制。");
  });
});

$("#wa-reload").addEventListener("click", event => void task(event.currentTarget, () => run("reload")));
$("#wa-retry").addEventListener("click", event => void task(event.currentTarget, () => run("reload")));
$("#wa-settings").addEventListener("click", event => void task(event.currentTarget, openSettings));
$("#wa-open-settings").addEventListener("click", event => void task(event.currentTarget, openSettings));

dialog.addEventListener("close", () => {
  void window.wtx.run("dialog", { open: false });
});

$("#wa-save").addEventListener("click", event => {
  void task(event.currentTarget, async () => {
    const next = await run("preferences", {
      proxy: $("#wa-proxy").value.trim(),
      target: $("#wa-target").value,
    });
    applyState(next);
    if (dialog.open) dialog.close();
    notify("WhatsApp 代理与草稿语言已保存。");
  });
});

window.wtx.subscribe(next => applyState(next));
void run("state").then(applyState).catch(error => notify(error.message, true));
