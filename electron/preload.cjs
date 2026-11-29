const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("nullDot", {
  isElectron: true,
  serverPort: 3847,
  openPanel: () => ipcRenderer.send("null-dot:open-panel"),
  hidePanel: () => ipcRenderer.send("null-dot:hide-panel"),
  openPetContextMenu: (currentActivity) => ipcRenderer.send("null-dot:pet-context-menu", currentActivity),
  nudgeMouse: (dx, dy) => ipcRenderer.send("null-dot:nudge-mouse", { dx, dy }),
  mouseCarry: (payload) => ipcRenderer.send("null-dot:mouse-carry", payload),
  movePetWindow: (x, y) => ipcRenderer.send("null-dot:move-pet", { x, y }),
  anchorCursor: (x, y, userMoved = false) => ipcRenderer.send("null-dot:anchor-cursor", { x, y, userMoved }),
  setInputShape: (rects) => ipcRenderer.send("null-dot:set-input-shape", rects),
  getDisplays: () => ipcRenderer.invoke("null-dot:get-displays"),
  onDisplaysChanged: (cb) => {
    const handler = (_evt, payload) => cb(payload);
    ipcRenderer.on("null-dot:displays", handler);
    return () => ipcRenderer.removeListener("null-dot:displays", handler);
  },
  onCursorScreenPoint: (cb) => {
    const handler = (_evt, pt) => cb(pt);
    ipcRenderer.on("null-dot:cursor", handler);
    return () => ipcRenderer.removeListener("null-dot:cursor", handler);
  },
  onUserIdle: (cb) => {
    const handler = (_evt, info) => cb(info);
    ipcRenderer.on("null-dot:user-idle", handler);
    return () => ipcRenderer.removeListener("null-dot:user-idle", handler);
  },
  onMouseEscaped: (cb) => {
    const handler = (_evt, payload) => cb(payload);
    ipcRenderer.on("null-dot:mouse-escaped", handler);
    return () => ipcRenderer.removeListener("null-dot:mouse-escaped", handler);
  },
  onPetCommand: (cb) => {
    const handler = (_evt, cmd) => cb(cmd);
    ipcRenderer.on("null-dot:pet-command", handler);
    return () => ipcRenderer.removeListener("null-dot:pet-command", handler);
  }
});
