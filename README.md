# SegMate · MRI 阅片平台原型 v0

轻量网页端 MRI 阅片原型（基于框架文档 `MRI阅片平台框架与计划.md` 的技术栈）：
**React + Vite + cornerstone3D**。

本原型用**程序合成的 MRI 体数据**（一个带颅骨/脑组织/脑室/肿瘤的头部断层）启动，
无需任何真实文件即可在浏览器里看到四视图联动，便于快速验证架构与交互。

## 运行

```bash
cd segmate-viewer
npm install
npm run dev
```

打开终端给出的本地地址（默认 http://localhost:5173 ）。

## 已实现（v0）

- 四视图：轴位 / 矢状 / 冠状（MPR）+ 3D 立体渲染（GPU 光线投射）。
- 三视图片**十字线联动**（CrosshairsTool）：在任一视图移动，其余视图同步定位。
- 交互：左键十字线、右键窗宽窗位、中键平移、Ctrl+左键缩放；3D 视图左键旋转。
- 窗宽窗位调节（所有视图）。
- 3D 自定义 colormap（Grayscale / Hot / Jet / Viridis）与 Composite / MIP 渲染模式切换。

## 下一步（按框架里程碑推进）

1. 真实文件读取：DICOM Series 与 NIfTI（itk-wasm + dcmjs），方向/层厚断言校验。
2. 参数图 overlay：基础像叠加 ADC/FA/T1/T2 map，独立 colormap + 空间对齐校验。
3. 手动勾画：2D 笔刷/多边形 + 3D 笔刷，图层管理。
4. ROI 存储与统计：体积/强度统计，导出 NIfTI mask + CSV，IndexedDB 持久化。

## 目录

```
segmate-viewer/
  src/
    App.tsx              # 布局 + 工具栏控件
    main.tsx             # 入口
    styles.css
    viewer/
      synthetic.ts       # 程序合成 MRI 体数据
      viewer.ts          # cornerstone3D 初始化、四视图、工具、colormap、WL/WW
```
