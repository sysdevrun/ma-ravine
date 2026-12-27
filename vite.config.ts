import { defineConfig } from 'vitest/config';

export default defineConfig({
    // Any localhost port is allowed by the CORS rules of tiles.sysdev.re.
    server: { port: 5184 },
    build: { outDir: 'dist', target: 'es2022', chunkSizeWarningLimit: 2000 },
    worker: { format: 'es' },
    test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
