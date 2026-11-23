"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("etrady", {
  run: async (op, input) => {
    const res = await ipcRenderer.invoke("etrady:action", op, input);
    if (res && typeof res === "object" && "ok" in res) {
      if (!res.ok) throw new Error(res.error || "操作失败");
      return res.value;
    }
    return res;
  },
  onSource: handler => ipcRenderer.on("etrady:source", (_event, value) => handler(value)),
});
