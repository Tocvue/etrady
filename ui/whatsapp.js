"use strict";

const $ = (selector, parent = document) => parent.querySelector(selector);
const dialog = $("#wa-dialog");
const statusNode = $("#status");
let state = {
  phase: "loading",
  error: "",
  mode: "rules",
  proxy: "",
  target: "auto",
  translationEnabled: false,
  autoIncoming: true,
  autoOutgoing: true,
  canTranslate: false,
  languages: [["en", "英语"], ["zh", "简体中文"]],
};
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

function populateTargetSelect() {
  const select = $("#wa-target");
  const options = [["auto", "跟随客户语言（自动识别）"], ...(Array.isArray(state.languages) ? state.languages : [])];
  select.innerHTML = options.map(([code, name]) => `<option value="${code}">${name}</option>`).join("");
  select.value = state.target || "auto";
}

function applyState(next) {
  if (!next || typeof next !== "object") return;
  state = { ...state, ...next };
  populateTargetSelect();
  if (!dialog.open) {
    $("#wa-proxy").value = state.proxy || "";
    $("#wa-enabled").checked = Boolean(state.translationEnabled);
    $("#wa-auto-incoming").checked = state.autoIncoming !== false;
    $("#wa-auto-outgoing").checked = state.autoOutgoing !== false;
  }

  const autoToggle = $("#wa-auto-toggle");
  if (autoToggle) {
    autoToggle.checked = Boolean(state.translationEnabled && state.autoIncoming);
  }

  const dot = $("#wa-status-dot");
  const label = $("#wa-status-label");
  if (state.translationEnabled) {
    dot.classList.add("on");
    const modeDesc = state.mode === "local" ? "本机模型" : "在线 AI";
    const autoDesc = state.autoIncoming ? "自动收信翻译已开启" : "手动翻译模式";
    label.textContent = `${modeDesc} · ${autoDesc}`;
  } else {
    dot.classList.remove("on");
    label.textContent = state.canTranslate ? "翻译已暂停（可勾选开启）" : "未配置 AI 模型（可在主窗口 AI 设置配置）";
  }

  const card = $("#wa-status");
  const title = $("#wa-title");
  const detail = $("#wa-error");
  if (state.phase === "ready") {
    card.hidden = true;
  } else {
    card.hidden = false;
    if (state.phase === "error") {
      title.textContent = "无法打开 WhatsApp Web";
      detail.textContent = state.error || "连接失败，请检查网络或配置本机代理后重试。";
    } else {
      title.textContent = "连接 WhatsApp Web";
      detail.textContent = "正在加载 WhatsApp Web（隔离会话，绝不自动发送消息或后台上传聊天记录）…";
    }
  }
  syncButtons();
}

async function openSettings() {
  await run("dialog", { open: true });
  populateTargetSelect();
  $("#wa-proxy").value = state.proxy || "";
  $("#wa-enabled").checked = Boolean(state.translationEnabled);
  $("#wa-auto-incoming").checked = state.autoIncoming !== false;
  $("#wa-auto-outgoing").checked = state.autoOutgoing !== false;
  if (!dialog.open) dialog.showModal();
}

$("#wa-auto-toggle").addEventListener("change", event => {
  const checked = event.currentTarget.checked;
  void task(null, async () => {
    if (checked && state.mode === "rules") {
      event.currentTarget.checked = false;
      throw new Error("请先在 Etrady 主窗口左侧「AI 设置」中配置本地或在线模型。");
    }
    if (checked && state.mode === "online" && !state.translationEnabled) {
      const ok = confirm("开启自动收信翻译后，当前打开的 WhatsApp 会话中收到的外语消息及最多 3 条上下文将发送至你配置的在线模型进行翻译。确定开启？");
      if (!ok) {
        event.currentTarget.checked = false;
        return;
      }
    }
    const next = await run("preferences", {
      translationEnabled: checked ? true : state.translationEnabled,
      autoIncoming: checked,
    });
    applyState(next);
    notify(checked ? "已开启自动收信翻译（当前会话历史与新消息将自动译为中文）。" : "已关闭自动收信翻译。");
  });
});

$("#wa-buttons").addEventListener("click", event => {
  const btn = event.target.closest("button[data-op]");
  if (!btn) return;
  const op = btn.dataset.op;
  void task(btn, async () => {
    if (op === "inquiry" || op === "customer") {
      const promptText = op === "inquiry"
        ? "确认将你在 WhatsApp 对话中选中的消息（若未划选则提取当前可见对话）送入 Etrady「AI 询盘工作台」分析？"
        : "确认将你在 WhatsApp 对话中选中的消息送入 Etrady「客户资料库」草稿进行核对保存？";
      if (!confirm(promptText)) return;
      await run(op, { confirmed: true, fallbackToConversation: true });
      notify(op === "inquiry" ? "已送入 Etrady 询盘工作台，请在主窗口核对保存。" : "已送入 Etrady 客户档案草稿，请在主窗口确认保存。");
      return;
    }
    if (state.mode === "rules") {
      throw new Error("请先在 Etrady 主窗口「AI 设置」中配置本地或在线 AI 模型。");
    }
    const confirmed = (state.mode === "online" && !state.translationEnabled)
      ? confirm("此次翻译仅将当前所选消息或输入框草稿发送至你配置的在线模型。确定继续？")
      : true;
    if (!confirmed) return;
    await run(op, { confirmed: true });
    notify(op === "selected" ? "所选消息译文已显示在消息气泡内。" : "正在生成草稿译文预览，请在右下角预览框确认替换或复制。");
  });
});

window.addEventListener("keydown", event => {
  if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "t") {
    event.preventDefault();
    const draftBtn = document.querySelector('button[data-op="draft"]');
    if (draftBtn && !draftBtn.disabled) draftBtn.click();
  }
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
    const wantEnabled = $("#wa-enabled").checked;
    if (wantEnabled && state.mode === "rules") {
      throw new Error("当前未配置 AI 模型。请先在 Etrady 主窗口「AI 设置」中配置本地或在线模型，仍可先保存代理设置。");
    }
    if (wantEnabled && state.mode === "online" && !state.translationEnabled) {
      if (!confirm("开启在线 AI 翻译后，待翻译的消息与草稿会按设置发送至你配置的在线模型接口。确定启用？")) return;
    }
    const next = await run("preferences", {
      proxy: $("#wa-proxy").value.trim(),
      target: $("#wa-target").value,
      translationEnabled: wantEnabled,
      autoIncoming: $("#wa-auto-incoming").checked,
      autoOutgoing: $("#wa-auto-outgoing").checked,
    });
    applyState(next);
    if (dialog.open) dialog.close();
    notify("WTransor 翻译与代理设置已保存。");
  });
});

window.wtx.subscribe(next => applyState(next));
void run("state").then(applyState).catch(error => notify(error.message, true));
