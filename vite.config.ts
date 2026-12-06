import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { zlibSync } from 'fflate';

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return chunk;
}

function insideRoundedRect(
  x: number,
  y: number,
  rx: number,
  ry: number,
  w: number,
  h: number,
  r: number
): boolean {
  if (x < rx || x > rx + w || y < ry || y > ry + h) return false;
  const cx =
    x < rx + r ? rx + r : x > rx + w - r ? rx + w - r : x;
  const cy =
    y < ry + r ? ry + r : y > ry + h - r ? ry + h - r : y;
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

function insideCircle(
  x: number,
  y: number,
  cx: number,
  cy: number,
  r: number
): boolean {
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

/** public/icon.svg(192x192 viewBox)와 동일한 브랜드 아이콘을 RGBA 픽셀로 샘플링 */
function sampleIconColor(u: number, v: number): [number, number, number, number] {
  if (!insideRoundedRect(u, v, 0, 0, 192, 192, 44)) {
    return [0, 0, 0, 0];
  }

  let r = 0x31;
  let g = 0x82;
  let b = 0xf6;

  if (insideRoundedRect(u, v, 38, 48, 116, 98, 20)) {
    if (v <= 80) {
      r = 0xe8;
      g = 0xf3;
      b = 0xff;
    } else {
      r = 0xff;
      g = 0xff;
      b = 0xff;
    }
  }

  if (insideCircle(u, v, 66, 48, 8) || insideCircle(u, v, 126, 48, 8)) {
    r = 0x1b;
    g = 0x64;
    b = 0xda;
  }

  if (insideRoundedRect(u, v, 56, 94, 44, 12, 6)) {
    r = 0x31;
    g = 0x82;
    b = 0xf6;
  }

  if (insideRoundedRect(u, v, 56, 114, 80, 12, 6)) {
    r = 0x00;
    g = 0xb8;
    b = 0x7c;
  }

  if (insideCircle(u, v, 126, 100, 7)) {
    r = 0xff;
    g = 0x95;
    b = 0x00;
  }

  return [r, g, b, 255];
}

function renderBrandIconPng(size: number): Uint8Array {
  const stride = 1 + size * 4;
  const raw = new Uint8Array(stride * size);
  const scale = 192 / size;
  const offsets = [0.25, 0.75];

  for (let y = 0; y < size; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // PNG filter type 0 (None)
    for (let x = 0; x < size; x += 1) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (const oy of offsets) {
        for (const ox of offsets) {
          const [sr, sg, sb, sa] = sampleIconColor(
            (x + ox) * scale,
            (y + oy) * scale
          );
          accR += sr * sa;
          accG += sg * sa;
          accB += sb * sa;
          accA += sa;
        }
      }

      const px = rowStart + 1 + x * 4;
      const avgA = Math.round(accA / 4);
      if (accA > 0) {
        raw[px] = Math.round(accR / accA);
        raw[px + 1] = Math.round(accG / accA);
        raw[px + 2] = Math.round(accB / accA);
        raw[px + 3] = avgA;
      } else {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
      }
    }
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, size, false);
  ihdrView.setUint32(4, size, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlibSync(raw, { level: 6 });
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrChunk = makePngChunk('IHDR', ihdr);
  const idatChunk = makePngChunk('IDAT', compressed);
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(
    signature.length + ihdrChunk.length + idatChunk.length + iendChunk.length
  );
  let pos = 0;
  png.set(signature, pos);
  pos += signature.length;
  png.set(ihdrChunk, pos);
  pos += ihdrChunk.length;
  png.set(idatChunk, pos);
  pos += idatChunk.length;
  png.set(iendChunk, pos);
  return png;
}

/**
 * iOS Safari(apple-touch-icon / PWA Web Push) 및 Android 알림 트레이 호환을 위해
 * 192x192 / 512x512 PNG 아이콘을 빌드·개발 서버에서 자동 생성한다.
 */
function pwaPngIconsPlugin(): Plugin {
  let cached192: Uint8Array | null = null;
  let cached512: Uint8Array | null = null;

  const getIcon = (size: 192 | 512): Uint8Array => {
    if (size === 192) {
      if (!cached192) cached192 = renderBrandIconPng(192);
      return cached192;
    }
    if (!cached512) cached512 = renderBrandIconPng(512);
    return cached512;
  };

  return {
    name: 'pwa-png-icons-generator',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanPath = (req.url || '').split('?')[0];
        if (cleanPath.endsWith('/icon-192.png') || cleanPath === '/icon-192.png') {
          res.setHeader('Content-Type', 'image/png');
          res.setHeader('Cache-Control', 'public, max-age=3600');
          res.end(Buffer.from(getIcon(192)));
          return;
        }
        if (cleanPath.endsWith('/icon-512.png') || cleanPath === '/icon-512.png') {
          res.setHeader('Content-Type', 'image/png');
          res.setHeader('Cache-Control', 'public, max-age=3600');
          res.end(Buffer.from(getIcon(512)));
          return;
        }
        next();
      });
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'icon-192.png',
        source: getIcon(192),
      });
      this.emitFile({
        type: 'asset',
        fileName: 'icon-512.png',
        source: getIcon(512),
      });
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || (process.env.VERCEL ? '/' : './'),
  plugins: [react(), tailwindcss(), pwaPngIconsPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom'],
          'vendor-lucide': ['lucide-react'],
          'vendor-supabase': ['@supabase/supabase-js'],
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 4830,
  },
  preview: {
    host: '127.0.0.1',
    port: 4830,
  },
});
