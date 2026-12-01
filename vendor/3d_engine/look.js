/**
 * The look: post-processing that takes a lit scene to a finished frame (ambient occlusion, bloom, tone output, a colour
 * grade with vignette, anti-aliasing). Settings live in LOOK; a game can pass its own grade.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

export const LOOK = {
  ao: { radius: 1.4, distanceExponent: 1.6, thickness: 2.5, scale: 3.2, distanceFallOff: 1.0, samples: 16 },
  bloom: { strength: 0.18, radius: 0.5, threshold: 0.92 },
  grade: { sat: 1.08, contrast: 1.06, warm: 0.03, vig: 0.28 },
};

export const GradeShader = {
  uniforms: { tDiffuse: { value: null }, sat: { value: 1 }, contrast: { value: 1 }, warm: { value: 0 }, vig: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float sat, contrast, warm, vig; varying vec2 vUv;
  void main(){ vec4 c=texture2D(tDiffuse,vUv); vec3 x=c.rgb; float l=dot(x,vec3(0.2126,0.7152,0.0722));
    x=mix(vec3(l),x,sat); x=(x-0.5)*contrast+0.5; x+=vec3(warm,warm*0.4,-warm);
    float d=distance(vUv,vec2(0.5)); x*=1.0-vig*smoothstep(0.35,0.85,d); gl_FragColor=vec4(clamp(x,0.0,1.0),c.a);} `,
};

/** A composer for scene + camera at w x h device pixels. o.ao: false to skip AO (phones, orthographic cameras). */
export function makeComposer(renderer, scene, camera, w, h, o = {}, look = LOOK) {
  const comp = new EffectComposer(renderer);
  comp.addPass(new RenderPass(scene, camera));
  if (o.ao !== false) {
    const ao = new GTAOPass(scene, camera, w, h);
    ao.updateGtaoMaterial(look.ao);
    ao.blendIntensity = 1.0; if (o.aoOut) ao.output = GTAOPass.OUTPUT[o.aoOut]; comp.addPass(ao); comp.ao = ao;
  }
  comp.addPass(new UnrealBloomPass(new THREE.Vector2(w, h), look.bloom.strength, look.bloom.radius, look.bloom.threshold));
  comp.addPass(new OutputPass());
  const grade = new ShaderPass(GradeShader); for (const k of Object.keys(look.grade)) grade.uniforms[k].value = look.grade[k]; comp.addPass(grade);
  comp.addPass(new SMAAPass(w, h));
  return comp;
}
