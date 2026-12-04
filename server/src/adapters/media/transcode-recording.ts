import { spawn } from "node:child_process";

const webmHeader = Buffer.from("1a45dfa3", "hex");
const maxRecordingBytes = 4_000_000;

export function transcodeRecording(bytes: Buffer): Promise<Buffer | null> {
  if (bytes.length > maxRecordingBytes || !bytes.subarray(0, 4).equals(webmHeader)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const child = spawn("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "pipe",
      "-f", "webm", "-i", "pipe:0", "-map", "0:a:0", "-vn", "-sn", "-dn",
      "-t", "120", "-ac", "1", "-c:a", "libopus", "-b:a", "32k", "-f", "ogg", "pipe:1",
    ], { stdio: ["pipe", "pipe", "ignore"], timeout: 8000, killSignal: "SIGKILL" });
    const chunks: Buffer[] = [];
    let length = 0;
    child.stdout.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length > maxRecordingBytes) child.kill("SIGKILL");
      else chunks.push(chunk);
    });
    child.stdin.on("error", () => {});
    child.on("error", () => resolve(null));
    child.on("close", (code) => resolve(code === 0 && length <= maxRecordingBytes ? Buffer.concat(chunks, length) : null));
    child.stdin.end(bytes);
  });
}
