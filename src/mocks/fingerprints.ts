// The five fingerprints used by the mock: three registered (the "database") and two strangers.
// Pure data, so both the mock API (handlers.ts) and the dev picker in the fingerprint dialog can import it.

export type SampleRole = "admin" | "member";

export type FingerprintSample = {
  id: string;
  label: string;
  enrolled: boolean;
  ownerName?: string;
  role?: SampleRole;
};

export const SAMPLES: FingerprintSample[] = [
  { id: "fp-alex", label: "Alex (quản trị viên)", enrolled: true, ownerName: "Alex", role: "admin" },
  { id: "fp-mai", label: "Mai (thành viên)", enrolled: true, ownerName: "Mai Nguyen", role: "member" },
  { id: "fp-minh", label: "Minh (thành viên)", enrolled: true, ownerName: "Minh Tran", role: "member" },
  { id: "fp-stranger-1", label: "Người lạ 1", enrolled: false },
  { id: "fp-stranger-2", label: "Người lạ 2", enrolled: false },
];

export const ENROLLED = SAMPLES.filter((s) => s.enrolled);
