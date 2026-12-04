import { defineConfig } from 'vite';

export default defineConfig({ base: './', build: { target: 'chrome110', assetsInlineLimit: 0 } });
