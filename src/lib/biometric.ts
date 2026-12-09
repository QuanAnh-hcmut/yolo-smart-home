// Fingerprint check used before the door opens. Four steps:
//   1. read the finger on the sensor                (simulated in development, see readScanner)
//   2. GET  /api/fingerprints                       -> the registered fingerprints ("database")
//   3. compare the scanned finger with that list
//   4. POST /api/biometric/attempts                 -> the server records the attempt and answers
//        200 { verified: true, owner }              -> open the door
//        401 { reason: "no_match", attemptsLeft }   -> wrong finger, try again
//        429 { reason: "locked", retryAfter }       -> 3 wrong attempts in a row, wait retryAfter seconds
// In development both endpoints are answered by src/mocks/handlers.ts (VITE_MOCK_API=true).
// The server must repeat the comparison itself: it can never trust the "matched" flag sent by the app.

export type BioRole = "admin" | "member";
export type BioOwner = { name: string; role: BioRole };
export type EnrolledFingerprint = { id: string; ownerName: string; role: BioRole };

export type BioFailure = "no_match" | "locked" | "timeout" | "network" | "server" | "no_sensor";

export type BioResult =
  | { ok: true; owner: BioOwner }
  | { ok: false; reason: BioFailure; retryAfter?: number; attemptsLeft?: number };

const API = import.meta.env.VITE_API_BASE ?? "";
export const FINGERPRINTS_ENDPOINT = `${API}/api/fingerprints`;
export const ATTEMPTS_ENDPOINT = `${API}/api/biometric/attempts`;

const TIMEOUT_MS = 8000;
const MOCK_SENSOR = import.meta.env.VITE_MOCK_API === "true";

// Step 1. There is no real sensor yet: in mock mode the "finger" is the one chosen in the dev picker.
function readScanner(): string | null {
  if (!MOCK_SENSOR) return null;
  try { return localStorage.getItem("mock_finger") ?? "fp-alex"; } catch { return "fp-alex"; }
}

type CallResult =
  | { kind: "response"; status: number; body: Record<string, unknown>; headers: Headers }
  | { kind: "timeout" | "network" };

async function call(url: string, init: RequestInit, signal?: AbortSignal): Promise<CallResult> {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, TIMEOUT_MS);
  signal?.addEventListener("abort", () => ctrl.abort());
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const body = await res.json().catch(() => ({} as Record<string, unknown>));
    return { kind: "response", status: res.status, body, headers: res.headers };
  } catch {
    return { kind: timedOut ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyFingerprint(
  purpose: string,
  signal?: AbortSignal,
  onStep?: (text: string) => void,
): Promise<BioResult> {
  const sample = readScanner();
  if (!sample) return { ok: false, reason: "no_sensor" };

  onStep?.("Đang tải danh sách vân tay đã đăng ký…");
  const list = await call(FINGERPRINTS_ENDPOINT, { method: "GET" }, signal);
  if (list.kind !== "response") return { ok: false, reason: list.kind };
  if (list.status !== 200) return { ok: false, reason: "server" };
  const templates = (list.body.templates ?? []) as EnrolledFingerprint[];

  onStep?.("Đang đối chiếu…");
  const match = templates.find((t) => t.id === sample);

  onStep?.("Đang xác nhận với máy chủ…");
  const sent = await call(ATTEMPTS_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ purpose, sampleId: sample, matched: Boolean(match), templateId: match?.id ?? null }),
  }, signal);
  if (sent.kind !== "response") return { ok: false, reason: sent.kind };

  if (sent.status === 200 && sent.body.verified === true) {
    const owner = (sent.body.owner as BioOwner | undefined) ?? (match ? { name: match.ownerName, role: match.role } : undefined);
    return owner ? { ok: true, owner } : { ok: false, reason: "no_match" };
  }
  if (sent.status === 401) return { ok: false, reason: "no_match", attemptsLeft: Number(sent.body.attemptsLeft) || undefined };
  if (sent.status === 429) {
    const header = Number(sent.headers.get("Retry-After"));
    return { ok: false, reason: "locked", retryAfter: Number(sent.body.retryAfter) || header || 30 };
  }
  return { ok: false, reason: "server" };
}