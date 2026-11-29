import path from "node:path";

export function getYdotoolSocketPath(): string {
  const uid = process.getuid?.() ?? 1000;
  return process.env.YDOTOOL_SOCKET || path.join(process.env.XDG_RUNTIME_DIR || `/run/user/${uid}`, ".ydotool_socket");
}
