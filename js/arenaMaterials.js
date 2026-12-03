import * as THREE from 'three';

export function arenaRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

const tileSize = 256;
const atlasColumns = 4;
const atlasRows = 2;
const padding = 8;
const surfaces = ['plaster', 'stone', 'roof', 'wood', 'cloth', 'metal'];

export function createArenaAtlas() {
  const atlas = document.createElement('canvas');
  atlas.width = tileSize * atlasColumns;
  atlas.height = tileSize * atlasRows;
  const tile = document.createElement('canvas');
  tile.width = tile.height = tileSize;
  const atlasCtx = atlas.getContext('2d');
  const ctx = tile.getContext('2d');
  const random = arenaRandom(1459);
  const gray = (value) => `rgb(${value}, ${value}, ${value})`;

  const paint = {
    plaster() {
      ctx.fillStyle = '#e8e8e8';
      ctx.fillRect(0, 0, tileSize, tileSize);
      for (let i = 0; i < 55; i++) {
        const x = random() * tileSize;
        const y = random() * tileSize;
        const size = 6 + random() * 38;
        const stain = ctx.createRadialGradient(x, y, 0, x, y, size);
        stain.addColorStop(0, 'rgba(45, 36, 32, 0.17)');
        stain.addColorStop(1, 'rgba(45, 36, 32, 0)');
        ctx.fillStyle = stain;
        ctx.fillRect(x - size, y - size, size * 2, size * 2);
      }
      for (const [x, y] of [[28, 175], [183, 72], [217, 226]]) {
        ctx.strokeStyle = '#a9a29a';
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 13, y - 9);
        ctx.lineTo(x + 18, y - 25);
        ctx.lineTo(x + 28, y - 31);
        ctx.moveTo(x + 18, y - 25);
        ctx.lineTo(x + 11, y - 32);
        ctx.stroke();
      }
    },
    stone() {
      ctx.fillStyle = '#787878';
      ctx.fillRect(0, 0, tileSize, tileSize);
      for (let row = 0; row < 8; row++) {
        for (let x = row % 2 ? -30 : 0; x < tileSize; ) {
          const w = 35 + random() * 34;
          const y = row * 32;
          const tone = 166 + Math.floor(random() * 63);
          ctx.fillStyle = gray(tone);
          ctx.fillRect(x + 1, y + 1, w - 2, 30);
          ctx.fillStyle = gray(tone + 16);
          ctx.fillRect(x + 3, y + 2, w - 6, 2);
          ctx.fillStyle = gray(tone - 30);
          ctx.fillRect(x + 3, y + 28, w - 4, 2);
          x += w;
        }
      }
    },
    roof() {
      ctx.fillStyle = '#656565';
      ctx.fillRect(0, 0, tileSize, tileSize);
      for (let y = 0; y < tileSize; y += 21) {
        for (let x = (y / 21) % 2 ? -10 : 0; x < tileSize; x += 21) {
          const tone = 162 + Math.floor(random() * 70);
          const slope = ctx.createLinearGradient(x, y, x + 20, y);
          slope.addColorStop(0, gray(tone - 45));
          slope.addColorStop(0.38, gray(tone + 18));
          slope.addColorStop(1, gray(tone - 18));
          ctx.fillStyle = slope;
          ctx.beginPath();
          ctx.moveTo(x + 1, y);
          ctx.lineTo(x + 20, y);
          ctx.lineTo(x + 20, y + 17);
          ctx.quadraticCurveTo(x + 10, y + 24, x + 1, y + 17);
          ctx.closePath();
          ctx.fill();
        }
      }
    },
    wood() {
      ctx.fillStyle = '#cbcbcb';
      ctx.fillRect(0, 0, tileSize, tileSize);
      for (let i = 0; i < 125; i++) {
        const x = random() * tileSize;
        const y = random() * tileSize;
        const length = 13 + random() * 95;
        ctx.strokeStyle = i % 3 ? 'rgba(30, 22, 15, 0.13)' : 'rgba(255, 255, 255, 0.24)';
        ctx.lineWidth = 0.5 + random() * 1.4;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.bezierCurveTo(x + 9, y + length * 0.3, x - 8, y + length * 0.7, x + 3, y + length);
        ctx.stroke();
      }
    },
    cloth() {
      ctx.fillStyle = '#d6d6d6';
      ctx.fillRect(0, 0, tileSize, tileSize);
      ctx.fillStyle = '#a5a5a5';
      ctx.fillRect(16, 0, 8, tileSize);
      ctx.fillRect(232, 0, 8, tileSize);
      ctx.fillRect(0, 18, tileSize, 5);
    },
    metal() {
      ctx.fillStyle = '#d3d3d3';
      ctx.fillRect(0, 0, tileSize, tileSize);
    }
  };

  for (const [index, surface] of surfaces.entries()) {
    const x = (index % atlasColumns) * tileSize;
    const y = Math.floor(index / atlasColumns) * tileSize;
    paint[surface]();
    for (let i = 0; i < 3200; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(9, 9, 9, 0.15)' : 'rgba(255, 255, 255, 0.23)';
      ctx.fillRect(random() * tileSize, random() * tileSize, 0.6 + random() * 2, 0.7 + random() * 2);
    }
    // Duplicate the outer pixels into a gutter so mipmapping does not pick up adjacent tiles.
    const inner = tileSize - padding * 2;
    for (const [sx, sw, dx, dw] of [[0, 1, 0, padding], [0, tileSize, padding, inner], [tileSize - 1, 1, inner + padding, padding]]) {
      for (const [sy, sh, dy, dh] of [[0, 1, 0, padding], [0, tileSize, padding, inner], [tileSize - 1, 1, inner + padding, padding]]) {
        atlasCtx.drawImage(tile, sx, sy, sw, sh, x + dx, y + dy, dw, dh);
      }
    }
  }

  const texture = new THREE.CanvasTexture(atlas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function arenaAtlasRegion(surface) {
  const index = surfaces.indexOf(surface);
  const inset = padding + 0.5;
  const inner = tileSize - 2 * inset;
  return {
    u: ((index % atlasColumns) * tileSize + inset) / (tileSize * atlasColumns),
    v: 1 - ((Math.floor(index / atlasColumns) + 1) * tileSize - inset) / (tileSize * atlasRows),
    width: inner / (tileSize * atlasColumns),
    height: inner / (tileSize * atlasRows)
  };
}
