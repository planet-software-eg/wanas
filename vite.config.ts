import {defineConfig} from 'vite';

// GitHub Pages serves the app under /wanas/, so every asset URL is built with that prefix.
export default defineConfig({
  base: process.env.VITE_BASE || '/wanas/',
});
