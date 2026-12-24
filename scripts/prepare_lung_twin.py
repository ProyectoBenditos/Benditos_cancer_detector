"""Reusable local DICOM/NIfTI -> anatomy + meshes + real model attribution.

Example: .venv-ml/python scripts/prepare_lung_twin.py --input study.nii.gz
         --assume-hu --case baseline
Artifacts stay in .cache. Never put private cases under web/public.
"""
import argparse
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'apps/api'))

FEATURES = ("subtlety", "calcification", "sphericity", "margin", "lobulation", "spiculation", "texture", "malignancy")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, default=ROOT/'samples/real-lung/CT-chest.nii.gz')
    parser.add_argument('--case', default='ctchest')
    parser.add_argument('--assume-hu', action='store_true')
    parser.add_argument('--features', type=Path, help='JSON with all eight actual clinical features, optional')
    parser.add_argument('--compare', type=Path)
    parser.add_argument('--same-patient', action='store_true')
    parser.add_argument('--anatomy-only', action='store_true')
    parser.add_argument('--model-mode', choices=('v3', 'legacy'), default='v3')
    parser.add_argument('--ensemble', action='store_true')
    args = parser.parse_args()
    if not re.fullmatch('[a-zA-Z0-9_-]{1,64}', args.case):
        parser.error('--case debe ser un alias sin datos personales, de 1 a 64 caracteres')
    features = json.loads(args.features.read_text(encoding='utf-8')) if args.features else {}
    if args.features and (not isinstance(features, dict) or set(features) != set(FEATURES)):
        parser.error('--features debe contener exactamente las ocho variables del modelo')
    import math
    for field, value in features.items():
        if isinstance(value, bool) or not isinstance(value, (float, int)) or not math.isfinite(value) or not 1 <= value <= (6 if field == 'calcification' else 5):
            parser.error('Las variables clínicas deben ser finitas y respetar las escalas LIDC de la API')
    from app.ml.twin_pipeline import prepare_twin
    manifest = prepare_twin(args.input, ROOT/'apps/api/.cache/lung-twin'/args.case,
                            assume_hu=args.assume_hu, features=features, comparison=args.compare,
                            same_patient=args.same_patient, with_ai=not args.anatomy_only,
                            model_mode=args.model_mode, ensemble=args.ensemble,
                            update=lambda message: print(message, flush=True))
    print(json.dumps({
        'case': args.case,
        'layers': len(manifest['layers']),
        'nodule_detections': len(manifest.get('nodule_detections') or []),
        'hotspots': len(manifest.get('hotspots') or []),
        'duration_seconds': manifest['duration_seconds'],
    }, ensure_ascii=False))


if __name__ == '__main__':
    main()
