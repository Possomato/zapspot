import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Gitignored — holds ids from a real registration, not secrets, but still local-only.
const STATE_PATH = fileURLToPath(new URL("../.local-state.json", import.meta.url));

export interface LocalSmokeState {
  channelId?: string;
  channelAccountId?: string;
}

export function readLocalState(): LocalSmokeState {
  if (!existsSync(STATE_PATH)) {
    return {};
  }
  return JSON.parse(readFileSync(STATE_PATH, "utf8")) as LocalSmokeState;
}

export function writeLocalState(state: LocalSmokeState): void {
  writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}
