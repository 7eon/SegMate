// 阅片核心：cornerstone3D 初始化、四视图（轴/矢/冠 + 3D）、十字线联动、
// 窗宽窗位、3D colormap、Composite/MIP/MinIP 切换，以及"加载外部序列成 volume"。
//
// 体数据来源有两种：
//   1) 程序合成（demo，启动时默认加载，便于无文件演示）；
//   2) 外部文件（NIfTI / DICOM 序列）—— 经 src/io/loadVolume.ts 用 itk-wasm 解析后
//      通过 createLocalVolume 生成，几何信息（spacing/origin/direction）自动正确。
//
// 交互增强：
//   - 悬停于某 MPR 视图时滚动滚轮 → 切换该视图显示层（viewport.scroll）。
//   - 十字光标（或鼠标）所在体素的坐标与像素值实时经 onProbe 回调上报，供 UI 读出。
//   - 4D 多期数据：保留完整 4D 数据，可按十字光标体素取多期时间序列。
//
// 几何 provider 为每个 volume 动态提供逐层 imagePositionPatient，使十字线在
// 任意 volume（含真实数据）上都能正确按 z 定位切片。

import {
  init as coreInit,
  RenderingEngine,
  Enums,
  volumeLoader,
  metaData,
  eventTarget,
  setVolumesForViewports,
  cache,
  utilities,
} from '@cornerstonejs/core';
import {
  init as toolsInit,
  addTool,
  ToolGroupManager,
  CrosshairsTool,
  WindowLevelTool,
  PanTool,
  ZoomTool,
  TrackballRotateTool,
  Enums as csToolsEnums,
} from '@cornerstonejs/tools';
import { createSyntheticVolume } from './synthetic';
import { loadSeriesToVolume, type VolumeGeometry } from '../io/loadVolume';
import type { SeriesGroup } from '../io/detect';
import { readDicomTags, readDicomSummary, type DicomTagsResult } from '../io/dicomTags';

const { ViewportType, OrientationAxis, BlendModes, MetadataModules } = Enums;
const { MouseBindings, KeyboardBindings, Events: csToolsEvents } = csToolsEnums;

const RENDERING_ENGINE_ID = 'segmate-rendering-engine';
const TOOL_GROUP_2D = 'segmate-2d';
const TOOL_GROUP_3D = 'segmate-3d';
export const SYNTH_VOLUME_ID = 'segmate-synthetic-volume';
const MPR_IDS = ['AXIAL', 'SAGITTAL', 'CORONAL'] as const;

export interface VolumeEntry {
  id: string;
  label: string;
  modality: string;
  is4D?: boolean;
  dims?: number[];
  range?: { min: number; max: number };
  window?: { center: number; width: number };
  // DICOM 概览（仅 DICOM 系列有；NIfTI / 合成 demo 均为空）
  seriesDescription?: string;
  patientName?: string;
  studyDate?: string;
  studyTime?: string;
}

export interface ProbeInfo {
  world: [number, number, number];
  index: [number, number, number];
  value: number; // NaN 表示十字光标在体数据范围之外
  inBounds: boolean;
}

export interface LoadResult {
  geom: VolumeGeometry;
  range: { min: number; max: number };
  window: { center: number; width: number };
}

// 每个 volume 的采样所需数据（含 4D）。
interface VolumeSampleData {
  geom: VolumeGeometry;
  scalar3D: any; // 首期 3D，用于 MPR 显示与体素值采样
  is4D: boolean;
  timeDim: number;
  scalar4D: any | null;
  spatialDims: number[];
  range: { min: number; max: number };
  window: { center: number; width: number };
}

export interface VolumeInfo {
  geom: VolumeGeometry;
  scalar3D: any;
  is4D: boolean;
  range: { min: number; max: number };
  window: { center: number; width: number };
  timeDim?: number;
}

export interface ViewerHandles {
  setColormap: (name: string) => void;
  setWindowLevel: (center: number, width: number) => void;
  // 3D 体渲染的窗宽窗位（与 MPR 独立，MIP/MinIP 需要更宽的范围才不会过暗）
  setWindowLevel3D: (center: number, width: number) => void;
  getWindowLevel3D: () => { center: number; width: number };
  setRenderMode: (mode: 'Composite' | 'MIP' | 'MinIP') => void;
  render: () => void;
  loadSeries: (group: SeriesGroup, volumeId: string) => Promise<LoadResult>;
  setActiveVolume: (volumeId: string) => Promise<void>;
  listVolumes: () => VolumeEntry[];
  getActiveVolumeId: () => string;
  // 当前激活 volume 的十字线中心世界坐标（取 AXIAL 相机焦点），供 UI 立即取多期序列
  getActiveCenterWorld: () => [number, number, number] | null;
  // 探针（坐标 + 体素值）回调，由 UI 设置
  setOnProbe: (cb: ((info: ProbeInfo) => void) | null) => void;
  // 4D 支持
  getActiveIs4D: () => boolean;
  get4DTimeSeries: (world: [number, number, number]) => number[] | null;
  // 4D 多期显示：就地更新当前 volume 的第 t 期标量数据并重渲染 MPR/3D。
  set4DTimeIndex: (t: number) => void;
  // 视图交互
  resetView: () => void;
  setMaximized: (viewportId: string | null) => void;
  // 序列管理
  getVolumeInfo: (volumeId: string) => VolumeInfo | null;
  removeVolume: (volumeId: string) => void;
  // DICOM 标签查阅 / 导出：仅 DICOM 序列可用，其它返回 null（结果已缓存）。
  getDicomTags: (volumeId?: string) => Promise<DicomTagsResult | null>;
  // 世界坐标 → 体素整数索引（基于该 volume 的几何 direction/spacing/origin）。供调试/探针使用。
  worldToIndex: (world: [number, number, number], volumeId?: string) => [number, number, number] | null;
}

export interface ViewportElements {
  axial: HTMLDivElement;
  coronal: HTMLDivElement;
  sagittal: HTMLDivElement;
  volume: HTMLDivElement;
}

type RGBPoint = [number, number, number, number];

const COLORMAPS: Record<string, RGBPoint[]> = {
  Grayscale: [
    [0, 0, 0, 0],
    [255, 1, 1, 1],
  ],
  Hot: [
    [0, 0, 0, 0],
    [80, 0.5, 0, 0],
    [160, 1, 0.5, 0],
    [220, 1, 1, 0],
    [255, 1, 1, 1],
  ],
  Jet: [
    [0, 0, 0, 0.5],
    [64, 0, 0.5, 1],
    [128, 0, 1, 1],
    [192, 1, 1, 0],
    [255, 0.5, 0, 0],
  ],
  Viridis: [
    [0, 0.27, 0.0, 0.33],
    [85, 0.23, 0.32, 0.55],
    [170, 0.13, 0.57, 0.55],
    [255, 0.99, 0.91, 0.14],
  ],
};

// 把本项目的 4 个 colormap 注册进 cornerstone 的 colormap 注册表（VTK 预设格式：
// RGBPoints 为 [x0,r0,g0,b0, ...]，x∈[0,1]，rgb∈[0,1]）。注册后 MPR 体积视口即可通过
// `viewport.setProperties({ colormap: { name } })` 应用，且会自动映射到当前窗宽窗位区间。
function registerSegMateColormaps() {
  for (const [name, pts] of Object.entries(COLORMAPS)) {
    const RGBPoints: number[] = [];
    for (const [v, r, g, b] of pts) {
      RGBPoints.push(v / 255, r, g, b);
    }
    utilities.colormap.registerColormap({ Name: name, RGBPoints } as any);
  }
}

function applyColormap(volumeViewport: any, name: string, maxV = 255) {
  const actor = volumeViewport.getDefaultActor().actor;
  const prop = actor.getProperty();
  const ctf = prop.getRGBTransferFunction(0);
  const otf = prop.getScalarOpacity(0);
  ctf.removeAllPoints();
  otf.removeAllPoints();
  const pts = COLORMAPS[name] ?? COLORMAPS.Grayscale;
  // 依据当前 volume 的强度范围缩放传递函数，避免大范围数据（如 DICOM 0~2000、BOLD 0~12367）
  // 在 0~255 的默认不透明度下几乎全透明 → 3D 黑屏。
  const omax = Math.max(255, maxV);
  pts.forEach(([v, r, g, b]) => ctf.addRGBPoint((v / 255) * omax, r, g, b));
  otf.addPoint(0, 0.0);
  otf.addPoint(omax * 0.15, 0.05);
  otf.addPoint(omax * 0.5, 0.25);
  otf.addPoint(omax, 0.6);
  prop.setShade(false);
}

function setWL(viewport: any, center: number, width: number) {
  viewport.setProperties({ voiRange: { lower: center - width / 2, upper: center + width / 2 } });
}

// world → 体素整数索引（基于几何 direction/spacing/origin）。
// direction 为「列主序 3x3」，列 c（d[3c..3c+2]）即索引轴 c 在世界空间的单位方向；几何关系：
//   world = origin + Σ_c (direction列c) · (index_c · spacing_c)
// 因三列两两正交，反解用点积：index_c = round( Δ·(direction列c) / spacing_c )。
// 与下方 imagePositionPatient provider 一致（d[0..2]=axis0, d[3..5]=axis1, d[6..8]=axis2）。
function worldToIndex(world: [number, number, number], geom: VolumeGeometry): [number, number, number] {
  const [ox, oy, oz] = geom.origin;
  const [sx, sy, sz] = geom.spacing;
  const d = geom.direction; // 列主序 3x3
  const dx = world[0] - ox;
  const dy = world[1] - oy;
  const dz = world[2] - oz;
  const ix = Math.round((dx * d[0] + dy * d[1] + dz * d[2]) / sx); // axis0
  const iy = Math.round((dx * d[3] + dy * d[4] + dz * d[5]) / sy); // axis1
  const iz = Math.round((dx * d[6] + dy * d[7] + dz * d[8]) / sz); // axis2
  return [ix, iy, iz];
}

function clamp(v: number, n: number): number {
  return Math.max(0, Math.min(n - 1, v));
}

function sampleScalar(scalar: any, dims: number[], ix: number, iy: number, iz: number): number {
  const [nx, ny] = dims;
  return scalar[ix + iy * nx + iz * nx * ny];
}

export async function initViewer(elements: ViewportElements): Promise<ViewerHandles> {
  await coreInit();
  await toolsInit();

  // 注册自定义 colormap，供 MPR 视口通过 setProperties({ colormap }) 使用。
  registerSegMateColormaps();

  const renderingEngine = new RenderingEngine(RENDERING_ENGINE_ID);

  // 各 volume 的几何信息（供十字线 provider 使用）与采样数据。
  const geomByVolume = new Map<string, VolumeGeometry>();
  const sampleByVolume = new Map<string, VolumeSampleData>();
  // DICOM 标签查阅：仅 DICOM 序列存原始 files（NIfTI 不存），供 getDicomTags 读取。
  const filesByVolume = new Map<string, File[]>();
  const tagsCache = new Map<string, DicomTagsResult>();
  const volumes: VolumeEntry[] = [];
  let activeVolumeId = SYNTH_VOLUME_ID;
  let currentColormap = 'Grayscale';
  let currentWL = { center: 128, width: 256 };
  // 3D 渲染独立的窗宽窗位（默认在 setActiveVolume 时按 volume 全强度范围初始化）
  let currentWL3D = { center: 128, width: 256 };
  let onProbeCb: ((info: ProbeInfo) => void) | null = null;

  // ---- 逐层 imagePositionPatient 动态 provider ----
  const IMAGE_PLANE = MetadataModules.IMAGE_PLANE;
  metaData.addProvider((type: string, imageId: string) => {
    if (type !== IMAGE_PLANE || typeof imageId !== 'string') return undefined;
    // imageId 形如 `${volId}_slice_${i}`
    let volId: string | null = null;
    for (const k of geomByVolume.keys()) {
      if (imageId.startsWith(k + '_slice_')) {
        volId = k;
        break;
      }
    }
    if (!volId) return undefined;
    const g = geomByVolume.get(volId)!;
    const i = parseInt(imageId.slice((volId + '_slice_').length), 10);
    const d = g.direction; // 列主序 3x3
    const sz = g.spacing[2];
    // 沿堆叠方向（axis2 = direction 第 3 列 d[6..8]）偏移 i 层
    const ipp = [
      g.origin[0] + d[6] * i * sz,
      g.origin[1] + d[7] * i * sz,
      g.origin[2] + d[8] * i * sz,
    ];
    return {
      frameOfReferenceUID: 'segmate-' + volId,
      rows: g.dims[1],
      columns: g.dims[0],
      imageOrientationPatient: [d[0], d[1], d[2], d[3], d[4], d[5]],
      rowCosines: [d[0], d[1], d[2]],
      columnCosines: [d[3], d[4], d[5]],
      imagePositionPatient: ipp,
      pixelSpacing: [g.spacing[1], g.spacing[0]],
      rowPixelSpacing: g.spacing[1],
      columnPixelSpacing: g.spacing[0],
    };
  }, 10000);

  // ---- 合成 demo volume（默认加载，便于无文件演示）----
  const synth = createSyntheticVolume();
  volumeLoader.createLocalVolume(SYNTH_VOLUME_ID, {
    metadata: synth.metadata,
    dimensions: synth.dims,
    spacing: synth.spacing,
    origin: [0, 0, 0],
    direction: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    scalarData: synth.scalarData,
  } as any);
  const synthGeom: VolumeGeometry = {
    dims: synth.dims,
    spacing: synth.spacing,
    origin: [0, 0, 0],
    direction: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  };
  geomByVolume.set(SYNTH_VOLUME_ID, synthGeom);
  sampleByVolume.set(SYNTH_VOLUME_ID, {
    geom: synthGeom,
    scalar3D: synth.scalarData,
    is4D: false,
    timeDim: 0,
    scalar4D: null,
    spatialDims: synth.dims,
    range: { min: 0, max: 255 },
    window: { center: 128, width: 256 },
  });
  volumes.push({
    id: SYNTH_VOLUME_ID,
    label: '合成示例 (demo)',
    modality: 'DEMO',
    is4D: false,
    dims: synth.dims,
    range: { min: 0, max: 255 },
    window: { center: 128, width: 256 },
  });

  // ---- 视口（3D 放首位，绕过首个 ORTHOGRAPHIC 黑屏问题）----
  renderingEngine.setViewports([
    {
      viewportId: 'VOLUME',
      type: ViewportType.VOLUME_3D,
      element: elements.volume,
      defaultOptions: { background: [0, 0, 0] },
    },
    {
      viewportId: 'AXIAL',
      type: ViewportType.ORTHOGRAPHIC,
      element: elements.axial,
      defaultOptions: { orientation: OrientationAxis.AXIAL, background: [0, 0, 0] },
    },
    {
      viewportId: 'SAGITTAL',
      type: ViewportType.ORTHOGRAPHIC,
      element: elements.sagittal,
      defaultOptions: { orientation: OrientationAxis.SAGITTAL, background: [0, 0, 0] },
    },
    {
      viewportId: 'CORONAL',
      type: ViewportType.ORTHOGRAPHIC,
      element: elements.coronal,
      defaultOptions: { orientation: OrientationAxis.CORONAL, background: [0, 0, 0] },
    },
  ]);

  addTool(CrosshairsTool);
  addTool(WindowLevelTool);
  addTool(PanTool);
  addTool(ZoomTool);
  addTool(TrackballRotateTool);

  const tg2d = ToolGroupManager.createToolGroup(TOOL_GROUP_2D)!;
  tg2d.addTool(CrosshairsTool.toolName);
  tg2d.addTool(WindowLevelTool.toolName);
  tg2d.addTool(PanTool.toolName);
  tg2d.addTool(ZoomTool.toolName);
  MPR_IDS.forEach((id) => tg2d.addViewport(id, RENDERING_ENGINE_ID));
  tg2d.setToolActive(CrosshairsTool.toolName, { bindings: [{ mouseButton: MouseBindings.Primary }] });
  tg2d.setToolActive(WindowLevelTool.toolName, { bindings: [{ mouseButton: MouseBindings.Secondary }] });
  tg2d.setToolActive(PanTool.toolName, { bindings: [{ mouseButton: MouseBindings.Auxiliary }] });
  tg2d.setToolActive(ZoomTool.toolName, { bindings: [{ mouseButton: MouseBindings.Primary, modifierKey: KeyboardBindings.Ctrl }] });

  const tg3d = ToolGroupManager.createToolGroup(TOOL_GROUP_3D)!;
  tg3d.addTool(TrackballRotateTool.toolName);
  tg3d.addTool(ZoomTool.toolName);
  tg3d.addTool(PanTool.toolName);
  tg3d.addViewport('VOLUME', RENDERING_ENGINE_ID);
  tg3d.setToolActive(TrackballRotateTool.toolName, { bindings: [{ mouseButton: MouseBindings.Primary }] });
  tg3d.setToolActive(ZoomTool.toolName, { bindings: [{ mouseButton: MouseBindings.Secondary }] });
  tg3d.setToolActive(PanTool.toolName, { bindings: [{ mouseButton: MouseBindings.Auxiliary }] });

  const viewport3D = renderingEngine.getViewport('VOLUME') as any;

  // MPR 视口 DOM 元素映射（两个 forEach 订阅事件都依赖它，必须先于使用处声明）
  const mprElements: Record<string, HTMLDivElement> = {
    AXIAL: elements.axial,
    SAGITTAL: elements.sagittal,
    CORONAL: elements.coronal,
  };

  // ---- 方位标识（R/L/A/P/S/I）HTML 叠层 ----
  // cornerstone 5.6.12 无内置 orientation marker，这里根据各视口相机方向实时推导。
  // 世界向量采用 LPS：+x→L, -x→R, +y→P, -y→A, +z→S, -z→I。
  const orientLabelsByVp: Record<string, { top: HTMLElement; bottom: HTMLElement; left: HTMLElement; right: HTMLElement }> = {};
  if (!document.getElementById('segmate-orient-style')) {
    const st = document.createElement('style');
    st.id = 'segmate-orient-style';
    st.textContent = `
.segmate-orient{position:absolute;inset:0;pointer-events:none;z-index:5;font:700 13px/1 system-ui,sans-serif;color:#bdf;letter-spacing:1px;text-shadow:0 0 3px #000,0 0 3px #000;}
.segmate-orient>div{position:absolute;}
.segmate-orient .o-top{top:6px;left:50%;transform:translateX(-50%);}
.segmate-orient .o-bottom{bottom:6px;left:50%;transform:translateX(-50%);}
.segmate-orient .o-left{left:6px;top:50%;transform:translateY(-50%);}
.segmate-orient .o-right{right:6px;top:50%;transform:translateY(-50%);}`;
    document.head.appendChild(st);
  }
  MPR_IDS.forEach((id) => {
    const el = mprElements[id];
    if (!el) return;
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    const wrap = document.createElement('div');
    wrap.className = 'segmate-orient';
    const mk = (cls: string) => {
      const d = document.createElement('div');
      d.className = cls;
      wrap.appendChild(d);
      return d;
    };
    const top = mk('o-top'), bottom = mk('o-bottom'), left = mk('o-left'), right = mk('o-right');
    el.appendChild(wrap);
    orientLabelsByVp[id] = { top, bottom, left, right };
  });

  // 世界向量(LPS) → 解剖方位字母
  const worldVecToLabel = (v: number[]): string => {
    const ax = Math.abs(v[0]), ay = Math.abs(v[1]), az = Math.abs(v[2]);
    const m = Math.max(ax, ay, az);
    if (m < 1e-6) return '';
    if (m === ax) return v[0] >= 0 ? 'L' : 'R';
    if (m === ay) return v[1] >= 0 ? 'P' : 'A';
    return v[2] >= 0 ? 'S' : 'I';
  };
  const vcross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const vnorm = (a: number[]) => {
    const n = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / n, a[1] / n, a[2] / n];
  };

  const updateOrientationLabelsFor = (viewportId: string) => {
    const labels = orientLabelsByVp[viewportId];
    if (!labels) return;
    const vp = renderingEngine.getViewport(viewportId) as any;
    if (!vp || typeof vp.getCamera !== 'function') return;
    const cam = vp.getCamera();
    const up = vnorm(cam.viewUp ?? [0, 1, 0]);
    const forward = vnorm([
      cam.focalPoint[0] - cam.position[0],
      cam.focalPoint[1] - cam.position[1],
      cam.focalPoint[2] - cam.position[2],
    ]);
    const right = vnorm(vcross(up, forward)); // 屏幕右向 = cross(viewUp, viewPlaneNormal)
    labels.top.textContent = worldVecToLabel(up);
    labels.bottom.textContent = worldVecToLabel([-up[0], -up[1], -up[2]]);
    labels.right.textContent = worldVecToLabel(right);
    labels.left.textContent = worldVecToLabel([-right[0], -right[1], -right[2]]);
  };
  const updateAllOrientationLabels = () => MPR_IDS.forEach(updateOrientationLabelsFor);

  // 相机变化（旋转/重格式化）时实时刷新方位标识（rAF 节流，避免高频重渲染抖动）。
  // 注意：cornerstone 把 CAMERA_MODIFIED 发在各视口 DOM 元素上（非全局 eventTarget），故逐元素订阅。
  let orientRaf = 0;
  const onCamModified = (() => {
    if (orientRaf) return;
    orientRaf = requestAnimationFrame(() => {
      orientRaf = 0;
      updateAllOrientationLabels();
    });
  }) as EventListener;
  MPR_IDS.forEach((id) => {
    const el = mprElements[id];
    if (el) el.addEventListener(Enums.Events.CAMERA_MODIFIED, onCamModified);
  });

  // ---- 刷新前警告：已载入外部文件时防止误刷新丢失 ----
  let hasExternalVolume = false;
  window.addEventListener('beforeunload', (e: BeforeUnloadEvent) => {
    if (hasExternalVolume) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // ---- 探针：世界坐标 → 体素索引 → 像素值 ----
  // rAF 节流：scroll/wheel/十字线拖拽会高频触发相机变化，避免每次都同步 React 重渲染拖慢帧率。
  let probeRaf = 0;
  let probePending: [number, number, number] | null = null;
  function flushProbe() {
    probeRaf = 0;
    if (!probePending) return;
    const world = probePending;
    probePending = null;
    doUpdateProbe(world);
  }
  function updateProbe(world: [number, number, number]) {
    probePending = world;
    if (!probeRaf) probeRaf = requestAnimationFrame(flushProbe);
  }
  function doUpdateProbe(world: [number, number, number]) {
    const data = sampleByVolume.get(activeVolumeId);
    if (!data || !onProbeCb) return;
    const [ix, iy, iz] = worldToIndex(world, data.geom);
    const [nx, ny, nz] = data.spatialDims;
    const inBounds = ix >= 0 && ix < nx && iy >= 0 && iy < ny && iz >= 0 && iz < nz;
    const value = inBounds
      ? sampleScalar(data.scalar3D, data.spatialDims, clamp(ix, nx), clamp(iy, ny), clamp(iz, nz))
      : NaN;
    onProbeCb({ world: [world[0], world[1], world[2]], index: [ix, iy, iz], value, inBounds });
  }

  // 鼠标移动（悬停预览）→ 实时更新探针（十字线拖拽/scroll 由 CAMERA_MODIFIED 覆盖，见下）
  eventTarget.addEventListener(csToolsEvents.MOUSE_MOVE, ((e: any) => {
    const wp = e?.detail?.currentPoints?.world as [number, number, number] | undefined;
    if (wp) updateProbe(wp);
  }) as EventListener);

  // 关键修复：十字线拖拽本质是通过修改相机 focalPoint 移动交点，cornerstone 仅触发各视口
  // element 上的 CAMERA_MODIFIED（而非全局 MOUSE_MOVE）。订阅它才能在点选/拖十字线时刷新探针。
  const CAMERA_MODIFIED = (Enums as any).Events.CAMERA_MODIFIED;
  MPR_IDS.forEach((id) => {
    const el = mprElements[id];
    if (!el) return;
    el.addEventListener(CAMERA_MODIFIED, ((e: any) => {
      const fp = e?.detail?.camera?.focalPoint as [number, number, number] | undefined;
      if (fp) updateProbe(fp);
    }) as EventListener);
  });

  // ---- 悬停滚轮切层：在每个 MPR 视图上监听 wheel，切换该视图显示层 ----
  MPR_IDS.forEach((id) => {
    const el = mprElements[id];
    if (!el) return;
    el.addEventListener(
      'wheel',
      ((e: WheelEvent) => {
        e.preventDefault();
        const vp = renderingEngine.getViewport(id) as any;
        if (!vp || typeof vp.scroll !== 'function') return;
        const delta = e.deltaY > 0 ? 1 : -1;
        vp.scroll(delta);
        // 滚动后十字线中心 = 该视口相机焦点（三视口相机焦点交于一点）
        const cam = vp.getCamera();
        if (cam?.focalPoint) updateProbe(cam.focalPoint as [number, number, number]);
      }) as EventListener,
      { passive: false }
    );
  });

  // 把当前 colormap 应用到三个 MPR 视口（cornerstone 原生 setProperties({ colormap })，
  // 会自动映射到各视口当前窗宽窗位区间）。需在渲染引擎与 currentColormap 就绪后调用。
  function applyColormapMPR() {
    MPR_IDS.forEach((id) => {
      const vp = renderingEngine.getViewport(id) as any;
      vp?.setProperties?.({ colormap: { name: currentColormap } });
    });
  }

  async function setActiveVolume(volumeId: string) {
    if (!geomByVolume.has(volumeId)) throw new Error('未知 volume：' + volumeId);
    activeVolumeId = volumeId;
    await setVolumesForViewports(renderingEngine, [{ volumeId }], MPR_IDS as unknown as string[]);
    await viewport3D.setVolumes([{ volumeId }]);
    const rvMax = sampleByVolume.get(volumeId)?.range?.max || 255;
    applyColormap(viewport3D, currentColormap, rvMax);
    // 切换 volume 后，对每个 MPR 视口 resetCamera 以适配新 volume（自动居中+缩放），
    // 避免旧焦点/缩放越界导致黑屏或仅显示一条细线。这是 cornerstone 官方的标准做法。
    MPR_IDS.forEach((id) => {
      const vp = renderingEngine.getViewport(id) as any;
      vp.resetCamera();
      setWL(vp, currentWL.center, currentWL.width);
    });
    // 切换序列后，把当前 colormap 也应用到 MPR（setVolumes 会重置视口属性）。
    applyColormapMPR();
    // 3D 窗宽窗位独立于 MPR：默认取该 volume 全强度范围，保证 MIP/MinIP 不会因 MPR 窄窗而过暗。
    const rv = sampleByVolume.get(volumeId)?.range;
    if (rv) {
      currentWL3D = { center: (rv.min + rv.max) / 2, width: Math.max(1, rv.max - rv.min) };
    }
    setWL(viewport3D, currentWL3D.center, currentWL3D.width);
    renderingEngine.render();
    // 体积（尤其 3D）的 GPU 上传可能滞后于本次 render，延迟再渲染一次确保出图
    setTimeout(() => {
      try { renderingEngine.render(); } catch { /* ignore */ }
    }, 400);
    // 方位标识依赖相机方向，渲染稳定后刷新一次
    updateAllOrientationLabels();
    // 切换序列后，用当前十字线中心刷新探针
    const cam = (renderingEngine.getViewport('AXIAL') as any)?.getCamera?.();
    if (cam?.focalPoint) updateProbe(cam.focalPoint as [number, number, number]);
  }

  // 默认显示合成 demo
  await setActiveVolume(SYNTH_VOLUME_ID);

  // ---- 复位正位：把三个 MPR 视口强制重置到默认轴向（轴/矢/冠），丢弃旋转/平移/缩放 ----
  // 注意：resetViewState 只"撤销用户改动"，不会把已倾斜的视图强制拉回主轴；
  // 因此用 setOrientation 显式设回默认轴向，再 resetViewState 清掉 pan/zoom/flip。
  function resetView() {
    const axisOf: Record<string, any> = {
      AXIAL: OrientationAxis.AXIAL,
      SAGITTAL: OrientationAxis.SAGITTAL,
      CORONAL: OrientationAxis.CORONAL,
    };
    MPR_IDS.forEach((id) => {
      const vp = renderingEngine.getViewport(id) as any;
      if (!vp) return;
      vp.setOrientation?.(axisOf[id]);
      vp.resetViewState?.({ resetPan: true, resetZoom: true, resetFlip: true });
    });
    renderingEngine.render();
    updateAllOrientationLabels();
    const cam = (renderingEngine.getViewport('AXIAL') as any)?.getCamera?.();
    if (cam?.focalPoint) updateProbe(cam.focalPoint as [number, number, number]);
  }

  // ---- 单视图全屏：通过切换 DOM 布局类实现；渲染引擎随后 resize 适配新尺寸 ----
  const ALL_CELL_KEYS = ['AXIAL', 'SAGITTAL', 'CORONAL', 'VOLUME'] as const;
  function setMaximized(viewportId: string | null) {
    const map: Record<string, HTMLDivElement | null> = {
      AXIAL: elements.axial,
      SAGITTAL: elements.sagittal,
      CORONAL: elements.coronal,
      VOLUME: elements.volume,
    };
    const target = viewportId ? map[viewportId] : null;
    for (const id of ALL_CELL_KEYS) {
      const el = map[id];
      if (!el) continue;
      const cell = el.parentElement as HTMLElement | null;
      if (!cell) continue;
      if (!target) {
        cell.classList.remove('maximized', 'hidden');
      } else if (el === target) {
        cell.classList.add('maximized');
        cell.classList.remove('hidden');
      } else {
        cell.classList.add('hidden');
        cell.classList.remove('maximized');
      }
    }
    const grid = (elements.axial.parentElement as HTMLElement) ?? null;
    if (grid) grid.classList.toggle('maximized-active', !!target);
    // 布局切换后让 cornerstone 重新测量视口尺寸
    renderingEngine.resize(true, false);
    setTimeout(() => renderingEngine.resize(true, false), 60);
  }

  // 暴露渲染引擎句柄（供调试 / 无头验证读取视口状态；原型内部工具，无害）
  (window as any).__csRenderingEngine = renderingEngine;

  const handles: ViewerHandles = {
    setColormap: (name: string) => {
      currentColormap = name;
      const rvMax = sampleByVolume.get(activeVolumeId)?.range?.max || 255;
      applyColormap(viewport3D, name, rvMax); // 3D 体渲染（手动 RGB 传递函数）
      applyColormapMPR(); // 三平面 MPR（原生 colormap 属性，自动按窗宽窗位映射）
      renderingEngine.render();
    },
    setWindowLevel: (center: number, width: number) => {
      currentWL = { center, width };
      MPR_IDS.forEach((id) => setWL(renderingEngine.getViewport(id), center, width));
      renderingEngine.render();
    },
    setWindowLevel3D: (center: number, width: number) => {
      currentWL3D = { center, width };
      setWL(viewport3D, center, width);
      renderingEngine.render();
    },
    getWindowLevel3D: () => ({ ...currentWL3D }),
    setRenderMode: (mode: 'Composite' | 'MIP' | 'MinIP') => {
      const actor = (viewport3D.getDefaultActor() as any).actor;
      const mapper = actor.getMapper();
      const blend =
        mode === 'MIP'
          ? BlendModes.MAXIMUM_INTENSITY_BLEND
          : mode === 'MinIP'
          ? BlendModes.MINIMUM_INTENSITY_BLEND
          : BlendModes.COMPOSITE;
      mapper.setBlendMode(blend);
      renderingEngine.render();
    },
    render: () => renderingEngine.render(),
    loadSeries: async (group: SeriesGroup, volumeId: string) => {
      const result = await loadSeriesToVolume(group, volumeId);
      hasExternalVolume = true; // 已载入外部文件：刷新前需警告
      geomByVolume.set(volumeId, result.geom);
      sampleByVolume.set(volumeId, {
        geom: result.geom,
        scalar3D: result.scalar3D,
        is4D: result.is4D,
        timeDim: result.timeDim,
        scalar4D: result.scalar4D,
        spatialDims: result.spatialDims,
        range: result.range,
        window: result.window,
      });
      if (!volumes.find((v) => v.id === volumeId)) {
        volumes.push({
          id: volumeId,
          label: group.label,
          modality: group.modality,
          is4D: result.is4D,
          dims: result.geom.dims,
          range: result.range,
          window: result.window,
        });
      }
      // 仅 DICOM 系列：保存原始文件供标签查阅（NIfTI 无 DICOM 标签），
      // 并解析首张实例的关键 tag 作为卡片概览（SeriesDescription/患者/扫描时间）。
      if (group.modality === 'DICOM') {
        filesByVolume.set(volumeId, group.files);
        tagsCache.delete(volumeId); // 旧缓存失效
        try {
          const sum = await readDicomSummary(group.files);
          const entry = volumes.find((v) => v.id === volumeId);
          if (entry) {
            entry.seriesDescription = sum.seriesDescription;
            entry.patientName = sum.patientName;
            entry.studyDate = sum.studyDate;
            entry.studyTime = sum.studyTime;
          }
        } catch {
          // 概览解析失败不影响加载
        }
      }
      return { geom: result.geom, range: result.range, window: result.window };
    },
    setActiveVolume,
    listVolumes: () => volumes.slice(),
    getActiveVolumeId: () => activeVolumeId,
    // 当前激活 volume 的十字线中心世界坐标（取 AXIAL 相机焦点），供 UI 立即取多期序列用。
    getActiveCenterWorld: () => {
      try {
        const cam = (renderingEngine.getViewport('AXIAL') as any)?.getCamera?.();
        return cam?.focalPoint ? (cam.focalPoint as [number, number, number]) : null;
      } catch {
        return null;
      }
    },
    setOnProbe: (cb) => {
      onProbeCb = cb;
    },
    getVolumeInfo: (volumeId: string) => {
      const data = sampleByVolume.get(volumeId);
      if (!data) return null;
      return {
        geom: data.geom,
        scalar3D: data.scalar3D,
        is4D: data.is4D,
        range: data.range,
        window: data.window,
        scalar4D: data.scalar4D,
        timeDim: data.timeDim,
        spatialDims: data.spatialDims,
      };
    },
    removeVolume: (volumeId: string) => {
      if (volumeId === SYNTH_VOLUME_ID) return;
      geomByVolume.delete(volumeId);
      sampleByVolume.delete(volumeId);
      filesByVolume.delete(volumeId);
      tagsCache.delete(volumeId);
      const idx = volumes.findIndex((v) => v.id === volumeId);
      if (idx >= 0) volumes.splice(idx, 1);
      if (activeVolumeId === volumeId) activeVolumeId = SYNTH_VOLUME_ID;
      try {
        (volumeLoader as any).removeVolume?.(volumeId);
      } catch {
        // ignore
      }
    },
    worldToIndex: (world: [number, number, number], volumeId?: string) => {
      const vid = volumeId ?? activeVolumeId;
      const g = geomByVolume.get(vid);
      if (!g) return null;
      return worldToIndex(world, g);
    },
    getDicomTags: async (volumeId?: string) => {
      const vid = volumeId ?? activeVolumeId;
      const files = filesByVolume.get(vid);
      if (!files) return null; // 非 DICOM 序列（NIfTI / 合成 demo）无标签
      const cached = tagsCache.get(vid);
      if (cached) return cached;
      const result = await readDicomTags(files);
      tagsCache.set(vid, result);
      return result;
    },
    getActiveIs4D: () => sampleByVolume.get(activeVolumeId)?.is4D ?? false,
    set4DTimeIndex: (t: number) => {
      const data = sampleByVolume.get(activeVolumeId);
      if (!data || !data.is4D || !data.scalar4D) return;
      const T = data.timeDim;
      if (!T || T <= 1) return;
      const tt = ((Math.round(t) % T) + T) % T; // 取模，支持前后循环
      const nVox = data.spatialDims[0] * data.spatialDims[1] * data.spatialDims[2];
      const block = (data.scalar4D as any).subarray(tt * nVox, (tt + 1) * nVox);
      // 拷贝成独立同类型 TypedArray（subarray 与原 buffer 共享，setScalarData 会持有引用且
      // 后续 slice 可能被 GC/复用，故此处显式拷贝）。
      const copy = new (block.constructor as any)(block);
      const vol = cache.getVolume(activeVolumeId) as any;
      // 关键：createLocalVolume 把数据切成"逐切片缓存图像"，MPR/3D 的 GPU 纹理上传时
      // 读取的是 image.voxelManager.getScalarData()（逐切片），而非顶层 volume 的 scalarData。
      // 因此必须用 setCompleteScalarDataArray 去更新逐切片图像数据，再 vol.modified() 触发
      // 所有帧的纹理重传，MPR/3D 才会真正切换到第 t 期。仅 setScalarData 顶层标量对纹理无效
      // （已验证：MPR 视图不更新）。
      if (vol?.voxelManager?.setCompleteScalarDataArray) {
        vol.voxelManager.setCompleteScalarDataArray(copy);
        vol.modified?.();
      } else if (vol?.imageData) {
        vol.imageData.getPointData().getScalars().setData(copy);
        vol.imageData.modified();
      }
      // 同步采样数据，使探针读出 / 缩略图反映当前期。
      data.scalar3D = copy;
      // 重新触发探针读出（十字线位置不变，但体素值随期变化）。
      const cam = (renderingEngine.getViewport('AXIAL') as any)?.getCamera?.();
      if (cam?.focalPoint) updateProbe(cam.focalPoint as [number, number, number]);
      renderingEngine.render();
    },
    resetView,
    setMaximized,
    get4DTimeSeries: (world) => {
      const data = sampleByVolume.get(activeVolumeId);
      if (!data || !data.is4D || !data.scalar4D) return null;
      const [ix, iy, iz] = worldToIndex(world, data.geom);
      const [nx, ny, nz] = data.spatialDims;
      if (ix < 0 || ix >= nx || iy < 0 || iy >= ny || iz < 0 || iz >= nz) return null;
      const base = ix + iy * nx + iz * nx * ny;
      const nt = data.timeDim;
      const series = new Array<number>(nt);
      for (let t = 0; t < nt; t++) series[t] = data.scalar4D[base + t * nx * ny * nz];
      return series;
    },
  };
  (window as any).__csHandles = handles;
  return handles;
}
