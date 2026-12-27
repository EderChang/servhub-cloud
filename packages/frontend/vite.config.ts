import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// Vite 配置
// 开发时将 /api 代理到后端 NestJS 服务 (默认 http://localhost:4000)
// base：部署到子路径时通过 VITE_BASE_PATH 指定（如 /workspace/），默认 '/' 保持原行为
export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@shared': path.resolve(__dirname, '../shared/src'),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      // 用正则锚定 /api 或 /api/...，避免把前端路由 /api-users 也代理到后端
      '^/api(?:/|$)': {
        target: process.env.VITE_API_PROXY ?? 'http://localhost:4000',
        changeOrigin: true,
        // 将真实客户端地址写入 X-Forwarded-For，供后端审计 / 限速识别来源 IP
        xfwd: true,
      },
      // 兼容嵌入反代：与 Nest 主服务同端口挂载 /embed/:token，
      // 前端 iframe 直接用同域相对路径即可；未配置独立 embed-proxy
      // 容器/端口时仍能零配置跑通 X-Frame-Options/CSP 限制站点嵌入。
      '/embed': {
        target: process.env.VITE_API_PROXY ?? 'http://localhost:4000',
        changeOrigin: true,
        xfwd: true,
        // 代理流：不要让 vite 提前按 content-length 截断（chunked 转发）
        selfHandleResponse: false,
      },
      // 通话信令 WebSocket（/ws/call）：与 /api 同 target，需开启 ws 代理
      '/ws/call': {
        target: process.env.VITE_API_PROXY ?? 'http://localhost:4000',
        changeOrigin: true,
        ws: true,
        xfwd: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    // 常见浏览器兼容基线：Chrome/Edge 80+、Firefox 78+、Safari 14+（含 360/QQ 极速内核）
    target: ['es2020', 'chrome80', 'edge80', 'firefox78', 'safari14'],
    cssTarget: ['chrome80', 'edge80', 'firefox78', 'safari14'],
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          antd: ['antd', '@ant-design/icons', '@ant-design/pro-components'],
          echarts: ['echarts', 'echarts-for-react'],
        },
      },
    },
  },
});
