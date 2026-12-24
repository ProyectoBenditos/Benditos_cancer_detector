/** Ray-marched CONTINUOUS attribution. It samples model data, never a fake hotspot. */
import * as THREE from "three";
import type { TwinManifest } from "./twinClient";
import { twinAssetUrl } from "./twinClient";
import { VOLUME_VERTEX_SHADER } from "./volumeShaders";

const FRAGMENT = `
precision highp float;
varying vec3 vDirection;
uniform vec3 uCameraLocal;
uniform sampler2D uHeat;
uniform sampler2D uLabels;
uniform vec2 uGrid;
uniform vec2 uTile;
uniform float uSlices;
uniform vec3 uScale;
uniform vec3 uClip;
uniform float uOpacity;
uniform vec4 uLobesA;
uniform float uLobe5;
vec2 uv(float s, vec3 p) {
  vec2 tile=vec2(mod(s,uGrid.x),floor(s/uGrid.x));
  vec2 pixel=vec2(.5)+vec2(p.x,1.-p.z)*(uTile-1.);
  return (tile+pixel/uTile)/uGrid;
}
float heat(vec3 p) {
  float s=p.y*(uSlices-1.); float a=floor(s); float b=min(a+1.,uSlices-1.);
  return mix(texture2D(uHeat,uv(a,p)).r,texture2D(uHeat,uv(b,p)).r,fract(s));
}
vec3 palette(float a) {
  vec3 c0=vec3(27.,62.,159.)/255.; vec3 c1=vec3(0.,167.,192.)/255.;
  vec3 c2=vec3(112.,207.,114.)/255.; vec3 c3=vec3(255.,196.,43.)/255.; vec3 c4=vec3(212.,0.,79.)/255.;
  if(a<.25) return mix(c0,c1,a*4.);
  if(a<.5) return mix(c1,c2,(a-.25)*4.);
  if(a<.75) return mix(c2,c3,(a-.5)*4.);
  return mix(c3,c4,(a-.75)*4.);
}
void main() {
  vec3 dir=normalize(vDirection); vec3 safe=dir;
  if(abs(safe.x)<.000001) safe.x=.000001;
  if(abs(safe.y)<.000001) safe.y=.000001;
  if(abs(safe.z)<.000001) safe.z=.000001;
  vec3 a=(vec3(-.5)-uCameraLocal)/safe; vec3 b=(vec3(.5)-uCameraLocal)/safe;
  vec3 lo=min(a,b),hi=max(a,b);
  float start=max(0.,max(max(lo.x,lo.y),lo.z)); float end=min(min(hi.x,hi.y),hi.z);
  if(start>=end) discard;
  float stepSize=(end-start)/160.;
  float ds=length(dir*uScale)*stepSize;
  vec4 accum=vec4(0.);
  for(int i=0;i<160;i++) {
    vec3 p=uCameraLocal+dir*(start+(float(i)+.5)*stepSize)+.5;
    if(p.x>uClip.x || p.y>uClip.z || p.z<1.-uClip.y) continue;
    float label=floor(texture2D(uLabels,uv(floor(p.y*(uSlices-1.)+.5),p)).r*255.+.5);
    if(label<.5 || label>5.5) continue;
    if((label==1. && uLobesA.x<.5)||(label==2. && uLobesA.y<.5)||(label==3. && uLobesA.z<.5)||(label==4. && uLobesA.w<.5)||(label==5. && uLobe5<.5)) continue;
    float value=heat(p);
    if(value<.01) continue;
    float alpha=1.-exp(-pow(value,1.25)*ds*28.*uOpacity);
    accum.rgb+=(1.-accum.a)*alpha*palette(value);
    accum.a+=(1.-accum.a)*alpha;
    if(accum.a>.97) break;
  }
  if(accum.a<.005) discard;
  gl_FragColor=vec4(accum.rgb/accum.a,accum.a);
}`;

async function scalar(url: string, signal: AbortSignal, labels: boolean) {
  const response = await fetch(url, { signal, cache: "no-store", credentials: "omit" });
  if (!response.ok) throw new Error("No se pudo cargar el mapa continuo local.");
  const blob = URL.createObjectURL(await response.blob());
  try {
    const texture = await new THREE.TextureLoader().loadAsync(blob);
    texture.colorSpace = THREE.NoColorSpace; texture.flipY = false; texture.generateMipmaps = false;
    texture.minFilter = texture.magFilter = labels ? THREE.NearestFilter : THREE.LinearFilter;
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    if (signal.aborted) { texture.dispose(); throw new DOMException("Cancelado", "AbortError"); }
    return texture;
  } finally { URL.revokeObjectURL(blob); }
}

export async function createTwinHeatVolume(manifest: TwinManifest, manifestUrl: string, signal: AbortSignal) {
  const data = manifest.exploration;
  if (!data?.heatmap_available || !data.heatmap_atlas) return null;
  let heat: THREE.Texture<HTMLImageElement> | null = null, labels: THREE.Texture<HTMLImageElement> | null = null;
  try {
    heat = await scalar(twinAssetUrl(manifestUrl,data.heatmap_atlas),signal,false);
    labels = await scalar(twinAssetUrl(manifestUrl,data.labels_atlas),signal,true);
    const [depth, rows, columns] = data.preview_shape_zyx;
    const cols = Math.ceil(Math.sqrt(depth)), tileRows = Math.ceil(depth/cols);
    if (heat.image.width !== cols*columns || heat.image.height !== tileRows*rows ||
        heat.image.width !== labels.image.width || heat.image.height !== labels.image.height) throw new Error("Los atlas del mapa continuo no coinciden con su geometría.");
    const pixels = (texture: THREE.Texture<HTMLImageElement>) => {
      const canvas = document.createElement("canvas"); canvas.width = texture.image.width; canvas.height = texture.image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("No se pudo preparar la selección del mapa continuo.");
      context.drawImage(texture.image,0,0); return context.getImageData(0,0,canvas.width,canvas.height).data;
    };
    const heatValues = pixels(heat), labelValues = pixels(labels), atlasWidth = heat.image.width;
    const [x,y,z] = manifest.extent_xyz_mm, max = Math.max(x,y,z);
    const material = new THREE.ShaderMaterial({ vertexShader: VOLUME_VERTEX_SHADER, fragmentShader: FRAGMENT,
      side: THREE.BackSide, transparent: true, depthWrite: false, toneMapped: false,
      uniforms: { uCameraLocal: { value: new THREE.Vector3() }, uHeat: { value: heat }, uLabels: { value: labels },
        uGrid: { value: new THREE.Vector2(cols,tileRows) }, uTile: { value: new THREE.Vector2(columns,rows) },
        uSlices: { value: depth }, uScale: { value: new THREE.Vector3(x/max,z/max,y/max) },
        uClip: { value: new THREE.Vector3(1,1,1) }, uOpacity: { value: .7 },
        uLobesA: { value: new THREE.Vector4(1,1,1,1) }, uLobe5: { value: 1 } } });
    const geometry = new THREE.BoxGeometry(1,1,1);
    const mesh = new THREE.Mesh(geometry,material); mesh.scale.set(x,z,y); mesh.renderOrder = 3;
    return { mesh, update(camera: THREE.Camera, clipping: number[], opacity: number, scales: number[], visibleLobes: number[]) {
      mesh.scale.set(x*scales[0],z*scales[2],y*scales[1]); mesh.updateMatrixWorld();
      material.uniforms.uCameraLocal.value.copy(camera.position); mesh.worldToLocal(material.uniforms.uCameraLocal.value);
      material.uniforms.uClip.value.fromArray(clipping); material.uniforms.uOpacity.value = opacity;
      material.uniforms.uLobesA.value.set(...visibleLobes.slice(0,4)); material.uniforms.uLobe5.value=visibleLobes[4];
    }, pick(ray: THREE.Ray, clipping: number[], visibleLobes: number[]) {
      // Inspect the SAME atlas along the viewing ray. The chosen point is the
      // strongest attribution along that ray, not a tumor detector or surface guess.
      mesh.updateMatrixWorld(); const localRay=ray.clone().applyMatrix4(mesh.matrixWorld.clone().invert());
      let start=0,end=Infinity;
      for (const axis of ["x","y","z"] as const) {
        const origin=localRay.origin[axis], direction=localRay.direction[axis];
        if (Math.abs(direction)<1e-9) { if (origin<-.5 || origin>.5) return null; continue; }
        const a=(-.5-origin)/direction,b=(.5-origin)/direction;
        start=Math.max(start,Math.min(a,b)); end=Math.min(end,Math.max(a,b));
      }
      if (start>=end || !Number.isFinite(end)) return null;
      let best: { point: THREE.Vector3; label: number; value: number } | null = null;
      for (let i=0;i<256;i++) {
        const p=localRay.at(start+(i+.5)/256*(end-start),new THREE.Vector3()).addScalar(.5);
        if(p.x<0 || p.x>clipping[0] || p.y<0 || p.y>clipping[2] || p.z<1-clipping[1] || p.z>1) continue;
        const ix=Math.round(p.x*(columns-1)),iy=Math.round((1-p.z)*(rows-1)),iz=Math.round(p.y*(depth-1));
        const offset=(((Math.floor(iz/cols)*rows+iy)*atlasWidth)+(iz%cols)*columns+ix)*4;
        const label=labelValues[offset]; if(label<1 || label>5 || !visibleLobes[label-1]) continue;
        const value=heatValues[offset]/255;
        if(value>.01 && (!best || value>best.value)) best={ point:new THREE.Vector3(p.x*x,(1-p.z)*y,p.y*z),label,value };
      }
      return best;
    }, dispose() { heat?.dispose(); labels?.dispose(); geometry.dispose(); material.dispose(); } };
  } catch (error) { heat?.dispose(); labels?.dispose(); throw error; }
}
