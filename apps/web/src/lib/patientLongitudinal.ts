import {
    extractLobarLocation,
    LOBAR_LOCATIONS,
    type LobarLocation,
} from "@/lib/uploadReview";
import { asRiskLevel, type RiskLevel } from "@/components/ui/RiskBadge";

export type FollowupIntervalMonths = 3 | 6 | 12;

export type PatientFollowupConfig = {
    intervalMonths: FollowupIntervalMonths | null;
    nextFollowupAt: string | null; // YYYY-MM-DD
};

export type TrendStatus = "progression" | "regression" | "stable" | "insufficient";

export type FollowupAlertStatus = "overdue" | "due_soon" | "on_track" | "unscheduled";

export type FollowupEvaluation = {
    status: FollowupAlertStatus;
    deltaDays: number | null;
    label: string;
};

export type ClinicalFeaturesSnapshot = {
    subtlety?: number;
    calcification?: number;
    sphericity?: number;
    margin?: number;
    lobulation?: number;
    spiculation?: number;
    texture?: number;
    malignancy?: number;
    lobar_location?: string | null;
};

export type StudyReviewSnapshot = {
    concordancia?: string | null;
    lung_rads?: string | null;
    nodule_size_mm?: number | null;
    conducta?: string | null;
    notes?: string | null;
};

export type PatientStudyItem = {
    id: string;
    originalName: string;
    modality: string | null;
    studyDate: string | null;
    clinicalStudyDate?: string | null;
    createdAt: string;
    uploadStatus: string;
    blindPending: boolean;
    aiScore: number | null; // 0..1
    aiRiskLevel: RiskLevel | null;
    aiRecommendation: string | null;
    lobarLocation: LobarLocation | null;
    parentUploadId: string | null;
    evolutionGroupId: string | null;
    clinicalFeatures: ClinicalFeaturesSnapshot | null;
    caseRef: string | null;
    previewUrl: string | null;
    heatmapBase64: string | null;
    review: StudyReviewSnapshot | null;
};

export type LobeSummary = {
    count: number;
    latestRisk: RiskLevel | null;
    latestScore: number | null;
    latestStudyId: string | null;
    hasBlindPending: boolean;
};

export type PatientEvolutionSummary = {
    totalStudies: number;
    analyzedVisibleCount: number;
    blindPendingCount: number;
    latestStudy: PatientStudyItem | null;
    baselineStudy: PatientStudyItem | null;
    latestVisibleAnalyzed: PatientStudyItem | null;
    baselineVisibleAnalyzed: PatientStudyItem | null;
    latestScore: number | null;
    baselineScore: number | null;
    deltaScorePctPoints: number | null;
    trend: TrendStatus;
    elapsedDays: number | null;
    activeLobes: Record<LobarLocation, LobeSummary>;
    activeLobeCount: number;
    chainsCount: number;
    followupStatus: FollowupEvaluation;
    defaultComparePair: [PatientStudyItem, PatientStudyItem] | null;
};

const FOLLOWUP_TAG_RE = /\[FOLLOWUP:(\{[^\]]*\})\]/i;
const VALID_INTERVALS = new Set<FollowupIntervalMonths>([3, 6, 12]);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Extrae el bloque estructurado `[FOLLOWUP:{...}]` de `patients.notes`
 * sin alterar las notas clínicas libres escritas por el médico.
 */
export function parsePatientNotes(rawNotes: string | null | undefined): {
    cleanNotes: string;
    followup: PatientFollowupConfig;
} {
    if (!rawNotes) {
        return {
            cleanNotes: "",
            followup: { intervalMonths: null, nextFollowupAt: null },
        };
    }

    const match = rawNotes.match(FOLLOWUP_TAG_RE);
    if (!match) {
        return {
            cleanNotes: rawNotes.trim(),
            followup: { intervalMonths: null, nextFollowupAt: null },
        };
    }

    let intervalMonths: FollowupIntervalMonths | null = null;
    let nextFollowupAt: string | null = null;

    try {
        const parsed = JSON.parse(match[1]) as {
            interval_months?: unknown;
            next_at?: unknown;
        };
        if (
            typeof parsed.interval_months === "number" &&
            VALID_INTERVALS.has(parsed.interval_months as FollowupIntervalMonths)
        ) {
            intervalMonths = parsed.interval_months as FollowupIntervalMonths;
        }
        if (typeof parsed.next_at === "string" && ISO_DATE_RE.test(parsed.next_at)) {
            nextFollowupAt = parsed.next_at;
        }
    } catch {
        // Notas heredadas malformadas: conservar texto limpio y no romper render.
    }

    const cleanNotes = rawNotes.replace(FOLLOWUP_TAG_RE, "").trim();
    return {
        cleanNotes,
        followup: { intervalMonths, nextFollowupAt },
    };
}

/**
 * Serializa notas libres del médico junto con la programación de control
 * en `patients.notes` para compatibilidad inmediata sin alterar columnas en BD.
 */
export function encodePatientNotes(
    cleanNotes: string,
    followup: PatientFollowupConfig,
): string | null {
    const trimmed = cleanNotes.trim();
    const hasFollowup = followup.intervalMonths !== null || followup.nextFollowupAt !== null;
    if (!hasFollowup) {
        return trimmed || null;
    }

    const payload = JSON.stringify({
        interval_months: followup.intervalMonths,
        next_at: followup.nextFollowupAt,
    });
    const tag = `[FOLLOWUP:${payload}]`;
    return trimmed ? `${trimmed}\n\n${tag}` : tag;
}

/**
 * Calcula una fecha YYYY-MM-DD sumando `months` meses calendario a una fecha base ISO.
 */
export function computeNextFollowupDate(
    baseIsoDate: string,
    months: FollowupIntervalMonths,
): string {
    const [yStr, mStr, dStr] = baseIsoDate.slice(0, 10).split("-");
    const year = Number(yStr);
    const monthIndex = Number(mStr) - 1;
    const day = Number(dStr);
    if (!Number.isFinite(year) || !Number.isFinite(monthIndex) || !Number.isFinite(day)) {
        const fallback = new Date();
        fallback.setUTCMonth(fallback.getUTCMonth() + months);
        return fallback.toISOString().slice(0, 10);
    }

    const targetMonth = monthIndex + months;
    const targetYear = year + Math.floor(targetMonth / 12);
    const normalizedMonth = ((targetMonth % 12) + 12) % 12;
    const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
    const clampedDay = Math.min(day, lastDayOfTargetMonth);

    return `${String(targetYear).padStart(4, "0")}-${String(normalizedMonth + 1).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

/**
 * Evalúa si el próximo control por TAC está al día, próximo (≤ 14 días) o vencido.
 */
export function evaluateFollowupStatus(
    nextFollowupAt: string | null,
    now: Date = new Date(),
): FollowupEvaluation {
    if (!nextFollowupAt || !ISO_DATE_RE.test(nextFollowupAt)) {
        return { status: "unscheduled", deltaDays: null, label: "Sin programar" };
    }

    const [y, m, d] = nextFollowupAt.split("-").map(Number);
    const targetUtc = Date.UTC(y, m - 1, d);
    const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const deltaDays = Math.round((targetUtc - todayUtc) / 86_400_000);

    if (deltaDays < 0) {
        const overdueDays = Math.abs(deltaDays);
        return {
            status: "overdue",
            deltaDays,
            label: `Control vencido (+${overdueDays} ${overdueDays === 1 ? "día" : "días"})`,
        };
    }

    if (deltaDays <= 14) {
        return {
            status: "due_soon",
            deltaDays,
            label: deltaDays === 0 ? "Control hoy" : `Control en ${deltaDays} ${deltaDays === 1 ? "día" : "días"}`,
        };
    }

    return {
        status: "on_track",
        deltaDays,
        label: "Control al día",
    };
}

function normalizeLobe(value: unknown): LobarLocation | null {
    if (typeof value !== "string") return null;
    const cleaned = value.trim().toLowerCase();
    const found = LOBAR_LOCATIONS.find((l) => l.value === cleaned);
    return found ? found.value : null;
}

/**
 * Resuelve el lóbulo anatómico de un estudio revisando:
 * 1) `metadata_json.lobar_location`
 * 2) `clinical_features.lobar_location`
 * 3) etiqueta `[LOBAR:xxx]` en notas de `upload_reviews`
 */
export function resolveStudyLobarLocation(row: {
    metadata_json?: Record<string, unknown> | null;
    clinical_features?: Record<string, unknown> | null;
    review_notes?: string | null;
}): LobarLocation | null {
    const fromMeta = normalizeLobe(row.metadata_json?.lobar_location);
    if (fromMeta) return fromMeta;

    const fromFeatures = normalizeLobe(row.clinical_features?.lobar_location);
    if (fromFeatures) return fromFeatures;

    if (row.review_notes) {
        return extractLobarLocation(row.review_notes).lobarLocation;
    }

    return null;
}

/**
 * Convierte `clinicalStudyDate` (YYYY-MM-DD elegida por el médico) o `createdAt`
 * en timestamp ordenable. Ignora cabeceras DICOM antiguas (`studyDate`) salvo
 * para metadatos informativos, evitando saltos de 20+ años en datasets como LIDC-IDRI.
 */
export function getStudyTimestamp(study: {
    clinicalStudyDate?: string | null;
    studyDate?: string | null;
    createdAt: string;
}): number {
    if (study.clinicalStudyDate && ISO_DATE_RE.test(study.clinicalStudyDate.trim())) {
        const [y, m, d] = study.clinicalStudyDate.trim().split("-").map(Number);
        const utc = Date.UTC(y, m - 1, d);
        if (!Number.isNaN(utc)) return utc;
    }

    const parsedCreated = Date.parse(study.createdAt);
    return Number.isNaN(parsedCreated) ? 0 : parsedCreated;
}

/**
 * Ordena estudios cronológicamente de T0 (más antiguo) a Tn (más reciente).
 */
export function sortStudiesChronologically<
    T extends { clinicalStudyDate?: string | null; studyDate?: string | null; createdAt: string },
>(studies: T[]): T[] {
    return [...studies].sort((a, b) => {
        const diff = getStudyTimestamp(a) - getStudyTimestamp(b);
        if (diff !== 0) return diff;
        return Date.parse(a.createdAt) - Date.parse(b.createdAt);
    });
}

const DATE_FMT_CO = new Intl.DateTimeFormat("es-CO", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
});

export function formatStudyDateLabel(
    studyDate: string | null,
    createdAt: string,
    clinicalStudyDate?: string | null,
): string {
    const ts = getStudyTimestamp({ clinicalStudyDate, studyDate, createdAt });
    return DATE_FMT_CO.format(new Date(ts));
}

export function formatDicomHeaderDate(studyDate: string | null | undefined): string | null {
    if (!studyDate) return null;
    const compact = studyDate.trim();
    if (/^\d{8}$/.test(compact)) {
        const y = Number(compact.slice(0, 4));
        const m = Number(compact.slice(4, 6)) - 1;
        const d = Number(compact.slice(6, 8));
        const utc = Date.UTC(y, m, d);
        if (!Number.isNaN(utc)) return DATE_FMT_CO.format(new Date(utc));
    }
    const parsed = Date.parse(compact);
    return Number.isNaN(parsed) ? null : DATE_FMT_CO.format(new Date(parsed));
}

export function formatIsoDateShort(isoDate: string | null): string {
    if (!isoDate || !ISO_DATE_RE.test(isoDate)) return "—";
    const [y, m, d] = isoDate.split("-").map(Number);
    return DATE_FMT_CO.format(new Date(Date.UTC(y, m - 1, d)));
}

export function getLobarLabel(lobe: LobarLocation | null, shortOnly = false): string {
    if (!lobe) return "Sin especificar";
    const found = LOBAR_LOCATIONS.find((l) => l.value === lobe);
    if (!found) return lobe.toUpperCase();
    return shortOnly ? found.short : found.label;
}

function emptyActiveLobes(): Record<LobarLocation, LobeSummary> {
    return {
        lsd: { count: 0, latestRisk: null, latestScore: null, latestStudyId: null, hasBlindPending: false },
        lmd: { count: 0, latestRisk: null, latestScore: null, latestStudyId: null, hasBlindPending: false },
        lid: { count: 0, latestRisk: null, latestScore: null, latestStudyId: null, hasBlindPending: false },
        lsi: { count: 0, latestRisk: null, latestScore: null, latestStudyId: null, hasBlindPending: false },
        lii: { count: 0, latestRisk: null, latestScore: null, latestStudyId: null, hasBlindPending: false },
    };
}

/**
 * Resume la evolución clínica del paciente respetando estrictamente la lectura ciega:
 * ningún estudio con `blindPending === true` aporta score o nivel de riesgo.
 */
export function summarizePatientEvolution(
    studies: PatientStudyItem[],
    followup: PatientFollowupConfig,
    now: Date = new Date(),
): PatientEvolutionSummary {
    const ordered = sortStudiesChronologically(studies);
    const activeLobes = emptyActiveLobes();
    const chainIds = new Set<string>();

    let blindPendingCount = 0;

    for (const st of ordered) {
        if (st.blindPending) blindPendingCount += 1;

        const groupId = st.evolutionGroupId ?? st.parentUploadId;
        if (groupId) chainIds.add(groupId);

        if (st.lobarLocation && activeLobes[st.lobarLocation]) {
            const slot = activeLobes[st.lobarLocation];
            slot.count += 1;
            if (st.blindPending) {
                slot.hasBlindPending = true;
            } else if (st.aiScore !== null || st.aiRiskLevel !== null) {
                slot.latestRisk = asRiskLevel(st.aiRiskLevel);
                slot.latestScore = st.aiScore;
                slot.latestStudyId = st.id;
            } else if (!slot.latestStudyId) {
                slot.latestStudyId = st.id;
            }
        }
    }

    const visibleAnalyzed = ordered.filter(
        (s) => !s.blindPending && s.aiScore !== null && Number.isFinite(s.aiScore),
    );

    const baselineStudy = ordered[0] ?? null;
    const latestStudy = ordered[ordered.length - 1] ?? null;
    const baselineVisibleAnalyzed = visibleAnalyzed[0] ?? null;
    const latestVisibleAnalyzed = visibleAnalyzed[visibleAnalyzed.length - 1] ?? null;

    const latestScore = latestVisibleAnalyzed?.aiScore ?? null;
    const baselineScore = baselineVisibleAnalyzed?.aiScore ?? null;

    let deltaScorePctPoints: number | null = null;
    let trend: TrendStatus = "insufficient";

    if (
        visibleAnalyzed.length >= 2 &&
        latestScore !== null &&
        baselineScore !== null
    ) {
        deltaScorePctPoints = Math.round((latestScore - baselineScore) * 1000) / 10;
        if (deltaScorePctPoints >= 5) trend = "progression";
        else if (deltaScorePctPoints <= -5) trend = "regression";
        else trend = "stable";
    }

    let elapsedDays: number | null = null;
    if (ordered.length >= 2) {
        const diffMs = getStudyTimestamp(ordered[ordered.length - 1]) - getStudyTimestamp(ordered[0]);
        elapsedDays = Math.max(0, Math.round(diffMs / 86_400_000));
    } else if (ordered.length === 1) {
        elapsedDays = 0;
    }

    const activeLobeCount = Object.values(activeLobes).filter((l) => l.count > 0).length;

    let defaultComparePair: [PatientStudyItem, PatientStudyItem] | null = null;
    if (ordered.length >= 2) {
        defaultComparePair = [ordered[ordered.length - 2], ordered[ordered.length - 1]];
    }

    return {
        totalStudies: ordered.length,
        analyzedVisibleCount: visibleAnalyzed.length,
        blindPendingCount,
        latestStudy,
        baselineStudy,
        latestVisibleAnalyzed,
        baselineVisibleAnalyzed,
        latestScore,
        baselineScore,
        deltaScorePctPoints,
        trend,
        elapsedDays,
        activeLobes,
        activeLobeCount,
        chainsCount: chainIds.size,
        followupStatus: evaluateFollowupStatus(followup.nextFollowupAt, now),
        defaultComparePair,
    };
}
