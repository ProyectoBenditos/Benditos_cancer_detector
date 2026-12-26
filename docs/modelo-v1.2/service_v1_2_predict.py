"""
OncaScan Platform — Microservicio del Modelo IA v1.2
Incluye Grad-CAM: devuelve heatmap base64 junto con el score.
"""

import io
import os
import base64
import torch
import torch.nn as nn
import torchvision.models as models
import numpy as np
import cv2
from PIL import Image
from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import pydicom
import uvicorn

# ── CONFIGURACIÓN ─────────────────────────────────────
MODELO_PATH = 'best_model_multimodal.pth'
IMSIZE      = 64
device      = torch.device('cpu')

FEAT_MEAN = np.array([3.74, 5.67, 3.80, 3.90, 1.60, 1.53, 4.35, 2.74], dtype=np.float32)
FEAT_STD  = np.array([1.18, 0.93, 0.94, 1.24, 0.97, 0.95, 1.23, 1.08], dtype=np.float32)

HU_CENTER = -600
HU_WIDTH  = 1500

# ── MODELO ────────────────────────────────────────────
class MultimodalNet(nn.Module):
    def __init__(self, n_features=8):
        super().__init__()
        backbone = models.resnet18(weights=None)
        for name, param in backbone.named_parameters():
            if "layer4" not in name and "fc" not in name:
                param.requires_grad = False
        backbone.fc = nn.Identity()
        self.imagen_encoder   = backbone
        self.clinical_encoder = nn.Sequential(
            nn.Linear(n_features, 64), nn.ReLU(), nn.Dropout(0.3),
            nn.Linear(64, 32),         nn.ReLU(),
        )
        self.fusion = nn.Sequential(
            nn.Linear(512 + 32, 128), nn.ReLU(), nn.Dropout(0.4),
            nn.Linear(128, 32),       nn.ReLU(),
            nn.Linear(32, 1),         nn.Sigmoid()
        )

    def forward(self, img, feat):
        return self.fusion(torch.cat([
            self.imagen_encoder(img),
            self.clinical_encoder(feat)
        ], dim=1))


# ── CARGAR MODELO ─────────────────────────────────────
print("Cargando modelo OncaScan...")
model = MultimodalNet(n_features=8)
model.load_state_dict(torch.load(MODELO_PATH, map_location=device))
model.eval()
print("Modelo listo")

# ── GRAD-CAM ──────────────────────────────────────────
def generar_gradcam(model, img_tensor, feat_tensor):
    model.eval()
    activations = {}
    gradients   = {}

    def get_activation(name):
        def hook(module, input, output):
            activations[name] = output.detach()
        return hook

    def get_gradient(name):
        def hook(module, grad_input, grad_output):
            gradients[name] = grad_output[0].detach()
        return hook

    h1 = model.imagen_encoder.layer3.register_forward_hook(get_activation("layer3"))
    h2 = model.imagen_encoder.layer4.register_forward_hook(get_activation("layer4"))
    h3 = model.imagen_encoder.layer3.register_full_backward_hook(get_gradient("layer3"))
    h4 = model.imagen_encoder.layer4.register_full_backward_hook(get_gradient("layer4"))

    model.zero_grad()
    img_in = img_tensor.clone().requires_grad_(True)
    output = model(img_in, feat_tensor)
    output.backward()

    cams = []
    for name in ["layer3", "layer4"]:
        grads   = gradients[name].squeeze()
        acts    = activations[name].squeeze()
        weights = grads.mean(dim=(1, 2))
        cam     = torch.zeros(acts.shape[1:], device=device)
        for i, w in enumerate(weights):
            cam += w * acts[i]
        cam = torch.relu(cam).cpu().numpy()
        cam = cv2.resize(cam, (IMSIZE, IMSIZE))
        if cam.max() > cam.min():
            cam = (cam - cam.min()) / (cam.max() - cam.min())
        cams.append(cam)

    final_cam = 0.4 * cams[0] + 0.6 * cams[1]
    final_cam = cv2.GaussianBlur(final_cam, (5, 5), 0)
    if final_cam.max() > final_cam.min():
        final_cam = (final_cam - final_cam.min()) / (final_cam.max() - final_cam.min())

    h1.remove(); h2.remove(); h3.remove(); h4.remove()
    return final_cam, output.item()


def heatmap_a_base64(img_orig_array, cam):
    img_resized = cv2.resize(img_orig_array, (IMSIZE, IMSIZE))
    if len(img_resized.shape) == 2:
        img_rgb = cv2.cvtColor(img_resized, cv2.COLOR_GRAY2RGB)
    else:
        img_rgb = img_resized
    heatmap = cv2.applyColorMap((cam * 255).astype(np.uint8), cv2.COLORMAP_JET)
    heatmap = cv2.cvtColor(heatmap, cv2.COLOR_BGR2RGB)
    overlay = cv2.addWeighted(img_rgb, 0.55, heatmap, 0.45, 0)
    pil_img = Image.fromarray(overlay.astype(np.uint8))
    buffer  = io.BytesIO()
    pil_img.save(buffer, format="PNG")
    buffer.seek(0)
    return base64.b64encode(buffer.read()).decode("utf-8")


# ── HELPERS ───────────────────────────────────────────
def nivel_riesgo(score):
    if score < 0.33:   return "BAJO",  "Control rutinario"
    elif score < 0.66: return "MEDIO", "Seguimiento recomendado"
    else:              return "ALTO",  "Evaluacion urgente"

def aplicar_ventana_pulmon(pixels):
    hu_min = HU_CENTER - HU_WIDTH / 2
    hu_max = HU_CENTER + HU_WIDTH / 2
    pixels = np.clip(pixels, hu_min, hu_max)
    pixels = (pixels - hu_min) / (hu_max - hu_min)
    return (pixels * 255).astype(np.uint8)

def extraer_metadatos_dicom(dcm):
    def safe_get(tag, default="N/A"):
        try:
            val = getattr(dcm, tag, default)
            return str(val) if val is not None else default
        except:
            return default
    return {
        "manufacturer":    safe_get("Manufacturer"),
        "modality":        safe_get("Modality"),
        "kvp":             safe_get("KVP"),
        "slice_thickness": safe_get("SliceThickness"),
        "pixel_spacing":   safe_get("PixelSpacing"),
        "rows":            safe_get("Rows"),
        "columns":         safe_get("Columns"),
        "study_date":      safe_get("StudyDate"),
        "series_desc":     safe_get("SeriesDescription"),
    }

def preprocesar_imagen(image_bytes, filename=""):
    metadatos  = {}
    tipo       = "png_jpg"
    img_orig   = None

    if filename.lower().endswith(".dcm"):
        tipo = "dicom"
        dcm  = pydicom.dcmread(io.BytesIO(image_bytes))
        metadatos = extraer_metadatos_dicom(dcm)
        pixels = dcm.pixel_array.astype(np.float32)
        if hasattr(dcm, "RescaleSlope") and hasattr(dcm, "RescaleIntercept"):
            pixels = pixels * float(dcm.RescaleSlope) + float(dcm.RescaleIntercept)
        pixels   = aplicar_ventana_pulmon(pixels)
        img_orig = pixels
        img      = Image.fromarray(pixels).convert("L").resize((IMSIZE, IMSIZE))
    else:
        img_pil  = Image.open(io.BytesIO(image_bytes)).convert("L")
        img_orig = np.array(img_pil)
        img      = img_pil.resize((IMSIZE, IMSIZE))

    img_arr = np.array(img, dtype=np.float32) / 255.0
    tensor  = torch.tensor(np.stack([img_arr, img_arr, img_arr], axis=0)).unsqueeze(0)
    return tensor, img_orig, tipo, metadatos

def preprocesar_features(subtlety, calcification, sphericity, margin,
                          lobulation, spiculation, texture, malignancy):
    feat = np.array([subtlety, calcification, sphericity, margin,
                     lobulation, spiculation, texture, malignancy],
                    dtype=np.float32)
    feat = (feat - FEAT_MEAN) / FEAT_STD
    return torch.tensor(feat).unsqueeze(0)

# ── FASTAPI ───────────────────────────────────────────
app = FastAPI(
    title="OncaScan AI Service",
    description="Deteccion de nodulos pulmonares con Grad-CAM.",
    version="1.2.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── SCHEMAS ───────────────────────────────────────────
class PredictionResponse(BaseModel):
    score:           float
    nivel_riesgo:    str
    recomendacion:   str
    modelo_version:  str
    tipo_imagen:     str
    heatmap_base64:  str
    metadatos_dicom: dict

# ── ENDPOINTS ─────────────────────────────────────────
@app.get("/")
def root():
    return {
        "status":   "OncaScan AI Service corriendo",
        "version":  "1.2.0",
        "features": ["Grad-CAM", "DICOM", "Multimodal"],
        "docs":     "/docs"
    }

@app.get("/health")
def health():
    return {
        "status":        "ok",
        "modelo":        "MultimodalNet ResNet18 + GradCAM",
        "device":        str(device),
        "modelo_listo":  True,
        "version":       "multimodal-v1.2",
        "dicom_support": True,
        "gradcam":       True
    }

@app.post("/predict", response_model=PredictionResponse)
async def predict(
    imagen:        UploadFile = File(...),
    subtlety:      float = Form(...),
    calcification: float = Form(...),
    sphericity:    float = Form(...),
    margin:        float = Form(...),
    lobulation:    float = Form(...),
    spiculation:   float = Form(...),
    texture:       float = Form(...),
    malignancy:    float = Form(...),
):
    if not imagen.filename.lower().endswith((".png", ".jpg", ".jpeg", ".dcm")):
        raise HTTPException(status_code=400,
            detail="Formato no soportado. Use PNG, JPG o DICOM (.dcm)")

    validaciones = [
        (subtlety,      1, 5, "subtlety"),
        (calcification, 1, 6, "calcification"),
        (sphericity,    1, 5, "sphericity"),
        (margin,        1, 5, "margin"),
        (lobulation,    1, 5, "lobulation"),
        (spiculation,   1, 5, "spiculation"),
        (texture,       1, 5, "texture"),
        (malignancy,    1, 5, "malignancy"),
    ]
    for val, vmin, vmax, nombre in validaciones:
        if not (vmin <= val <= vmax):
            raise HTTPException(status_code=422,
                detail=f"{nombre} debe estar entre {vmin} y {vmax}. Recibido: {val}")

    image_bytes = await imagen.read()
    img_tensor, img_orig, tipo, metadatos = preprocesar_imagen(
        image_bytes, imagen.filename)
    feat_tensor = preprocesar_features(
        subtlety, calcification, sphericity, margin,
        lobulation, spiculation, texture, malignancy)

    # Inferencia + Grad-CAM
    cam, score    = generar_gradcam(model, img_tensor, feat_tensor)
    heatmap_b64   = heatmap_a_base64(img_orig, cam)
    nivel, recomendacion = nivel_riesgo(score)

    return PredictionResponse(
        score          = round(score, 4),
        nivel_riesgo   = nivel,
        recomendacion  = recomendacion,
        modelo_version = "multimodal-v1.2",
        tipo_imagen    = tipo,
        heatmap_base64 = heatmap_b64,
        metadatos_dicom = metadatos
    )

if __name__ == "__main__":
    print("\nOncaScan AI Service v1.2")
    print("Grad-CAM habilitado")
    print("Docs: http://localhost:8000/docs\n")
    uvicorn.run(app, host="0.0.0.0", port=7860)
