import * as THREE from '/monopoly/vendor/three.module.js';

// 24-space clockwise perimeter on a 7x7 grid: [row, col] (1-indexed)
const POS_GRID = [
  [7, 7], [7, 6], [7, 5], [7, 4], [7, 3], [7, 2],
  [7, 1], [6, 1], [5, 1], [4, 1], [3, 1], [2, 1],
  [1, 1], [1, 2], [1, 3], [1, 4], [1, 5], [1, 6],
  [1, 7], [2, 7], [3, 7], [4, 7], [5, 7], [6, 7],
];

const TILE_STEP = 2.08;
const TILE_SIZE = 2.02;
const TILE_H = 0.26;
const CORNER_H = 0.34;

const UP = new THREE.Vector3(0, 1, 0);
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

const CAMERA_PRESETS = {
  dynamic:   { pos: [0, 16.8, 15.4], look: [0, -0.25, 0.7] },
  angled:    { pos: [0, 17.4, 15.9], look: [0, -0.25, 0.6] },
  isometric: { pos: [13.4, 15.8, 13.4], look: [0, -0.2, 0.2] },
  topdown:   { pos: [0, 23.6, 2.4], look: [0, 0, 0.3] },
};

const fmt = (amt) => `R${(Number(amt) || 0).toLocaleString('en-US')}`;

function tileWorldXZ(spaceId) {
  const [row, col] = POS_GRID[spaceId] || [7, 7];
  return {
    x: (col - 4) * TILE_STEP,
    z: (row - 4) * TILE_STEP,
    row,
    col,
  };
}

function tileSide(spaceId) {
  const [row, col] = POS_GRID[spaceId] || [7, 7];
  if ((row === 1 || row === 7) && (col === 1 || col === 7)) return 'corner';
  if (row === 7) return 'south';
  if (row === 1) return 'north';
  if (col === 1) return 'west';
  return 'east';
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function wrapLines(ctx, text, maxW) {
  const words = String(text || '').split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(test).width > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 2);
}

function shadeHex(hexStr, factor) {
  const c = new THREE.Color(hexStr || '#ffd60a');
  c.multiplyScalar(factor);
  return `#${c.getHexString()}`;
}

// Procedural equirectangular studio reflection map — makes brass, gold, lacquer & tokens gleam at 0 per-frame cost!
function createStudioEnvTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  // Base vertical studio gradient (warm chandelier ceiling -> soft lounge horizon -> dark emerald floor)
  const sky = ctx.createLinearGradient(0, 0, 0, 128);
  sky.addColorStop(0.0, '#fff7dc');
  sky.addColorStop(0.22, '#f6d88c');
  sky.addColorStop(0.46, '#23493b');
  sky.addColorStop(0.54, '#0c231b');
  sky.addColorStop(1.0, '#040b08');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 256, 128);

  // Soft studio softbox & warm chandelier specular hotspots so metallic curves catch crisp highlights
  const spots = [
    [64, 24, 46, 'rgba(255, 250, 230, 0.95)'],
    [192, 28, 40, 'rgba(255, 224, 140, 0.85)'],
    [128, 18, 55, 'rgba(255, 255, 255, 0.90)'],
    [36, 56, 28, 'rgba(125, 211, 252, 0.45)'],
    [220, 56, 30, 'rgba(253, 224, 71, 0.50)'],
  ];
  for (const [sx, sy, sr, col] of spots) {
    const rg = ctx.createRadialGradient(sx, sy, 2, sx, sy, sr);
    rg.addColorStop(0, col);
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, 256, 128);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  return tex;
}

function createSoftShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(0, 0, 0, 0.62)');
  g.addColorStop(0.48, 'rgba(0, 0, 0, 0.28)');
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

function createWoodgrainTexture(maxAniso = 4) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  const base = ctx.createLinearGradient(0, 0, 512, 512);
  base.addColorStop(0, '#3e1c0e');
  base.addColorStop(0.5, '#2b1208');
  base.addColorStop(1, '#482111');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle organic burl mahogany streaks
  for (let i = 0; i < 95; i++) {
    const y = (i / 95) * 512;
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(18, 6, 2, 0.26)' : 'rgba(120, 58, 26, 0.16)';
    ctx.lineWidth = 2 + (i % 4);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(170, y + Math.sin(i * 0.7) * 14, 340, y - Math.cos(i * 0.5) * 14, 512, y + Math.sin(i) * 8);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

function createTableVelvetTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  const g = ctx.createRadialGradient(256, 256, 30, 256, 256, 260);
  g.addColorStop(0, '#12382b');
  g.addColorStop(0.55, '#092018');
  g.addColorStop(1, '#040e0a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle concentric gold salon pinstripe on the outer lounge table
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.22)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(256, 256, 236, 0, Math.PI * 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCardEdgeTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f6eedc';
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = 'rgba(140, 115, 78, 0.38)';
  for (let y = 2; y < 64; y += 4) {
    ctx.fillRect(0, y, 64, 1.5);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBuildingFacadeTexture(kind = 'villa') {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  if (kind === 'hotel') {
    const bg = ctx.createLinearGradient(0, 0, 0, 128);
    bg.addColorStop(0, '#fbf6ec');
    bg.addColorStop(1, '#e6dac3');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 128, 128);

    // Warm golden illuminated hotel suite windows (3 floors x 4 columns)
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 4; c++) {
        const wx = 14 + c * 27;
        const wy = 14 + r * 30;
        ctx.fillStyle = '#475569';
        roundRect(ctx, wx - 2, wy - 2, 20, 22, 4);
        ctx.fill();
        const wg = ctx.createLinearGradient(wx, wy, wx, wy + 18);
        wg.addColorStop(0, '#fef08a');
        wg.addColorStop(1, '#f59e0b');
        ctx.fillStyle = wg;
        roundRect(ctx, wx, wy, 16, 18, 3);
        ctx.fill();
      }
    }
    // Grand lobby brass double doors
    ctx.fillStyle = '#78350f';
    roundRect(ctx, 46, 102, 36, 26, 5);
    ctx.fill();
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 3;
    ctx.stroke();
  } else {
    // Cozy luxury Cape cottage stucco + lit paned windows
    ctx.fillStyle = '#fcf8ef';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#d6cbb5';
    ctx.fillRect(0, 108, 128, 20);

    const winPositions = [18, 82];
    for (const wx of winPositions) {
      ctx.fillStyle = '#1e293b';
      roundRect(ctx, wx - 2, 38, 30, 34, 5);
      ctx.fill();
      ctx.fillStyle = '#fde047';
      roundRect(ctx, wx + 1, 41, 24, 28, 3);
      ctx.fill();
      // Window cross-mullions
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(wx + 12, 41, 2, 28);
      ctx.fillRect(wx + 1, 54, 24, 2);
    }
    // Timber front door
    ctx.fillStyle = '#7c2d12';
    roundRect(ctx, 52, 64, 24, 60, 5);
    ctx.fill();
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(70, 94, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createDieFaceTexture(value, maxAniso = 4) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);

  // Smooth pearl-ivory rounded face plate with subtle recessed rim
  const grad = ctx.createRadialGradient(92, 78, 12, 128, 128, 170);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.75, '#fbf7ee');
  grad.addColorStop(1, '#ece3cf');
  ctx.fillStyle = grad;
  roundRect(ctx, 8, 8, 240, 240, 42);
  ctx.fill();

  ctx.strokeStyle = 'rgba(202, 158, 66, 0.42)';
  ctx.lineWidth = 6;
  roundRect(ctx, 14, 14, 228, 228, 36);
  ctx.stroke();

  const pips = {
    1: [[128, 128]],
    2: [[72, 72], [184, 184]],
    3: [[68, 68], [128, 128], [188, 188]],
    4: [[72, 72], [184, 72], [72, 184], [184, 184]],
    5: [[68, 68], [188, 68], [128, 128], [68, 188], [188, 188]],
    6: [[74, 62], [182, 62], [74, 128], [182, 128], [74, 194], [182, 194]],
  }[value] || [[128, 128]];

  for (const [px, py] of pips) {
    const r = value === 1 ? 33 : 22;
    ctx.save();
    // Recessed pip concavity rim highlight
    ctx.beginPath();
    ctx.arc(px, py + 2, r + 2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    if (value === 1) {
      const rg = ctx.createRadialGradient(px - 8, py - 8, 3, px, py, r);
      rg.addColorStop(0, '#ff5a5f');
      rg.addColorStop(0.65, '#dc2626');
      rg.addColorStop(1, '#7f1d1d');
      ctx.fillStyle = rg;
    } else {
      const dg = ctx.createRadialGradient(px - 6, py - 6, 2, px, py, r);
      dg.addColorStop(0, '#334155');
      dg.addColorStop(0.7, '#0f172a');
      dg.addColorStop(1, '#020617');
      ctx.fillStyle = dg;
    }
    ctx.fill();

    if (value === 1) {
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 3.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function faceUpQuaternion(faceValue, yaw = 0) {
  const qFace = new THREE.Quaternion();
  // Face orientation order: +X(3), -X(4), +Y(1), -Y(6), +Z(2), -Z(5)
  switch (faceValue) {
    case 1: qFace.identity(); break;
    case 6: qFace.setFromAxisAngle(AXIS_X, Math.PI); break;
    case 2: qFace.setFromAxisAngle(AXIS_X, -Math.PI / 2); break;
    case 5: qFace.setFromAxisAngle(AXIS_X, Math.PI / 2); break;
    case 3: qFace.setFromAxisAngle(AXIS_Z, Math.PI / 2); break;
    case 4: qFace.setFromAxisAngle(AXIS_Z, -Math.PI / 2); break;
    default: qFace.identity();
  }
  const qYaw = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
  return qYaw.multiply(qFace);
}

function drawTileCanvas(canvas, sp, freeParkingPot) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const side = tileSide(sp.id);
  const isCorner = side === 'corner';

  if (isCorner) {
    // Rich dark emerald & brushed-gold Art-Deco corner medallion
    const bg = ctx.createRadialGradient(W / 2, H / 2, 24, W / 2, H / 2, W * 0.72);
    bg.addColorStop(0, '#194938');
    bg.addColorStop(0.65, '#0d2b21');
    bg.addColorStop(1, '#071913');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Double gold Art-Deco border + circular medallion ring
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
    ctx.lineWidth = 10;
    roundRect(ctx, 14, 14, W - 28, H - 28, 22);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(251, 191, 36, 0.32)';
    ctx.lineWidth = 4;
    roundRect(ctx, 28, 28, W - 56, H - 56, 14);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(W / 2, H * 0.34, 86, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.12)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.48)';
    ctx.lineWidth = 4;
    ctx.stroke();

    const iconMap = { go: '🏁', jail: '🚔', parking: '🅿️', gotojail: '🚨' };
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 96px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
    ctx.fillText(iconMap[sp.type] || '⭐', W / 2, H * 0.34);

    ctx.fillStyle = '#fde68a';
    ctx.font = '900 54px Georgia, "Times New Roman", system-ui, serif';
    const lines = wrapLines(ctx, sp.name.toUpperCase(), W - 76);
    lines.forEach((ln, idx) => {
      ctx.fillText(ln, W / 2, H * 0.64 + idx * 54);
    });

    const sub = sp.type === 'parking' ? fmt(freeParkingPot) : (sp.subtitle || '');
    ctx.fillStyle = sp.type === 'parking' ? '#86efac' : '#e2e8f0';
    ctx.font = '900 38px system-ui, "Segoe UI", sans-serif';
    ctx.fillText(sub, W / 2, H * 0.86);
    return;
  }

  // Luxury Champagne-Ivory Parchment Deed Surface (high-contrast, classic parlor aesthetic)
  const bg = ctx.createLinearGradient(0, 0, W, H);
  if (sp.ownerId) {
    bg.addColorStop(0, '#fffdf7');
    bg.addColorStop(0.6, '#f6eedc');
    bg.addColorStop(1, '#eadbc0');
  } else {
    bg.addColorStop(0, '#fcf9f0');
    bg.addColorStop(0.65, '#f2e8d4');
    bg.addColorStop(1, '#e4d5b7');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Outer brass frame + inner hairline filigree
  ctx.strokeStyle = sp.ownerColor || '#c59b38';
  ctx.lineWidth = sp.ownerId ? 14 : 7;
  roundRect(ctx, 8, 8, W - 16, H - 16, 18);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(146, 108, 36, 0.32)';
  ctx.lineWidth = 2.5;
  roundRect(ctx, 20, 20, W - 40, H - 40, 12);
  ctx.stroke();

  // Glossy beveled jewel-tone property ribbon (reserved for 3D villas & grand hotels so text is never occluded)
  let textBox = { x: 28, y: 28, w: W - 56, h: H - 56 };
  if (sp.color) {
    let rx = 16, ry = 16, rw = W - 32, rh = 104;
    if (side === 'north' || side === 'south') {
      rx = 16; ry = 16; rw = W - 32; rh = 104;
      textBox = { x: 26, y: 132, w: W - 52, h: H - 154 };
    } else if (side === 'west') {
      rx = 16; ry = 16; rw = 96; rh = H - 32;
      textBox = { x: 122, y: 26, w: W - 144, h: H - 52 };
    } else if (side === 'east') {
      rx = W - 112; ry = 16; rw = 96; rh = H - 32;
      textBox = { x: 22, y: 26, w: W - 144, h: H - 52 };
    }

    const ribGrad = ctx.createLinearGradient(rx, ry, rx + rw, ry + rh);
    ribGrad.addColorStop(0, shadeHex(sp.color, 1.22));
    ribGrad.addColorStop(0.5, sp.color);
    ribGrad.addColorStop(1, shadeHex(sp.color, 0.72));

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = ribGrad;
    roundRect(ctx, rx, ry, rw, rh, 12);
    ctx.fill();
    ctx.restore();

    // Specular satin highlight & gold pinstripe inside color ribbon
    const gloss = ctx.createLinearGradient(rx, ry, rx, ry + rh * 0.55);
    gloss.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
    gloss.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = gloss;
    roundRect(ctx, rx + 3, ry + 3, rw - 6, rh * 0.5, 9);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 236, 170, 0.72)';
    ctx.lineWidth = 3;
    roundRect(ctx, rx + 5, ry + 5, rw - 10, rh - 10, 9);
    ctx.stroke();
  }

  const iconMap = {
    chance: '❓',
    chest: '🔥',
    tax: sp.name.includes('Eskom') ? '⚡' : '🏛️',
    station: sp.name.includes('Tambo') ? '✈️' : '🚆',
  };
  const badgeIcon = iconMap[sp.type] || '';

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cx = textBox.x + textBox.w / 2;

  let cursorY = textBox.y + 38;
  if (badgeIcon && !sp.color) {
    // Decorative medallion behind special icons
    ctx.beginPath();
    ctx.arc(cx, textBox.y + 68, 48, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(197, 155, 56, 0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(197, 155, 56, 0.45)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.font = '900 76px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
    ctx.fillText(badgeIcon, cx, textBox.y + 70);
    cursorY = textBox.y + 150;
  } else if (badgeIcon && sp.type === 'station') {
    ctx.font = '900 50px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
    ctx.fillText(badgeIcon, cx, textBox.y + 36);
    cursorY = textBox.y + 90;
  } else {
    cursorY = textBox.y + 48;
  }

  // Crisp espresso-ebony property title on champagne parchment
  ctx.fillStyle = '#131922';
  ctx.font = '900 46px system-ui, "Segoe UI", sans-serif';
  const nameLines = wrapLines(ctx, sp.name.toUpperCase(), textBox.w - 10);
  if (nameLines.length === 2) {
    ctx.font = '900 39px system-ui, "Segoe UI", sans-serif';
  }
  nameLines.forEach((ln, i) => {
    ctx.fillText(ln, cx, cursorY + i * 44);
  });

  // Luxury embossed price / rent plaque at bottom of deed
  let subLabel = sp.subtitle || '';
  let subBg = '#15382c';
  let subBorder = '#c59b38';
  let subFg = '#fde68a';
  if (sp.type === 'prop' || sp.type === 'station') {
    if (sp.ownerId) {
      subLabel = `${sp.ownerIcon || ''} ${fmt(sp.currentRent)}`;
      subBg = sp.ownerColor || '#15382c';
      subBorder = '#ffffff';
      subFg = '#ffffff';
    } else {
      subLabel = fmt(sp.price);
      subBg = '#102c22';
      subBorder = '#d4af37';
      subFg = '#ffe066';
    }
  } else if (sp.type === 'tax') {
    subLabel = `PAY ${fmt(sp.amount)}`;
    subBg = '#7f1d1d';
    subBorder = '#fca5a5';
    subFg = '#fecaca';
  }

  if (subLabel) {
    const pillH = 60;
    const pillY = textBox.y + textBox.h - pillH - 6;
    const pillW = Math.min(textBox.w - 8, 326);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.22)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = subBg;
    roundRect(ctx, cx - pillW / 2, pillY, pillW, pillH, 15);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = subBorder;
    ctx.lineWidth = 3;
    roundRect(ctx, cx - pillW / 2, pillY, pillW, pillH, 15);
    ctx.stroke();

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 4;
    ctx.fillStyle = subFg;
    ctx.font = '900 37px system-ui, "Segoe UI", sans-serif';
    ctx.fillText(subLabel, cx, pillY + pillH / 2 + 2);
    ctx.restore();
  }
}

function createPawnBadgeTexture(icon, name, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 340;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 16, 0, 112);
  bg.addColorStop(0, 'rgba(15, 28, 24, 0.96)');
  bg.addColorStop(1, 'rgba(5, 12, 10, 0.96)');
  ctx.fillStyle = bg;
  roundRect(ctx, 10, 18, 320, 92, 46);
  ctx.fill();

  ctx.strokeStyle = color || '#ffd60a';
  ctx.lineWidth = 6;
  roundRect(ctx, 10, 18, 320, 92, 46);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.lineWidth = 2;
  roundRect(ctx, 16, 24, 308, 80, 40);
  ctx.stroke();

  // Colored medallion behind player icon
  ctx.beginPath();
  ctx.arc(58, 64, 32, 0, Math.PI * 2);
  ctx.fillStyle = color || '#ffd60a';
  ctx.fill();

  ctx.font = '900 42px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(icon || '🎩', 58, 66);

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.font = '900 34px system-ui, "Segoe UI", sans-serif';
  const shortName = String(name || '').slice(0, 10);
  ctx.fillText(shortName, 102, 65);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCenterMatTexture(maxAniso = 4) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');

  // Rich Monte-Carlo emerald velvet radial gradient
  const g = ctx.createRadialGradient(512, 512, 50, 512, 512, 720);
  g.addColorStop(0, '#1c5a45');
  g.addColorStop(0.52, '#10382b');
  g.addColorStop(1, '#071c15');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1024, 1024);

  // Subtle concentric guilloché casino rings
  ctx.save();
  ctx.translate(512, 512);
  for (let r = 160; r <= 420; r += 26) {
    ctx.strokeStyle = r % 52 === 0 ? 'rgba(251, 191, 36, 0.14)' : 'rgba(167, 243, 208, 0.06)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  // 16-ray golden compass star
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(251, 191, 36, 0.18)' : 'rgba(251, 191, 36, 0.08)';
    ctx.lineWidth = i % 2 === 0 ? 3 : 1.5;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 110, Math.sin(a) * 110);
    ctx.lineTo(Math.cos(a) * 390, Math.sin(a) * 390);
    ctx.stroke();
  }
  ctx.restore();

  // Ornate Art-Deco double gold frame + corner fans
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
  ctx.lineWidth = 9;
  roundRect(ctx, 28, 28, 968, 968, 36);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(251, 191, 36, 0.28)';
  ctx.lineWidth = 3.5;
  roundRect(ctx, 48, 48, 928, 928, 26);
  ctx.stroke();

  const corners = [[48, 48, 0], [976, 48, Math.PI / 2], [976, 976, Math.PI], [48, 976, -Math.PI / 2]];
  for (const [cx, cy, rot] of corners) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.42)';
    ctx.lineWidth = 3;
    for (let r = 28; r <= 76; r += 16) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI / 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Embossed Royal Crest Plaque in center
  ctx.save();
  ctx.translate(512, 512);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  const plaqueGrad = ctx.createLinearGradient(-340, -105, 340, 105);
  plaqueGrad.addColorStop(0, '#0a241b');
  plaqueGrad.addColorStop(0.5, '#133d2e');
  plaqueGrad.addColorStop(1, '#081d16');
  ctx.fillStyle = plaqueGrad;
  roundRect(ctx, -350, -104, 700, 208, 36);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(512, 512);
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 6;
  roundRect(ctx, -350, -104, 700, 208, 36);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(254, 240, 138, 0.38)';
  ctx.lineWidth = 2.5;
  roundRect(ctx, -334, -88, 668, 176, 26);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fde68a';
  ctx.font = '900 24px system-ui, "Segoe UI", sans-serif';
  ctx.fillText('★  GRAND SOUTH AFRICAN EDITION  ★', 0, -58);

  const titleGrad = ctx.createLinearGradient(0, -45, 0, 35);
  titleGrad.addColorStop(0, '#fffbeb');
  titleGrad.addColorStop(0.5, '#ffd60a');
  titleGrad.addColorStop(1, '#d97706');
  ctx.fillStyle = titleGrad;
  ctx.font = '900 84px Georgia, "Times New Roman", system-ui, serif';
  ctx.fillText('FLASHPOLY', 0, 4);

  ctx.fillStyle = '#a7f3d0';
  ctx.font = '800 26px system-ui, "Segoe UI", sans-serif';
  ctx.fillText('CAMPS BAY  ·  KRUGER PARK  ·  SANDTON  ·  V&A', 0, 62);
  ctx.restore();

  // Gold card-bay outlines on felt
  const bays = [
    [266, 266, -0.35, 'CHANCE'],
    [758, 758, -0.35, 'BRAAI CHEST'],
  ];
  for (const [bx, by, brot] of bays) {
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(brot);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
    ctx.lineWidth = 4;
    roundRect(ctx, -104, -70, 208, 140, 16);
    ctx.stroke();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createDeckTopTexture(title, emoji, primaryHex, darkHex) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 340;
  const ctx = canvas.getContext('2d');

  // Cream playing-card outer margin
  ctx.fillStyle = '#fcf8ee';
  ctx.fillRect(0, 0, 512, 340);

  const g = ctx.createRadialGradient(256, 170, 20, 256, 170, 260);
  g.addColorStop(0, primaryHex);
  g.addColorStop(1, darkHex);
  ctx.fillStyle = g;
  roundRect(ctx, 18, 18, 476, 304, 22);
  ctx.fill();

  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 8;
  roundRect(ctx, 30, 30, 452, 280, 16);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 2.5;
  roundRect(ctx, 42, 42, 428, 256, 12);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 92px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
  ctx.fillText(emoji, 256, 128);
  ctx.fillStyle = '#fffbeb';
  ctx.font = '900 44px Georgia, "Times New Roman", system-ui, serif';
  ctx.fillText(title, 256, 246);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRoundedBoxGeometry(w, h, d, radius = 0.08, bevelSegs = 4) {
  const iw = Math.max(0.02, w - radius * 2);
  const ih = Math.max(0.02, h - radius * 2);
  const shape = new THREE.Shape();
  const x = -iw / 2;
  const y = -ih / 2;
  shape.moveTo(x, y + radius);
  shape.lineTo(x, y + ih - radius);
  shape.quadraticCurveTo(x, y + ih, x + radius, y + ih);
  shape.lineTo(x + iw - radius, y + ih);
  shape.quadraticCurveTo(x + iw, y + ih, x + iw, y + ih - radius);
  shape.lineTo(x + iw, y + radius);
  shape.quadraticCurveTo(x + iw, y, x + iw - radius, y);
  shape.lineTo(x + radius, y);
  shape.quadraticCurveTo(x, y, x, y + radius);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, d - radius * 2),
    bevelEnabled: true,
    bevelSegments: bevelSegs,
    steps: 1,
    bevelSize: radius,
    bevelThickness: radius,
    curveSegments: bevelSegs * 2,
  });
  geo.center();
  return geo;
}

function createGableRoofGeometry(width, height, depth) {
  const shape = new THREE.Shape();
  shape.moveTo(-width / 2, 0);
  shape.lineTo(0, height);
  shape.lineTo(width / 2, 0);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.015,
    bevelThickness: 0.015,
  });
  geo.center();
  return geo;
}

function createSculptedPawnLatheGeometry(radialSegs = 28) {
  // Classic Staunton / Luxury Parlor silhouette profile [radius, y]
  const pts = [
    new THREE.Vector2(0.00, 0.00),
    new THREE.Vector2(0.31, 0.00),
    new THREE.Vector2(0.32, 0.045),
    new THREE.Vector2(0.28, 0.075),
    new THREE.Vector2(0.29, 0.105),
    new THREE.Vector2(0.23, 0.14),
    new THREE.Vector2(0.16, 0.24),
    new THREE.Vector2(0.125, 0.36),
    new THREE.Vector2(0.115, 0.44),
    new THREE.Vector2(0.185, 0.475),
    new THREE.Vector2(0.185, 0.505),
    new THREE.Vector2(0.115, 0.53),
    new THREE.Vector2(0.165, 0.61),
    new THREE.Vector2(0.175, 0.67),
    new THREE.Vector2(0.135, 0.74),
    new THREE.Vector2(0.055, 0.785),
    new THREE.Vector2(0.00, 0.795),
  ];
  return new THREE.LatheGeometry(pts, radialSegs);
}

// Only trigger software low-perf fallback when WebGL is actually CPU-emulated (SwiftShader / Basic Render)
function detectLowPerfWebGL() {
  try {
    const override = localStorage.getItem('mp_perf');
    if (override === 'low') return true;
    if (override === 'high') return false;
  } catch {}
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl');
    if (!gl) return true;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    if (/swiftshader|llvmpipe|softpipe|software|microsoft basic render|warp|mesa offscreen/i.test(renderer)) {
      return true;
    }
  } catch {}
  return false;
}

export class FlashPolyScene3D {
  constructor(container, { onEventBeat } = {}) {
    this.container = container;
    this.onEventBeat = onEventBeat || (() => {});
    this.disposed = false;
    this.cameraMode = 'dynamic';
    this.lowPerf = detectLowPerfWebGL();
    this._perfFrames = 0;
    this._perfAccumMs = 0;
    this._perfDegraded = this.lowPerf;
    this._dirtyFrames = 12;
    this._lastRenderAt = 0;
    this._camMoving = false;
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.toggle('perf-low', this.lowPerf);
    }

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x061510, 0.014);
    this._envTex = createStudioEnvTexture();
    this.scene.environment = this._envTex;

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(39, w / h, 0.5, 95);
    this.camera.position.set(0, 16.8, 15.4);
    this.camera.lookAt(0, -0.25, 0.7);

    this.camPosCur = new THREE.Vector3(0, 16.8, 15.4);
    this.camLookCur = new THREE.Vector3(0, -0.25, 0.7);
    this._tmpDesiredPos = new THREE.Vector3();
    this._tmpDesiredLook = new THREE.Vector3();
    this._tmpOffset = new THREE.Vector3();
    this._tmpSpotTarget = new THREE.Vector3();
    this.camFocusTarget = null;
    this.orbitYawOffset = 0;
    this.orbitPitchOffset = 0;

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.lowPerf,
      alpha: true,
      powerPreference: 'high-performance',
    });
    const dpr = window.devicePixelRatio || 1;
    this.renderer.setPixelRatio(this.lowPerf ? Math.min(dpr, 0.9) : Math.min(dpr, 1.5));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = this.lowPerf ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    // Soft baked AO contact shadows give cleaner grounding than jagged shadow maps at 0ms GPU cost!
    this.renderer.shadowMap.enabled = false;
    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    this.maxAniso = this.lowPerf ? 1 : Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this._shadowTex = createSoftShadowTexture();
    this._shadowPlaneGeo = new THREE.PlaneGeometry(1, 1);
    this._shadowPlaneGeo.rotateX(-Math.PI / 2);
    this._particleGeo = new THREE.OctahedronGeometry(0.085, 0);
    this._particleMats = new Map();

    this.boardGroup = new THREE.Group();
    this.scene.add(this.boardGroup);

    this.tileRecords = new Map();
    this.pawnRecords = new Map();
    this.particles = [];
    this.shockwaves = [];
    this.diceAnim = null;
    this.sirenUntil = 0;
    this.jailLiftUntil = 0;
    this.lastPotAmount = 100;
    this.activePlayerId = null;

    this._setupLights();
    this._setupTableAndPlinth();
    this._setupCenterProps();
    this._setupDice();
    this._setupDragOrbit();

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);

    this.clock = new THREE.Clock();
    this._animate = this._animate.bind(this);
    requestAnimationFrame(this._animate);
  }

  _makeMat(opts) {
    if (!this.lowPerf) return new THREE.MeshStandardMaterial(opts);
    const { roughness, metalness, envMapIntensity, ...lambertOpts } = opts;
    return new THREE.MeshLambertMaterial(lambertOpts);
  }

  _makeContactShadow(sizeX, sizeZ, opacity = 0.48) {
    const mat = new THREE.MeshBasicMaterial({
      map: this._shadowTex,
      transparent: true,
      opacity,
      depthWrite: false,
    });
    const m = new THREE.Mesh(this._shadowPlaneGeo, mat);
    m.scale.set(sizeX, 1, sizeZ);
    return m;
  }

  _setupLights() {
    const hemi = new THREE.HemisphereLight(0xfff8e7, 0x0a221a, 0.92);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff1d0, 1.55);
    key.position.set(9.5, 19.5, 12.5);
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0xbae6fd, 0.48);
    fill.position.set(-12, 12, -10);
    this.scene.add(fill);

    if (!this.lowPerf) {
      this.activeSpot = new THREE.PointLight(0xffd60a, 1.25, 7.5, 1.6);
      this.activeSpot.position.set(3 * TILE_STEP, 2.8, 3 * TILE_STEP);
      this.scene.add(this.activeSpot);

      this.sirenRed = new THREE.PointLight(0xef4444, 0, 12, 1.5);
      this.sirenBlue = new THREE.PointLight(0x3b82f6, 0, 12, 1.5);
      this.sirenRed.position.set(3 * TILE_STEP, 2.5, -3 * TILE_STEP);
      this.sirenBlue.position.set(-3 * TILE_STEP, 2.5, 3 * TILE_STEP);
      this.scene.add(this.sirenRed, this.sirenBlue);
    } else {
      this.activeSpot = null;
      this.sirenRed = null;
      this.sirenBlue = null;
    }
  }

  _setupTableAndPlinth() {
    // 1. Luxury Emerald Velvet Salon Table + Brass Outer Rail
    const tableTex = createTableVelvetTexture();
    const tableGeo = new THREE.CylinderGeometry(23, 23, 0.45, this.lowPerf ? 36 : 64);
    const tableMat = this._makeMat({
      map: tableTex,
      roughness: 0.88,
      metalness: 0.04,
    });
    const table = new THREE.Mesh(tableGeo, tableMat);
    table.position.y = -0.64;
    this.boardGroup.add(table);

    // Soft ambient shadow pool beneath the mahogany board cabinet
    const boardShadow = this._makeContactShadow(TILE_STEP * 7 + 3.4, TILE_STEP * 7 + 3.4, 0.65);
    boardShadow.position.y = -0.405;
    this.boardGroup.add(boardShadow);

    // 2. Handcrafted Burl-Mahogany Stepped Cabinet Plinth
    const outerSize = TILE_STEP * 7 + 0.88;
    const woodTex = createWoodgrainTexture(this.maxAniso);
    const mahoganyMat = this._makeMat({
      map: woodTex,
      roughness: 0.26,
      metalness: 0.14,
      envMapIntensity: 0.85,
    });
    const cabinetBase = new THREE.Mesh(
      createRoundedBoxGeometry(outerSize + 0.34, 0.26, outerSize + 0.34, 0.10, this.lowPerf ? 2 : 4),
      mahoganyMat
    );
    cabinetBase.position.y = -0.28;
    this.boardGroup.add(cabinetBase);

    const cabinetUpper = new THREE.Mesh(
      createRoundedBoxGeometry(outerSize, 0.30, outerSize, 0.08, this.lowPerf ? 2 : 4),
      mahoganyMat
    );
    cabinetUpper.position.y = -0.10;
    this.boardGroup.add(cabinetUpper);

    // 3. Brushed Gold Inlay Bed + Beveled Brass Molding
    this.brassMat = this._makeMat({
      color: 0xf5c445,
      roughness: 0.22,
      metalness: 0.88,
      envMapIntensity: 1.15,
    });
    this.goldMat = this._makeMat({
      color: 0xffd60a,
      roughness: 0.18,
      metalness: 0.92,
      emissive: 0x3b2300,
      emissiveIntensity: 0.22,
      envMapIntensity: 1.25,
    });

    // Precision brass grout bed beneath all 24 tiles (eliminates empty air gaps!)
    const inlaySpan = TILE_STEP * 7 + 0.12;
    const brassBed = new THREE.Mesh(new THREE.BoxGeometry(inlaySpan, 0.12, inlaySpan), this.brassMat);
    brassBed.position.y = 0.04;
    this.boardGroup.add(brassBed);

    // 4 Turned-Brass Corner Cabinet Bolsters with Domed Finials
    const bolsterOffset = outerSize / 2 - 0.04;
    const bolsterGeo = new THREE.CylinderGeometry(0.28, 0.32, 0.44, this.lowPerf ? 14 : 24);
    const finialGeo = new THREE.SphereGeometry(0.24, this.lowPerf ? 12 : 20, 12);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const b = new THREE.Mesh(bolsterGeo, this.brassMat);
        b.position.set(sx * bolsterOffset, -0.12, sz * bolsterOffset);
        const f = new THREE.Mesh(finialGeo, this.goldMat);
        f.scale.set(1, 0.55, 1);
        f.position.set(sx * bolsterOffset, 0.09, sz * bolsterOffset);
        this.boardGroup.add(b, f);
      }
    }

    // 5. Recessed Emerald Guilloché Casino Felt Centerpiece + Inner Brass Frame
    const centerSize = TILE_STEP * 5 - 0.04;
    const innerBrassFrame = new THREE.Mesh(
      new THREE.BoxGeometry(centerSize + 0.12, 0.22, centerSize + 0.12),
      this.brassMat
    );
    innerBrassFrame.position.y = 0.07;
    this.boardGroup.add(innerBrassFrame);

    const centerTex = createCenterMatTexture(this.maxAniso);
    const centerMat = this._makeMat({
      map: centerTex,
      roughness: 0.78,
      metalness: 0.04,
    });
    const centerBoard = new THREE.Mesh(new THREE.BoxGeometry(centerSize, 0.22, centerSize), centerMat);
    centerBoard.position.y = 0.085;
    this.boardGroup.add(centerBoard);

    // 6. Architectural Villa, Grand Hotel & Vaulted Station Shared Geometries & Materials
    const villaFacadeTex = createBuildingFacadeTexture('villa');
    const hotelFacadeTex = createBuildingFacadeTexture('hotel');

    this.stonePlinthMat = this._makeMat({ color: 0xd6cfc2, roughness: 0.65, metalness: 0.08 });
    this.villaWallMat = this._makeMat({ map: villaFacadeTex, roughness: 0.52, metalness: 0.04 });
    this.villaSideMat = this._makeMat({ color: 0xf7f2e6, roughness: 0.55, metalness: 0.04 });
    this.villaRoofMat = this._makeMat({ color: 0x0f766e, roughness: 0.34, metalness: 0.22 });
    this.chimneyMat = this._makeMat({ color: 0x9a3412, roughness: 0.6, metalness: 0.08 });

    this.hotelWallMat = this._makeMat({ map: hotelFacadeTex, roughness: 0.38, metalness: 0.10 });
    this.hotelSideMat = this._makeMat({ color: 0xf3ead8, roughness: 0.44, metalness: 0.08 });
    this.hotelRoofMat = this._makeMat({ color: 0x991b1b, roughness: 0.28, metalness: 0.28 });
    this.glassVaultMat = this._makeMat({
      color: 0x38bdf8,
      roughness: 0.12,
      metalness: 0.78,
      transparent: true,
      opacity: 0.86,
      envMapIntensity: 1.35,
    });

    this.villaPlinthGeo = new THREE.BoxGeometry(0.38, 0.05, 0.34);
    this.villaBodyGeo = new THREE.BoxGeometry(0.34, 0.24, 0.28);
    this.villaRoofGeo = createGableRoofGeometry(0.42, 0.17, 0.34);
    this.chimneyGeo = new THREE.BoxGeometry(0.06, 0.15, 0.06);

    this.hotelPlinthGeo = new THREE.BoxGeometry(0.68, 0.07, 0.44);
    this.hotelBodyGeo = new THREE.BoxGeometry(0.60, 0.42, 0.36);
    this.hotelPenthouseGeo = new THREE.BoxGeometry(0.44, 0.16, 0.28);
    this.hotelMansardGeo = new THREE.ConeGeometry(0.34, 0.18, 4);
    this.hotelCanopyGeo = new THREE.BoxGeometry(0.26, 0.035, 0.14);
    this.hotelSpireGeo = new THREE.CylinderGeometry(0.012, 0.026, 0.16, 8);

    this.pawnLatheGeo = createSculptedPawnLatheGeometry(this.lowPerf ? 16 : 28);
  }

  _createVillaGroup() {
    const g = new THREE.Group();
    const plinth = new THREE.Mesh(this.villaPlinthGeo, this.stonePlinthMat);
    plinth.position.y = 0.025;
    const walls = new THREE.Mesh(this.villaBodyGeo, [
      this.villaSideMat, this.villaSideMat,
      this.villaSideMat, this.villaSideMat,
      this.villaWallMat, this.villaWallMat,
    ]);
    walls.position.y = 0.17;
    const roof = new THREE.Mesh(this.villaRoofGeo, this.villaRoofMat);
    roof.position.y = 0.365;
    const chimney = new THREE.Mesh(this.chimneyGeo, this.chimneyMat);
    chimney.position.set(0.11, 0.39, -0.05);
    const sh = this._makeContactShadow(0.50, 0.46, 0.38);
    sh.position.y = 0.004;
    g.add(sh, plinth, walls, roof, chimney);
    return g;
  }

  _createGrandHotelGroup() {
    const g = new THREE.Group();
    const plinth = new THREE.Mesh(this.hotelPlinthGeo, this.stonePlinthMat);
    plinth.position.y = 0.035;
    const tower = new THREE.Mesh(this.hotelBodyGeo, [
      this.hotelSideMat, this.hotelSideMat,
      this.hotelSideMat, this.hotelSideMat,
      this.hotelWallMat, this.hotelWallMat,
    ]);
    tower.position.y = 0.28;
    const canopy = new THREE.Mesh(this.hotelCanopyGeo, this.goldMat);
    canopy.position.set(0, 0.15, 0.22);
    const penthouse = new THREE.Mesh(this.hotelPenthouseGeo, this.hotelWallMat);
    penthouse.position.y = 0.56;
    const mansard = new THREE.Mesh(this.hotelMansardGeo, this.hotelRoofMat);
    mansard.rotation.y = Math.PI / 4;
    mansard.scale.set(1.25, 1, 0.88);
    mansard.position.y = 0.72;
    const spire = new THREE.Mesh(this.hotelSpireGeo, this.goldMat);
    spire.position.y = 0.86;
    const sh = this._makeContactShadow(0.84, 0.60, 0.46);
    sh.position.y = 0.004;
    g.add(sh, plinth, tower, canopy, penthouse, mansard, spire);
    return g;
  }

  _createStationTerminal() {
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.05, 0.32), this.stonePlinthMat);
    base.position.y = 0.025;
    g.add(base);

    const colGeo = new THREE.CylinderGeometry(0.022, 0.026, 0.18, 8);
    for (const cx of [-0.28, 0.28]) {
      for (const cz of [-0.10, 0.10]) {
        const col = new THREE.Mesh(colGeo, this.brassMat);
        col.position.set(cx, 0.13, cz);
        g.add(col);
      }
    }
    const vaultGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.74, 14, 1, false, 0, Math.PI);
    vaultGeo.rotateZ(Math.PI / 2);
    const vault = new THREE.Mesh(vaultGeo, this.glassVaultMat);
    vault.position.y = 0.21;
    vault.scale.set(1, 0.75, 1);
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.025, 0.035), this.goldMat);
    ridge.position.y = 0.335;
    g.add(vault, ridge);
    return g;
  }

  _setupCenterProps() {
    const edgeTex = createCardEdgeTexture();
    const deckSideMat = this._makeMat({ map: edgeTex, roughness: 0.65, metalness: 0.02 });

    // 1. 3D Chance Card Stack
    const chanceTop = createDeckTopTexture('CHANCE', '❓', '#ea580c', '#7c2d12');
    const chanceMats = [
      deckSideMat, deckSideMat,
      this._makeMat({ map: chanceTop, roughness: 0.30, metalness: 0.08 }),
      deckSideMat, deckSideMat, deckSideMat,
    ];
    const chanceShadow = this._makeContactShadow(2.15, 1.55, 0.45);
    chanceShadow.position.set(-2.55, 0.20, -2.55);
    chanceShadow.rotation.y = 0.35;
    this.boardGroup.add(chanceShadow);

    this.chanceDeck = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.22, 1.22), chanceMats);
    this.chanceDeck.position.set(-2.55, 0.31, -2.55);
    this.chanceDeck.rotation.y = 0.35;
    this.boardGroup.add(this.chanceDeck);

    // 2. 3D Braai Chest Card Stack
    const chestTop = createDeckTopTexture('BRAAI CHEST', '🔥', '#b45309', '#451a03');
    const chestMats = [
      deckSideMat, deckSideMat,
      this._makeMat({ map: chestTop, roughness: 0.30, metalness: 0.08 }),
      deckSideMat, deckSideMat, deckSideMat,
    ];
    const chestShadow = this._makeContactShadow(2.15, 1.55, 0.45);
    chestShadow.position.set(2.55, 0.20, 2.55);
    chestShadow.rotation.y = 0.35;
    this.boardGroup.add(chestShadow);

    this.chestDeck = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.22, 1.22), chestMats);
    this.chestDeck.position.set(2.55, 0.31, 2.55);
    this.chestDeck.rotation.y = 0.35;
    this.boardGroup.add(this.chestDeck);

    // 3. Free Parking Jackpot Velvet Tray, Cash Bundle & Gold Krugerrands
    this.potGroup = new THREE.Group();
    this.potGroup.position.set(-3.25, 0.20, 3.15);
    this.boardGroup.add(this.potGroup);

    const trayRim = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.92, 0.07, 28), this.brassMat);
    trayRim.position.y = 0.035;
    const trayVelvet = new THREE.Mesh(
      new THREE.CylinderGeometry(0.76, 0.76, 0.08, 24),
      this._makeMat({ color: 0x7f1d1d, roughness: 0.85, metalness: 0.04 })
    );
    trayVelvet.position.y = 0.04;
    const billStack = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.09, 0.36),
      this._makeMat({ color: 0x16a34a, roughness: 0.55, metalness: 0.05 })
    );
    billStack.position.set(-0.14, 0.11, 0.20);
    billStack.rotation.y = 0.28;
    const billBand = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.096, 0.37), this.goldMat);
    billBand.position.copy(billStack.position);
    billBand.rotation.copy(billStack.rotation);
    this.potGroup.add(trayRim, trayVelvet, billStack, billBand);

    this.potCoins = [];
    const coinGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.06, 22);
    for (let i = 0; i < 12; i++) {
      const coin = new THREE.Mesh(coinGeo, this.goldMat);
      const col = i % 3;
      const layer = Math.floor(i / 3);
      coin.position.set((col - 1) * 0.30 + 0.12, 0.10 + layer * 0.065, col === 1 ? -0.22 : -0.02);
      this.potGroup.add(coin);
      this.potCoins.push(coin);
    }

    // 4. Wrought-Steel & Brass Jail Cell on Tile 6 (Bottom-Left Corner)
    const jailPos = tileWorldXZ(6);
    this.jailCage = new THREE.Group();
    this.jailCage.position.set(jailPos.x + 0.22, CORNER_H, jailPos.z - 0.22);
    const barMat = this._makeMat({ color: 0xcbd5e1, roughness: 0.22, metalness: 0.88, envMapIntensity: 1.2 });
    const barGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.82, 10);
    const cageSpan = 0.92;
    for (let i = -2; i <= 2; i++) {
      const t = (i / 2) * (cageSpan / 2);
      const b1 = new THREE.Mesh(barGeo, barMat); b1.position.set(t, 0.41, -cageSpan / 2);
      const b2 = new THREE.Mesh(barGeo, barMat); b2.position.set(t, 0.41, cageSpan / 2);
      const b3 = new THREE.Mesh(barGeo, barMat); b3.position.set(-cageSpan / 2, 0.41, t);
      const b4 = new THREE.Mesh(barGeo, barMat); b4.position.set(cageSpan / 2, 0.41, t);
      this.jailCage.add(b1, b2, b3, b4);
    }
    const corniceMat = this.brassMat;
    const topBeamA = new THREE.Mesh(new THREE.BoxGeometry(cageSpan + 0.10, 0.065, 0.065), corniceMat);
    topBeamA.position.set(0, 0.83, -cageSpan / 2);
    const topBeamB = topBeamA.clone();
    topBeamB.position.set(0, 0.83, cageSpan / 2);
    const topBeamC = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.065, cageSpan + 0.10), corniceMat);
    topBeamC.position.set(-cageSpan / 2, 0.83, 0);
    const topBeamD = topBeamC.clone();
    topBeamD.position.set(cageSpan / 2, 0.83, 0);
    this.jailCage.add(topBeamA, topBeamB, topBeamC, topBeamD);
    this.boardGroup.add(this.jailCage);

    // 5. Sculpted Police Siren Dome on Tile 18 (Go To Jail)
    const gtjPos = tileWorldXZ(18);
    const sirenGroup = new THREE.Group();
    sirenGroup.position.set(gtjPos.x + 0.56, CORNER_H, gtjPos.z - 0.56);
    const sirenBase = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.25, 0.08, 18), this.brassMat);
    sirenBase.position.y = 0.04;
    this.beaconMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.65),
      this._makeMat({ color: 0xef4444, emissive: 0xb91c1c, emissiveIntensity: 0.6, roughness: 0.15, metalness: 0.1 })
    );
    this.beaconMesh.position.y = 0.10;
    sirenGroup.add(sirenBase, this.beaconMesh);
    this.boardGroup.add(sirenGroup);

    // 6. Active Turn Double Golden Halo Ring
    const haloGroup = new THREE.Group();
    const outerHalo = new THREE.Mesh(
      new THREE.RingGeometry(0.38, 0.47, 36).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffd60a, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
    );
    const innerHalo = new THREE.Mesh(
      new THREE.RingGeometry(0.29, 0.33, 36).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xfef08a, side: THREE.DoubleSide, transparent: true, opacity: 0.55 })
    );
    haloGroup.add(outerHalo, innerHalo);
    this.activeHalo = haloGroup;
    this.activeHalo.visible = false;
    this.boardGroup.add(this.activeHalo);
  }

  _buildRoundedDie(faceTextures) {
    const group = new THREE.Group();
    const size = 0.84;
    const bodyGeo = createRoundedBoxGeometry(size, size, size, 0.105, this.lowPerf ? 3 : 5);
    const ivoryMat = this._makeMat({
      color: 0xfbf6ea,
      roughness: 0.16,
      metalness: 0.05,
      envMapIntensity: 0.9,
    });
    const body = new THREE.Mesh(bodyGeo, ivoryMat);
    group.add(body);

    // 6 flush pip face decals: [value, pos, rot] matching faceUpQuaternion (+X=3, -X=4, +Y=1, -Y=6, +Z=2, -Z=5)
    const half = size / 2 + 0.002;
    const plateGeo = new THREE.PlaneGeometry(0.69, 0.69);
    const faces = [
      { tex: faceTextures[3], pos: [half, 0, 0], rot: [0, Math.PI / 2, 0] },
      { tex: faceTextures[4], pos: [-half, 0, 0], rot: [0, -Math.PI / 2, 0] },
      { tex: faceTextures[1], pos: [0, half, 0], rot: [-Math.PI / 2, 0, 0] },
      { tex: faceTextures[6], pos: [0, -half, 0], rot: [Math.PI / 2, 0, 0] },
      { tex: faceTextures[2], pos: [0, 0, half], rot: [0, 0, 0] },
      { tex: faceTextures[5], pos: [0, 0, -half], rot: [0, Math.PI, 0] },
    ];
    for (const f of faces) {
      const m = new THREE.Mesh(
        plateGeo,
        this._makeMat({
          map: f.tex,
          transparent: true,
          roughness: 0.18,
          metalness: 0.04,
        })
      );
      m.position.set(f.pos[0], f.pos[1], f.pos[2]);
      m.rotation.set(f.rot[0], f.rot[1], f.rot[2]);
      group.add(m);
    }
    return group;
  }

  _setupDice() {
    const faceTextures = {};
    for (let v = 1; v <= 6; v++) {
      faceTextures[v] = createDieFaceTexture(v, this.maxAniso);
    }

    this.die1 = this._buildRoundedDie(faceTextures);
    this.die2 = this._buildRoundedDie(faceTextures);
    this.die1.position.set(-0.68, 0.62, 0.15);
    this.die2.position.set(0.68, 0.62, -0.15);
    this.die1.quaternion.copy(faceUpQuaternion(6, 0.2));
    this.die2.quaternion.copy(faceUpQuaternion(6, -0.25));
    this.boardGroup.add(this.die1, this.die2);

    this.die1Shadow = this._makeContactShadow(1.18, 1.18, 0.52);
    this.die2Shadow = this._makeContactShadow(1.18, 1.18, 0.52);
    this.die1Shadow.position.set(-0.68, 0.202, 0.15);
    this.die2Shadow.position.set(0.68, 0.202, -0.15);
    this.boardGroup.add(this.die1Shadow, this.die2Shadow);
  }

  _setupDragOrbit() {
    const dom = this.renderer.domElement;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    dom.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    });
    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      this._dirtyFrames = Math.max(this._dirtyFrames, 6);
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      this.orbitYawOffset = Math.max(-0.85, Math.min(0.85, this.orbitYawOffset - dx * 0.0045));
      this.orbitPitchOffset = Math.max(-2.5, Math.min(3.5, this.orbitPitchOffset + dy * 0.02));
    });
    window.addEventListener('pointerup', () => { dragging = false; });
    dom.addEventListener('dblclick', () => {
      this._dirtyFrames = Math.max(this._dirtyFrames, 10);
      this.orbitYawOffset = 0;
      this.orbitPitchOffset = 0;
    });
  }

  setCameraMode(mode) {
    if (CAMERA_PRESETS[mode]) {
      this.cameraMode = mode;
      this.orbitYawOffset = 0;
      this.orbitPitchOffset = 0;
      this._dirtyFrames = Math.max(this._dirtyFrames, 15);
    }
    return this.cameraMode;
  }

  cycleCameraMode() {
    const order = ['dynamic', 'angled', 'isometric', 'topdown'];
    const idx = (order.indexOf(this.cameraMode) + 1) % order.length;
    return this.setCameraMode(order[idx]);
  }

  focusSpace(spaceId, durationMs = 1500, zoom = 0.28) {
    if (this.cameraMode !== 'dynamic') return;
    const { x, z } = tileWorldXZ(spaceId);
    const base = CAMERA_PRESETS.dynamic;
    const pos = new THREE.Vector3(
      base.pos[0] + x * zoom,
      base.pos[1] - 2.2 * zoom,
      base.pos[2] + z * zoom * 0.55
    );
    const look = new THREE.Vector3(x * 0.42, 0.25, z * 0.42);
    this.camFocusTarget = { pos, look, until: performance.now() + durationMs };
    this._dirtyFrames = Math.max(this._dirtyFrames, 12);
  }

  focusCenter(durationMs = 1200) {
    if (this.cameraMode !== 'dynamic') return;
    this.camFocusTarget = {
      pos: new THREE.Vector3(0, 14.4, 12.2),
      look: new THREE.Vector3(0, 0.2, 0.25),
      until: performance.now() + durationMs,
    };
    this._dirtyFrames = Math.max(this._dirtyFrames, 12);
  }

  _ensureTiles(board, freeParkingPot) {
    for (const sp of board) {
      const sig = `${sp.ownerId || ''}|${sp.ownerColor || ''}|${sp.currentRent}|${sp.level}|${sp.monopoly ? 1 : 0}|${sp.type === 'parking' ? freeParkingPot : 0}`;
      let rec = this.tileRecords.get(sp.id);

      if (!rec) {
        const { x, z } = tileWorldXZ(sp.id);
        const side = tileSide(sp.id);
        const isCorner = side === 'corner';
        const h = isCorner ? CORNER_H : TILE_H;

        const group = new THREE.Group();
        group.position.set(x, 0, z);

        const canvas = document.createElement('canvas');
        canvas.width = 512;
        canvas.height = 512;
        drawTileCanvas(canvas, sp, freeParkingPot);

        const topTex = new THREE.CanvasTexture(canvas);
        topTex.colorSpace = THREE.SRGBColorSpace;
        topTex.anisotropy = this.maxAniso;

        const sideMat = this._makeMat({
          color: isCorner ? 0x163d2f : 0xd8ccb4,
          roughness: 0.38,
          metalness: isCorner ? 0.35 : 0.12,
        });
        const topMat = this._makeMat({
          map: topTex,
          roughness: 0.28,
          metalness: 0.06,
        });

        const mesh = new THREE.Mesh(
          new THREE.BoxGeometry(TILE_SIZE, h, TILE_SIZE),
          [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]
        );
        mesh.position.y = h / 2;
        group.add(mesh);

        // Vaulted glass-and-brass transit terminal on SA Stations / Airports
        if (sp.type === 'station') {
          const term = this._createStationTerminal();
          const bz = (side === 'north' || side === 'south') ? (-TILE_SIZE / 2 + 0.25) : 0;
          const bx = side === 'west' ? (-TILE_SIZE / 2 + 0.25) : (side === 'east' ? (TILE_SIZE / 2 - 0.25) : 0);
          if (side === 'west' || side === 'east') term.rotation.y = Math.PI / 2;
          term.position.set(bx, h, bz);
          group.add(term);
        }

        // Glowing metallic ownership collar around tile base
        const collarH = h - 0.02;
        const ownerFrame = new THREE.Mesh(
          new THREE.BoxGeometry(TILE_SIZE + 0.06, collarH, TILE_SIZE + 0.06),
          this._makeMat({
            color: 0xffd60a,
            emissive: 0xffd60a,
            emissiveIntensity: 0.55,
            roughness: 0.22,
            metalness: 0.65,
          })
        );
        ownerFrame.position.y = collarH / 2;
        ownerFrame.visible = false;
        group.add(ownerFrame);

        const buildingsGroup = new THREE.Group();
        buildingsGroup.position.y = h;
        group.add(buildingsGroup);

        this.boardGroup.add(group);
        rec = {
          id: sp.id,
          side,
          isCorner,
          h,
          group,
          canvas,
          topTex,
          ownerFrame,
          buildingsGroup,
          currentLevel: 0,
          signature: '',
        };
        this.tileRecords.set(sp.id, rec);
      }

      if (rec.signature !== sig) {
        drawTileCanvas(rec.canvas, sp, freeParkingPot);
        rec.topTex.needsUpdate = true;

        if (sp.ownerId && sp.ownerColor) {
          rec.ownerFrame.visible = true;
          const c = new THREE.Color(sp.ownerColor);
          rec.ownerFrame.material.color.copy(c);
          if (rec.ownerFrame.material.emissive) {
            rec.ownerFrame.material.emissive.copy(c);
            rec.ownerFrame.material.emissiveIntensity = sp.monopoly ? 0.85 : 0.42;
          }
        } else {
          rec.ownerFrame.visible = false;
        }

        if (rec.currentLevel !== (sp.level || 0)) {
          this._rebuildTileStructures(rec, sp.level || 0, rec.signature !== '');
          rec.currentLevel = sp.level || 0;
        }
        rec.signature = sig;
      }
    }
  }

  _rebuildTileStructures(rec, level, animateDrop = false) {
    while (rec.buildingsGroup.children.length) {
      rec.buildingsGroup.remove(rec.buildingsGroup.children[0]);
    }
    if (level <= 0) return;

    const side = rec.side;
    const isHoriz = side === 'north' || side === 'south';
    const stripOffset = isHoriz ? (-TILE_SIZE / 2 + 0.26) : (side === 'west' ? -TILE_SIZE / 2 + 0.25 : TILE_SIZE / 2 - 0.25);
    const faceRot = side === 'west' ? Math.PI / 2 : (side === 'east' ? -Math.PI / 2 : 0);

    if (level >= 3) {
      const hotel = this._createGrandHotelGroup();
      hotel.rotation.y = faceRot;
      hotel.position.set(isHoriz ? 0 : stripOffset, animateDrop ? 2.1 : 0, isHoriz ? stripOffset : 0);
      hotel.userData.dropAnim = animateDrop ? { t: 0, startY: 2.1 } : null;
      rec.buildingsGroup.add(hotel);
    } else {
      const offsets = level === 1 ? [0] : [-0.34, 0.34];
      offsets.forEach((off, idx) => {
        const villa = this._createVillaGroup();
        villa.rotation.y = faceRot;
        const px = isHoriz ? off : stripOffset;
        const pz = isHoriz ? stripOffset : off;
        const startY = animateDrop ? 1.8 + idx * 0.35 : 0;
        villa.position.set(px, startY, pz);
        villa.userData.dropAnim = animateDrop ? { t: -idx * 0.12, startY } : null;
        rec.buildingsGroup.add(villa);
      });
    }

    if (animateDrop) {
      this._dirtyFrames = Math.max(this._dirtyFrames, 30);
      const { x, z } = tileWorldXZ(rec.id);
      this.spawnBurst(x, rec.h + 0.35, z, level >= 3 ? 0xffd60a : 0x22c55e, 26);
    }
  }

  _pawnSlotPosition(spaceId, slotIndex, totalHere, inJail) {
    const { x, z } = tileWorldXZ(spaceId);
    const side = tileSide(spaceId);
    const h = side === 'corner' ? CORNER_H : TILE_H;

    if (spaceId === 6) {
      if (inJail) {
        const angle = (slotIndex / Math.max(1, totalHere)) * Math.PI * 2;
        const r = totalHere > 1 ? 0.20 : 0;
        return new THREE.Vector3(x + 0.22 + Math.cos(angle) * r, h, z - 0.22 + Math.sin(angle) * r);
      }
      const visitOffsets = [[-0.64, 0.58], [-0.25, 0.68], [-0.68, 0.18], [0.18, 0.68]];
      const [ox, oz] = visitOffsets[slotIndex % visitOffsets.length];
      return new THREE.Vector3(x + ox, h, z + oz);
    }

    if (totalHere <= 1) {
      const nudgeZ = (side === 'north' || side === 'south') ? 0.16 : 0;
      return new THREE.Vector3(x, h, z + nudgeZ);
    }

    const radius = totalHere <= 3 ? 0.33 : 0.45;
    const angle = (slotIndex / totalHere) * Math.PI * 2 + 0.4;
    return new THREE.Vector3(x + Math.cos(angle) * radius, h, z + Math.sin(angle) * radius);
  }

  _ensurePawn(player) {
    let rec = this.pawnRecords.get(player.id);
    const badgeKey = `${player.icon}|${player.name}|${player.color}`;
    if (!rec) {
      const group = new THREE.Group();
      const col = new THREE.Color(player.color || '#ffd60a');
      const pawnMat = this._makeMat({
        color: col,
        roughness: 0.18,
        metalness: 0.72,
        envMapIntensity: 1.25,
      });

      // Lathe-turned sculpted luxury parlor piece + brushed gold pedestal rings
      const latheBody = new THREE.Mesh(this.pawnLatheGeo, pawnMat);
      const baseRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.295, 0.026, this.lowPerf ? 8 : 12, this.lowPerf ? 16 : 28).rotateX(Math.PI / 2),
        this.goldMat
      );
      baseRing.position.y = 0.04;
      const collarRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.175, 0.024, this.lowPerf ? 8 : 12, this.lowPerf ? 16 : 28).rotateX(Math.PI / 2),
        this.goldMat
      );
      collarRing.position.y = 0.49;

      const bodyGroup = new THREE.Group();
      bodyGroup.add(latheBody, baseRing, collarRing);
      group.add(bodyGroup);

      // Soft contact shadow anchored to tile surface
      const shadow = this._makeContactShadow(0.84, 0.84, 0.50);
      shadow.position.y = 0.006;
      group.add(shadow);

      // Floating obsidian & gold nameplate above pawn
      const badgeTex = createPawnBadgeTexture(player.icon, player.name, player.color);
      const spriteMat = new THREE.SpriteMaterial({ map: badgeTex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(spriteMat);
      sprite.scale.set(1.42, 0.54, 1);
      sprite.position.y = 1.18;
      sprite.renderOrder = 10;
      group.add(sprite);

      const startPos = this._pawnSlotPosition(player.position || 0, 0, 1, !!player.inJail);
      group.position.copy(startPos);
      this.boardGroup.add(group);

      rec = {
        id: player.id,
        group,
        bodyGroup,
        shadow,
        pawnMat,
        sprite,
        badgeKey,
        logicalPos: player.position || 0,
        inJail: !!player.inJail,
        targetSlotPos: startPos.clone(),
        animQueue: [],
        currentHop: null,
        pendingRoll: false,
      };
      this.pawnRecords.set(player.id, rec);
    } else if (rec.badgeKey !== badgeKey) {
      rec.sprite.material.map?.dispose();
      rec.sprite.material.map = createPawnBadgeTexture(player.icon, player.name, player.color);
      rec.pawnMat.color.set(player.color || '#ffd60a');
      rec.badgeKey = badgeKey;
    }
    return rec;
  }

  syncState(state) {
    if (!state || !state.board) return;
    this._dirtyFrames = Math.max(this._dirtyFrames, 12);
    this.activePlayerId = state.currentPlayerId;

    const pot = state.freeParkingPot || 100;
    this.lastPotAmount = pot;
    const visibleCoins = Math.max(2, Math.min(this.potCoins.length, Math.round(pot / 55)));
    this.potCoins.forEach((c, idx) => { c.visible = idx < visibleCoins; });

    this._ensureTiles(state.board, pot);

    const activeIds = new Set();
    const alivePlayers = (state.players || []).filter((p) => !p.bankrupt);

    const bySpace = new Map();
    for (const p of alivePlayers) {
      activeIds.add(p.id);
      const rec = this._ensurePawn(p);
      if (!rec.pendingRoll && !rec.currentHop && rec.animQueue.length === 0) {
        rec.logicalPos = p.position;
        rec.inJail = !!p.inJail;
      }
      const key = `${rec.logicalPos}:${rec.inJail ? 1 : 0}`;
      if (!bySpace.has(key)) bySpace.set(key, []);
      bySpace.get(key).push({ p, rec });
    }

    for (const groupList of bySpace.values()) {
      groupList.forEach(({ rec }, idx) => {
        rec.targetSlotPos.copy(this._pawnSlotPosition(rec.logicalPos, idx, groupList.length, rec.inJail));
      });
    }

    for (const [pid, rec] of [...this.pawnRecords.entries()]) {
      if (!activeIds.has(pid)) {
        this.boardGroup.remove(rec.group);
        this.pawnRecords.delete(pid);
      }
    }
  }

  playAction(action) {
    if (!action) return;
    this._dirtyFrames = Math.max(this._dirtyFrames, 20);

    if (action.type === 'roll') {
      this._playRollSequence(action);
      return;
    }

    if (action.type === 'buy') {
      const { x, z } = tileWorldXZ(action.spaceId);
      this.spawnBurst(x, 0.55, z, action.color || 0xffd60a, action.completedSet ? 42 : 24);
      this.spawnShockwave(x, 0.34, z, action.color || 0xffd60a);
      this.focusSpace(action.spaceId, 1300, 0.25);
      this.onEventBeat({
        kind: 'float_space',
        spaceId: action.spaceId,
        text: `🏠 BOUGHT -${fmt(action.price)}${action.completedSet ? ' · FULL SET!' : ''}`,
        tone: 'gold',
      });
      return;
    }

    if (action.type === 'build') {
      this.focusSpace(action.spaceId, 1400, 0.30);
      const label = action.level >= 3 ? '🏨 HOTEL BUILT!' : `🏠 HOUSE #${action.level}!`;
      this.onEventBeat({
        kind: 'float_space',
        spaceId: action.spaceId,
        text: `${label} (-${fmt(action.cost)})`,
        tone: 'green',
      });
      return;
    }

    if (action.type === 'bail') {
      this.jailLiftUntil = performance.now() + 1400;
      const { x, z } = tileWorldXZ(6);
      this.spawnBurst(x, 0.7, z, 0x38bdf8, 20);
      this.onEventBeat({
        kind: 'float_space',
        spaceId: 6,
        text: `🔓 BAIL PAID (-${fmt(action.amount)})`,
        tone: 'gold',
      });
    }
  }

  _playRollSequence(action) {
    const [d1, d2] = action.dice || [1, 1];
    const rec = this.pawnRecords.get(action.playerId);
    if (rec) rec.pendingRoll = true;

    this.focusCenter(1050);
    const rollDuration = 0.86;
    const yaw1 = (Math.random() - 0.5) * 1.4;
    const yaw2 = (Math.random() - 0.5) * 1.4;
    this.diceAnim = {
      t: 0,
      dur: rollDuration,
      isDouble: !!action.isDouble,
      start1: new THREE.Vector3(-2.2, 3.4, 2.4),
      end1: new THREE.Vector3(-0.68, 0.62, (Math.random() - 0.5) * 0.4),
      qEnd1: faceUpQuaternion(d1, yaw1),
      start2: new THREE.Vector3(2.2, 3.7, 2.4),
      end2: new THREE.Vector3(0.68, 0.62, (Math.random() - 0.5) * 0.4),
      qEnd2: faceUpQuaternion(d2, yaw2),
      settledFired: false,
      onSettled: () => {
        if (rec) rec.pendingRoll = false;
        this.onEventBeat({ kind: 'dice_settled', dice: [d1, d2], isDouble: !!action.isDouble });
        if (action.isDouble) {
          this.spawnShockwave(0, 0.21, 0, 0xffd60a);
          this.spawnBurst(0, 0.55, 0, 0xffd60a, 30);
        }
        if (action.escapedJail || action.paidAutoBail) {
          this.jailLiftUntil = performance.now() + 1400;
        }
        if (action.stayedInJail) {
          this.onEventBeat({ kind: 'float_space', spaceId: 6, text: '🚔 STILL IN JAIL', tone: 'red' });
          return;
        }
        if (action.tripleDoublesJail) {
          this.sirenUntil = performance.now() + 2400;
          if (rec) {
            rec.inJail = true;
            this._enqueuePawnSwoop(rec, 6, 0.65, () => {
              this.onEventBeat({ kind: 'float_space', spaceId: 6, text: '🚨 3 DOUBLES → JAIL!', tone: 'red' });
            });
          }
          return;
        }
        this._enqueueRollHops(rec, action);
      },
    };
  }

  _enqueueRollHops(rec, action) {
    if (!rec) return;
    rec.inJail = false;
    rec.animQueue = [];
    const steps = action.steps || [];

    steps.forEach((spaceId, idx) => {
      const isLastPrimary = idx === steps.length - 1;
      rec.animQueue.push({
        targetSpaceId: spaceId,
        dur: 0.165,
        arcHeight: 0.68,
        inJailAfter: false,
        onArrive: () => {
          this.onEventBeat({ kind: 'pawn_step', spaceId });
          if (spaceId === 0 && action.passedGo) {
            const { x, z } = tileWorldXZ(0);
            this.spawnBurst(x, 0.6, z, 0xffd60a, 34);
            this.onEventBeat({ kind: 'float_space', spaceId: 0, text: `🏁 PASS GO +${fmt(action.goBonus || 200)}!`, tone: 'gold' });
          }
          if (isLastPrimary) {
            this._handlePrimaryLandingFX(rec, action);
          }
        },
      });
    });
  }

  _handlePrimaryLandingFX(rec, action) {
    const spaceId = action.landedSpaceId;
    const { x, z } = tileWorldXZ(spaceId);
    this.spawnShockwave(x, 0.30, z, action.playerColor || 0xffd60a);
    this.focusSpace(spaceId, 1600, 0.26);

    if (action.card) {
      this.onEventBeat({ kind: 'card_drawn', card: action.card, playerName: action.playerName });
    }

    const sec = action.secondaryMove;
    if (sec) {
      if (sec.kind === 'gotojail' || sec.kind === 'card_jail') {
        this.sirenUntil = performance.now() + 2500;
        const delaySteps = sec.kind === 'card_jail' ? 0.85 : 0.28;
        rec.animQueue.push({
          waitOnly: true,
          dur: delaySteps,
        });
        this._enqueuePawnSwoop(rec, 6, 0.68, () => {
          rec.inJail = true;
          this.onEventBeat({ kind: 'float_space', spaceId: 6, text: '🚨 LOCKED UP!', tone: 'red' });
          this._emitLandingEffectFloats(action);
        });
        return;
      }

      if (sec.kind === 'card_move' && Array.isArray(sec.steps)) {
        rec.animQueue.push({ waitOnly: true, dur: 0.95 });
        sec.steps.forEach((sid, sIdx) => {
          const isFinal = sIdx === sec.steps.length - 1;
          rec.animQueue.push({
            targetSpaceId: sid,
            dur: 0.11,
            arcHeight: 0.52,
            inJailAfter: false,
            onArrive: () => {
              this.onEventBeat({ kind: 'pawn_step', spaceId: sid });
              if (sid === 0 && sec.passedGo) {
                const gp = tileWorldXZ(0);
                this.spawnBurst(gp.x, 0.6, gp.z, 0xffd60a, 30);
                this.onEventBeat({ kind: 'float_space', spaceId: 0, text: `🏁 PASS GO +${fmt(sec.goAmount || 200)}!`, tone: 'gold' });
              }
              if (isFinal) {
                this.focusSpace(sid, 1500, 0.26);
                this._emitLandingEffectFloats(action);
              }
            },
          });
        });
        return;
      }
    }

    this._emitLandingEffectFloats(action);
  }

  _enqueuePawnSwoop(rec, targetSpaceId, dur, onDone) {
    rec.animQueue.push({
      targetSpaceId,
      dur,
      arcHeight: 2.35,
      inJailAfter: true,
      onArrive: () => {
        const { x, z } = tileWorldXZ(targetSpaceId);
        this.spawnShockwave(x, 0.36, z, 0xef4444);
        this.focusSpace(targetSpaceId, 1400, 0.25);
        if (onDone) onDone();
      },
    });
  }

  _emitLandingEffectFloats(action) {
    for (const ef of action.effects || []) {
      const p = tileWorldXZ(ef.spaceId ?? action.finalPos ?? 0);
      if (ef.kind === 'go_land') {
        this.spawnBurst(p.x, 0.6, p.z, 0xffd60a, 32);
        this.onEventBeat({ kind: 'float_space', spaceId: 0, text: `🏁 GO BONUS +${fmt(ef.amount)}!`, tone: 'gold' });
      } else if (ef.kind === 'jackpot') {
        this.spawnBurst(p.x, 0.75, p.z, 0xffd60a, 52);
        this.spawnShockwave(p.x, 0.36, p.z, 0xffd60a);
        this.onEventBeat({ kind: 'float_space', spaceId: 12, text: `🎉 JACKPOT +${fmt(ef.amount)}!`, tone: 'gold' });
      } else if (ef.kind === 'tax') {
        this.spawnBurst(p.x, 0.5, p.z, 0xef4444, 22);
        this.onEventBeat({ kind: 'float_space', spaceId: ef.spaceId, text: `💸 -${fmt(ef.amount)} → POT`, tone: 'red' });
      } else if (ef.kind === 'rent') {
        this.spawnBurst(p.x, 0.55, p.z, 0xf59e0b, 26);
        this.onEventBeat({ kind: 'float_space', spaceId: ef.spaceId, text: `💰 RENT -${fmt(ef.amount)} → ${ef.ownerName}`, tone: 'red' });
      } else if (ef.kind === 'offer_buy') {
        this.onEventBeat({ kind: 'offer_buy', spaceId: ef.spaceId, price: ef.price });
      } else if (ef.kind === 'card_gain' || ef.kind === 'card_collect_each') {
        this.spawnBurst(p.x, 0.6, p.z, 0x22c55e, 28);
        this.onEventBeat({ kind: 'float_space', spaceId: ef.spaceId, text: `✨ +${fmt(ef.amount)}`, tone: 'green' });
      } else if (ef.kind === 'card_pay_pot' || ef.kind === 'card_pay_each') {
        this.spawnBurst(p.x, 0.5, p.z, 0xef4444, 20);
        this.onEventBeat({ kind: 'float_space', spaceId: ef.spaceId, text: `💸 -${fmt(ef.amount)}`, tone: 'red' });
      }
    }
  }

  spawnBurst(x, y, z, hexColor = 0xffd60a, count = 24) {
    const n = this.lowPerf ? Math.max(8, Math.round(count * 0.45)) : count;
    let mat = this._particleMats.get(hexColor);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color: hexColor });
      this._particleMats.set(hexColor, mat);
    }
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(this._particleGeo, mat);
      m.position.set(x, y, z);
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.4 + Math.random() * 3.4;
      this.boardGroup.add(m);
      this.particles.push({
        mesh: m,
        vx: Math.cos(ang) * spd,
        vy: 2.2 + Math.random() * 3.6,
        vz: Math.sin(ang) * spd,
        life: 0,
        maxLife: 0.65 + Math.random() * 0.45,
      });
    }
  }

  spawnShockwave(x, y, z, hexColor = 0xffd60a) {
    const geo = new THREE.RingGeometry(0.22, 0.34, 32);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: hexColor, side: THREE.DoubleSide, transparent: true, opacity: 0.95 });
    const ring = new THREE.Mesh(geo, mat);
    ring.position.set(x, y, z);
    this.boardGroup.add(ring);
    this.shockwaves.push({ mesh: ring, mat, geo, t: 0, dur: 0.65 });
  }

  spaceToScreen(spaceId) {
    const { x, z } = tileWorldXZ(spaceId);
    const v = new THREE.Vector3(x, 0.85, z);
    v.project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
    };
  }

  isAnimating() {
    if (this.diceAnim) return true;
    for (const rec of this.pawnRecords.values()) {
      if (rec.currentHop || rec.animQueue.length > 0) return true;
    }
    return false;
  }

  resize() {
    if (this.disposed) return;
    this._dirtyFrames = Math.max(this._dirtyFrames, 6);
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _updateDice(dt) {
    if (!this.diceAnim) return;
    const a = this.diceAnim;
    a.t = Math.min(1, a.t + dt / a.dur);
    const p = a.t;

    let bounceH = 0;
    if (p < 0.52) {
      const u = p / 0.52;
      bounceH = (1 - u * u) * 2.9;
    } else if (p < 0.80) {
      const u = (p - 0.52) / 0.28;
      bounceH = Math.sin(u * Math.PI) * 0.95;
    } else {
      const u = (p - 0.80) / 0.20;
      bounceH = Math.sin(u * Math.PI) * 0.26;
    }

    const easeXZ = 1 - Math.pow(1 - p, 2.4);
    this.die1.position.lerpVectors(a.start1, a.end1, easeXZ);
    this.die2.position.lerpVectors(a.start2, a.end2, easeXZ);
    this.die1.position.y = a.end1.y + bounceH;
    this.die2.position.y = a.end2.y + bounceH * 1.06;

    // Grounded soft contact shadows track dice XZ and soften/shrink with bounce height
    const s1 = Math.max(0.55, 1.18 - bounceH * 0.16);
    const s2 = Math.max(0.55, 1.18 - bounceH * 0.17);
    this.die1Shadow.position.set(this.die1.position.x, 0.202, this.die1.position.z);
    this.die2Shadow.position.set(this.die2.position.x, 0.202, this.die2.position.z);
    this.die1Shadow.scale.set(s1, 1, s1);
    this.die2Shadow.scale.set(s2, 1, s2);
    this.die1Shadow.material.opacity = Math.max(0.14, 0.52 - bounceH * 0.11);
    this.die2Shadow.material.opacity = Math.max(0.14, 0.52 - bounceH * 0.11);

    const spinDecay = Math.pow(1 - p, 2.1);
    const qSpin1 = new THREE.Quaternion().setFromEuler(new THREE.Euler(spinDecay * 15.5, spinDecay * 9.2, spinDecay * 11.4));
    const qSpin2 = new THREE.Quaternion().setFromEuler(new THREE.Euler(-spinDecay * 14.2, spinDecay * 11.8, -spinDecay * 12.6));
    this.die1.quaternion.copy(a.qEnd1).multiply(qSpin1);
    this.die2.quaternion.copy(a.qEnd2).multiply(qSpin2);

    if (p >= 1) {
      this.die1.quaternion.copy(a.qEnd1);
      this.die2.quaternion.copy(a.qEnd2);
      this.die1Shadow.scale.set(1.18, 1, 1.18);
      this.die2Shadow.scale.set(1.18, 1, 1.18);
      this.die1Shadow.material.opacity = 0.52;
      this.die2Shadow.material.opacity = 0.52;
      const cb = a.onSettled;
      this.diceAnim = null;
      if (cb && !a.settledFired) {
        a.settledFired = true;
        cb();
      }
    }
  }

  _updatePawns(dt, now) {
    let activePawnWorld = null;

    for (const rec of this.pawnRecords.values()) {
      if (!rec.currentHop && rec.animQueue.length > 0) {
        const next = rec.animQueue.shift();
        if (next.waitOnly) {
          rec.currentHop = { waitOnly: true, t: 0, dur: next.dur };
        } else {
          const endPos = this._pawnSlotPosition(next.targetSpaceId, 0, 1, !!next.inJailAfter);
          rec.currentHop = {
            ...next,
            t: 0,
            startPos: rec.group.position.clone(),
            endPos,
          };
        }
      }

      if (rec.currentHop) {
        const h = rec.currentHop;
        h.t = Math.min(1, h.t + dt / h.dur);
        if (!h.waitOnly) {
          const p = h.t;
          rec.group.position.lerpVectors(h.startPos, h.endPos, p);
          const hopY = Math.sin(p * Math.PI) * h.arcHeight;
          rec.bodyGroup.position.y = hopY;
          rec.sprite.position.y = 1.18 + hopY;
          const stretch = 1 + Math.sin(p * Math.PI) * 0.14;
          rec.bodyGroup.scale.set(1 / Math.sqrt(stretch), stretch, 1 / Math.sqrt(stretch));
          if (rec.shadow) {
            const shScale = Math.max(0.45, 0.84 - hopY * 0.22);
            rec.shadow.scale.set(shScale, 1, shScale);
            rec.shadow.material.opacity = Math.max(0.15, 0.50 - hopY * 0.18);
          }

          if (this.cameraMode === 'dynamic' && rec.id === this.activePlayerId) {
            this.camFocusTarget = {
              pos: new THREE.Vector3(rec.group.position.x * 0.22, 15.6, 14.4 + rec.group.position.z * 0.16),
              look: new THREE.Vector3(rec.group.position.x * 0.36, 0.0, rec.group.position.z * 0.36),
              until: performance.now() + 500,
            };
          }
        }
        if (h.t >= 1) {
          rec.bodyGroup.scale.set(1, 1, 1);
          rec.bodyGroup.position.y = 0;
          rec.sprite.position.y = 1.18;
          if (rec.shadow) {
            rec.shadow.scale.set(0.84, 1, 0.84);
            rec.shadow.material.opacity = 0.50;
          }
          if (!h.waitOnly) {
            rec.logicalPos = h.targetSpaceId;
            rec.inJail = !!h.inJailAfter;
            rec.targetSlotPos.copy(h.endPos);
            if (h.onArrive) h.onArrive();
          }
          rec.currentHop = null;
        }
      } else {
        rec.group.position.lerp(rec.targetSlotPos, Math.min(1, dt * 10));
        if (rec.id === this.activePlayerId) {
          const lift = Math.abs(Math.sin(now * 0.0042)) * 0.07;
          rec.bodyGroup.position.y = lift;
          rec.sprite.position.y = 1.18 + lift;
        } else {
          rec.bodyGroup.position.y = 0;
          rec.sprite.position.y = 1.18;
        }
      }

      if (rec.id === this.activePlayerId) {
        activePawnWorld = rec.group.position;
      }
    }

    if (activePawnWorld) {
      this.activeHalo.visible = true;
      this.activeHalo.position.set(activePawnWorld.x, (activePawnWorld.y || TILE_H) + 0.012, activePawnWorld.z);
      this.activeHalo.rotation.y = now * 0.0018;
      const pulse = 1 + Math.sin(now * 0.0055) * 0.07;
      this.activeHalo.scale.set(pulse, 1, pulse);
      if (this.activeSpot) {
        this._tmpSpotTarget.set(activePawnWorld.x, 3.0, activePawnWorld.z);
        this.activeSpot.position.lerp(this._tmpSpotTarget, Math.min(1, dt * 6));
      }
    } else {
      this.activeHalo.visible = false;
    }
  }

  _updateBuildingsAndProps(dt, now) {
    for (const rec of this.tileRecords.values()) {
      for (const b of rec.buildingsGroup.children) {
        const da = b.userData.dropAnim;
        if (!da) continue;
        da.t += dt * 2.4;
        if (da.t < 0) continue;
        const p = Math.min(1, da.t);
        const bounce = p < 0.7
          ? 1 - (p / 0.7) * (p / 0.7)
          : Math.sin(((p - 0.7) / 0.3) * Math.PI) * 0.18;
        b.position.y = Math.max(0, da.startY * bounce);
        if (p >= 1) {
          b.position.y = 0;
          b.userData.dropAnim = null;
        }
      }
    }

    const targetCageY = now < this.jailLiftUntil ? CORNER_H + 1.15 : CORNER_H;
    this.jailCage.position.y += (targetCageY - this.jailCage.position.y) * Math.min(1, dt * 8);

    if (now < this.sirenUntil) {
      const flash = Math.sin(now * 0.028) > 0;
      if (this.sirenRed) this.sirenRed.intensity = flash ? 3.4 : 0.2;
      if (this.sirenBlue) this.sirenBlue.intensity = flash ? 0.2 : 3.4;
      if (this.beaconMesh.material.emissiveIntensity !== undefined) {
        this.beaconMesh.material.emissiveIntensity = flash ? 2.2 : 0.4;
      }
    } else {
      if (this.sirenRed) this.sirenRed.intensity = 0;
      if (this.sirenBlue) this.sirenBlue.intensity = 0;
      if (this.beaconMesh.material.emissiveIntensity !== undefined) {
        this.beaconMesh.material.emissiveIntensity = 0.45;
      }
    }
  }

  _updateParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      p.vy -= 9.2 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += 7 * dt;
      p.mesh.rotation.y += 5 * dt;
      if (p.mesh.position.y < 0.22) {
        p.mesh.position.y = 0.22;
        p.vy = Math.abs(p.vy) * 0.45;
      }
      const s = Math.max(0, 1 - p.life / p.maxLife);
      p.mesh.scale.setScalar(s);
      if (p.life >= p.maxLife) {
        this.boardGroup.remove(p.mesh);
        this.particles.splice(i, 1);
      }
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.t += dt;
      const p = Math.min(1, sw.t / sw.dur);
      const scale = 1 + p * 3.8;
      sw.mesh.scale.set(scale, scale, 1);
      sw.mat.opacity = (1 - p) * 0.9;
      if (p >= 1) {
        this.boardGroup.remove(sw.mesh);
        sw.geo.dispose();
        sw.mat.dispose();
        this.shockwaves.splice(i, 1);
      }
    }
  }

  _updateCamera(dt, now) {
    const preset = CAMERA_PRESETS[this.cameraMode] || CAMERA_PRESETS.dynamic;
    const desiredPos = this._tmpDesiredPos.set(preset.pos[0], preset.pos[1], preset.pos[2]);
    const desiredLook = this._tmpDesiredLook.set(preset.look[0], preset.look[1], preset.look[2]);

    if (this.cameraMode === 'dynamic' && this.camFocusTarget && now < this.camFocusTarget.until) {
      desiredPos.copy(this.camFocusTarget.pos);
      desiredLook.copy(this.camFocusTarget.look);
    }

    if (this.orbitYawOffset !== 0 || this.orbitPitchOffset !== 0) {
      const offset = this._tmpOffset.copy(desiredPos).sub(desiredLook);
      offset.applyAxisAngle(UP, this.orbitYawOffset);
      offset.y = Math.max(4.5, offset.y + this.orbitPitchOffset);
      desiredPos.copy(desiredLook).add(offset);
    }

    const damp = Math.min(1, dt * 4.5);
    this._camMoving =
      this.camPosCur.distanceToSquared(desiredPos) > 0.0004 ||
      this.camLookCur.distanceToSquared(desiredLook) > 0.0004;
    this.camPosCur.lerp(desiredPos, damp);
    this.camLookCur.lerp(desiredLook, damp);
    this.camera.position.copy(this.camPosCur);
    this.camera.lookAt(this.camLookCur);
  }

  _hasActiveMotion(now) {
    if (this._dirtyFrames > 0 || this._camMoving || this.diceAnim) return true;
    if (this.particles.length > 0 || this.shockwaves.length > 0) return true;
    if (now < this.sirenUntil || now < this.jailLiftUntil) return true;
    if (this.camFocusTarget && now < this.camFocusTarget.until) return true;
    for (const rec of this.pawnRecords.values()) {
      if (rec.currentHop || rec.animQueue.length > 0) return true;
      if (rec.group.position.distanceToSquared(rec.targetSlotPos) > 0.0004) return true;
    }
    for (const rec of this.tileRecords.values()) {
      for (const b of rec.buildingsGroup.children) {
        if (b.userData.dropAnim) return true;
      }
    }
    return false;
  }

  _animate() {
    if (this.disposed) return;
    requestAnimationFrame(this._animate);
    const frameStart = performance.now();
    const active = this._hasActiveMotion(frameStart);
    const minIntervalMs = this.lowPerf
      ? (active ? 33 : 200)
      : (active ? 0 : 66);
    if (minIntervalMs > 0 && frameStart - this._lastRenderAt < minIntervalMs) {
      return;
    }
    this._lastRenderAt = frameStart;
    if (this._dirtyFrames > 0) this._dirtyFrames--;

    const dt = Math.min(0.05, this.clock.getDelta());
    const now = frameStart;

    this._updateDice(dt);
    this._updatePawns(dt, now);
    this._updateBuildingsAndProps(dt, now);
    this._updateParticles(dt);
    this._updateCamera(dt, now);

    this.renderer.render(this.scene, this.camera);

    if (!this._perfDegraded) {
      this._perfFrames++;
      this._perfAccumMs += performance.now() - frameStart;
      if (this._perfFrames >= 25) {
        const avgMs = this._perfAccumMs / this._perfFrames;
        this._perfFrames = 0;
        this._perfAccumMs = 0;
        if (avgMs > 45) {
          this._perfDegraded = true;
          this.lowPerf = true;
          this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 0.85));
          if (typeof document !== 'undefined' && document.body) {
            document.body.classList.add('perf-low');
          }
        }
      }
    }
  }

  dispose() {
    this.disposed = true;
    window.removeEventListener('resize', this._onResize);
    if (this._envTex) this._envTex.dispose();
    if (this._shadowTex) this._shadowTex.dispose();
    if (this._shadowPlaneGeo) this._shadowPlaneGeo.dispose();
    if (this._particleGeo) this._particleGeo.dispose();
    for (const m of this._particleMats.values()) m.dispose();
    this._particleMats.clear();
    this.renderer.dispose();
  }
}
