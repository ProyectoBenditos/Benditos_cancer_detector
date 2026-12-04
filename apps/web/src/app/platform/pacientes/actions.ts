"use server";

import { createClient } from "@/utils/supabase/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  encodePatientNotes,
  parsePatientNotes,
  type FollowupIntervalMonths,
} from "@/lib/patientLongitudinal";

export type PatientState = {
  error?: string;
};

export async function createPatientAction(
  _prev: PatientState,
  formData: FormData
): Promise<PatientState> {
  const externalId = (formData.get("external_id") as string | null)?.trim() ?? "";
  const displayAlias = (formData.get("display_alias") as string | null)?.trim() ?? "";
  const notes = (formData.get("notes") as string | null)?.trim() ?? "";

  if (!externalId) {
    return { error: "El código de paciente es obligatorio." };
  }
  if (externalId.length > 100) {
    return { error: "El código de paciente no puede superar 100 caracteres." };
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "No autenticado." };

  const { error } = await supabase.from("patients").insert({
    user_id: user.id,
    external_id: externalId,
    display_alias: displayAlias || null,
    notes: notes || null,
  });

  if (error) {
    if (error.code === "23505") {
      return { error: `Ya tienes un paciente con el código "${externalId}".` };
    }
    return { error: "No se pudo registrar el paciente. Intenta de nuevo." };
  }

  redirect("/platform/pacientes");
}

export async function deletePatientAction(patientId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("No autenticado");

  await supabase
    .from("patients")
    .delete()
    .eq("id", patientId)
    .eq("user_id", user.id);

  revalidatePath("/platform/pacientes");
  redirect("/platform/pacientes");
}

export type PatientInlineState = {
  error?: string;
  patient?: { id: string; external_id: string; display_alias: string | null };
};

export async function createPatientInline(
  _prev: PatientInlineState,
  formData: FormData,
): Promise<PatientInlineState> {
  const externalId = (formData.get("external_id") as string | null)?.trim() ?? "";
  const displayAlias = (formData.get("display_alias") as string | null)?.trim() ?? "";
  const notes = (formData.get("notes") as string | null)?.trim() ?? "";

  if (!externalId) {
    return { error: "El código de paciente es obligatorio." };
  }
  if (externalId.length > 100) {
    return { error: "El código de paciente no puede superar 100 caracteres." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "No autenticado." };

  const { data, error } = await supabase
    .from("patients")
    .insert({
      user_id: user.id,
      external_id: externalId,
      display_alias: displayAlias || null,
      notes: notes || null,
    })
    .select("id, external_id, display_alias")
    .single();

  if (error) {
    if (error.code === "23505") {
      return { error: `Ya tienes un paciente con el código "${externalId}".` };
    }
    return { error: "No se pudo registrar el paciente. Intenta de nuevo." };
  }

  return { patient: data };
}

export type UpdateFollowupResult =
  | { ok: true }
  | { ok: false; error: string };

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function updatePatientFollowupAction(
  patientId: string,
  intervalMonths: FollowupIntervalMonths | null,
  nextFollowupAt: string | null,
): Promise<UpdateFollowupResult> {
  if (!UUID_RE.test(patientId)) {
    return { ok: false, error: "Paciente no válido." };
  }
  if (intervalMonths !== null && intervalMonths !== 3 && intervalMonths !== 6 && intervalMonths !== 12) {
    return { ok: false, error: "Intervalo de seguimiento no válido." };
  }
  const cleanDate = nextFollowupAt?.trim() || null;
  if (cleanDate !== null && !ISO_DATE_RE.test(cleanDate)) {
    return { ok: false, error: "Formato de fecha no válido (YYYY-MM-DD)." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "No autenticado." };

  const { data: row, error: fetchError } = await supabase
    .from("patients")
    .select("notes")
    .eq("id", patientId)
    .eq("user_id", user.id)
    .single();

  if (fetchError || !row) {
    return { ok: false, error: "No se encontró el paciente." };
  }

  const { cleanNotes } = parsePatientNotes(row.notes);
  const encodedNotes = encodePatientNotes(cleanNotes, {
    intervalMonths,
    nextFollowupAt: cleanDate,
  });

  const { error: updateError } = await supabase
    .from("patients")
    .update({ notes: encodedNotes })
    .eq("id", patientId)
    .eq("user_id", user.id);

  if (updateError) {
    return { ok: false, error: "No se pudo guardar la agenda de control." };
  }

  revalidatePath("/platform/pacientes");
  revalidatePath(`/platform/pacientes/${patientId}`);
  return { ok: true };
}
