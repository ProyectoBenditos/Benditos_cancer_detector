import { describe, expect, it } from "vitest";
import {
    computeNextFollowupDate,
    encodePatientNotes,
    evaluateFollowupStatus,
    formatDicomHeaderDate,
    getStudyTimestamp,
    parsePatientNotes,
    resolveStudyLobarLocation,
    sortStudiesChronologically,
    summarizePatientEvolution,
    type PatientStudyItem,
} from "./patientLongitudinal";

function makeStudy(overrides: Partial<PatientStudyItem> = {}): PatientStudyItem {
    return {
        id: "st-1",
        originalName: "tac_01.dcm",
        modality: "CT",
        studyDate: "20260110",
        createdAt: "2026-01-10T10:00:00Z",
        uploadStatus: "analyzed",
        blindPending: false,
        aiScore: 0.32,
        aiRiskLevel: "BAJO",
        aiRecommendation: "Control en 6 meses",
        lobarLocation: "lsd",
        parentUploadId: null,
        evolutionGroupId: null,
        clinicalFeatures: null,
        caseRef: null,
        previewUrl: null,
        heatmapBase64: null,
        review: null,
        ...overrides,
    };
}

describe("parsePatientNotes / encodePatientNotes", () => {
    it("conserva notas libres heredadas sin bloque de seguimiento", () => {
        const parsed = parsePatientNotes("Paciente fumador leve, control semestral.");
        expect(parsed.cleanNotes).toBe("Paciente fumador leve, control semestral.");
        expect(parsed.followup).toEqual({ intervalMonths: null, nextFollowupAt: null });
    });

    it("hace round-trip limpio entre notas y configuración de seguimiento", () => {
        const encoded = encodePatientNotes("Antecedente EPOC.", {
            intervalMonths: 3,
            nextFollowupAt: "2026-06-15",
        });
        expect(encoded).toContain("[FOLLOWUP:");
        const decoded = parsePatientNotes(encoded);
        expect(decoded.cleanNotes).toBe("Antecedente EPOC.");
        expect(decoded.followup).toEqual({
            intervalMonths: 3,
            nextFollowupAt: "2026-06-15",
        });
    });

    it("elimina el bloque cuando se desprograma el seguimiento", () => {
        const encoded = encodePatientNotes("Solo texto", {
            intervalMonths: null,
            nextFollowupAt: null,
        });
        expect(encoded).toBe("Solo texto");
    });
});

describe("computeNextFollowupDate & evaluateFollowupStatus", () => {
    it("calcula fechas exactas al sumar 3 o 6 meses sin desbordar fin de mes", () => {
        expect(computeNextFollowupDate("2026-11-30", 3)).toBe("2027-02-28");
        expect(computeNextFollowupDate("2026-01-15", 6)).toBe("2026-07-15");
    });

    it("detecta control vencido, próximo, al día y sin programar", () => {
        const now = new Date("2026-12-04T12:00:00Z");
        expect(evaluateFollowupStatus("2026-11-29", now)).toEqual({
            status: "overdue",
            deltaDays: -5,
            label: "Control vencido (+5 días)",
        });
        expect(evaluateFollowupStatus("2026-12-10", now)).toEqual({
            status: "due_soon",
            deltaDays: 6,
            label: "Control en 6 días",
        });
        expect(evaluateFollowupStatus("2027-03-04", now)).toEqual({
            status: "on_track",
            deltaDays: 90,
            label: "Control al día",
        });
        expect(evaluateFollowupStatus(null, now)).toEqual({
            status: "unscheduled",
            deltaDays: null,
            label: "Sin programar",
        });
    });
});

describe("resolveStudyLobarLocation", () => {
    it("prioriza metadata_json, luego clinical_features y finalmente notas de revisión", () => {
        expect(
            resolveStudyLobarLocation({
                metadata_json: { lobar_location: "LSD" },
                clinical_features: { lobar_location: "lii" },
            }),
        ).toBe("lsd");

        expect(
            resolveStudyLobarLocation({
                metadata_json: {},
                clinical_features: { lobar_location: "LSI" },
            }),
        ).toBe("lsi");

        expect(
            resolveStudyLobarLocation({
                metadata_json: {},
                clinical_features: {},
                review_notes: "[LOBAR:lmd]\nNódulo sólido periférico.",
            }),
        ).toBe("lmd");
    });
});

describe("sortStudiesChronologically & summarizePatientEvolution", () => {
    it("detecta progresión y ordena cronológicamente de T0 a Tn", () => {
        const t1 = makeStudy({
            id: "st-2",
            studyDate: "20260410",
            createdAt: "2026-04-10T10:00:00Z",
            aiScore: 0.78,
            aiRiskLevel: "ALTO",
            lobarLocation: "lsd",
            parentUploadId: "st-1",
            evolutionGroupId: "st-1",
        });
        const t0 = makeStudy({
            id: "st-1",
            studyDate: "20260110",
            createdAt: "2026-01-10T10:00:00Z",
            aiScore: 0.30,
            aiRiskLevel: "BAJO",
            lobarLocation: "lsd",
        });

        const sorted = sortStudiesChronologically([t1, t0]);
        expect(sorted.map((s) => s.id)).toEqual(["st-1", "st-2"]);

        const summary = summarizePatientEvolution(
            [t1, t0],
            { intervalMonths: 3, nextFollowupAt: "2026-07-10" },
            new Date("2026-04-15T00:00:00Z"),
        );

        expect(summary.trend).toBe("progression");
        expect(summary.deltaScorePctPoints).toBe(48);
        expect(summary.elapsedDays).toBe(90);
        expect(summary.activeLobeCount).toBe(1);
        expect(summary.activeLobes.lsd.count).toBe(2);
        expect(summary.activeLobes.lsd.latestRisk).toBe("ALTO");
        expect(summary.chainsCount).toBe(1);
        expect(summary.defaultComparePair?.map((s) => s.id)).toEqual(["st-1", "st-2"]);
    });

    it("detecta regresión y estado estable correctamente", () => {
        const regression = summarizePatientEvolution(
            [
                makeStudy({ id: "a", clinicalStudyDate: "2026-01-01", createdAt: "2026-01-01T10:00:00Z", aiScore: 0.65, aiRiskLevel: "MEDIO" }),
                makeStudy({ id: "b", clinicalStudyDate: "2026-04-01", createdAt: "2026-04-01T10:00:00Z", aiScore: 0.40, aiRiskLevel: "MEDIO" }),
            ],
            { intervalMonths: null, nextFollowupAt: null },
        );
        expect(regression.trend).toBe("regression");
        expect(regression.deltaScorePctPoints).toBe(-25);

        const stable = summarizePatientEvolution(
            [
                makeStudy({ id: "a", clinicalStudyDate: "2026-01-01", createdAt: "2026-01-01T10:00:00Z", aiScore: 0.51, aiRiskLevel: "MEDIO" }),
                makeStudy({ id: "b", clinicalStudyDate: "2026-04-01", createdAt: "2026-04-01T10:00:00Z", aiScore: 0.53, aiRiskLevel: "MEDIO" }),
            ],
            { intervalMonths: null, nextFollowupAt: null },
        );
        expect(stable.trend).toBe("stable");
    });

    it("prioriza clinicalStudyDate sobre createdAt y evita que StudyDate antiguo de LIDC distorsione la duración", () => {
        const legacyDicom = makeStudy({
            id: "old-hdr",
            studyDate: "20040119",
            createdAt: "2026-12-01T10:00:00Z",
            aiScore: 0.25,
            aiRiskLevel: "BAJO",
        });
        const followupDicom = makeStudy({
            id: "new-ctrl",
            studyDate: "20261022",
            clinicalStudyDate: "2026-12-04",
            createdAt: "2026-12-04T15:00:00Z",
            aiScore: 0.45,
            aiRiskLevel: "MEDIO",
        });

        expect(getStudyTimestamp(legacyDicom)).toBe(Date.parse("2026-12-01T10:00:00Z"));
        expect(getStudyTimestamp(followupDicom)).toBe(Date.UTC(2026, 11, 4));

        const summary = summarizePatientEvolution([followupDicom, legacyDicom], {
            intervalMonths: null,
            nextFollowupAt: null,
        });
        expect(summary.elapsedDays).toBe(3);

        const formattedHeader = formatDicomHeaderDate("20261022");
        expect(formattedHeader).toContain("2026");
        expect(formattedHeader?.toLowerCase()).toContain("oct");
    });

    it("excluye estudios con lectura ciega pendiente de los scores y la tendencia", () => {
        const t0 = makeStudy({
            id: "st-1",
            studyDate: "20260110",
            aiScore: 0.30,
            aiRiskLevel: "BAJO",
            lobarLocation: "lsi",
        });
        const blindT1 = makeStudy({
            id: "st-2",
            studyDate: "20260510",
            blindPending: true,
            aiScore: null,
            aiRiskLevel: null,
            aiRecommendation: null,
            lobarLocation: "lsi",
        });

        const summary = summarizePatientEvolution([t0, blindT1], {
            intervalMonths: null,
            nextFollowupAt: null,
        });

        expect(summary.totalStudies).toBe(2);
        expect(summary.analyzedVisibleCount).toBe(1);
        expect(summary.blindPendingCount).toBe(1);
        expect(summary.latestScore).toBe(0.3);
        expect(summary.trend).toBe("insufficient");
        expect(summary.activeLobes.lsi.hasBlindPending).toBe(true);
        expect(summary.activeLobes.lsi.latestRisk).toBe("BAJO");
    });
});
