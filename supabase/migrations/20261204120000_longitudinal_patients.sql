-- ============================================================
-- Migración: Seguimiento Longitudinal de Pacientes
-- Fecha: 2026-12-04
-- Nota: El runtime de OncoScan funciona sin esta migración usando
-- metadata_json y notes estructuradas; aplicar en Supabase cuando
-- se consolide el esquema relacional en producción.
-- ============================================================

-- 1. Vínculo padre/hijo y cadena evolutiva por nódulo o zona en dicom_uploads
ALTER TABLE public.dicom_uploads
  ADD COLUMN IF NOT EXISTS parent_upload_id uuid REFERENCES public.dicom_uploads(id) ON DELETE SET NULL;

ALTER TABLE public.dicom_uploads
  ADD COLUMN IF NOT EXISTS evolution_group_id uuid;

CREATE INDEX IF NOT EXISTS idx_dicom_uploads_patient_created
  ON public.dicom_uploads (patient_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_dicom_uploads_evolution_group
  ON public.dicom_uploads (evolution_group_id);

-- 2. Agenda de control evolutivo cerrado en patients
ALTER TABLE public.patients
  ADD COLUMN IF NOT EXISTS next_followup_at date;

ALTER TABLE public.patients
  ADD COLUMN IF NOT EXISTS followup_interval_months smallint
  CHECK (followup_interval_months IN (3, 6, 12));
