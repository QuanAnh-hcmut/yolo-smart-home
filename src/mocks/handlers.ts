import { http, HttpResponse, delay } from "msw";
import { ATTEMPTS_ENDPOINT, FINGERPRINTS_ENDPOINT } from "../lib/biometric";
import { ENROLLED } from "./fingerprints";

// The "database" is ENROLLED (src/mocks/fingerprints.ts): 3 registered fingerprints, the other 2 are strangers.
// Which finger is on the sensor is chosen in the dialog's dev picker (localStorage.mock_finger);
// a service problem can be simulated with localStorage.mock_service = normal | slow | offline | error503
const MAX_FAILURES = 3;
const LOCK_SECONDS = 30; // how long the door stays locked after 3 wrong fingers in a row

let failures = 0;
let lockedUntil = 0;

const read = (key: string, fallback: string) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };

// Returns a response when the chosen service problem applies, otherwise null.
async function serviceFault() {
  switch (read("mock_service", "normal")) {
    case "slow": await delay(15000); return null; // longer than the app's 8 s limit
    case "offline": return HttpResponse.error();
    case "error503": return new HttpResponse(null, { status: 503 });
    default: return null;
  }
}

export const handlers = [
  // Step 2: the registered fingerprints
  http.get(FINGERPRINTS_ENDPOINT, async () => {
    const fault = await serviceFault();
    if (fault) return fault;
    await delay(400);
    return HttpResponse.json({ templates: ENROLLED.map((s) => ({ id: s.id, ownerName: s.ownerName, role: s.role })) });
  }),

  // Step 4: record the attempt and decide
  http.post(ATTEMPTS_ENDPOINT, async ({ request }) => {
    const fault = await serviceFault();
    if (fault) return fault;

    // Locked: refuse everything, even a registered finger, until the time is up.
    if (Date.now() < lockedUntil) {
      const retryAfter = Math.ceil((lockedUntil - Date.now()) / 1000);
      return HttpResponse.json({ reason: "locked", retryAfter }, { status: 429, headers: { "Retry-After": String(retryAfter) } });
    }

    await delay(800);
    const body = (await request.json().catch(() => ({}))) as { sampleId?: string };
    // The server decides by itself and ignores the app's "matched" flag.
    const owner = ENROLLED.find((s) => s.id === body.sampleId);

    if (owner) {
      failures = 0;
      return HttpResponse.json({ verified: true, owner: { name: owner.ownerName, role: owner.role } });
    }

    failures += 1;
    if (failures >= MAX_FAILURES) {
      failures = 0;
      lockedUntil = Date.now() + LOCK_SECONDS * 1000;
      return HttpResponse.json({ reason: "locked", retryAfter: LOCK_SECONDS }, { status: 429, headers: { "Retry-After": String(LOCK_SECONDS) } });
    }
    return HttpResponse.json({ reason: "no_match", attemptsLeft: MAX_FAILURES - failures }, { status: 401 });
  }),
];