"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("wtx", {
  run: (op, data) => ipcRenderer.invoke("wtx:ui", op, data),
  subscribe: callback => ipcRenderer.on("wtx:state", (_event, value) => callback(value)),
});

