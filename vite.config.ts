import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base so the build also works from a sub-folder.
export default defineConfig({ base: './', plugins: [react()], server: { port: 5180 }, preview: { port: 5181 } });
