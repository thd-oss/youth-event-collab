import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const PWA_ICON_FILES = [
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
  'icon.svg',
] as const;

/**
 * public/ 원본 아이콘 파일들의 SHA-256 해시를 계산해 빌드 시
 * dist/icons/<hash>/ 버전 경로를 자동 생성하고 index.html · manifest.webmanifest · sw.js에 주입한다.
 * - iOS Safari의 pathname 단위 apple-touch-icon 캐시 및 Android WebAPK 캐시를 근본 우회
 * - 원본 아이콘이 바뀔 때만 해시가 자동 갱신되어 수동 버전 관리 불필요
 */
function pwaIconCacheBustPlugin(): Plugin {
  let resolvedBase = './';
  let resolvedOutDir = 'dist';
  let isBuild = false;
  let iconHash = '';

  const computeIconHash = (rootDir: string): string => {
    const hash = crypto.createHash('sha256');
    for (const fileName of PWA_ICON_FILES) {
      const filePath = path.join(rootDir, 'public', fileName);
      if (fs.existsSync(filePath)) {
        hash.update(fileName);
        hash.update(fs.readFileSync(filePath));
      }
    }
    return hash.digest('hex').slice(0, 10);
  };

  return {
    name: 'pwa-icon-cache-bust',
    configResolved(config) {
      isBuild = config.command === 'build';
      resolvedBase = config.base || './';
      resolvedOutDir = path.resolve(config.root, config.build.outDir);
      iconHash = computeIconHash(config.root);
    },
    transformIndexHtml(html) {
      if (!isBuild || !iconHash) return html;
      const prefix = resolvedBase.endsWith('/')
        ? resolvedBase
        : `${resolvedBase}/`;
      return html
        .replace(
          'href="./icon.svg"',
          `href="${prefix}icons/${iconHash}/icon.svg"`
        )
        .replace(
          'href="./icon-192.png"',
          `href="${prefix}icons/${iconHash}/icon-192.png"`
        )
        .replace(
          'href="./apple-touch-icon.png"',
          `href="${prefix}icons/${iconHash}/apple-touch-icon.png"`
        )
        .replace(
          'href="./manifest.webmanifest"',
          `href="${prefix}manifest.webmanifest?v=${iconHash}"`
        );
    },
    closeBundle() {
      if (!isBuild || !iconHash) return;
      const versionedDir = path.join(resolvedOutDir, 'icons', iconHash);
      fs.mkdirSync(versionedDir, { recursive: true });

      for (const fileName of PWA_ICON_FILES) {
        const src = path.join(resolvedOutDir, fileName);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(versionedDir, fileName));
        }
      }

      const manifestPath = path.join(resolvedOutDir, 'manifest.webmanifest');
      if (fs.existsSync(manifestPath)) {
        const manifestRaw = fs.readFileSync(manifestPath, 'utf8');
        const nextManifest = manifestRaw
          .replace(/\.\/icon-192\.png/g, `./icons/${iconHash}/icon-192.png`)
          .replace(/\.\/icon-512\.png/g, `./icons/${iconHash}/icon-512.png`)
          .replace(/\.\/icon\.svg/g, `./icons/${iconHash}/icon.svg`);
        fs.writeFileSync(manifestPath, nextManifest, 'utf8');
      }

      const swPath = path.join(resolvedOutDir, 'sw.js');
      if (fs.existsSync(swPath)) {
        const swRaw = fs.readFileSync(swPath, 'utf8');
        const nextSw = swRaw.replace(
          /\.\/icon-192\.png/g,
          `./icons/${iconHash}/icon-192.png`
        );
        fs.writeFileSync(swPath, nextSw, 'utf8');
      }
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || (process.env.VERCEL ? '/' : './'),
  plugins: [react(), tailwindcss(), pwaIconCacheBustPlugin()],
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
