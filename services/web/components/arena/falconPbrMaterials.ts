import * as THREE from "three";

export interface FalconPbrTextureBundle {
  tankMap: THREE.CanvasTexture;
  tankBump: THREE.CanvasTexture;
  tankRoughness: THREE.CanvasTexture;
  carbonMap: THREE.CanvasTexture;
  carbonBump: THREE.CanvasTexture;
  carbonRoughness: THREE.CanvasTexture;
  metalBump: THREE.CanvasTexture;
  metalRoughness: THREE.CanvasTexture;
  dispose: () => void;
}

function deterministicNoise(x: number, y: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Generate procedural PBR textures (albedo, bump, roughness) ONCE at scene creation
 * for Falcon 9 Block 5 tank panels, LOX/RP-1 weld seams, avionics raceways, carbon-fiber
 * interstage weave + rivets, and brushed titanium engine bells/legs.
 * Zero per-frame CPU or GPU allocation cost.
 */
export function createFalconPbrTextures(): FalconPbrTextureBundle {
  // ---------------------------------------------------------------------------
  // 1. Falcon 9 Stage 1 / Stage 2 Al-Li Cryogenic Tank (512 x 1024)
  // ---------------------------------------------------------------------------
  const tw = 512;
  const th = 1024;

  const tankAlbedoCanvas = document.createElement("canvas");
  tankAlbedoCanvas.width = tw;
  tankAlbedoCanvas.height = th;
  const tCtx = tankAlbedoCanvas.getContext("2d");

  const tankBumpCanvas = document.createElement("canvas");
  tankBumpCanvas.width = tw;
  tankBumpCanvas.height = th;
  const tbCtx = tankBumpCanvas.getContext("2d");

  const tankRoughCanvas = document.createElement("canvas");
  tankRoughCanvas.width = tw;
  tankRoughCanvas.height = th;
  const trCtx = tankRoughCanvas.getContext("2d");

  if (tCtx && tbCtx && trCtx) {
    // Base painted Al-Li matte-satin fuselage
    tCtx.fillStyle = "#edf2f7";
    tCtx.fillRect(0, 0, tw, th);
    tbCtx.fillStyle = "#808080";
    tbCtx.fillRect(0, 0, tw, th);
    trCtx.fillStyle = "#626262"; // ~0.38 roughness
    trCtx.fillRect(0, 0, tw, th);

    // Subtle vertical panel tonal variations (RP-1 lower tank vs LOX upper tank)
    const barrelRows = 8;
    const barrelH = th / barrelRows;
    for (let r = 0; r < barrelRows; r++) {
      const y0 = Math.round(r * barrelH);
      const tone = 234 + Math.round((deterministicNoise(r, 3.1) - 0.5) * 6);
      tCtx.fillStyle = `rgb(${tone}, ${tone + 4}, ${tone + 8})`;
      tCtx.fillRect(0, y0, tw, Math.ceil(barrelH));

      const roughTone = 92 + Math.round(deterministicNoise(r, 7.7) * 18);
      trCtx.fillStyle = `rgb(${roughTone}, ${roughTone}, ${roughTone})`;
      trCtx.fillRect(0, y0, tw, Math.ceil(barrelH));

      // Circumferential friction-stir weld seam between barrel rings
      tCtx.fillStyle = "rgba(100, 116, 139, 0.28)";
      tCtx.fillRect(0, y0, tw, 2);
      tbCtx.fillStyle = "#565656";
      tbCtx.fillRect(0, y0, tw, 2);
      tbCtx.fillStyle = "#a2a2a2";
      tbCtx.fillRect(0, y0 + 2, tw, 1);
      trCtx.fillStyle = "#989898";
      trCtx.fillRect(0, y0, tw, 3);
    }

    // Common bulkhead LOX / RP-1 transition ring band (~58% down from top)
    const bulkheadY = Math.round(th * 0.58);
    tCtx.fillStyle = "rgba(71, 85, 105, 0.34)";
    tCtx.fillRect(0, bulkheadY - 3, tw, 6);
    tbCtx.fillStyle = "#484848";
    tbCtx.fillRect(0, bulkheadY - 2, tw, 4);
    tbCtx.fillStyle = "#b4b4b4";
    tbCtx.fillRect(0, bulkheadY + 2, tw, 2);

    // Subtle cryo LOX frost sheen on upper half (rougher matte frost patches)
    const frostGrad = tCtx.createLinearGradient(0, th * 0.12, 0, th * 0.56);
    frostGrad.addColorStop(0.0, "rgba(255, 255, 255, 0.0)");
    frostGrad.addColorStop(0.35, "rgba(241, 248, 255, 0.22)");
    frostGrad.addColorStop(0.75, "rgba(241, 248, 255, 0.18)");
    frostGrad.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
    tCtx.fillStyle = frostGrad;
    tCtx.fillRect(0, th * 0.12, tw, th * 0.44);

    // Longitudinal weld seams & subtle aerospace service access hatches
    const vertCols = 6;
    for (let c = 0; c < vertCols; c++) {
      const x = Math.round((c / vertCols) * tw);
      tCtx.fillStyle = "rgba(100, 116, 139, 0.16)";
      tCtx.fillRect(x, 0, 1, th);
      tbCtx.fillStyle = "#6c6c6c";
      tbCtx.fillRect(x, 0, 1, th);
    }

    // Small maintenance & helium/LOX umbilical hatches
    const hatches: ReadonlyArray<readonly [number, number, number, number]> = [
      [112, 160, 26, 34],
      [368, 210, 24, 30],
      [230, 560, 28, 36],
      [96, 820, 30, 38],
      [388, 860, 28, 34],
    ];
    for (const [hx, hy, hw, hh] of hatches) {
      tCtx.fillStyle = "#d8e0ea";
      tCtx.fillRect(hx, hy, hw, hh);
      tCtx.strokeStyle = "rgba(51, 65, 85, 0.48)";
      tCtx.lineWidth = 1.5;
      tCtx.strokeRect(hx, hy, hw, hh);

      tbCtx.strokeStyle = "#404040";
      tbCtx.lineWidth = 2;
      tbCtx.strokeRect(hx, hy, hw, hh);

      trCtx.fillStyle = "#888888";
      trCtx.fillRect(hx, hy, hw, hh);
    }

    // Painted dark graphite raceway shadow lanes at u=0.0 and u=0.5 (behind physical 3D raceways)
    for (const rx of [0, tw / 2]) {
      tCtx.fillStyle = "rgba(15, 23, 42, 0.45)";
      tCtx.fillRect(rx - 8, 0, 16, th);
      if (rx === 0) {
        tCtx.fillRect(tw - 8, 0, 8, th);
      }
      tbCtx.fillStyle = "#a8a8a8";
      tbCtx.fillRect(rx - 6, 0, 12, th);
    }

    // Fine micro-rivet bands near top interstage flange & lower octaweb interface
    for (const bandY of [18, 36, th - 42, th - 22]) {
      for (let x = 6; x < tw; x += 12) {
        tCtx.fillStyle = "rgba(71, 85, 105, 0.36)";
        tCtx.fillRect(x, bandY, 2, 2);
        tbCtx.fillStyle = "#bcbcbc";
        tbCtx.fillRect(x, bandY, 2, 2);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Block 5 Black Carbon-Fiber Interstage & Octaweb Thermal Skirt (512 x 512)
  // ---------------------------------------------------------------------------
  const cw = 512;
  const ch = 512;

  const carbonAlbedoCanvas = document.createElement("canvas");
  carbonAlbedoCanvas.width = cw;
  carbonAlbedoCanvas.height = ch;
  const cCtx = carbonAlbedoCanvas.getContext("2d");

  const carbonBumpCanvas = document.createElement("canvas");
  carbonBumpCanvas.width = cw;
  carbonBumpCanvas.height = ch;
  const cbCtx = carbonBumpCanvas.getContext("2d");

  const carbonRoughCanvas = document.createElement("canvas");
  carbonRoughCanvas.width = cw;
  carbonRoughCanvas.height = ch;
  const crCtx = carbonRoughCanvas.getContext("2d");

  if (cCtx && cbCtx && crCtx) {
    cCtx.fillStyle = "#101521";
    cCtx.fillRect(0, 0, cw, ch);
    cbCtx.fillStyle = "#7c7c7c";
    cbCtx.fillRect(0, 0, cw, ch);
    crCtx.fillStyle = "#8e8e8e"; // ~0.56 roughness
    crCtx.fillRect(0, 0, cw, ch);

    // Subtle 2x2 twill carbon-fiber diagonal weave micro-pattern
    const cell = 4;
    for (let y = 0; y < ch; y += cell) {
      for (let x = 0; x < cw; x += cell) {
        const phase = ((x / cell) + (y / cell)) % 4;
        const bright = phase < 2;
        cCtx.fillStyle = bright ? "#161d2e" : "#0c101a";
        cCtx.fillRect(x, y, cell, cell);
        cbCtx.fillStyle = bright ? "#909090" : "#6c6c6c";
        cbCtx.fillRect(x, y, cell, cell);
        crCtx.fillStyle = bright ? "#7c7c7c" : "#a0a0a0";
        crCtx.fillRect(x, y, cell, cell);
      }
    }

    // Structural composite panel seams & inspection doors
    for (let c = 0; c < 8; c++) {
      const x = Math.round((c / 8) * cw);
      cCtx.fillStyle = "rgba(4, 7, 14, 0.72)";
      cCtx.fillRect(x, 0, 2, ch);
      cbCtx.fillStyle = "#424242";
      cbCtx.fillRect(x, 0, 2, ch);
    }
    for (const y of [24, 170, 340, ch - 26]) {
      cCtx.fillStyle = "rgba(30, 41, 59, 0.55)";
      cCtx.fillRect(0, y, cw, 3);
      cbCtx.fillStyle = "#b0b0b0";
      cbCtx.fillRect(0, y, cw, 2);
      cbCtx.fillStyle = "#464646";
      cbCtx.fillRect(0, y + 2, cw, 2);
      // Titanium fastener rivet rows along interstage flanges
      for (let x = 8; x < cw; x += 14) {
        cCtx.fillStyle = "#475569";
        cCtx.fillRect(x, y + 7, 2.5, 2.5);
        cbCtx.fillStyle = "#d0d0d0";
        cbCtx.fillRect(x, y + 7, 2.5, 2.5);
        crCtx.fillStyle = "#464646";
        crCtx.fillRect(x, y + 7, 2.5, 2.5);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Brushed Titanium / Regenerative-Cooling Nozzle Metal Texture (256 x 256)
  // ---------------------------------------------------------------------------
  const mw = 256;
  const mh = 256;
  const metalBumpCanvas = document.createElement("canvas");
  metalBumpCanvas.width = mw;
  metalBumpCanvas.height = mh;
  const mbCtx = metalBumpCanvas.getContext("2d");

  const metalRoughCanvas = document.createElement("canvas");
  metalRoughCanvas.width = mw;
  metalRoughCanvas.height = mh;
  const mrCtx = metalRoughCanvas.getContext("2d");

  if (mbCtx && mrCtx) {
    mbCtx.fillStyle = "#808080";
    mbCtx.fillRect(0, 0, mw, mh);
    mrCtx.fillStyle = "#565656";
    mrCtx.fillRect(0, 0, mw, mh);

    // Fine regenerative-cooling vertical flutes + machined circumferential lathe rings
    for (let x = 0; x < mw; x += 3) {
      const shade = 114 + Math.round(deterministicNoise(x, 1.3) * 26);
      mbCtx.fillStyle = `rgb(${shade}, ${shade}, ${shade})`;
      mbCtx.fillRect(x, 0, 2, mh);
    }
    for (let y = 0; y < mh; y += 6) {
      const rShade = 68 + Math.round(deterministicNoise(4.2, y) * 34);
      mrCtx.fillStyle = `rgb(${rShade}, ${rShade}, ${rShade})`;
      mrCtx.fillRect(0, y, mw, 2);
      if (y % 48 === 0) {
        mbCtx.fillStyle = "#b8b8b8";
        mbCtx.fillRect(0, y, mw, 3);
      }
    }
  }

  const wrapTex = (
    canvas: HTMLCanvasElement,
    isColor: boolean,
    repeatX = 1,
    repeatY = 1
  ): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    if (isColor) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  };

  const tankMap = wrapTex(tankAlbedoCanvas, true);
  const tankBump = wrapTex(tankBumpCanvas, false);
  const tankRoughness = wrapTex(tankRoughCanvas, false);
  const carbonMap = wrapTex(carbonAlbedoCanvas, true, 2, 1);
  const carbonBump = wrapTex(carbonBumpCanvas, false, 2, 1);
  const carbonRoughness = wrapTex(carbonRoughCanvas, false, 2, 1);
  const metalBump = wrapTex(metalBumpCanvas, false, 2, 1);
  const metalRoughness = wrapTex(metalRoughCanvas, false, 2, 1);

  return {
    tankMap,
    tankBump,
    tankRoughness,
    carbonMap,
    carbonBump,
    carbonRoughness,
    metalBump,
    metalRoughness,
    dispose: () => {
      tankMap.dispose();
      tankBump.dispose();
      tankRoughness.dispose();
      carbonMap.dispose();
      carbonBump.dispose();
      carbonRoughness.dispose();
      metalBump.dispose();
      metalRoughness.dispose();
    },
  };
}
