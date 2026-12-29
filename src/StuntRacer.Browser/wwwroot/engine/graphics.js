import { cross, identity, lookAt, multiply, normalize, orthographic, perspective, scale, sub } from './math.js';
import { RacerOutdoorRenderer } from './racer-outdoor.js';

// Low nibble is the original shader class; high nibble is a Realistic-only finish.
export const surfaceFinish = Object.freeze({
  terrain: 16, facade: 32, metalFacade: 34, roof: 48, metalRoof: 50,
  glass: 66, vehiclePaint: 82, concrete: 96, metalConcrete: 98,
});

const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 color;
layout(location=3) in float material;
uniform mat4 model, viewProjection, lightProjection;
out vec3 worldPosition, worldNormal, surfaceColor;
out vec4 shadowPosition;
flat out float surfaceMaterial;
#ifdef FLIGHT_DEPTH
out float viewDepth;
#endif
void main() {
  vec4 world = model * vec4(position,1.0);
  worldPosition=world.xyz; worldNormal=mat3(model)*normal;
  surfaceColor=color;
#ifdef REALISTIC
  surfaceMaterial=material;
#else
  surfaceMaterial=mod(material,16.0);
#endif
  shadowPosition=lightProjection*world;
  gl_Position=viewProjection*world;
#ifdef FLIGHT_DEPTH
  viewDepth=gl_Position.w;
#endif
}`;

const fragment = `#version 300 es
precision highp float;
in vec3 worldPosition, worldNormal, surfaceColor;
in vec4 shadowPosition;
flat in float surfaceMaterial;
uniform vec3 eye, sun;
uniform sampler2D shadowMap;
uniform float shadowTexel, opacity, fogDistance, worldTime;
uniform bool softShadows, mapRoads;
out vec4 pixel;
#ifdef FLIGHT_DEPTH
in float viewDepth;
uniform float logDepthScale;
#endif
float hash(vec2 p) {
  uvec2 q=uvec2(ivec2(p));
  uint h=q.x*1664525u+q.y*1013904223u;
  h=(h^(h>>16u))*2246822519u;
  h=(h^(h>>13u))*3266489917u;
  return float((h^(h>>16u))&0x00ffffffu)/16777215.0;
}
#ifdef FLIGHT_DEPTH
// Periodic cells keep the asphalt fixed when the world origin rebases by 2048 m.
float pavementHash(vec2 p) {
  // The shifts and multipliers require 32-bit integers; fragment int defaults to mediump.
  highp uvec2 q=uvec2(mod(p,256.0));
  highp uint h=q.x*1664525u+q.y*1013904223u;
  h=(h^(h>>16u))*2246822519u;
  h=(h^(h>>13u))*3266489917u;
  return float((h^(h>>16u))&0x00ffffffu)/16777215.0;
}
float pavementNoise(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(pavementHash(i),pavementHash(i+vec2(1,0)),f.x),
    mix(pavementHash(i+vec2(0,1)),pavementHash(i+vec2(1,1)),f.x),f.y);
}
#endif
float shadow(vec3 n) {
  vec3 p=shadowPosition.xyz/shadowPosition.w*.5+.5;
  if(p.x<0.0||p.y<0.0||p.x>1.0||p.y>1.0||p.z>1.0) return 1.0;
  float bias=max(.0004,.0015*(1.0-max(dot(n,sun),0.0))), result=0.0;
  if(!softShadows) return p.z-bias<=texture(shadowMap,p.xy).r?1.0:.34;
  for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++)
    result+=p.z-bias<=texture(shadowMap,p.xy+vec2(x,y)*shadowTexel).r?1.0:.0;
  return .34+.66*result/9.0;
}
void main() {
#ifdef FLIGHT_DEPTH
  gl_FragDepth=log2(1.0+viewDepth)*logDepthScale;
#endif
  vec3 n=normalize(worldNormal), base=surfaceColor;
  bool water=surfaceMaterial>4.5&&surfaceMaterial<5.5;
  bool road=surfaceMaterial>5.5&&surfaceMaterial<11.5;
  if(water) {
    float a=worldPosition.x*.021+worldTime*.7, b=worldPosition.z*.017-worldTime*.5;
    n=normalize(n+vec3(cos(a)*.045,0.0,sin(b)*.045));
    base*=.94+.045*sin(a+b);
  }
  if(road&&mapRoads) {
    float kind=mod(surfaceMaterial-6.0,3.0);
    base=kind<.5?vec3(.17,.48,.8):kind<1.5?vec3(.94,.59,.22):vec3(.83,.86,.79);
  }
  if(road||(surfaceMaterial>.5&&surfaceMaterial<1.5)) {
    float grain=hash(floor(worldPosition.xz*31.0));
    float detail=1.0-smoothstep(.025,.12,length(fwidth(worldPosition.xz)));
    base*=.98+(grain-.5)*.12*detail;
    base+=.004*sin(worldPosition.x*.7)*sin(worldPosition.z*.63);
  }
  if(surfaceMaterial>2.5&&surfaceMaterial<3.5) {
    float patches=sin(worldPosition.x*.019)*sin(worldPosition.z*.024);
    base*=.93+.12*patches+.04*hash(floor(worldPosition.xz*.7));
  }
  float sheen=.09;
#ifdef FLIGHT_DEPTH
  if(surfaceMaterial>11.5&&surfaceMaterial<12.5) {
    vec2 p=worldPosition.xz;
    float footprint=length(fwidth(p));
    float patches=pavementNoise(p*.125)-.5;
    float wear=pavementNoise(p*2.0)-.5;
    float gravel=pavementHash(floor(p*16.0))-.5;
    base*=1.0+.32*patches+.24*wear*(1.0-smoothstep(.15,.55,footprint))
      +.30*gravel*(1.0-smoothstep(.04,.18,footprint));
    sheen=.017;
  }
  if(surfaceMaterial>13.5&&surfaceMaterial<15.5)
    base*=.93+.13*pavementNoise(worldPosition.xz*.5);
#endif
  vec3 view=normalize(eye-worldPosition);
  float diffuse=max(dot(n,sun),0.0), visibility=shadow(n);
  vec3 ambient=mix(vec3(.21,.24,.25),vec3(.48,.57,.62),n.y*.5+.5);
  vec3 lit=base*(ambient+vec3(1.0,.88,.71)*diffuse*visibility*1.02);
  float metallic=water?.65:step(1.5,surfaceMaterial)*(1.0-step(2.5,surfaceMaterial));
  float spec=pow(max(dot(n,normalize(sun+view)),0.0),mix(22.0,88.0,metallic));
  lit+=vec3(1.0,.89,.76)*spec*mix(sheen,.5,metallic)*visibility;
  if(surfaceMaterial>3.5&&surfaceMaterial<4.5) lit=base*1.8;
  float fog=1.0-exp(-pow(length(eye-worldPosition)/fogDistance,1.6));
  lit=mix(lit,vec3(.65,.74,.76),fog);
  lit=lit*(2.51*lit+.03)/(lit*(2.43*lit+.59)+.14);
  pixel=vec4(pow(clamp(lit,0.0,1.0),vec3(.9)),opacity);
}`;

const shadowVertex = `#version 300 es
layout(location=0) in vec3 position;
uniform mat4 model, lightProjection;
void main(){ gl_Position=lightProjection*model*vec4(position,1.0); }`;
const shadowFragment = `#version 300 es
precision highp float;
void main(){}`;
const skyVertex = `#version 300 es
out vec2 uv;
void main(){
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  uv=p*2.0-1.0; gl_Position=vec4(uv,1.0,1.0);
}`;
const skyFragment = `#version 300 es
precision highp float;
in vec2 uv;
uniform vec3 forward, right, up, sun;
uniform float aspect, lens, time;
out vec4 pixel;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
    mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
}
void main(){
  vec3 ray=normalize(forward+right*uv.x*aspect*lens+up*uv.y*lens);
  float h=pow(max(ray.y,0.0),.55);
  vec3 col=mix(vec3(.75,.82,.81),vec3(.24,.50,.66),h);
  float glow=pow(max(dot(ray,sun),0.0),12.0);
  col+=vec3(.26,.17,.065)*glow;
  col=mix(col,vec3(1.0,.95,.77),smoothstep(.9994,.9997,dot(ray,sun)));
  if(ray.y>.025){
    vec2 p=ray.xz/(ray.y+.12)*1.5+vec2(time*.004,0.0);
    float cloud=noise(p)*.57+noise(p*2.03)*.28+noise(p*4.1)*.15;
    float amount=smoothstep(.57,.74,cloud)*smoothstep(.02,.2,ray.y)*.65;
    col=mix(col,vec3(.93,.94,.9),amount);
  }
  pixel=vec4(col,1.0);
}`;

const daylight = `
// Lighting, reflected sky and aerial perspective share linear scene units.
vec3 displayColor(vec3 linearColor) {
  vec3 c=max(linearColor,0.0);
  vec3 mapped=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14);
  return sqrt(clamp(mapped,0.0,1.0));
}
vec3 atmosphere(vec3 ray, vec3 sunDirection) {
  float height=max(ray.y,0.0);
  vec3 blue=mix(vec3(.12,.29,.54),vec3(.035,.14,.36),sqrt(height));
  float haze=exp2(-height*10.0);
  float forwardGlow=pow(max(dot(ray,sunDirection),0.0),8.0);
  return mix(blue,vec3(.55,.65,.71),haze)+vec3(.36,.21,.08)*forwardGlow;
}`;

const materialNoise = `
float cellNoise(vec2 cell) {
  uvec2 q=uvec2(ivec2(cell)&ivec2(255));
  uint h=q.x*1664525u+q.y*1013904223u;
  h=(h^(h>>16u))*2246822519u;
  h=(h^(h>>13u))*3266489917u;
  return float((h^(h>>16u))&0x00ffffffu)/16777215.0;
}
float valueNoise(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(cellNoise(i),cellNoise(i+vec2(1,0)),f.x),
    mix(cellNoise(i+vec2(0,1)),cellNoise(i+vec2(1,1)),f.x),f.y);
}
float detailWeight(float footprint) { return 1.0-smoothstep(.15,.8,footprint); }
float detailNoise(vec2 p, float footprint) {
  if(footprint>=.8) return 0.0;
  return (valueNoise(p)-.5)*detailWeight(footprint);
}
float aggregate(vec2 p, float footprint) {
  if(footprint>=.8) return 0.0;
  return (cellNoise(floor(p))-.5)*detailWeight(footprint);
}`;

// 256 noise cells per octave; this macro octave and the wrapped atlas share a
// 65536 m period. Finer octaves divide the 2048 m rebase interval exactly.
const terrainPatternPeriod = 65536;
const realisticFragment = `#version 300 es
precision highp float;
precision highp int;
in vec3 worldPosition, worldNormal, surfaceColor;
in vec4 shadowPosition;
flat in float surfaceMaterial;
uniform vec3 eye, sun;
uniform vec2 terrainOrigin;
uniform sampler2D shadowMap;
uniform float shadowTexel, opacity, fogDistance, worldTime;
uniform bool softShadows, mapRoads;
out vec4 pixel;
#ifdef FLIGHT_DEPTH
in float viewDepth;
uniform float logDepthScale;
#endif
${daylight}
${materialNoise}

float sunVisibility(vec3 n) {
  vec3 p=shadowPosition.xyz/shadowPosition.w*.5+.5;
  vec2 edge=min(p.xy,1.0-p.xy);
  if(min(edge.x,edge.y)<0.0||p.z<0.0||p.z>1.0) return 1.0;
  float reference=p.z-max(.0004,.0015*(1.0-max(dot(n,sun),0.0)));
  float visibility;
  if(softShadows) {
    // Bilinear comparison, not interpolation of the blocker depths.
    vec2 grid=p.xy/shadowTexel-.5, f=fract(grid);
    vec2 anchor=(floor(grid)+.5)*shadowTexel;
    float a=step(reference,texture(shadowMap,anchor).r);
    float b=step(reference,texture(shadowMap,anchor+vec2(shadowTexel,0)).r);
    float c=step(reference,texture(shadowMap,anchor+vec2(0,shadowTexel)).r);
    float d=step(reference,texture(shadowMap,anchor+vec2(shadowTexel)).r);
    visibility=mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
  } else visibility=step(reference,texture(shadowMap,p.xy).r);
  return mix(1.0,visibility,smoothstep(0.0,.045,min(edge.x,edge.y)));
}

void main() {
#ifdef FLIGHT_DEPTH
  gl_FragDepth=log2(1.0+viewDepth)*logDepthScale;
#endif
  int material=int(surfaceMaterial), finish=material>>4, legacy=material&15;
  bool water=legacy==5, road=legacy>=6&&legacy<=11, route=road&&mapRoads;
  vec3 n=normalize(worldNormal), base=surfaceColor;
  vec3 delta=eye-worldPosition;
  float distanceToEye=length(delta);
  vec3 view=delta/max(distanceToEye,.001);
  vec2 p=worldPosition.xz;
  vec3 footprint=fwidth(worldPosition);
  float groundPixel=max(footprint.x,footprint.z);
  // Meter-scale projection along the dominant wall/road axis, without a UV buffer.
  bool xFace=abs(n.x)>abs(n.z);
  vec2 vertical=vec2(xFace?p.y:p.x,worldPosition.y);
  float verticalPixel=max(xFace?footprint.z:footprint.x,footprint.y);
  float gloss=18.0, specular=.035, reflection=0.0;

  if(route) {
    int kind=(legacy-6)%3;
    base=kind==0?vec3(.17,.48,.8):kind==1?vec3(.94,.59,.22):vec3(.83,.86,.79);
  } else if(water) {
    // Wave frequencies are integral cycles per origin interval; only shading moves.
    vec2 cycles=vec2(dot(p,vec2(.03125,.0625)),dot(p,vec2(-.125,.03125)));
    vec2 waves=cos(6.2831853*fract(cycles+worldTime*vec2(.21,-.31)));
    float wind=waves.x*detailWeight(groundPixel*.07);
    float ripples=waves.y*detailWeight(groundPixel*.14);
    n=normalize(vec3(wind*.09-ripples*.065,max(.4,abs(n.y)),wind*.16+ripples*.035));
    base*=vec3(.40,.48,.56)*(1.0+.12*wind);
    reflection=.64;
    gloss=76.0; specular=.42;
  } else if(road||legacy==1||legacy==12) {
    bool steep=abs(n.y)<.56;
    vec2 q=steep?vertical:p;
    float size=steep?verticalPixel:groundPixel;
    float repairs=detailNoise(q*.125,size*.125);
    float wear=detailNoise(q*2.0,size*2.0);
    float stone=aggregate(q*16.0,size*16.0);
    base*=.69+.36*repairs+.18*wear+.34*stone;
    specular=.014;
  } else if(finish==2) {
    // Existing wall polygons carry recessed-looking, shaded bays, not new windows or geometry.
    vec2 cells=vertical*vec2(.5,.25);
    float filtered=detailWeight(verticalPixel*.5);
    if(filtered>0.0) {
      vec2 f=fract(cells), margin=min(f,1.0-f);
      float cool=smoothstep(.02,.17,base.b-base.r);
      vec2 frame=vec2(mix(.23,.095,cool),mix(.23,.16,cool));
      vec2 aa=clamp(verticalPixel*vec2(.22,.11),.008,.19);
      vec2 aperture=smoothstep(frame-aa,frame+aa,margin);
      float recess=aperture.x*aperture.y;
      float sill=smoothstep(.0,.038+aa.y,abs(f.y-(frame.y-.05)));
      float pane=cellNoise(floor(cells)+vec2(xFace?67.0:0.0,0.0));
      base*=mix(1.0,.76+.24*sill,filtered);
      base*=mix(1.0,.28+.30*pane,recess*filtered);
      reflection=recess*filtered*mix(.29,.48,cool);
      gloss=54.0;
    }
    specular=.025+reflection*.12;
  } else if(finish==3||finish==6||legacy==14) {
    bool top=abs(n.y)>.58;
    vec2 q=top?p:vertical;
    float size=top?groundPixel:verticalPixel;
    float stains=detailNoise(q*.25,size*.25), sand=aggregate(q*8.0,size*8.0);
    float joint=0.0;
    if(top&&finish!=3&&size<1.6) {
      vec2 cell=abs(fract(q*vec2(.5,.25)+.5)-.5);
      vec2 line=1.0-smoothstep(vec2(.006),vec2(.012)+size*vec2(.26,.13),cell);
      joint=max(line.x,line.y)*detailWeight(size*.5);
    }
    base*=.96+.29*stains+.15*sand-.17*joint;
    specular=.024;
  } else if(finish==1||legacy==3||legacy==15) {
    float region=detailNoise((p+terrainOrigin)/256.0,groundPixel/256.0);
    float vegetation=detailNoise((p+terrainOrigin)/16.0,groundPixel/16.0);
    float soil=softShadows?detailNoise(p*2.0,groundPixel*2.0):0.0;
    base*=1.0+.26*region+.32*vegetation+.19*soil;
    specular=.012;
  } else if(finish==4) {
    base*=.56;
    reflection=.54;
    gloss=104.0; specular=.29;
  } else if(finish==5) {
    reflection=.23;
    gloss=88.0; specular=.22;
  } else if(legacy==2) {
    reflection=.095;
    gloss=57.0; specular=.14;
  } else if(legacy==13) {
    base*=1.0+.08*aggregate(p*8.0,groundPixel*8.0);
  }

  vec3 lit;
  if(legacy==4) lit=base*1.65;
  else {
    float noL=max(dot(n,sun),0.0);
    float visibility=noL>0.0?sunVisibility(n):1.0;
    vec3 fill=mix(vec3(.135,.119,.105),vec3(.27,.34,.45),clamp(n.y*.5+.5,0.0,1.0));
    vec3 beam=vec3(1.0,.92,.78)*noL*visibility;
    lit=base*(fill+beam*1.04);
    if(route) lit=base*.83+lit*.23;
    else {
      vec3 halfVector=sun+view;
      float highlight=pow(max(dot(n,halfVector*inversesqrt(max(dot(halfVector,halfVector),.0001))),0.0),gloss);
      lit+=beam*highlight*specular;
      if(reflection>0.0) {
        vec3 ray=reflect(-view,n);
        float grazing=1.0-clamp(dot(n,view),0.0,1.0);
        float fresnel=grazing*grazing;
        fresnel*=fresnel*grazing;
        vec3 reflected=mix(vec3(.10,.095,.082),atmosphere(ray,sun),smoothstep(-.16,.025,ray.y));
        float amount=water?mix(.035,reflection,fresnel):reflection*mix(.38,1.0,fresnel);
        lit=mix(lit,reflected,amount);
      }
    }
  }
  float skyward=1.0-smoothstep(.0,.42,abs(view.y));
  float aerial=pow(distanceToEye/fogDistance,1.55)*(1.08+.36*skyward);
  float lowMist=.14*skyward*smoothstep(180.0,2600.0,distanceToEye)
    *(1.0-smoothstep(70.0,1600.0,max(eye.y,worldPosition.y)));
  lit=mix(atmosphere(-view,sun),lit,exp2(-aerial)*(1.0-lowMist));
  pixel=vec4(displayColor(lit),opacity);
}`;

const realisticSky = `#version 300 es
precision highp float;
precision highp int;
in vec2 uv;
uniform vec3 forward, right, up, sun;
uniform float aspect, lens, time;
uniform bool softShadows;
out vec4 pixel;
${daylight}
${materialNoise}
void main() {
  vec3 ray=normalize(forward+right*uv.x*aspect*lens+up*uv.y*lens);
  vec3 color=atmosphere(ray,sun);
  float sunward=max(dot(ray,sun),0.0);
  if(ray.y>.025) {
    vec2 p=ray.xz/(ray.y+.21)*vec2(3.1,4.7)+vec2(time*.009,time*.003);
    float cloud=.69*valueNoise(p)+.31*valueNoise(p*2.07+vec2(4.1,1.7));
    if(softShadows) cloud+=.075*(valueNoise(p*5.13)-.5);
    float cover=smoothstep(.54,.77,cloud)*smoothstep(.025,.19,ray.y);
    vec3 vapor=mix(vec3(.55,.62,.68),vec3(1.26,1.18,1.05),smoothstep(.43,.88,cloud)+.12*sunward);
    color=mix(color,vapor,cover*.88);
  }
  float glow=pow(sunward,96.0), disk=smoothstep(.99970,.99989,sunward);
  color+=vec3(.54,.36,.16)*glow+vec3(3.8,3.2,2.5)*disk;
  pixel=vec4(displayColor(color),1.0);
}`;

const sceneUniforms = ['model', 'viewProjection', 'lightProjection', 'eye', 'sun', 'shadowMap', 'shadowTexel',
  'softShadows', 'opacity', 'fogDistance', 'worldTime', 'logDepthScale', 'mapRoads'];
const skyUniforms = ['forward', 'right', 'up', 'sun', 'aspect', 'lens', 'time'];

function program(gl, vs, fs, names, define) {
  const shaders = [];
  let handle;
  try {
    for (const [type, source, stage] of [[gl.VERTEX_SHADER, vs, 'vertex'], [gl.FRAGMENT_SHADER, fs, 'fragment']]) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error(`WebGL could not allocate a ${stage} shader.`);
      shaders.push(shader);
      gl.shaderSource(shader, define ? source.replace('\n', `\n#define ${define}\n`) : source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(`WebGL ${stage} shader compilation failed: ${gl.getShaderInfoLog(shader)}`);
      }
    }
    handle = gl.createProgram();
    if (!handle) throw new Error('WebGL could not allocate a program.');
    for (const shader of shaders) gl.attachShader(handle, shader);
    gl.linkProgram(handle);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
      throw new Error(`WebGL shader linking failed: ${gl.getProgramInfoLog(handle)}`);
    }
    for (const shader of shaders) gl.detachShader(handle, shader);
    return { handle, uniforms: Object.fromEntries(names.map(name => [name, gl.getUniformLocation(handle, name)])) };
  } catch (error) {
    if (handle) gl.deleteProgram(handle);
    throw error;
  } finally {
    for (const shader of shaders) gl.deleteShader(shader);
  }
}

function deletePrograms(gl, programs) {
  const handles = programs.filter(Boolean).map(p => p.handle);
  if (!handles.length || gl.isContextLost()) return;
  if (handles.includes(gl.getParameter(gl.CURRENT_PROGRAM))) gl.useProgram(null);
  for (const handle of handles) gl.deleteProgram(handle);
}

export class Geometry {
  vertices = [];

  triangle(a, b, c, color, material = 0) {
    const normal = normalize(cross(sub(b, a), sub(c, a)));
    for (const point of [a, b, c]) this.vertices.push(...point, ...normal, ...color, material);
  }

  quad(a, b, c, d, color, material = 0) {
    this.triangle(a, b, c, color, material);
    this.triangle(a, c, d, color, material);
  }
}

function compactVertices(vertices) {
  // Keep the 12-byte position unchanged; the rest of the stride is lighting data and padding.
  const buffer = new ArrayBuffer(vertices.length / 10 * 24);
  const positions = new Float32Array(buffer), normals = new Int16Array(buffer), bytes = new Uint8Array(buffer);
  for (let i = 0, j = 0; i < vertices.length; i += 10, j += 24) {
    for (let k = 0; k < 3; k++) {
      positions[j / 4 + k] = vertices[i + k];
      normals[j / 2 + 6 + k] = Math.round(vertices[i + 3 + k] * 32767);
      bytes[j + 18 + k] = Math.round(vertices[i + 6 + k] * 255);
    }
    bytes[j + 21] = vertices[i + 9];
  }
  return buffer;
}

function retryableImport(path) {
  let module, retry = 0;
  return () => module ??= import(retry ? `${path}?retry=${retry}` : path).catch(error => {
    module = null;
    retry++;
    throw error;
  });
}

const loadOutdoor = retryableImport('./game-engine/outdoor.js');
const loadVehicles = retryableImport('./racer-vehicles.js');
const loadFoundry = retryableImport('./foundry-detail.js');
const loadMeridian = retryableImport('./meridian-detail.js');
const loadCity = retryableImport('./city-outdoor.js');
const outdoorWarmups = new WeakMap();

export class Graphics {
  #style = 'polygonal';
  meshes = new Set();
  meshBytes = 0;
  completedFrames = 0;
  submittedFrames = 0;
  skippedFrames = 0;
  gpuMilliseconds = null;
  pending = [];
  query = null;
  quality = 'high';
  sun = normalize([-0.5, 0.83, -0.3]);
  engineRenderCalls = 0;

  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is required. Enable hardware acceleration or use a WebGL2-capable browser.');
    this.gl = gl;
    try {
      this.scene = program(gl, vertex, fragment, sceneUniforms);
      this.flightScene = program(gl, vertex, fragment, sceneUniforms, 'FLIGHT_DEPTH');
      this.depth = program(gl, shadowVertex, shadowFragment, ['model', 'lightProjection']);
      this.sky = program(gl, skyVertex, skyFragment, skyUniforms);
      this.emptyVao = gl.createVertexArray();
      if (!this.emptyVao) throw new Error('WebGL could not allocate the sky vertex array.');
      this.timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      this.device = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      this.onContextLost = () => this.dispose();
      canvas.addEventListener('webglcontextlost', this.onContextLost);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  get style() {
    return this.#style;
  }

  setOutdoorScene(kind) {
    this.outdoorScene = kind;
    this.meshSources = kind ? new Map() : null;
  }

  get renderBackend() {
    return this.disposed ? null : this.outdoor ? 'game-engine' : this.realistic ? 'local-realistic' : 'polygonal';
  }

  diagnostics() {
    return {
      renderBackend: this.renderBackend, engineRevision: this.outdoor?.revision ?? null,
      engineRenderCalls: this.engineRenderCalls, engineLoading: Boolean(this.outdoorRequest),
      ...(this.outdoor?.diagnostics() ?? {
        engineDrawCalls: 0, engineMeshDrawCalls: 0, engineTriangles: 0, engineCamera: null, outdoor: null,
      }),
    };
  }

  setStyle(style) {
    if (style !== 'polygonal' && style !== 'realistic') throw new Error(`Unknown graphics style: ${String(style)}`);
    const gl = this.gl;
    if (gl.isContextLost()) throw new Error('The WebGL context was lost. Reload to recreate GPU resources.');
    if (this.disposed) throw new Error('The graphics renderer was disposed.');
    if (style === 'polygonal') this.cancelOutdoorRequest();
    if (style === this.#style) return;
    if (style === 'realistic' && this.outdoorScene) return this.requestOutdoor();
    if (style === 'realistic') {
      const variants = {};
      const uniforms = [...sceneUniforms, 'terrainOrigin'];
      let stage = 'scene';
      try {
        variants.scene = program(gl, vertex, realisticFragment, uniforms, 'REALISTIC');
        stage = 'logarithmic depth';
        variants.flightScene = program(gl, vertex, realisticFragment, uniforms, 'REALISTIC\n#define FLIGHT_DEPTH');
        stage = 'sky';
        variants.sky = program(gl, skyVertex, realisticSky, [...skyUniforms, 'softShadows']);
        if (gl.isContextLost()) throw new Error('The WebGL context was lost.');
      } catch (error) {
        deletePrograms(gl, Object.values(variants));
        throw new Error(`Could not enable Realistic graphics (${stage}): ${error.message}`, { cause: error });
      }
      this.realistic = variants;
    } else {
      this.outdoor?.dispose();
      this.outdoor = null;
      this.engineOwnsGL = false;
      deletePrograms(gl, Object.values(this.realistic ?? {}));
      this.realistic = null;
    }
    this.#style = style;
    this.gpuMilliseconds = null;
  }

  requestOutdoor() {
    if (this.outdoorRequest) return this.outdoorRequest.promise;
    const request = { abort: new AbortController() };
    request.promise = new Promise((resolve, reject) => Object.assign(request, { resolve, reject }));
    this.outdoorRequest = request;
    const meridian = this.outdoorScene === 'meridian';
    Promise.all([loadOutdoor(), loadVehicles(), meridian ? loadMeridian() : loadFoundry(), meridian ? loadCity() : null])
      .then(async ([GE, vehicles, detail, city]) => {
        if (this.outdoorRequest !== request) return;
        const createDetail = meridian ? detail.createMeridianDetail : detail.createFoundryDetail;
        if (typeof vehicles.createRacerVehicles !== 'function' || typeof createDetail !== 'function' ||
            (meridian && typeof city?.createCityOutdoor !== 'function')) throw new Error('Incomplete outdoor scene adapter.');
        // Only hand over the context on a live frame after all CPU-side image decoding has finished.
        const assets = await GE.loadOutdoorAssets(this.quality === 'high', request.abort.signal);
        if (this.outdoorRequest !== request) return assets.dispose();
        request.modules = { GE, assets, createDetail, createVehicles: vehicles.createRacerVehicles,
          createCityOutdoor: city?.createCityOutdoor };
      }).catch(error => {
        if (this.outdoorRequest !== request) return;
        this.outdoorRequest = null;
        request.reject(error);
      });
    return request.promise;
  }

  cancelOutdoorRequest() {
    const request = this.outdoorRequest;
    if (!request) return;
    this.outdoorRequest = null;
    request.abort.abort();
    request.modules?.assets.dispose();
    request.resolve(false);
  }

  async warmOutdoor(request, draws, camera, seconds, outdoorFrame, width, height) {
    const gl = this.gl, modules = request.modules;
    const outdoor = new RacerOutdoorRenderer(modules.GE, gl, modules.assets);
    request.modules = null; // The preparing renderer now owns and disposes the decoded assets.
    outdoorWarmups.set(gl, request);
    try {
      let preparation;
      try {
        outdoor.initialize(this.canvas, this.outdoorScene, this.quality, mesh => this.meshSources.get(mesh), modules);
        preparation = outdoor.warm(draws, camera, seconds, outdoorFrame, width, height, request.abort.signal);
      } finally {
        outdoor.yieldToNative();
      }
      await preparation;
      if (this.outdoorRequest !== request) return;
      if (gl.isContextLost()) throw new Error('The WebGL context was lost.');
      outdoor.meshes.prune();
      outdoor.setQuality(this.quality);
      this.outdoor = outdoor;
      this.#style = 'realistic';
      this.gpuMilliseconds = null;
      this.outdoorRequest = null;
      request.resolve(true);
    } catch (error) {
      if (this.outdoorRequest === request) {
        this.outdoorRequest = null;
        request.reject(error);
      }
    } finally {
      outdoorWarmups.delete(gl);
      if (this.outdoor !== outdoor) outdoor.dispose();
    }
  }

  makeNativeCurrent() {
    if (!this.engineOwnsGL) return;
    this.outdoor.yieldToNative();
    this.engineOwnsGL = false;
  }

  createShadow(size) {
    this.makeNativeCurrent();
    const gl = this.gl;
    if (this.shadowTexture) gl.deleteTexture(this.shadowTexture);
    if (this.shadowBuffer) gl.deleteFramebuffer(this.shadowBuffer);
    this.shadowSize = Math.min(size, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    this.shadowTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, this.shadowSize, this.shadowSize,
      0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.shadowBuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowBuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTexture, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('The GPU could not create the shadow framebuffer.');
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  setQuality(quality) {
    if (quality !== 'high' && quality !== 'balanced') throw new Error(`Unknown graphics quality: ${quality}`);
    if (this.disposed) throw new Error('The graphics renderer was disposed.');
    if (this.quality === quality && this.shadowBuffer) return;
    this.quality = quality;
    this.createShadow(quality === 'high' ? 2048 : 1024);
    this.outdoor?.setQuality(quality);
  }

  get pendingFrames() {
    return this.pending.length;
  }

  mesh(geometry, compact = false) {
    if (this.disposed) throw new Error('The graphics renderer was disposed.');
    this.makeNativeCurrent();
    const gl = this.gl, vao = gl.createVertexArray(), buffer = gl.createBuffer();
    const data = compact ? compactVertices(geometry.vertices) : new Float32Array(geometry.vertices);
    const attributes = compact ? [
      [3, gl.FLOAT, false, 0], [3, gl.SHORT, true, 12], [3, gl.UNSIGNED_BYTE, true, 18], [1, gl.UNSIGNED_BYTE, false, 21],
    ] : [[3, gl.FLOAT, false, 0], [3, gl.FLOAT, false, 12], [3, gl.FLOAT, false, 24], [1, gl.FLOAT, false, 36]];
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    for (const [location, [count, type, normalized, offset]] of attributes.entries()) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, count, type, normalized, compact ? 24 : 40, offset);
    }
    const mesh = { vao, buffer, count: geometry.vertices.length / 10, bytes: data.byteLength };
    this.meshes.add(mesh);
    this.meshSources?.set(mesh, data);
    this.meshBytes += mesh.bytes;
    return mesh;
  }

  releaseMesh(mesh) {
    if (!this.meshes.delete(mesh)) return;
    this.makeNativeCurrent();
    this.meshSources?.delete(mesh);
    this.outdoor?.meshes.release(mesh);
    this.meshBytes -= mesh.bytes;
    this.gl.deleteBuffer(mesh.buffer);
    this.gl.deleteVertexArray(mesh.vao);
  }

  receipt() {
    const gl = this.gl;
    if (gl.isContextLost()) throw new Error('The WebGL context was lost. Reload to recreate GPU resources.');
    if (this.disposed) throw new Error('The graphics renderer was disposed.');
    while (this.pending.length) {
      const status = gl.clientWaitSync(this.pending[0], 0, 0);
      if (status === gl.WAIT_FAILED) {
        throw new Error(gl.isContextLost()
          ? 'The WebGL context was lost. Reload to recreate GPU resources.'
          : 'The GPU stopped completing rendering work.');
      }
      if (status === gl.TIMEOUT_EXPIRED) break;
      if (status !== gl.ALREADY_SIGNALED && status !== gl.CONDITION_SATISFIED) {
        throw new Error('The GPU returned an invalid rendering completion status.');
      }
      const fence = this.pending.shift();
      gl.deleteSync(fence);
      if (!this.discardedFrames?.delete(fence)) this.completedFrames++;
    }
    if (this.query && gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE)) {
      if (!gl.getParameter(this.timer.GPU_DISJOINT_EXT) &&
          (this.timedRenderer === undefined || this.timedRenderer === (this.outdoor ?? this.realistic ?? null))) {
        this.gpuMilliseconds = gl.getQueryParameter(this.query, gl.QUERY_RESULT) / 1e6;
      }
      gl.deleteQuery(this.query);
      this.query = null;
      this.timedRenderer = undefined;
    }
    // Keep at most two submissions in flight. One delayed fence receipt must
    // not cost a whole display frame, but a slow GPU must not grow a stale queue.
    return this.pending.length < 2;
  }

  render(draws, camera, seconds, outdoorFrame = null, simulationSeconds = 0) {
    if (!this.receipt()) {
      this.skippedFrames++;
      return false;
    }
    const gl = this.gl, rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(globalThis.devicePixelRatio || 1, this.quality === 'high' ? 1.75 : 1);
    const width = Math.max(1, Math.round(rect.width * dpr)), height = Math.max(1, Math.round(rect.height * dpr));
    if (this.outdoorRequest?.modules && !outdoorWarmups.has(gl)) {
      void this.warmOutdoor(this.outdoorRequest, draws, camera, simulationSeconds, outdoorFrame, width, height);
    }
    // Offscreen preparation reserves one slot on the inherited context, even across a track change.
    if (outdoorWarmups.has(gl) && this.pending.length) {
      this.skippedFrames++;
      return false;
    }
    if (!this.outdoor) {
      if (!this.shadowBuffer) this.setQuality(this.quality);
      if (this.canvas.width !== width || this.canvas.height !== height) {
        this.canvas.width = width;
        this.canvas.height = height;
      }
    }
    if (this.timer && !this.query) {
      this.query = gl.createQuery();
      if (this.query) {
        this.timedRenderer = this.outdoor ?? this.realistic ?? null;
        gl.beginQuery(this.timer.TIME_ELAPSED_EXT, this.query);
        this.activeQuery = true;
      }
    }
    let submitted = true;
    const outdoor = this.outdoor;
    try {
      if (outdoor) {
        if (!this.engineOwnsGL) outdoor.resetState();
        this.engineOwnsGL = true;
        outdoor.render(draws, camera, simulationSeconds, outdoorFrame, width, height);
      } else this.renderNative(draws, camera, seconds, width, height);
    } catch (error) {
      if (!outdoor || gl.isContextLost()) throw error;
      this.outdoorError = error;
      submitted = false;
    } finally {
      if (this.activeQuery) {
        gl.endQuery(this.timer.TIME_ELAPSED_EXT);
        this.activeQuery = false;
      }
    }
    if (!submitted) this.setStyle('polygonal');
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) throw new Error(gl.isContextLost()
      ? 'The WebGL context was lost. Reload to recreate GPU resources.'
      : 'The GPU could not track rendering completion.');
    this.pending.push(fence);
    gl.flush();
    if (submitted) {
      this.submittedFrames++;
      if (outdoor) this.engineRenderCalls++;
    } else {
      (this.discardedFrames ??= new Set()).add(fence);
      this.skippedFrames++;
    }
    return submitted;
  }

  renderNative(draws, camera, seconds, width, height) {
    const gl = this.gl;
    const center = camera.target.map(value => Math.round(value * 8) / 8);
    const lightEye = center.map((v, i) => v + this.sun[i] * 260);
    const light = multiply(orthographic(210, 1, 650), lookAt(lightEye, center));
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowBuffer);
    gl.viewport(0, 0, this.shadowSize, this.shadowSize);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.depth.handle);
    gl.uniformMatrix4fv(this.depth.uniforms.lightProjection, false, light);
    for (const draw of draws) {
      if (draw.shadow === false) continue;
      gl.uniformMatrix4fv(this.depth.uniforms.model, false, draw.model ?? identity());
      gl.bindVertexArray(draw.mesh.vao);
      gl.drawArrays(gl.TRIANGLES, 0, draw.mesh.count);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    const view = lookAt(camera.eye, camera.target, camera.up);
    const forward = [view[2], view[6], view[10]];
    const right = [view[0], view[4], view[8]];
    const up = [view[1], view[5], view[9]];
    const sky = this.realistic?.sky ?? this.sky;
    gl.useProgram(sky.handle);
    gl.bindVertexArray(this.emptyVao);
    for (const [name, value] of Object.entries({ forward, right, up, sun: this.sun })) {
      gl.uniform3fv(sky.uniforms[name], value);
    }
    gl.uniform1f(sky.uniforms.aspect, width / height);
    gl.uniform1f(sky.uniforms.lens, Math.tan(camera.fov / 2));
    gl.uniform1f(sky.uniforms.time, seconds);
    if (this.realistic) gl.uniform1i(sky.uniforms.softShadows, this.quality === 'high' ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    // Keep racing's early-depth path; flight needs precision across its much larger visible world.
    const programs = this.realistic ?? this;
    const scene = camera.logarithmicDepth ? programs.flightScene : programs.scene;
    gl.useProgram(scene.handle);
    const u = scene.uniforms, far = camera.far ?? 2100;
    gl.uniformMatrix4fv(u.viewProjection, false, multiply(
      perspective(camera.fov, width / height, 0.12, far), view));
    gl.uniform1f(u.logDepthScale, 1 / Math.log2(1 + far));
    gl.uniform1i(u.mapRoads, camera.mapRoads ? 1 : 0);
    gl.uniformMatrix4fv(u.lightProjection, false, light);
    gl.uniform3fv(u.eye, camera.eye);
    gl.uniform3fv(u.sun, this.sun);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTexture);
    gl.uniform1i(u.shadowMap, 0);
    gl.uniform1f(u.shadowTexel, 1 / this.shadowSize);
    gl.uniform1i(u.softShadows, this.quality === 'high' ? 1 : 0);
    gl.uniform1f(u.fogDistance, camera.fogDistance ?? 920);
    gl.uniform1f(u.worldTime, seconds);
    if (this.realistic) {
      const origin = camera.materialOrigin;
      gl.uniform2f(u.terrainOrigin, (origin?.[0] ?? 0) % terrainPatternPeriod,
        (origin?.[1] ?? 0) % terrainPatternPeriod);
    }
    gl.uniform1f(u.opacity, 1);
    for (const transparent of [false, true]) {
      if (transparent) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
      }
      for (const draw of draws) {
        const opacity = draw.opacity ?? 1;
        if ((opacity < 1) !== transparent) continue;
        const face = draw.face;
        if (face) {
          // With +Z forward, the canonical driving face projects clockwise.
          gl.frontFace(gl.CW);
          gl.cullFace(face === 'front' ? gl.BACK : gl.FRONT);
          gl.enable(gl.CULL_FACE);
        }
        gl.uniform1f(u.opacity, opacity);
        gl.uniformMatrix4fv(u.model, false, draw.model ?? identity());
        gl.bindVertexArray(draw.mesh.vao);
        gl.drawArrays(gl.TRIANGLES, 0, draw.mesh.count);
        if (face) {
          gl.disable(gl.CULL_FACE);
          gl.cullFace(gl.BACK);
          gl.frontFace(gl.CCW);
        }
      }
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.uniform1f(u.opacity, 1);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    this.cancelOutdoorRequest();
    this.outdoor?.dispose();
    this.outdoor = null;
    this.engineOwnsGL = false;
    if (this.onContextLost) this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    if (!gl.isContextLost()) {
      for (const fence of this.pending) gl.deleteSync(fence);
      if (this.activeQuery) gl.endQuery(this.timer.TIME_ELAPSED_EXT);
      if (this.query) gl.deleteQuery(this.query);
      for (const mesh of this.meshes) this.releaseMesh(mesh);
      deletePrograms(gl, [this.scene, this.flightScene, this.depth, this.sky, ...Object.values(this.realistic ?? {})]);
      if (this.shadowTexture) gl.deleteTexture(this.shadowTexture);
      if (this.shadowBuffer) gl.deleteFramebuffer(this.shadowBuffer);
      if (this.emptyVao) gl.deleteVertexArray(this.emptyVao);
    }
    this.pending.length = 0;
    this.discardedFrames?.clear();
    this.query = null;
    this.timedRenderer = undefined;
    this.activeQuery = false;
    this.meshes.clear();
    this.meshSources?.clear();
    this.meshBytes = 0;
    this.scene = this.flightScene = this.depth = this.sky = this.realistic = null;
    this.shadowTexture = this.shadowBuffer = this.emptyVao = null;
  }
}
