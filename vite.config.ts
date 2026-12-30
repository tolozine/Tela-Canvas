import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'TELA_');
  const rawTarget = process.env.TELA_API_TARGET || env.TELA_API_TARGET;
  let proxy: Record<string, {target: string; changeOrigin: boolean}> | undefined;
  if (rawTarget) {
    const target = new URL(rawTarget);
    const validOrigin = ['http:', 'https:'].includes(target.protocol) &&
      target.pathname === '/' && !target.search && !target.hash && !target.username && !target.password;
    if (!validOrigin) throw new Error('TELA_API_TARGET 必须是后端站点地址，例如 https://api.example.com');
    const upstream = { target: target.origin, changeOrigin: true };
    proxy = { '/api': upstream, '/media': upstream };
  }

  return {
    plugins: [react(), tailwindcss()],
    server: { host: '127.0.0.1', port: 5178, strictPort: true, proxy },
    preview: { host: '127.0.0.1', port: 5178, strictPort: true, proxy }
  };
});
