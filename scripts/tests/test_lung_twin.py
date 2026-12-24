"""Physical-space and access regressions. Run with the ML/twin environment."""
import io
import json
from pathlib import Path
import struct
import sys
import zipfile

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT/'apps/api'))
pytest.importorskip('vtkmodules')
pytest.importorskip('SimpleITK')
import nibabel as nib

from app.services.ct_volume import CTVolume, from_nifti, read_ct, to_nifti
from app.ml.twin_geometry import surface, write_glb
from app.ml.twin_pipeline import load_study
from app.ml.twin_registration import as_sitk, register_studies


def test_ras_origin_and_voxel_identity_survive_render_roundtrip():
    values = np.arange(8*10*12, dtype=np.float32).reshape(8,10,12)
    affine = np.diag([0.7,1.3,2.5,1.0]); affine[:3,3] = [51,-33,105]
    image = nib.Nifti1Image(values, affine)
    volume = from_nifti(image)
    restored = to_nifti(volume)
    assert np.allclose(restored.affine, affine)
    assert np.array_equal(restored.get_fdata(), values)
    physical_lps = as_sitk(volume, volume.hu).TransformIndexToPhysicalPoint((0,0,0))
    ras_point = affine @ np.array([7,9,0,1])
    assert physical_lps == pytest.approx((-ras_point[0],-ras_point[1],ras_point[2]))


def test_mesh_glb_keeps_anisotropic_physical_coordinates(tmp_path):
    mask = np.zeros((20,24,28),dtype=np.uint8); mask[3:16,4:20,5:22] = 1
    mesh, stats = surface(mask,(2.5,1.2,0.7),reduction=0.5)
    assert mesh is not None
    assert 0 < stats['triangles'] < stats['original_triangles']
    path=tmp_path/'mask.glb'; write_glb(mesh,path)
    data=path.read_bytes()
    magic,version,length=struct.unpack('<III',data[:12])
    assert (magic,version,length)==(0x46546C67,2,len(data))
    size,kind=struct.unpack('<II',data[12:20])
    doc=json.loads(data[20:20+size])
    assert kind==0x4E4F534A
    accessor=doc['accessors'][0]
    assert accessor['min']==pytest.approx([4.5*.7,3.5*1.2,2.5*2.5],abs=1.5)
    assert accessor['max']==pytest.approx([21.5*.7,19.5*1.2,15.5*2.5],abs=1.5)


def test_nifti_metres_are_converted_to_millimetres():
    header=nib.Nifti1Header(); header.set_xyzt_units('meter')
    affine=np.diag([.0007,.0013,.0025,1]); affine[:3,3]=[.051,-.033,.105]
    image=nib.Nifti1Image(np.zeros((8,10,12),dtype=np.float32),affine,header)
    volume=from_nifti(image)
    assert volume.spacing==pytest.approx((2.5,1.3,.7))
    assert volume.origin_ras==pytest.approx((51,-33,105))


def test_nifti_requires_explicit_hu_confirmation(tmp_path):
    values=np.full((20,20,20),-800,dtype=np.float32); values[5:15,5:15,5:15]=40
    path=tmp_path/'ct.nii.gz'; nib.save(nib.Nifti1Image(values,np.eye(4)),path)
    with pytest.raises(ValueError,match='assume-hu'):
        load_study(path)
    volume,digest,identity,warnings=load_study(path,assume_hu=True)
    assert volume.hu.shape==(20,20,20) and identity is None and len(digest)==64
    assert warnings


@pytest.mark.parametrize('oblique', [False, True])
def test_nifti_single_slice_is_rejected_before_resampling(tmp_path, oblique):
    affine = np.eye(4)
    if oblique:
        cosine, sine = np.cos(np.pi / 6), np.sin(np.pi / 6)
        affine[1:3, 1:3] = [[cosine, -sine], [sine, cosine]]
    path = tmp_path / 'single.nii.gz'
    nib.save(nib.Nifti1Image(np.full((16, 16, 1), -800, dtype=np.float32), affine), path)
    with pytest.raises(ValueError, match='al menos dos cortes'):
        load_study(path, assume_hu=True)


def dicom_bytes(patient,z,orientation=None):
    import pydicom
    from pydicom.dataset import FileDataset,FileMetaDataset
    from pydicom.uid import ExplicitVRLittleEndian
    meta=FileMetaDataset(); meta.TransferSyntaxUID=ExplicitVRLittleEndian
    ds=FileDataset(None,{},file_meta=meta,preamble=b'\0'*128)
    ds.Modality='CT'; ds.PatientID=patient; ds.StudyInstanceUID='1.2.3'; ds.SeriesInstanceUID='1.2.3.4'
    ds.FrameOfReferenceUID='1.2.9'; ds.SOPClassUID=pydicom.uid.CTImageStorage; ds.SOPInstanceUID=f'1.2.3.4.{z+1}'
    ds.ImageOrientationPatient=orientation or [1,0,0,0,1,0]; ds.ImagePositionPatient=[0,0,z]
    ds.PixelSpacing=[1,1]; ds.RescaleSlope=1; ds.RescaleIntercept=-1024
    ds.Rows=16; ds.Columns=16; ds.SamplesPerPixel=1; ds.PhotometricInterpretation='MONOCHROME2'
    ds.BitsAllocated=16; ds.BitsStored=16; ds.HighBit=15; ds.PixelRepresentation=0
    pixels=np.full((16,16),224,dtype='<u2'); pixels[:3]=1064; ds.PixelData=pixels.tobytes()
    out=io.BytesIO(); ds.save_as(out,enforce_file_format=True); return out.getvalue()


@pytest.mark.parametrize('container', ['dcm', 'zip'])
def test_dicom_single_slice_requires_complete_series_for_3d(tmp_path, container):
    path = tmp_path / f'study.{container}'
    source = dicom_bytes('synthetic', 0)
    if container == 'zip':
        with zipfile.ZipFile(path, 'w') as archive:
            archive.writestr('slice.dcm', source)
    else:
        path.write_bytes(source)
    with pytest.raises(ValueError, match='serie completa de TC'):
        load_study(path)


def test_enhanced_dicom_requires_frame_geometry_support():
    from pydicom import dcmread
    from pydicom.dataset import Dataset
    from pydicom.uid import EnhancedCTImageStorage

    dataset = dcmread(io.BytesIO(dicom_bytes('synthetic', 0)))
    dataset.SOPClassUID = EnhancedCTImageStorage
    dataset.NumberOfFrames = 2
    dataset.PerFrameFunctionalGroupsSequence = [Dataset(), Dataset()]
    data = io.BytesIO()
    dataset.save_as(data, enforce_file_format=True)
    with pytest.raises(ValueError, match='geometría por frame'):
        read_ct(data.getvalue(), 'enhanced.dcm')


@pytest.mark.parametrize('invalid', ['patient','orientation','spacing'])
def test_dicom_rejects_mixed_identity_and_invalid_spatial_geometry(tmp_path,invalid):
    path=tmp_path/'series.zip'
    with zipfile.ZipFile(path,'w') as archive:
        for index,z in enumerate([0,1,3] if invalid=='spacing' else [0,1,2]):
            archive.writestr(f'{index}.dcm',dicom_bytes('other' if invalid=='patient' and index else 'same',z,
                [1,0,0,1,0,0] if invalid=='orientation' else None))
    with pytest.raises(ValueError): load_study(path)


def test_dicom_order_is_physical_and_hu_is_applied(tmp_path):
    path=tmp_path/'series.zip'
    with zipfile.ZipFile(path,'w') as archive:
        for index,z in enumerate([2,0,1]): archive.writestr(f'{index}.dcm',dicom_bytes('same',z))
    volume,_,_,_=load_study(path)
    assert volume.hu.shape==(3,16,16)
    assert volume.spacing==(1,1,1)
    assert volume.hu.min()==-800 and volume.hu.max()==40


def test_rigid_alignment_recovers_known_physical_translation():
    zz,yy,xx=np.mgrid[:32,:40,:40]
    mask=(((zz-15)/11)**2+((yy-18)/12)**2+((xx-13)/8)**2 < 1)
    mask |= (((zz-14)/10)**2+((yy-20)/10)**2+((xx-28)/6)**2 < 1)
    values=np.full(mask.shape,30,dtype=np.float32)
    values[mask]=-800+xx[mask]*4+zz[mask]
    labels=mask.astype(np.uint8)
    fixed=CTVolume(values,(2,1,1),(0,0,0))
    moving=CTVolume(values,(2,1,1),(7,-4,3))
    aligned,aligned_labels,report,transform=register_studies(fixed,moving,labels,labels)
    assert report['lung_dice']>.95
    assert report['quality']=='acceptable_for_exploration'
    assert aligned.origin_ras==fixed.origin_ras
    assert transform.TransformPoint((0,0,0))==pytest.approx((-7,4,3),abs=1)


def test_artifact_server_rejects_traversal_foreign_origin_and_raw_data(tmp_path,monkeypatch):
    import threading
    from functools import partial
    from http.server import ThreadingHTTPServer
    from urllib.request import Request,urlopen
    from urllib.error import HTTPError
    import serve_lung_twin
    (tmp_path/'case').mkdir()
    (tmp_path/'case/manifest.json').write_text(json.dumps({'shape_zyx':[3,4,5],
        'exploration':{'detail_available':True,'heatmap_available':False}}))
    (tmp_path/'case/raw.nii').write_bytes(b'private')
    np.save(tmp_path/'case/_ct.npy',np.zeros((3,4,5),dtype=np.float32))
    monkeypatch.setattr(serve_lung_twin,'ROOT',tmp_path)
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(serve_lung_twin.Handler,directory=str(tmp_path)))
    thread=threading.Thread(target=server.serve_forever,daemon=True); thread.start()
    def read(path,origin='http://localhost:3000',host='127.0.0.1:8002'):
        return urlopen(Request(f'http://127.0.0.1:{server.server_port}{path}',headers={'Host':host,'Origin':origin}))
    try:
        with read('/case/manifest.json') as result:
            assert result.status==200 and result.headers['Cache-Control']=='private, no-store'
        with read('/case/detail/axial/1/ct.png') as result:
            from PIL import Image
            assert result.headers['Content-Type']=='image/png'
            assert Image.open(io.BytesIO(result.read())).size==(5,4)
        for path,origin,host in [('/case/raw.nii','http://localhost:3000','127.0.0.1:8002'),
                                 ('/case/_ct.npy','http://localhost:3000','127.0.0.1:8002'),
                                 ('/case/detail/axial/99/ct.png','http://localhost:3000','127.0.0.1:8002'),
                                 ('/case/detail/axial/1/heat.png','http://localhost:3000','127.0.0.1:8002'),
                                 ('/../outside.json','http://localhost:3000','127.0.0.1:8002'),
                                 ('/case/manifest.json','https://external.example','127.0.0.1:8002'),
                                 ('/case/manifest.json','http://localhost:3000','external.example:8002')]:
            with pytest.raises(HTTPError): read(path,origin,host)
    finally: server.shutdown(); server.server_close(); thread.join()


def test_upload_keeps_existing_study_and_requires_nifti_confirmation(tmp_path, monkeypatch):
    import threading
    from functools import partial
    from http.server import ThreadingHTTPServer
    from urllib.error import HTTPError
    from urllib.request import Request, urlopen
    import serve_lung_twin

    root = tmp_path / 'studies'
    original = root / 'existing' / 'manifest.json'
    original.parent.mkdir(parents=True)
    original.write_text('{}', encoding='utf-8')
    uploads = tmp_path / 'uploads'
    monkeypatch.setattr(serve_lung_twin, 'ROOT', root)
    monkeypatch.setattr(serve_lung_twin, 'UPLOADS_TMP', uploads)
    monkeypatch.setattr(serve_lung_twin, 'JOBS', {
        'running-job': {'alias': 'current', 'status': 'running'},
    })
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(serve_lung_twin.Handler, directory=str(root)))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    def upload(alias, filename):
        body = (f'--test-boundary\r\nContent-Disposition: form-data; name="alias"\r\n\r\n{alias}\r\n'
                f'--test-boundary\r\nContent-Disposition: form-data; name="files"; filename="{filename}"\r\n\r\ntest\r\n'
                '--test-boundary--\r\n').encode()
        return urlopen(Request(f'http://127.0.0.1:{server.server_port}/api/upload', data=body, headers={
            'Host': '127.0.0.1:8002', 'Content-Type': 'multipart/form-data; boundary=test-boundary',
        }), timeout=5)

    try:
        for alias, filename, status in [('existing', 'study.zip', 409), ('CURRENT', 'study.zip', 409),
                                         ('new', 'study.nii.gz', 400)]:
            with pytest.raises(HTTPError) as rejected:
                upload(alias, filename)
            assert rejected.value.code == status
        assert original.read_text(encoding='utf-8') == '{}'
        assert not list(uploads.iterdir())
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


@pytest.mark.parametrize('axis,pixel', [('axial',(11,9)),('coronal',(11,6)),('sagittal',(9,6))])
def test_native_ct_and_heat_landmark_match_in_every_physical_plane(tmp_path,axis,pixel):
    from PIL import Image
    from app.ml.twin_details import detail_png,export_exploration
    hu=np.full((12,20,28),-1000,dtype=np.float32); hu[5,9,11]=0
    labels=np.zeros(hu.shape,dtype=np.uint8); labels[5,9,11]=1
    heat=np.zeros(hu.shape,dtype=np.float32); heat[5,9,11]=1
    meta=export_exploration(CTVolume(hu,(2.5,1.2,.7)),labels,heat,tmp_path)
    assert meta['native_shape_zyx']==[12,20,28]
    index={'axial':5,'coronal':9,'sagittal':11}[axis]
    ct=Image.open(io.BytesIO(detail_png(tmp_path,axis,index,'ct',hu.shape)))
    cam=Image.open(io.BytesIO(detail_png(tmp_path,axis,index,'heat',hu.shape)))
    assert ct.getpixel(pixel)==229
    assert cam.getpixel(pixel)==(212,0,79,255)
    assert cam.getpixel((0,0))[3]==0
    assert ct.size==cam.size


def test_preview_heat_uses_same_source_voxel_and_cannot_survive_anatomy_only_regeneration(tmp_path):
    from PIL import Image
    from app.ml.twin_details import export_exploration
    hu=np.zeros((12,20,28),dtype=np.float32)
    labels=np.zeros(hu.shape,dtype=np.uint8); labels[5,9,11]=1
    heat=np.zeros(hu.shape,dtype=np.float32); heat[5,9,11]=1
    export_exploration(CTVolume(hu,(2,1,1)),labels,heat,tmp_path)
    atlas=Image.open(tmp_path/'heat-preview.png')
    assert atlas.getpixel((28+11,20+9))==255
    meta=export_exploration(CTVolume(hu,(2,1,1)),labels,None,tmp_path)
    assert not meta['heatmap_available']
    assert not (tmp_path/'heat-preview.png').exists()
    assert not (tmp_path/'_heat.npy').exists()


def test_native_detail_refuses_out_of_bounds_and_mismatched_grids(tmp_path):
    from app.ml.twin_details import detail_png
    np.save(tmp_path/'_ct.npy',np.zeros((12,20,28),dtype=np.float32))
    for axis,index in [('axial',12),('coronal',20),('sagittal',28),('other',0)]:
        with pytest.raises(ValueError): detail_png(tmp_path,axis,index,'ct',(12,20,28))
    with pytest.raises(ValueError): detail_png(tmp_path,'axial',0,'ct',(99,20,28))
    with pytest.raises(ValueError): detail_png(tmp_path,'axial',0,'raw',(12,20,28))
