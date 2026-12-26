// Photorealistic GLSL ES 3.00 Shaders for SELENE-IV Lunar Rover Simulator
window.LunarSim = window.LunarSim || {};

(function (NS) {
  'use strict';

  // ---- 1. Shadow Depth Pass ----
  const SHADOW_VS = `#version 300 es
  precision highp float;
  layout(location = 0) in vec3 aPos;
  uniform mat4 uLightVP;
  uniform mat4 uModel;
  void main() {
    gl_Position = uLightVP * uModel * vec4(aPos, 1.0);
  }`;

  const SHADOW_FS = `#version 300 es
  precision highp float;
  void main() {}`;

  // ---- 2. Lunar Terrain & Rock Regolith Shader (Hapke/Oren-Nayar + Tracks + Headlights + Shadow) ----
  const TERRAIN_VS = `#version 300 es
  precision highp float;
  layout(location = 0) in vec3 aPos;
  layout(location = 1) in vec3 aNorm;
  layout(location = 2) in vec2 aUv;
  layout(location = 3) in vec4 aCol;

  uniform mat4 uViewProj;
  uniform mat4 uModel;
  uniform mat4 uLightVP;
  uniform float uIsRock;

  out vec3 vWorldPos;
  out vec3 vWorldNorm;
  out vec2 vUv;
  out vec4 vCol;
  out vec4 vLightPos;

  void main() {
    vec4 wp = uModel * vec4(aPos, 1.0);
    vWorldPos = wp.xyz;
    mat3 nMat = mat3(uModel);
    vWorldNorm = normalize(nMat * aNorm);
    vUv = aUv;
    vCol = uIsRock > 0.5 ? vec4(0.72, 0.72, 0.72, 0.0) : aCol;
    // Normal offset bias eliminates shadow acne on grazing lunar slopes
    vec4 shadowWp = vec4(wp.xyz + vWorldNorm * 0.14, 1.0);
    vLightPos = uLightVP * shadowWp;
    gl_Position = uViewProj * wp;
  }`;

  const TERRAIN_FS = `#version 300 es
  precision highp float;
  precision highp sampler2DShadow;

  in vec3 vWorldPos;
  in vec3 vLocalPos;
  in vec3 vWorldNorm;
  in vec2 vUv;
  in vec4 vCol;
  in vec4 vLightPos;

  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  uniform vec3 uEarthDir;
  uniform vec3 uRoverPos;
  uniform float uIsRock;
  uniform float uTrackSpan;
  uniform float uHeadlightsOn;
  uniform vec3 uHeadPosL;
  uniform vec3 uHeadPosR;
  uniform vec3 uHeadDir;

  uniform sampler2D uRegolithAlbedo;
  uniform sampler2D uRegolithNormal;
  uniform sampler2D uTrackTex;
  uniform sampler2DShadow uShadowMap;

  out vec4 fragColor;

  // 9-tap Poisson-disk PCF shadow for sharp, clean lunar terminator shadows
  float sampleShadow(vec4 lp) {
    vec3 proj = lp.xyz / lp.w * 0.5 + 0.5;
    if (proj.x < 0.01 || proj.x > 0.99 || proj.y < 0.01 || proj.y > 0.99 || proj.z > 0.999) {
      return 1.0;
    }
    vec2 texel = vec2(1.0 / 2048.0);
    float sum = 0.0;
    sum += texture(uShadowMap, vec3(proj.xy + vec2(-0.62, -0.58) * texel * 1.4, proj.z - 0.0005));
    sum += texture(uShadowMap, vec3(proj.xy + vec2( 0.65, -0.52) * texel * 1.4, proj.z - 0.0005));
    sum += texture(uShadowMap, vec3(proj.xy + vec2(-0.55,  0.64) * texel * 1.4, proj.z - 0.0005));
    sum += texture(uShadowMap, vec3(proj.xy + vec2( 0.58,  0.61) * texel * 1.4, proj.z - 0.0005));
    sum += texture(uShadowMap, vec3(proj.xy + vec2( 0.0,   0.0 ) * texel * 1.4, proj.z - 0.0005));
    sum += texture(uShadowMap, vec3(proj.xy + vec2(-0.95,  0.05) * texel * 1.4, proj.z - 0.0005));
    sum += texture(uShadowMap, vec3(proj.xy + vec2( 0.95, -0.05) * texel * 1.4, proj.z - 0.0005));
    sum += texture(uShadowMap, vec3(proj.xy + vec2( 0.05,  0.95) * texel * 1.4, proj.z - 0.0005));
    sum += texture(uShadowMap, vec3(proj.xy + vec2(-0.05, -0.95) * texel * 1.4, proj.z - 0.0005));
    return sum / 9.0;
  }

  // Spotlight calculation for rover twin LED headlights
  vec3 evalHeadlight(vec3 lightPos, vec3 lightDir, vec3 P, vec3 N) {
    vec3 toL = lightPos - P;
    float dist = length(toL);
    if (dist > 78.0) return vec3(0.0);
    vec3 L = toL / max(dist, 0.001);
    float ndl = max(dot(N, L), 0.0);
    float cone = dot(-L, lightDir);
    float spot = smoothstep(0.76, 0.95, cone);
    float atten = 1.0 / (1.0 + 0.018 * dist + 0.0038 * dist * dist);
    return vec3(1.0, 0.96, 0.88) * (ndl * spot * atten * 6.5);
  }

  // Hash for microscopic regolith mineral glass bead glint
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  void main() {
    vec3 Nbase = normalize(vWorldNorm);
    vec3 V = normalize(uCamPos - vWorldPos);
    float camDist = length(uCamPos - vWorldPos);

    // Dual-scale world-space regolith sampling (breaks up all repetition!)
    vec2 uvMicro = uIsRock > 0.5 ? vUv * 2.2 : vWorldPos.xz * 0.34;
    vec2 uvMacro = uIsRock > 0.5 ? vUv * 0.85 : vWorldPos.xz * 0.055;

    vec4 albMicro = texture(uRegolithAlbedo, uvMicro);
    vec4 albMacro = texture(uRegolithAlbedo, uvMacro);
    vec3 nMicro = texture(uRegolithNormal, uvMicro).xyz * 2.0 - 1.0;
    vec3 nMacro = texture(uRegolithNormal, uvMacro).xyz * 2.0 - 1.0;

    // Fade micro normal gently at extreme distances to prevent shimmering
    float microFade = 1.0 - smoothstep(25.0, 180.0, camDist);
    float macroFade = 1.0 - smoothstep(140.0, 600.0, camDist);

    // Construct tangent frame on surface
    vec3 T = normalize(cross(abs(Nbase.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), Nbase));
    vec3 B = cross(Nbase, T);

    vec3 detN = normalize(vec3(
      nMacro.x * 0.72 * macroFade + nMicro.x * 1.15 * microFade,
      nMacro.y * 0.72 * macroFade + nMicro.y * 1.15 * microFade,
      1.0
    ));
    vec3 N = normalize(T * detN.x + B * detN.y + Nbase * detN.z);

    // Albedo base (authentic Apollo charcoal-gray lunar basalt/anorthosite regolith - calibrated below bloom threshold!)
    float regolithTone = mix(albMacro.r, albMicro.r, 0.58);
    float macroContrast = pow(clamp(regolithTone * 1.15, 0.08, 1.0), 1.35);
    vec3 albedo = vec3(macroContrast) * vCol.rgb * (uIsRock > 0.5 ? vec3(0.36, 0.355, 0.345) : vec3(0.41, 0.405, 0.395));

    // Regolith dust accumulation on top surfaces of angular lunar boulders
    if (uIsRock > 0.5) {
      float topDust = smoothstep(0.45, 0.88, N.y);
      albedo = mix(albedo * 0.70, vec3(0.24, 0.235, 0.228), topDust * 0.55);
    }

    // Dynamic persistent rover tire tracks (toroidal world-mapped)
    float trackDarken = 0.0;
    if (uIsRock < 0.5 && vCol.a > 0.5) {
      vec2 rel = vWorldPos.xz - uRoverPos.xz;
      float boxDist = max(abs(rel.x), abs(rel.y));
      float trackMask = 1.0 - smoothstep(uTrackSpan * 0.40, uTrackSpan * 0.48, boxDist);
      if (trackMask > 0.001) {
        vec2 trackUv = vWorldPos.xz / uTrackSpan;
        float tStep = 1.0 / 512.0;
        vec2 t0 = texture(uTrackTex, trackUv).rg;
        vec2 tL = texture(uTrackTex, trackUv - vec2(tStep, 0.0)).rg;
        vec2 tR = texture(uTrackTex, trackUv + vec2(tStep, 0.0)).rg;
        vec2 tD = texture(uTrackTex, trackUv - vec2(0.0, tStep)).rg;
        vec2 tU = texture(uTrackTex, trackUv + vec2(0.0, tStep)).rg;
        // Sculpted height profile: recessed tire rut (-R) flanked by raised displaced dust berms (+G)
        float hL = tL.g * 0.65 - tL.r * 1.25;
        float hR = tR.g * 0.65 - tR.r * 1.25;
        float hD = tD.g * 0.65 - tD.r * 1.25;
        float hU = tU.g * 0.65 - tU.r * 1.25;
        trackDarken = t0.r * trackMask;
        float bermMask = t0.g * trackMask;
        vec3 trackPerturb = vec3((hL - hR) * 1.85 * trackMask, 0.0, (hD - hU) * 1.85 * trackMask);
        N = normalize(N + trackPerturb);
        // Disturbed rut floor darkens dramatically; raised outer displaced dust berms subtly catch grazing light
        albedo *= (1.0 - trackDarken * 0.48 + bermMask * 0.08);
      }
    }

    // ---- Photorealistic Lunar Regolith BRDF (Lommel-Seeliger + Oren-Nayar + Opposition Surge) ----
    vec3 L = normalize(uSunDir);
    float ndl = max(dot(N, L), 0.0);
    float ndv = max(dot(N, V), 0.001);
    float vdl = dot(V, L); // Phase angle cosine (1.0 = zero phase / opposition)

    // Lommel-Seeliger powdery particulate scattering (flat limb brightening characteristic of the Moon)
    float lommel = (ndl / (ndl + ndv * 0.72 + 0.08)) * 1.48;
    // Blend with Lambert for macro topography readability
    float diffuseTerm = mix(ndl, lommel * smoothstep(0.0, 0.12, ndl), 0.58);

    // Opposition Surge (retro-reflective brightening around zero phase angle - Apollo shadow halo!)
    float phase = clamp(1.0 - vdl, 0.0, 2.0);
    float oppSurge = 1.0 + 0.36 / (1.0 + phase * 11.0);

    // Microscopic regolith glass-bead glint (subtle sparkle near camera)
    vec3 H = normalize(L + V);
    float ndh = max(dot(N, H), 0.0);
    float glintCell = hash12(floor(vWorldPos.xz * 26.0));
    float glint = pow(ndh, 96.0) * smoothstep(0.92, 0.995, glintCell) * (1.0 - smoothstep(4.0, 38.0, camDist)) * 0.75;
    // Soft broad rough specular on rock facets
    float rockSpec = (uIsRock > 0.5 ? 0.14 : 0.035) * pow(ndh, 14.0) * ndl;

    // Crisp lunar shadow
    float shadow = sampleShadow(vLightPos);
    // Smooth self-shadowing terminator on macro geometry
    float macroNdl = dot(Nbase, L);
    float selfTerm = smoothstep(-0.04, 0.06, macroNdl);
    shadow *= selfTerm;

    // Intense direct unfiltered lunar sunlight (calibrated so sunlit regolith shows rich gray texture & crisp black shadows)
    vec3 sunColor = vec3(1.0, 0.985, 0.96) * 2.45;
    vec3 directLight = sunColor * (albedo * diffuseTerm * oppSurge + vec3(glint + rockSpec)) * shadow;

    // Subtle cool-blue Earthshine fill inside crater shadows
    float earthNdl = max(dot(N, normalize(uEarthDir)), 0.0) * 0.5 + 0.5;
    vec3 earthshine = albedo * vec3(0.011, 0.018, 0.030) * earthNdl;
    // Ambient occlusion proxy inside deep slopes / tracks
    float cavityAO = clamp(0.65 + 0.35 * Nbase.y - trackDarken * 0.15, 0.45, 1.0);
    earthshine *= cavityAO;

    // Dynamic Rover Headlights
    vec3 headLight = vec3(0.0);
    if (uHeadlightsOn > 0.5) {
      headLight += evalHeadlight(uHeadPosL, uHeadDir, vWorldPos, N);
      headLight += evalHeadlight(uHeadPosR, uHeadDir, vWorldPos, N);
      headLight *= albedo;
    }

    vec3 color = directLight + earthshine + headLight;
    fragColor = vec4(color, 1.0);
  }`;

  // ---- 3. Photorealistic Aerospace PBR Shader (Rover, Wheels, Lander, Gold Kapton Foil) ----
  const PBR_VS = `#version 300 es
  precision highp float;
  layout(location = 0) in vec3 aPos;
  layout(location = 1) in vec3 aNorm;
  layout(location = 2) in vec2 aUv;
  layout(location = 3) in vec4 aCol;

  uniform mat4 uViewProj;
  uniform mat4 uModel;
  uniform mat4 uLightVP;

  out vec3 vWorldPos;
  out vec3 vLocalPos;
  out vec3 vWorldNorm;
  out vec2 vUv;
  out vec4 vCol;
  out vec4 vLightPos;

  void main() {
    vec4 wp = uModel * vec4(aPos, 1.0);
    vWorldPos = wp.xyz;
    vLocalPos = aPos;
    mat3 nMat = transpose(inverse(mat3(uModel)));
    vWorldNorm = normalize(nMat * aNorm);
    vUv = aUv;
    vCol = aCol;
    vLightPos = uLightVP * vec4(wp.xyz + vWorldNorm * 0.04, 1.0);
    gl_Position = uViewProj * wp;
  }`;

  const PBR_FS = `#version 300 es
  precision highp float;
  precision highp sampler2DShadow;

  in vec3 vWorldPos;
  in vec3 vLocalPos;
  in vec3 vWorldNorm;
  in vec2 vUv;
  in vec4 vCol;
  in vec4 vLightPos;

  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  uniform vec3 uEarthDir;
  uniform float uEmissiveBoost;

  uniform sampler2D uKaptonNormal;
  uniform sampler2D uTireAlbedo;
  uniform sampler2D uTireNormal;
  uniform sampler2DShadow uShadowMap;
  uniform sampler2D uWearTex;

  out vec4 fragColor;

  const float PI = 3.14159265;

  float distributionGGX(float ndh, float rough) {
    float a = rough * rough;
    float a2 = a * a;
    float denom = (ndh * ndh * (a2 - 1.0) + 1.0);
    return a2 / (PI * denom * denom + 1e-5);
  }

  float geometrySchlick(float ndv, float rough) {
    float r = rough + 1.0;
    float k = (r * r) / 8.0;
    return ndv / (ndv * (1.0 - k) + k + 1e-5);
  }

  vec3 fresnelSchlick(float cosTheta, vec3 F0) {
    return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
  }

  float sampleShadow(vec4 lp) {
    vec3 proj = lp.xyz / lp.w * 0.5 + 0.5;
    if (proj.x < 0.01 || proj.x > 0.99 || proj.y < 0.01 || proj.y > 0.99 || proj.z > 0.999) return 1.0;
    vec2 texel = vec2(1.0 / 2048.0);
    float s = 0.0;
    s += texture(uShadowMap, vec3(proj.xy + vec2(-0.5, -0.5) * texel, proj.z - 0.0014));
    s += texture(uShadowMap, vec3(proj.xy + vec2( 0.5, -0.5) * texel, proj.z - 0.0014));
    s += texture(uShadowMap, vec3(proj.xy + vec2(-0.5,  0.5) * texel, proj.z - 0.0014));
    s += texture(uShadowMap, vec3(proj.xy + vec2( 0.5,  0.5) * texel, proj.z - 0.0014));
    return s * 0.25;
  }

  // Exact analytic screen-space cotangent frame (guarantees consistent UV-aligned tangent normals on every face!)
  mat3 cotangentFrame(vec3 N, vec3 p, vec2 uv) {
    vec3 dp1 = dFdx(p);
    vec3 dp2 = dFdy(p);
    vec2 duv1 = dFdx(uv);
    vec2 duv2 = dFdy(uv);
    vec3 dp2perp = cross(dp2, N);
    vec3 dp1perp = cross(N, dp1);
    vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
    vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
    float maxSq = max(dot(T, T), dot(B, B));
    if (maxSq < 1e-10) {
      vec3 fallbackT = normalize(cross(abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), N));
      return mat3(fallbackT, cross(N, fallbackT), N);
    }
    float invmax = inversesqrt(maxSq);
    return mat3(T * invmax, B * invmax, N);
  }

  void main() {
    // Material ID packed into vCol.a:
    // 0.00 = White ceramic/thermal paint
    // 0.10 = Glossy Metallic Clearcoat Car Paint (Tesla Roadster)
    // 0.22 = Brushed titanium/aluminum metal
    // 0.40 = Crinkled Gold Kapton MLI thermal foil (object-space locked, zero swimming!)
    // 0.56 = Dark carbon composite / solar panel
    // 0.68 = Tinted reflective aerospace/supercar glass canopy
    // 0.82 = Woven metallic lunar tire / roadster tread
    // 1.00 = Emissive LED / beacon
    float matId = vCol.a;
    vec3 N = normalize(vWorldNorm);
    if (!gl_FrontFacing) N = -N;
    vec3 V = normalize(uCamPos - vWorldPos);
    vec3 L = normalize(uSunDir);

    vec3 albedo = vCol.rgb;
    float metallic = 0.05;
    float roughness = 0.42;
    float clearcoat = 0.0;
    vec3 emissive = vec3(0.0);

    if (matId > 0.92) {
      // Emissive LEDs / Headlights / Tail lights
      emissive = vCol.rgb * (2.6 + uEmissiveBoost * 3.0);
      roughness = 0.14;
    } else if (matId > 0.75) {
      // Woven titanium chevron lunar tire (exact UV cotangent frame - zero flipped normals on any tire angle!)
      vec2 tireUv = vec2(vUv.x * 2.0, vUv.y);
      vec4 tAlb = texture(uTireAlbedo, tireUv);
      vec3 tN = texture(uTireNormal, tireUv).xyz * 2.0 - 1.0;
      tN.xy *= 0.85;
      mat3 TBN = cotangentFrame(N, vWorldPos, tireUv);
      N = normalize(TBN * normalize(tN));
      albedo = tAlb.rgb * vCol.rgb;
      metallic = 0.62;
      roughness = tAlb.a;
    } else if (matId > 0.62) {
      // Glossy tinted glass canopy (high Fresnel mirror reflections)
      albedo = vCol.rgb * 0.35;
      metallic = 0.12;
      roughness = 0.06;
      clearcoat = 1.0;
    } else if (matId > 0.48) {
      // Dark carbon composite / solar arrays
      metallic = 0.22;
      roughness = 0.30;
    } else if (matId > 0.32) {
      // Crinkled Gold Kapton MLI Foil (object-space UV + exact cotangent frame -> zero swimming & zero reversed lighting!)
      vec2 kapUv = vUv * 2.0 + vec2(vLocalPos.x * 0.65 + vLocalPos.y * 0.45, vLocalPos.z * 0.65 - vLocalPos.y * 0.35);
      vec3 kN = texture(uKaptonNormal, kapUv).xyz * 2.0 - 1.0;
      kN.xy *= 0.92;
      mat3 TBN = cotangentFrame(N, vWorldPos, kapUv);
      N = normalize(TBN * normalize(kN));
      albedo = vec3(1.0, 0.76, 0.24) * vCol.rgb;
      metallic = 0.95;
      roughness = 0.24;
    } else if (matId > 0.16) {
      // Brushed aerospace titanium / aluminum
      metallic = 0.88;
      roughness = 0.26;
    } else if (matId > 0.05) {
      // Metallic Clearcoat Car Paint (Tesla Roadster Crimson / Metallic!)
      metallic = 0.42;
      roughness = 0.24;
      clearcoat = 1.0;
    } else {
      // White ceramic / painted aerospace shell
      metallic = 0.06;
      roughness = 0.40;
    }

    // ---- Photorealistic Surface Imperfections: Subtle Scratches, Patina & Lower-Body Lunar Dust ----
    // Strictly object-space locked (vLocalPos) so scratches NEVER swim while driving!
    if (matId < 0.74) {
      vec2 wearUvA = vec2(vLocalPos.x * 0.52 + vLocalPos.z * 0.44, vLocalPos.y * 0.68 - vLocalPos.z * 0.24);
      vec2 wearUvB = vec2(vLocalPos.z * 0.38 - vLocalPos.y * 0.30, vLocalPos.x * 0.38 + vLocalPos.y * 0.35);
      vec4 wA = texture(uWearTex, wearUvA);
      vec4 wB = texture(uWearTex, wearUvB);

      float smudge  = mix(wA.g, wB.g, 0.5);
      // Modulate scratch presence by low-frequency wear patches so scuffs cluster naturally instead of uniformly!
      float wearCluster = smoothstep(0.28, 0.72, wB.g);
      float scratch = clamp(wA.r * (0.35 + 0.65 * wearCluster), 0.0, 1.0);
      float grain   = wA.b;
      float dustN   = mix(wA.a, wB.a, 0.5);

      // Subtle screen-space micro-bump along scratch grooves so grazing sunlight catches scratch edges
      vec3 dPdx = dFdx(vWorldPos);
      vec3 dPdy = dFdy(vWorldPos);
      float dSdx = dFdx(scratch);
      float dSdy = dFdy(scratch);
      vec3 surfGrad = cross(dPdy, N) * dSdx + cross(N, dPdx) * dSdy;
      float areaSq = max(dot(cross(dPdx, dPdy), cross(dPdx, dPdy)), 1e-10);
      vec3 scratchBump = surfGrad * inversesqrt(areaSq) * 0.011;
      float bumpAmt = (matId > 0.62 && matId < 0.74) ? 0.08 : 1.0;
      N = normalize(N - clamp(scratchBump * bumpAmt, vec3(-0.22), vec3(0.22)));

      if (matId > 0.62) {
        // Glass canopy: ultra-delicate barely-there dust micro-specks
        roughness = clamp(roughness + scratch * 0.04 + (smudge - 0.5) * 0.025, 0.04, 0.24);
        albedo = mix(albedo, vec3(0.32, 0.35, 0.38), scratch * 0.05);
      } else if (matId > 0.32 && matId <= 0.48) {
        // Gold Kapton MLI foil: subtle scuffing & patina in creases
        roughness = clamp(roughness + (smudge - 0.5) * 0.10 + scratch * 0.12, 0.12, 0.60);
        albedo *= (0.95 + 0.09 * smudge);
      } else if (matId > 0.05 && matId <= 0.16) {
        // Glossy Clearcoat Paint (Tesla Roadster): tasteful hairline micro-scratches & clearcoat swirl wear
        clearcoat *= (1.0 - scratch * 0.65);
        roughness = clamp(roughness + (smudge - 0.5) * 0.07 + scratch * 0.28, 0.08, 0.78);
        albedo = mix(albedo * (0.95 + 0.08 * smudge), vec3(0.76, 0.74, 0.76), scratch * 0.28);
        metallic = mix(metallic, 0.68, scratch * 0.35);
      } else if (matId > 0.16 && matId <= 0.32) {
        // Brushed Titanium / Aluminum: directional micro-grain + bright hairline metallic scratches
        roughness = clamp(roughness + (smudge - 0.5) * 0.14 + (grain - 0.5) * 0.08 - scratch * 0.06, 0.10, 0.64);
        albedo = mix(albedo * (0.93 + 0.12 * grain), vec3(0.95, 0.96, 0.98), scratch * 0.32);
      } else {
        // White ceramic / painted hulls & carbon panels: realistic mission scuffs, chipped flecks & patina
        roughness = clamp(roughness + (smudge - 0.5) * 0.16 + scratch * 0.26, 0.16, 0.88);
        vec3 chipCol = matId > 0.48 ? vec3(0.48, 0.50, 0.54) : vec3(0.38, 0.40, 0.44);
        albedo = mix(albedo * (0.93 + 0.10 * smudge), chipCol, scratch * 0.34);
        metallic = mix(metallic, 0.55, scratch * 0.30);
      }

      // Subtle powdery charcoal lunar regolith clinging to lower chassis panels & wheel wells!
      float lowDust = smoothstep(0.50, -0.04, vLocalPos.y) * smoothstep(0.42, 0.84, dustN) * 0.32;
      albedo = mix(albedo, vec3(0.24, 0.235, 0.228), lowDust);
      roughness = mix(roughness, 0.92, lowDust);
      metallic *= (1.0 - lowDust * 0.85);
      clearcoat *= (1.0 - lowDust);
    }

    vec3 F0 = mix(vec3(0.04), albedo, metallic);
    vec3 H = normalize(L + V);
    float ndl = max(dot(N, L), 0.0);
    float ndv = max(dot(N, V), 0.001);
    float ndh = max(dot(N, H), 0.0);
    float hdv = max(dot(H, V), 0.0);

    float D = distributionGGX(ndh, roughness);
    float G = geometrySchlick(ndv, roughness) * geometrySchlick(ndl, roughness);
    vec3 F = fresnelSchlick(hdv, F0);

    vec3 spec = (D * G * F) / (4.0 * ndv * ndl + 0.001);
    // Optional glossy clearcoat specular lobe for Roadster paint & glass canopies
    if (clearcoat > 0.01) {
      float ccD = distributionGGX(ndh, 0.07);
      float ccG = geometrySchlick(ndv, 0.07) * geometrySchlick(ndl, 0.07);
      vec3 ccF = fresnelSchlick(hdv, vec3(0.055));
      spec += clearcoat * (ccD * ccG * ccF) / (4.0 * ndv * ndl + 0.001);
    }
    vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);

    float shadow = sampleShadow(vLightPos);
    vec3 sunRad = vec3(1.0, 0.985, 0.96) * 3.4;
    vec3 Lo = (kD * albedo / PI + spec) * sunRad * ndl * shadow;

    // ---- Physically plausible Lunar Environment IBL Approximation ----
    vec3 R = reflect(-V, N);
    float sunElev = clamp(uSunDir.y * 2.2, 0.08, 1.0);
    float groundMask = smoothstep(0.25, -0.35, R.y);
    float groundDiff = smoothstep(0.45, -0.55, N.y);
    vec3 lunarBounce = vec3(0.24, 0.235, 0.225) * sunElev;
    vec3 earthFill = vec3(0.03, 0.048, 0.085) * (max(dot(N, normalize(uEarthDir)), 0.0) * 0.65 + 0.35);

    vec3 Fenv = fresnelSchlick(ndv, clearcoat > 0.5 ? max(F0, vec3(0.07)) : F0);
    float effRough = clearcoat > 0.5 ? min(roughness, 0.14) : roughness;
    vec3 envSpec = mix(vec3(0.015, 0.02, 0.03), lunarBounce * 1.45, groundMask) * (1.0 - effRough * 0.65);
    float earthRefl = pow(max(dot(R, normalize(uEarthDir)), 0.0), mix(56.0, 6.0, effRough));
    envSpec += vec3(0.32, 0.52, 0.92) * earthRefl * (1.0 - effRough * 0.45);

    vec3 ambient = kD * albedo * (lunarBounce * groundDiff * 0.65 + earthFill) + Fenv * envSpec;
    vec3 color = Lo + ambient + emissive;
    fragColor = vec4(color, 1.0);
  }`;

  // ---- 4. Lunar Sky Dome (Vacuum Black + Procedural Spectral Starfield + Solar Corona & Diffraction) ----
  const SKY_VS = `#version 300 es
  precision highp float;
  const vec2 POS[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  out vec2 vNdc;
  void main() {
    vNdc = POS[gl_VertexID];
    gl_Position = vec4(vNdc, 0.9999, 1.0);
  }`;

  const SKY_FS = `#version 300 es
  precision highp float;
  in vec2 vNdc;
  uniform mat4 uInvViewProj;
  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  out vec4 fragColor;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  vec3 starLayer(vec3 dir, float scale, float thresh, float brightness) {
    vec3 p = dir * scale;
    vec3 cell = floor(p);
    vec3 f = fract(p) - 0.5;
    float h = hash31(cell);
    if (h < thresh) return vec3(0.0);
    vec3 jitter = vec3(hash31(cell + 17.1), hash31(cell + 43.7), hash31(cell + 91.3)) - 0.5;
    float d = length(f - jitter * 0.65);
    float mag = pow((h - thresh) / (1.0 - thresh), 2.4);
    float star = exp(-d * d * 55.0) * mag * brightness;
    // Realistic stellar spectral color (O/B blue-white -> G yellow-white -> K/M warm orange)
    float spec = hash31(cell + 123.4);
    vec3 col = mix(vec3(0.72, 0.85, 1.0), vec3(1.0, 0.88, 0.72), spec);
    return col * star;
  }

  void main() {
    vec4 farPt = uInvViewProj * vec4(vNdc, 1.0, 1.0);
    vec3 dir = normalize(farPt.xyz / farPt.w - uCamPos);
    vec3 L = normalize(uSunDir);

    // Pure deep space vacuum
    vec3 col = vec3(0.0005, 0.0007, 0.0012);

    // Faint Milky Way galactic band + multi-layer pinpoint starfield
    float galactic = exp(-pow(dot(dir, normalize(vec3(0.35, 0.72, -0.58))), 2.0) * 10.0);
    col += vec3(0.005, 0.006, 0.009) * galactic;

    // Dim stars slightly near the blinding solar glare (realistic camera optical dynamic range)
    float sunCos = dot(dir, L);
    float starVis = smoothstep(0.992, 0.82, sunCos) * smoothstep(-0.08, 0.04, dir.y);
    col += (starLayer(dir, 145.0, 0.965, 1.8) + starLayer(dir, 260.0, 0.975, 0.95)) * starVis;

    // Blazing unfiltered Sun disk + corona + camera diffraction streaks
    float sunAngle = acos(clamp(sunCos, -1.0, 1.0));
    float disk = smoothstep(0.0155, 0.011, sunAngle);
    float innerGlow = exp(-sunAngle * 24.0) * 1.45;
    float outerGlow = exp(-sunAngle * 5.5) * 0.22;

    // Optical 4-point subtle camera lens diffraction star around Sun
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), L));
    vec3 up = cross(L, right);
    float sx = dot(dir - L, right);
    float sy = dot(dir - L, up);
    float spikeH = exp(-abs(sy) * 140.0) * exp(-abs(sx) * 9.0);
    float spikeV = exp(-abs(sx) * 140.0) * exp(-abs(sy) * 9.0);
    float spikes = (spikeH + spikeV) * 0.35 * smoothstep(0.75, 0.99, sunCos);

    col += vec3(1.0, 0.98, 0.92) * (disk * 14.0 + innerGlow + spikes) + vec3(0.95, 0.9, 0.82) * outerGlow;
    fragColor = vec4(col, 1.0);
  }`;

  // ---- 5. Photorealistic 3D Earth in the Lunar Sky ----
  const EARTH_VS = `#version 300 es
  precision highp float;
  layout(location = 0) in vec3 aPos;
  layout(location = 1) in vec3 aNorm;
  layout(location = 2) in vec2 aUv;

  uniform mat4 uViewProj;
  uniform mat4 uModel;

  out vec3 vWorldPos;
  out vec3 vNorm;
  out vec2 vUv;

  void main() {
    vec4 wp = uModel * vec4(aPos, 1.0);
    vWorldPos = wp.xyz;
    vNorm = normalize(mat3(uModel) * aNorm);
    vUv = aUv;
    gl_Position = uViewProj * wp;
  }`;

  const EARTH_FS = `#version 300 es
  precision highp float;
  in vec3 vWorldPos;
  in vec3 vNorm;
  in vec2 vUv;

  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  uniform float uTime;
  uniform sampler2D uEarthTex;

  out vec4 fragColor;

  void main() {
    vec3 N = normalize(vNorm);
    vec3 V = normalize(uCamPos - vWorldPos);
    vec3 L = normalize(uSunDir);

    vec4 tex = texture(uEarthTex, vec2(vUv.x + uTime * 0.0012, vUv.y));
    float ndl = dot(N, L);
    // Soft atmospheric twilight terminator across Earth
    float dayMask = smoothstep(-0.14, 0.18, ndl);
    float diffuse = max(ndl, 0.0);

    // Ocean sun specular glint
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 42.0) * tex.a * dayMask * 0.85;

    // Blue Rayleigh atmospheric Fresnel limb scatter on sunlit crescent
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);
    vec3 atmo = vec3(0.22, 0.54, 1.0) * fresnel * smoothstep(-0.22, 0.35, ndl) * 1.45;

    // Subtle orange twilight scatter right at the terminator
    float terminator = exp(-pow(ndl * 6.5, 2.0));
    vec3 twilight = vec3(0.65, 0.28, 0.12) * terminator * 0.14;

    vec3 col = tex.rgb * (diffuse * 1.85 + 0.008) + vec3(1.0, 0.96, 0.88) * spec + atmo + twilight;
    fragColor = vec4(col, 1.0);
  }`;

  // ---- 6. GPU-Instanced Photorealistic Lunar Ballistic Dust & RCS Thruster Shader ----
  const DUST_VS = `#version 300 es
  precision highp float;
  layout(location = 0) in vec2 aQuad;     // billboard corner (-1..1)
  layout(location = 1) in vec4 iPosSize;  // xyz = world pos, w = radius
  layout(location = 2) in vec4 iColorAge; // x = alpha, y = shade/darkness, z = kind (0=veil,1=grain,2=rcs), w = rot

  uniform mat4 uViewProj;
  uniform mat4 uLightVP;
  uniform vec3 uCamRight;
  uniform vec3 uCamUp;

  out vec2 vUv;
  out vec3 vWorldPos;
  out vec4 vMeta;
  out vec4 vLightPos;

  void main() {
    float c = cos(iColorAge.w);
    float s = sin(iColorAge.w);
    vec2 rotQ = vec2(aQuad.x * c - aQuad.y * s, aQuad.x * s + aQuad.y * c);
    vec3 worldPos = iPosSize.xyz + (uCamRight * rotQ.x + uCamUp * rotQ.y) * iPosSize.w;
    vWorldPos = worldPos;
    vUv = aQuad * 0.5 + 0.5;
    vMeta = iColorAge;
    vLightPos = uLightVP * vec4(worldPos, 1.0);
    gl_Position = uViewProj * vec4(worldPos, 1.0);
  }`;

  const DUST_FS = `#version 300 es
  precision highp float;
  precision highp sampler2DShadow;

  in vec2 vUv;
  in vec3 vWorldPos;
  in vec4 vMeta;
  in vec4 vLightPos;

  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  uniform sampler2D uDustSprite;
  uniform sampler2DShadow uShadowMap;

  out vec4 fragColor;

  void main() {
    vec4 sp = texture(uDustSprite, vUv);
    // Smooth near-camera lens fade eliminates giant screen-filling near-plane billboard blobs!
    float camDist = length(uCamPos - vWorldPos);
    float nearFade = smoothstep(1.1, 4.2, camDist);
    float alpha = sp.a * vMeta.x * nearFade;
    if (alpha < 0.008) discard;

    float kind = vMeta.z;
    if (kind > 1.5) {
      // Cold-gas RCS attitude thruster puff (crisp translucent white-blue crystalline jet)
      vec3 rcsCol = vec3(0.85, 0.94, 1.15) * 1.45;
      fragColor = vec4(rcsCol, alpha * 0.48);
      return;
    }

    vec3 V = normalize(uCamPos - vWorldPos);
    vec3 L = normalize(uSunDir);

    // Shadow check so dust flying inside crater/rover shadow darkens realistically!
    vec3 proj = vLightPos.xyz / vLightPos.w * 0.5 + 0.5;
    float shadow = 1.0;
    if (proj.x > 0.01 && proj.x < 0.99 && proj.y > 0.01 && proj.y < 0.99 && proj.z < 0.999) {
      shadow = texture(uShadowMap, vec3(proj.xy, proj.z - 0.0012));
    }

    // Henyey-Greenstein phase function: subtle mineral edge scatter without washing out dark basalt dust!
    float cosTheta = dot(-V, L);
    float g = kind > 0.5 ? 0.28 : 0.44;
    float phase = (1.0 - g * g) / (4.0 * 3.14159 * pow(1.0 + g * g - 2.0 * g * cosTheta, 1.5));
    float scatter = 0.52 + clamp(phase * 0.85, 0.0, 1.05);

    // Internal 3D granular shading using sprite pseudo-normal
    vec2 pN = sp.xy * 2.0 - 1.0;
    float puffLight = clamp(0.56 + 0.44 * sp.z + 0.14 * pN.y, 0.24, 1.05);

    // Authentic dark charcoal-basalt airborne lunar regolith dust (distinctly darker & persistent!)
    vec3 dustBase = vec3(0.19, 0.185, 0.178) * vMeta.y;
    vec3 lit = dustBase * puffLight * scatter * (shadow * 1.38 + 0.03);

    // Higher opacity so dark airborne plumes remain vividly visible all the way down to impact
    float finalAlpha = kind > 0.5 ? clamp(alpha * 1.55, 0.0, 0.96) : clamp(alpha * 0.72, 0.0, 0.80);
    fragColor = vec4(lit, finalAlpha);
  }`;

  // ---- 7. HDR Bloom & ACES Filmic Post-Processing ----
  const FULLSCREEN_VS = `#version 300 es
  precision highp float;
  const vec2 POS[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  out vec2 vUv;
  void main() {
    vec2 p = POS[gl_VertexID];
    vUv = p * 0.5 + 0.5;
    gl_Position = vec4(p, 0.0, 1.0);
  }`;

  const BLOOM_EXTRACT_FS = `#version 300 es
  precision highp float;
  in vec2 vUv;
  uniform sampler2D uSceneTex;
  out vec4 fragColor;
  void main() {
    vec3 col = texture(uSceneTex, vUv).rgb;
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float soft = clamp((lum - 1.25) / 0.95, 0.0, 1.0);
    fragColor = vec4(col * soft * soft, 1.0);
  }`;

  const BLUR_FS = `#version 300 es
  precision highp float;
  in vec2 vUv;
  uniform sampler2D uTex;
  uniform vec2 uDir;
  out vec4 fragColor;
  void main() {
    const float w[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
    vec3 res = texture(uTex, vUv).rgb * w[0];
    for (int i = 1; i < 5; i++) {
      vec2 off = uDir * float(i) * 1.65;
      res += texture(uTex, vUv + off).rgb * w[i];
      res += texture(uTex, vUv - off).rgb * w[i];
    }
    fragColor = vec4(res, 1.0);
  }`;

  const COMPOSITE_FS = `#version 300 es
  precision highp float;
  in vec2 vUv;
  uniform sampler2D uSceneTex;
  uniform sampler2D uBloomTex;
  uniform float uExposure;
  uniform float uTime;
  out vec4 fragColor;

  // ACES Filmic Tone Mapping (Narkowicz fit)
  vec3 acesFilm(vec3 x) {
    float a = 2.51;
    float b = 0.03;
    float c = 2.43;
    float d = 0.59;
    float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  void main() {
    vec3 hdr = texture(uSceneTex, vUv).rgb;
    vec3 bloom = texture(uBloomTex, vUv).rgb;
    vec3 col = (hdr + bloom * 0.36) * uExposure;

    // ACES Filmic curve for photorealistic highlights & deep crisp lunar blacks
    col = acesFilm(col);

    // Gamma encode sRGB
    col = pow(col, vec3(1.0 / 2.2));

    // Delicate optical vignette (Hasselblad lunar lens falloff)
    vec2 vigUv = vUv * 2.0 - 1.0;
    float vig = 1.0 - dot(vigUv, vigUv) * 0.12;
    col *= clamp(vig, 0.72, 1.0);

    // Subtle fine photographic grain
    float grain = (hash12(vUv * 1200.0 + fract(uTime * 7.3)) - 0.5) * 0.016;
    col = clamp(col + grain, 0.0, 1.0);

    fragColor = vec4(col, 1.0);
  }`;

  function compileAll(gl) {
    return {
      shadow: NS.GL.createProgram(gl, SHADOW_VS, SHADOW_FS),
      terrain: NS.GL.createProgram(gl, TERRAIN_VS, TERRAIN_FS),
      pbr: NS.GL.createProgram(gl, PBR_VS, PBR_FS),
      sky: NS.GL.createProgram(gl, SKY_VS, SKY_FS),
      earth: NS.GL.createProgram(gl, EARTH_VS, EARTH_FS),
      dust: NS.GL.createProgram(gl, DUST_VS, DUST_FS),
      bloomExtract: NS.GL.createProgram(gl, FULLSCREEN_VS, BLOOM_EXTRACT_FS),
      blur: NS.GL.createProgram(gl, FULLSCREEN_VS, BLUR_FS),
      composite: NS.GL.createProgram(gl, FULLSCREEN_VS, COMPOSITE_FS),
    };
  }

  NS.Shaders = { compileAll };
})(window.LunarSim);
