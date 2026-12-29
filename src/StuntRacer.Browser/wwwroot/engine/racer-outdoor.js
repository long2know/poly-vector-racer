import { RacerOutdoorMeshes } from './racer-outdoor-meshes.js';
import { joinHorizon } from './racer-outdoor-surfaces.js';

function setReflected(target, [x, y, z]) {
  target.set(x, y, -z);
}

// Outdoor's custom tire effects and traffic glass do not include the depth
// hooks that Three supplies in its standard materials. Keep their own shaders.
function depthShader(source, stage) {
  const chunk = `#include <logdepthbuf_${stage}>`;
  if (source.includes(chunk)) return source;
  const common = stage === 'vertex' && !source.includes('#include <common>') ? '#include <common>\n' : '';
  return `${common}#include <logdepthbuf_pars_${stage}>
    ${source.replace(/\bvoid\s+main\s*\(/, 'void racerMain(')}
    void main() {
      racerMain();
      ${chunk}
    }`;
}

// createWebGL does not expose Three's constructor-only log depth switch.
// Apply the bundled chunks to live geometry, not the far-plane sky. Mirrors
// and reflection probes each need the factor for their own camera.
function depthAdapter(world, root) {
  const modes = new WeakMap(), scale = { value: 0 };
  world.onBeforeRender = (_, __, camera) => { scale.value = 2 / Math.log2(camera.far + 1); };
  function apply(material, log) {
    if (!material?.depthTest || (modes.get(material) ?? false) === log) return;
    if (!modes.has(material)) {
      const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
      material.customProgramCacheKey = () => key;
      material.onBeforeCompile = function(shader, renderer) {
        compile.call(this, shader, renderer);
        if (this.isShaderMaterial) {
          shader.vertexShader = depthShader(shader.vertexShader, 'vertex');
          shader.fragmentShader = depthShader(shader.fragmentShader, 'fragment');
        }
        shader.uniforms.logDepthBufFC = scale;
      };
      material.defines = { ...material.defines };
    }
    if (log) material.defines.USE_LOGARITHMIC_DEPTH_BUFFER = 1;
    else delete material.defines.USE_LOGARITHMIC_DEPTH_BUFFER;
    material.needsUpdate = true;
    modes.set(material, log);
  }
  return log => root.traverseVisible(({ material }) => {
    if (Array.isArray(material)) for (const part of material) apply(part, log);
    else if (material) apply(material, log);
  });
}

export class RacerOutdoorRenderer {
  constructor(GE, gl, assets) {
    this.GE = GE;
    this.gl = gl;
    this.assets = assets;
    this.revision = GE.engineRevision;
  }

  initialize(canvas, sceneKind, quality, sourceFor, { createCityOutdoor, createVehicles, createDetail }) {
    const GE = this.GE, high = quality === 'high';
    if (typeof this.revision !== 'string' || !this.revision) throw new Error('The shared outdoor renderer has no revision.');
    this.sceneKind = sceneKind;
    this.assets.setQuality(high);
    const gl = this.gl;
    this.nativeUnpack = [gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, gl.UNPACK_ALIGNMENT,
      gl.UNPACK_COLORSPACE_CONVERSION_WEBGL].map(key => [key, gl.getParameter(key)]);
    // Three creates 3D placeholders before its first reset. Neither 2D transform is legal there.
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    this.renderer = GE.createWebGL(canvas, true, 1, 1);
    if (this.renderer.getContext() !== this.gl) throw new Error('The shared renderer did not inherit the game context.');
    this.renderer.debug.onShaderError = (gl, program) => {
      throw new Error('The browser could not compile a shared outdoor shader.', { cause: gl.getProgramInfoLog(program) });
    };
    this.canvas = canvas;
    this.width = canvas.width;
    this.height = canvas.height;
    this.world = new GE.Scene();
    this.eye = new GE.PerspectiveCamera();
    this.target = new GE.Vector3();
    const { studio } = GE.createStudio(high);
    this.studio = studio;
    this.world.add(studio.root);
    this.lighting = GE.createOutdoorLighting(this.world, this.renderer, { high, assets: this.assets });
    if (sceneKind === 'drive') {
      this.fill = this.world.children.find(light => light.isHemisphereLight);
      this.dayGround = this.fill?.groundColor.clone();
      this.loopBounce = new GE.Color(2.15, 2.4, 2.75);
    }
    if (sceneKind === 'flight' || sceneKind === 'drive') this.horizon = joinHorizon(this.world);
    this.meshes = new RacerOutdoorMeshes(GE, studio.root, sourceFor, this.renderer, this.lighting, high, this.assets);
    const options = { studio, root: studio.root, high, lighting: this.lighting, assets: this.assets, sourceFor };
    this.city = createCityOutdoor?.(GE, options);
    this.vehicle = createVehicles?.(GE, options);
    this.environment = createDetail(GE, options);
  }

  setQuality(quality) {
    const high = quality === 'high';
    if (this.studio.high === high) return;
    this.studio.high = high;
    this.assets.setQuality(high);
    this.lighting.setQuality(high);
    this.meshes.setQuality(high);
    this.city?.setQuality?.(high);
    this.vehicle?.setQuality?.(high);
    this.environment?.setQuality?.(high);
  }

  resetState() {
    this.renderer.resetState();
    // Three cannot infer that native uploads changed the binding while its own default VAO was current.
    this.gl.bindVertexArray(null);
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, null);
  }

  yieldToNative() {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    if (this.renderer) this.resetState();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.drawBuffers([gl.BACK]);
    gl.readBuffer(gl.BACK);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    for (const [key, value] of this.nativeUnpack ?? []) gl.pixelStorei(key, value);
  }

  replaces(draw) {
    if (this.city?.replaces(draw)) return true;
    if (this.vehicle?.replaces(draw)) {
      this.vehicleReplacedDraws++;
      return true;
    }
    if (this.environment?.replaces(draw)) {
      this.environmentReplacedDraws++;
      return true;
    }
    return false;
  }

  prepare(draws, camera, seconds, outdoorFrame, width, height) {
    const eye = this.eye;
    setReflected(eye.position, camera.eye);
    setReflected(this.target, camera.target);
    setReflected(eye.up, camera.up ?? [0, 1, 0]);
    eye.lookAt(this.target);
    eye.fov = camera.fov * 180 / Math.PI;
    eye.aspect = width / height;
    eye.near = .12;
    eye.far = camera.far ?? 2100;
    eye.updateProjectionMatrix();
    eye.updateMatrixWorld();
    const time = outdoorFrame?.seconds ?? seconds;
    this.fogDistance = camera.fogDistance ?? 920;
    this.lighting.update(eye, this.target, this.fogDistance, time);
    // Adapt Outdoor's existing lower hemisphere as the deck turns away
    // from the sun. Keep daylight, its shadow direction and the sky fixed.
    if (this.fill) {
      const up = outdoorFrame?.track?.isSpatial ? (outdoorFrame.vehicle?.body?.model?.[5] ?? 1) : 1;
      const tilt = Math.min(1, Math.max(0, (.5 - up) / 1.5));
      this.fill.groundColor.copy(this.dayGround).lerp(this.loopBounce, tilt * tilt * (3 - 2 * tilt));
    }
    this.horizon?.();
    this.vehicle?.update(outdoorFrame, eye);
    this.city?.update(outdoorFrame, eye, this.vehicle?.rearViews?.());
    this.environment.update(outdoorFrame, eye);
    this.vehicleReplacedDraws = this.environmentReplacedDraws = 0;
    const vehicle = outdoorFrame?.vehicle;
    if (this.meshes.update(draws, this, outdoorFrame, camera, time) || this.time !== time ||
        this.vehicleStyle !== vehicle?.style || this.mode !== vehicle?.mode) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.logarithmicDepth = Boolean(camera.logarithmicDepth);
    if (this.logarithmicDepth) this.setDepth ??= depthAdapter(this.world, this.studio.root);
    this.setDepth?.(this.logarithmicDepth);
    this.allowSkyOnly = this.sceneKind === 'flight' && outdoorFrame?.flight &&
      (outdoorFrame.flight.mode === 'cockpit' || Boolean(outdoorFrame.world?.atlas));
    this.time = time;
    this.vehicleStyle = vehicle?.style;
    this.mode = vehicle?.mode;
  }

  async warm(draws, camera, seconds, outdoorFrame, width, height, signal) {
    this.prepare(draws, camera, seconds, outdoorFrame, width, height);
    const scale = Math.min(1, 384 / Math.max(width, height));
    const target = new this.GE.WebGLRenderTarget(Math.ceil(width * scale), Math.ceil(height * scale));
    const renderer = this.renderer;
    try {
      await this.GE.warmViewports(renderer, this.world, this.eye, [() => {}], () => {
        if (signal.aborted) return;
        this.resetState();
        const previous = renderer.getRenderTarget();
        try {
          renderer.setRenderTarget(target);
          renderer.shadowMap.needsUpdate = true;
          this.draw(true);
        } finally {
          if (!this.gl.isContextLost()) renderer.setRenderTarget(previous);
          this.yieldToNative();
        }
      }, signal);
    } finally {
      target.dispose();
    }
  }

  draw(requireRacerMeshes = false) {
    this.meshes.drawCalls = 0;
    this.renderer.render(this.world, this.eye);
    // A flight view can legitimately contain just Outdoor sky while Atlas
    // streams its first tiles, or when looking away from the cockpit.
    const { calls, triangles } = this.renderer.info.render;
    const drewDetail = calls > 1 && (this.vehicleReplacedDraws || this.environmentReplacedDraws);
    if (!calls || !triangles || requireRacerMeshes && !this.meshes.drawCalls && !drewDetail && !this.allowSkyOnly) {
      throw new Error('The shared outdoor renderer could not draw the Racer scene.');
    }
  }

  render(draws, camera, seconds, outdoorFrame, width, height) {
    if (this.width !== width || this.height !== height ||
        this.canvas.width !== width || this.canvas.height !== height) {
      // Polygonal may have resized the canvas during warmup without updating Three's drawing-buffer size.
      this.renderer.setSize(width, height, false);
      this.width = width;
      this.height = height;
    }
    this.prepare(draws, camera, seconds, outdoorFrame, width, height);
    this.city?.renderReflections(this.renderer, this.world, outdoorFrame);
    this.vehicle?.renderMirrors?.(this.renderer, this.world, this.time, outdoorFrame?.phase !== 'racing');
    this.draw();
    this.hasRendered = true;
  }

  diagnostics() {
    if (!this.hasRendered) return null;
    const { calls, triangles } = this.renderer.info.render;
    const eye = this.eye;
    return {
      engineDrawCalls: calls, engineMeshDrawCalls: this.meshes.drawCalls, engineTriangles: triangles,
      engineCamera: { eye: eye.position.toArray(), target: this.target.toArray(), up: eye.up.toArray(),
        fov: eye.fov, near: eye.near, far: eye.far, aspect: eye.aspect, fogDistance: this.fogDistance,
        logarithmicDepth: this.logarithmicDepth, mapRoads: this.meshes.mapRoads },
      outdoor: {
        active: true, seconds: this.time, ...this.city?.diagnostics(),
        vehicle: this.vehicle ? { style: this.vehicleStyle, mode: this.mode, ...this.vehicle.diagnostics?.() } : null,
        environment: { kind: this.sceneKind, ...this.environment.diagnostics?.() },
        vehicleReplacedDraws: this.vehicleReplacedDraws, environmentReplacedDraws: this.environmentReplacedDraws,
      },
    };
  }

  dispose() {
    // Three r183's shared BRDF texture retains each renderer's dispose listener.
    // Release it once, before disposing the materials removes their uniforms.
    let lut;
    this.world?.traverse(({ material }) => {
      if (lut || !material) return;
      for (const item of Array.isArray(material) ? material : [material]) {
        if (!item) continue;
        const texture = this.renderer.properties?.get(item)?.uniforms?.dfgLUT?.value;
        if (texture?.name === 'DFG_LUT') { lut = texture; break; }
      }
    });
    lut?.dispose();
    this.vehicle?.dispose();
    this.environment?.dispose();
    this.city?.dispose();
    this.meshes?.dispose();
    this.lighting?.dispose();
    this.assets.dispose();
    this.world?.clear();
    this.yieldToNative();
    this.renderer?.dispose();
  }
}
