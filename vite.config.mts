// @ts-nocheck
import vue from '@vitejs/plugin-vue';
import { buildSync } from 'esbuild';
import electron from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import {existsSync} from 'node:fs';
import type { AddressInfo } from 'node:net';
import {resolve} from 'node:path';
import { defineConfig } from 'vite';
import type { Plugin, ViteDevServer } from 'vite';

const MAIN_ENTRY = resolve('src/main/index.ts');
const PRELOAD_ENTRY = resolve('src/preload/preload.ts');
const MAIN_OUT = resolve('dist/main/index.js');
const PRELOAD_OUT = resolve('dist/preload/preload.js');

function buildElectronEntries() {
  buildSync({
    entryPoints: [MAIN_ENTRY],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: MAIN_OUT,
    external: ['electron', 'better-sqlite3', 'pg-native'],
    sourcemap: true,
  });

  if (existsSync(PRELOAD_ENTRY)) {
    buildSync({
      entryPoints: [PRELOAD_ENTRY],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node20',
      outfile: PRELOAD_OUT,
      external: ['electron'],
      sourcemap: true,
    });
  }
}

 function devPlugin(): Plugin {
  let electronProcess: ChildProcess | null = null;
  let restarting = false;

  const startElectron = (httpAddress: string) => {
    const electronPath =
      typeof electron === 'string' ? electron : (electron as unknown as string);

    electronProcess = spawn(electronPath, [MAIN_OUT, httpAddress], {
      cwd: process.cwd(),
      stdio: 'inherit',
      env: {
        ...process.env,
        VITE_DEV_SERVER_URL: httpAddress,
      },
    });

    electronProcess.on('exit', (code) => {
      electronProcess = null;
      if (!restarting) {
        process.exit(code ?? 0);
      }
    });
  };

  return {
    name: 'dev-plugin',
    configureServer(server: ViteDevServer) {
      buildElectronEntries();

      server.httpServer?.once('listening', () => {
        const address = server.httpServer?.address() as AddressInfo | null;
        if (!address?.port) return;
        const httpAddress = `http://localhost:${address.port}`;
        startElectron(httpAddress);
      });

      // 主进程/preload 变更时自动重编并重启 Electron（不重启 Vite）
      const watchTargets = [resolve('src/main'), resolve('src/preload')];
      server.watcher.add(watchTargets);

      server.watcher.on('change', (file) => {
        const normalized = resolve(file);
        const isMainOrPreload =
          normalized.startsWith(resolve('src/main')) ||
          normalized.startsWith(resolve('src/preload'));

        if (!isMainOrPreload || !electronProcess) return;

        restarting = true;
        buildElectronEntries();
        const address = server.httpServer?.address() as AddressInfo | null;
        const httpAddress = address?.port ? `http://localhost:${address.port}` : '';

        electronProcess.once('exit', () => {
          restarting = false;
          if (httpAddress) startElectron(httpAddress);
        });
        electronProcess.kill();
      });

      server.httpServer?.on('close', () => {
        restarting = true;
        electronProcess?.kill();
      });
    },
  };
}

export default defineConfig({
  root:resolve('src/renderer'),
  base: './',
  plugins: [devPlugin(),vue()],
  build: {
    outDir: 'dist/renderer',
    emptyOutDir: true,
  },
});