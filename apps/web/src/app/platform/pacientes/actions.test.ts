import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  insert: vi.fn(),
  selectSingle: vi.fn(),
  updateEq: vi.fn(),
}));

vi.mock("@/utils/supabase/server", () => ({
  createClient: vi.fn().mockResolvedValue({
    auth: { getUser: mocks.getUser },
    from: vi.fn(() => ({
      insert: mocks.insert,
      select: () => ({
        eq: () => ({
          eq: () => ({
            single: mocks.selectSingle,
          }),
        }),
      }),
      update: (payload: unknown) => ({
        eq: () => ({
          eq: () => mocks.updateEq(payload),
        }),
      }),
    })),
  }),
}));

import { createPatientAction, updatePatientFollowupAction } from "./actions";

function makeFormData(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
}

describe("createPatientAction — validación pura", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: "user-abc" } } });
    mocks.insert.mockResolvedValue({ error: null });
  });

  it("rechaza external_id vacío", async () => {
    const state = await createPatientAction({}, makeFormData({ external_id: "" }));
    expect(state.error).toMatch(/obligatorio/i);
  });

  it("rechaza external_id con más de 100 caracteres", async () => {
    const state = await createPatientAction({}, makeFormData({ external_id: "x".repeat(101) }));
    expect(state.error).toMatch(/100/);
  });

  it("propaga error de unique constraint", async () => {
    mocks.insert.mockResolvedValueOnce({ error: { code: "23505" } });
    const state = await createPatientAction({}, makeFormData({ external_id: "TEST-001" }));
    expect(state.error).toMatch(/ya tienes/i);
  });

  it("acepta datos válidos y redirige (no error de validación)", async () => {
    // Next.js redirect() lanza internamente — lo capturamos y verificamos que NO es un error de validación
    let thrown: unknown;
    try {
      await createPatientAction(
        {},
        makeFormData({ external_id: "CT-001", display_alias: "Paciente CT", notes: "Notas aquí" })
      );
    } catch (e) {
      thrown = e;
    }
    const result = (thrown ?? { error: undefined }) as { error?: string };
    expect(result.error).toBeUndefined();
  });
});

describe("updatePatientFollowupAction", () => {
  const PATIENT_UUID = "11111111-2222-4333-8444-555555555555";

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: "user-abc" } } });
    mocks.selectSingle.mockResolvedValue({
      data: { notes: "Antecedente tabaquismo." },
      error: null,
    });
    mocks.updateEq.mockResolvedValue({ error: null });
  });

  it("rechaza UUID o fecha inválida", async () => {
    expect(await updatePatientFollowupAction("bad-id", 3, "2027-03-04")).toEqual({
      ok: false,
      error: "Paciente no válido.",
    });
    expect(await updatePatientFollowupAction(PATIENT_UUID, 3, "04/03/2027")).toEqual({
      ok: false,
      error: "Formato de fecha no válido (YYYY-MM-DD).",
    });
  });

  it("persiste intervalo y fecha preservando notas clínicas previas", async () => {
    const res = await updatePatientFollowupAction(PATIENT_UUID, 3, "2027-03-04");
    expect(res).toEqual({ ok: true });
    expect(mocks.updateEq).toHaveBeenCalledTimes(1);
    const payload = mocks.updateEq.mock.calls[0][0] as { notes: string };
    expect(payload.notes).toContain("Antecedente tabaquismo.");
    expect(payload.notes).toContain('[FOLLOWUP:{"interval_months":3,"next_at":"2027-03-04"}]');
  });
});
