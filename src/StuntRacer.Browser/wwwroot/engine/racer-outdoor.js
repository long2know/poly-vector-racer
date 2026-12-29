import { RacerOutdoorMeshes } from './racer-outdoor-meshes.js';

function setReflected(target, [x, y, z]) {
  target.set(x, y, -z);
}

export class RacerOutdoorRenderer {
  constructor(GE, gl) {
    this.GE = GE;
    this.gl = gl;
    this.revision = GE.engineRevision;
  }

  initialize(canvas, sceneKind, quality, sourceFor, createCityOutdoor) {
    const GE = this.GE, high = quality === 'high';
    if (typeof this.revision !== 'string' || !this.revision) throw new Error('The shared outdoor renderer has no revision.');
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
    this.lighting = GE.createOutdoorLighting(this.world, this.renderer, { high, shadowRadius: sceneKind === 'meridian' ? 135 : 175 });
    this.meshes = new RacerOutdoorMeshes(GE, studio.root, sourceFor, this.renderer, this.lighting, high);
    this.outdoor = createCityOutdoor?.(GE, { studio, root: studio.root, high, lighting: this.lighting });
  }

  setQuality(quality) {
    const high = quality === 'high';
    if (this.studio.high === high) return;
    this.studio.high = high;
    this.lighting.setQuality(high);
    this.meshes.setQuality(high);
    this.outdoor?.setQuality?.(high);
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
    this.lighting.update(eye, this.target, camera.fogDistance ?? 920, time);
    this.outdoor?.update(outdoorFrame, eye);
    if (this.meshes.update(draws, this.outdoor) || this.outdoor && this.time !== time) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.time = time;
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
    if (this.renderer.info.render.calls === 0 || requireRacerMeshes && this.meshes.drawCalls === 0) {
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
    this.outdoor?.renderReflections(this.renderer, this.world, outdoorFrame);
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
        fov: eye.fov, near: eye.near, far: eye.far, aspect: eye.aspect },
      outdoor: this.outdoor?.diagnostics?.() ?? null,
    };
  }

  dispose() {
    this.outdoor?.dispose();
    this.meshes?.dispose();
    this.lighting?.dispose();
    this.world?.clear();
    this.yieldToNative();
    this.renderer?.dispose();
  }
}
