import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { nodePolyfills } from 'vite-plugin-node-polyfills';
import { viteStaticCopy } from 'vite-plugin-static-copy';

// 阅片核心：cornerstone3D 初始化、四视图（轴/矢/冠 + 3D）、十字线联动、
// 窗宽窗位、3D colormap、Composite/MIP 切换，以及"加载外部序列成 volume"。
//
// 关键点：
// 1) cornerstone3D 通过 dcmjs 间接依赖 xmlbuilder2/events 等 Node 核心模块，
//    浏览器端需要 polyfill，否则模块加载即崩、整页白屏。
// 2) itk-wasm 的 pipeline（nifti-read-image / read-image-dicom-file-series）是
//    Emscripten 模块，由 itk-wasm 在运行时通过动态 import() 拉取。
//    注意：这些文件【不能】放在 public/ —— Vite 不会对 public 文件做 transform，
//    而动态 import 一个 public 文件会因"拒绝 transform"而 500 失败。
//    用 vite-plugin-static-copy 把它们拷到 /itk/pipelines，其 dev 中间件会把
//    它们当作可 transform 的模块正常提供（构建期也一并拷入 dist），从而绕开该问题。
// 3) itk-wasm 及其子包以 Web Worker + Emscripten 方式惰性加载 wasm，不能被 Vite
//    预打包，否则会破坏 worker/wasm 的按需加载机制。

export default defineConfig({
  plugins: [
    react(),
    nodePolyfills({
      include: ['events', 'stream', 'util', 'buffer', 'process'],
      globals: { Buffer: true, process: true, global: true },
    }),
    viteStaticCopy({
      targets: [
        {
          src: 'node_modules/@itk-wasm/image-io/dist/pipelines/nifti-read-image.{js,wasm.zst}',
          dest: 'itk-assets/pipelines',
        },
        {
          src: 'node_modules/@itk-wasm/dicom/dist/pipelines/read-image-dicom-file-series.{js,wasm.zst}',
          dest: 'itk-assets/pipelines',
        },
      ],
    }),
  ],
  define: { global: 'globalThis' },
  optimizeDeps: {
    exclude: ['itk-wasm', '@itk-wasm/image-io', '@itk-wasm/dicom', '@thewtex/zstddec'],
  },
  server: { port: 5173, open: false },
  build: { chunkSizeWarningLimit: 4000 },
});
