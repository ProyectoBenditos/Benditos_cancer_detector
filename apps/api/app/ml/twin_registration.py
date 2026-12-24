"""Basic same-patient rigid alignment. Quality scores are technical heuristics.

Preserves canonical RAS origins, converts explicitly to SimpleITK's physical LPS
system and resamples the moving image onto the fixed grid. A follow-up is never
described as a measured respiratory phase. No deformable motion is inferred.
"""
import numpy as np
import SimpleITK as sitk

from app.services.ct_volume import CTVolume


def as_sitk(volume, values):
    # CTVolume reverses RAS x/y, so its array's column/row/slice axes are L/P/S.
    image = sitk.GetImageFromArray(np.asarray(values))
    image.SetSpacing(tuple(volume.spacing[::-1]))
    depth, rows, columns = volume.hu.shape
    sx, sy, _sz = volume.spacing[::-1]
    ox, oy, oz = volume.origin_ras
    image.SetOrigin((-ox-(columns-1)*sx, -oy-(rows-1)*sy, oz))
    return image


def dice(first, second):
    denominator = int(first.sum()) + int(second.sum())
    return 2 * int(np.count_nonzero(first & second)) / denominator if denominator else 0.0


def register_studies(fixed: CTVolume, moving: CTVolume, fixed_labels, moving_labels):
    sitk.ProcessObject.SetGlobalDefaultNumberOfThreads(4)
    fixed_image = as_sitk(fixed, np.clip(fixed.hu, -1000, 200).astype(np.float32))
    moving_image = as_sitk(moving, np.clip(moving.hu, -1000, 200).astype(np.float32))
    fixed_mask = as_sitk(fixed, ((fixed_labels >= 1) & (fixed_labels <= 5)).astype(np.uint8))
    moving_mask = as_sitk(moving, ((moving_labels >= 1) & (moving_labels <= 5)).astype(np.uint8))
    if min(sitk.GetArrayViewFromImage(fixed_mask).sum(), sitk.GetArrayViewFromImage(moving_mask).sum()) == 0:
        raise ValueError('El registro necesita soporte pulmonar en ambos estudios.')
    transform = sitk.CenteredTransformInitializer(fixed_mask, moving_mask, sitk.Euler3DTransform(),
                                                 sitk.CenteredTransformInitializerFilter.MOMENTS)
    method = sitk.ImageRegistrationMethod()
    method.SetMetricAsMattesMutualInformation(32)
    method.SetMetricFixedMask(fixed_mask)
    method.SetMetricSamplingStrategy(method.REGULAR)
    method.SetMetricSamplingPercentage(0.15, 42)
    method.SetInterpolator(sitk.sitkLinear)
    method.SetOptimizerAsRegularStepGradientDescent(2.0, 0.01, 120, gradientMagnitudeTolerance=1e-6)
    method.SetOptimizerScalesFromPhysicalShift()
    method.SetShrinkFactorsPerLevel([4, 2, 1])
    method.SetSmoothingSigmasPerLevel([2, 1, 0])
    method.SmoothingSigmasAreSpecifiedInPhysicalUnitsOn()
    method.SetInitialTransform(transform, inPlace=False)
    first = (fixed_labels >= 1) & (fixed_labels <= 5)
    def alignment_dice(candidate):
        resampled = sitk.Resample(moving_mask, fixed_mask, candidate, sitk.sitkNearestNeighbor, 0, sitk.sitkUInt8)
        return dice(first, sitk.GetArrayFromImage(resampled) > 0)
    initial_dice = alignment_dice(transform)
    optimizer_failed = False
    try:
        optimized = method.Execute(fixed_image, moving_image)
        optimized_dice = alignment_dice(optimized)
    except RuntimeError:
        optimized, optimized_dice, optimizer_failed = transform, initial_dice, True
    # MI can diverge on homogeneous lungs or small coverage. Never replace a
    # better spatial initialization with an optimizer result of worse lung overlap.
    optimizer_accepted = not optimizer_failed and optimized_dice >= initial_dice
    result = optimized if optimizer_accepted else transform
    aligned_image = sitk.Resample(moving_image, fixed_image, result, sitk.sitkLinear, -1000)
    aligned_labels_image = sitk.Resample(as_sitk(moving, moving_labels.astype(np.uint8)), fixed_mask,
                                        result, sitk.sitkNearestNeighbor, 0, sitk.sitkUInt8)
    aligned_labels = sitk.GetArrayFromImage(aligned_labels_image)
    second = (aligned_labels >= 1) & (aligned_labels <= 5)
    overlap = dice(first, second)
    reference_ml = float(first.sum()*np.prod(fixed.spacing)/1000)
    moving_ml = float(((moving_labels >= 1) & (moving_labels <= 5)).sum()*np.prod(moving.spacing)/1000)
    volume_change = moving_ml/reference_ml - 1
    # This cannot establish reliable alignment of small nodules or vessels.
    acceptable = overlap >= 0.85 and abs(volume_change) <= 0.30
    report = {"method": "SimpleITK Euler3D rigid, Mattes MI, multiresolution 4/2/1",
              "transform_direction": "fixed physical LPS -> moving physical LPS (resampling)",
              "parameters": list(result.GetParameters()), "fixed_parameters": list(result.GetFixedParameters()),
              "lung_dice": round(overlap, 4), "lung_volume_change_fraction": round(volume_change, 4),
              "initial_lung_dice": round(initial_dice, 4), "optimized_lung_dice": round(optimized_dice, 4),
              "optimizer_accepted": optimizer_accepted, "optimizer_failed": optimizer_failed,
              "quality": "acceptable_for_exploration" if acceptable else "unreliable",
              "quality_is_heuristic": True, "lesion_alignment_validated": False,
              "warning": "Registro rígido exploratorio: no corrige respiración ni valida correspondencia de lesiones.",
              "optimizer_stop": method.GetOptimizerStopConditionDescription()}
    return CTVolume(sitk.GetArrayFromImage(aligned_image), fixed.spacing, fixed.origin_ras), aligned_labels, report, result
