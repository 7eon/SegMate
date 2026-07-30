import { useEffect, useRef, useState, useCallback } from 'react';
import { initViewer, type ViewerHandles, type VolumeEntry, type ProbeInfo, type VolumeInfo, SYNTH_VOLUME_ID } from './viewer/viewer';
import { detectSeries, type SeriesGroup } from './io/detect';
import DicomTagsModal from './DicomTagsModal';
import { type DicomTagsResult } from './io/dicomTags';
import TimeSeriesChart from './TimeSeriesChart';

const WL_PRESETS = [
  { label: '20 / 40', center: 20, width: 40 },
  { label: '40 / 80', center: 40, width: 80 },
  { label: '80 / 160', center: 80, width: 160 },
  { label: '160 / 320', center: 160, width: 320 },
  { label: '320 / 640', center: 320, width: 640 },
  { label: '640 / 1280', center: 640, width: 1280 },
  { label: '1280 / 2560', center: 1280, width: 2560 },
  { label: '2560 / 5120', center: 2560, width: 5120 },
];

const THUMB = 96;

function generateThumbnail(
  scalar: any,
  dims: number[],
  range: { min: number; max: number },
  _modality: string
): string {
  const [nx, ny, nz] = dims;
  const k = Math.floor(nz / 2);
  // 1) 在原生切片尺寸离屏画布上绘制灰度
  const off = document.createElement('canvas');
  off.width = nx;
  off.height = ny;
  const octx = off.getContext('2d')!;
  const img = octx.createImageData(nx, ny);
  const min = range.min;
  const span = range.max - min || 1;
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const v = scalar[x + y * nx + k * nx * ny];
      const norm = Math.max(0, Math.min(255, ((v - min) / span) * 255));
      const o = (y * nx + x) * 4;
      img.data[o] = norm;
      img.data[o + 1] = norm;
      img.data[o + 2] = norm;
      img.data[o + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  // 2) 以 contain 方式 letterbox 缩放居中到固定 THUMB×THUMB 画布，
  //    保证所有序列缩略图外观统一（不再因各序列 dims 比例不同而大小不一）。
  const cv = document.createElement('canvas');
  cv.width = THUMB;
  cv.height = THUMB;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, THUMB, THUMB);
  const scale = Math.min(THUMB / nx, THUMB / ny);
  const dw = Math.max(1, Math.round(nx * scale));
  const dh = Math.max(1, Math.round(ny * scale));
  const dx = Math.round((THUMB - dw) / 2);
  const dy = Math.round((THUMB - dh) / 2);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(off, 0, 0, nx, ny, dx, dy, dw, dh);
  return cv.toDataURL();
}

export default function App() {
  const axial = useRef<HTMLDivElement>(null);
  const coronal = useRef<HTMLDivElement>(null);
  const sagittal = useRef<HTMLDivElement>(null);
  const volume = useRef<HTMLDivElement>(null);
  const handles = useRef<ViewerHandles | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  // 每次导入自增序号，保证同一批次内/多次导入的 volumeId 不会与已载入的重复
  // （之前 DICOM 用 dicom-${idx}，重新导入不同文件夹时 idx 归零，与首次体积 id 冲突，
  //   导致新文件夹无法显示、仍显示最初导入的文件夹）。
  const importSeq = useRef(0);

  const [status, setStatus] = useState('初始化中…');
  const [colormap, setColormap] = useState('Grayscale');
  const [mode, setMode] = useState<'Composite' | 'MIP' | 'MinIP'>('Composite');
  const [wlCenter, setWLCenter] = useState(128);
  const [wlWidth, setWLWidth] = useState(256);
  // 3D 渲染独立窗宽窗位（MIP/MinIP 需要更宽范围，避免过暗）
  const [wl3DCenter, setWL3DCenter] = useState(128);
  const [wl3DWidth, setWL3DWidth] = useState(256);
  const [dataRange, setDataRange] = useState<[number, number]>([0, 255]);
  const [wlPreset, setWLPreset] = useState('auto');

  const [seriesList, setSeriesList] = useState<SeriesGroup[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [loadedIds, setLoadedIds] = useState<Set<string>>(new Set());
  const [volumeOptions, setVolumeOptions] = useState<VolumeEntry[]>([]);
  const [activeVolume, setActiveVolume] = useState<string>('');
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});

  // 探针读出（坐标 + 体素值）与 4D 时间序列
  const [probe, setProbe] = useState<ProbeInfo | null>(null);
  const [activeIs4D, setActiveIs4D] = useState(false);
  const [series4D, setSeries4D] = useState<number[] | null>(null);
  // 4D 多期：当前显示的期号（0 基）与总期数，供图表滚轮切期联动。
  const [active4DIndex, setActive4DIndex] = useState(0);
  const [active4DTotal, setActive4DTotal] = useState(0);

  // 读出面板可拖动位置（相对 .grid 左上角，单位 px）
  const [readoutPos, setReadoutPos] = useState<{ x: number; y: number }>({ x: 8, y: 8 });
  const [maximized, setMaximized] = useState<string | null>(null); // 当前全屏的视图 cell key
  const [sidebarWidth, setSidebarWidth] = useState(290); // 侧边栏可拖拽宽度

  // DICOM 标签查阅弹窗：数据 + 读取中（按 volume id）状态
  const [tagsData, setTagsData] = useState<DicomTagsResult | null>(null);
  const [tagsLoadingId, setTagsLoadingId] = useState<string | null>(null);

  const applyWindow = useCallback((center: number, width: number, range?: [number, number]) => {
    setWLCenter(Math.round(center));
    setWLWidth(Math.round(width));
    if (range) setDataRange(range);
    handles.current?.setWindowLevel(center, width);
  }, []);

  useEffect(() => {
    const blockContextMenu = (e: MouseEvent) => e.preventDefault();
    document.addEventListener('contextmenu', blockContextMenu, true);

    // 文件夹选择需要 webkitdirectory / directory 属性（React 不直接支持）。
    folderInputRef.current?.setAttribute('webkitdirectory', '');
    folderInputRef.current?.setAttribute('directory', '');

    let disposed = false;
    (async () => {
      if (!axial.current || !coronal.current || !sagittal.current || !volume.current) return;
      try {
        handles.current = await initViewer({
          axial: axial.current,
          coronal: coronal.current,
          sagittal: sagittal.current,
          volume: volume.current,
        });
        // 探针回调：十字光标体素的坐标 + 像素值，以及 4D 多期时间序列
        handles.current.setOnProbe((info: ProbeInfo) => {
          setProbe(info);
          if (handles.current!.getActiveIs4D()) {
            setSeries4D(handles.current!.get4DTimeSeries(info.world));
          } else {
            setSeries4D(null);
          }
        });
        if (!disposed) {
          setVolumeOptions(handles.current.listVolumes());
          setActiveVolume(handles.current.getActiveVolumeId());
          setStatus('就绪 · 合成 MRI 体数据（轴位/矢状/冠状 + 3D 立体）。可导入 NIfTI / DICOM。');
        }
      } catch (e) {
        console.error(e);
        if (!disposed) setStatus('初始化失败：' + (e as Error).message);
      }
    })();
    return () => {
      disposed = true;
      document.removeEventListener('contextmenu', blockContextMenu, true);
    };
  }, []);

  // ---- 识别 + 载入流程 ----
  async function handleFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (!files.length) return;
    setStatus('正在识别文件…');
    setErrors([]);
    setSeriesList([]);
    importSeq.current += 1;
    // 每次新导入都从干净状态开始：避免上一轮已载入的 id 误禁用本轮同索引序列。
    setLoadedIds(new Set());
    try {
      const { groups, errors: errs } = await detectSeries(files);
      setSeriesList(groups);
      setErrors(errs);
      if (groups.length === 0) {
        setStatus(`识别失败：未找到可读取的序列（${errs.length} 个文件被跳过）`);
      } else {
        setStatus(
          `识别到 ${groups.length} 个序列` + (errs.length ? `，${errs.length} 个文件无法识别已跳过` : '') + '。点击"载入"查看。'
        );
      }
    } catch (e: any) {
      setStatus('识别异常：' + e.message);
    }
  }

  async function loadOne(group: SeriesGroup) {
    if (!handles.current) return;
    setLoadingId(group.id);
    setStatus(`正在读取 ${group.modality} · ${group.label} …`);
    try {
      const volumeId = 'segmate-vol-' + importSeq.current + '-' + group.id;
      const res = await handles.current.loadSeries(group, volumeId);
    await handles.current.setActiveVolume(volumeId);
    setActiveIs4D(handles.current.getActiveIs4D());
    setActive4DIndex(0);
    const info0 = handles.current.getVolumeInfo(volumeId);
    setActive4DTotal(info0?.is4D && info0.timeDim ? info0.timeDim : 0);
    setWLPreset('auto');
    // 4D：载入后立即用十字线中心显式取多期序列，确保时间序列图马上填充（不依赖 rAF probe 时机）。
    if (handles.current.getActiveIs4D()) {
      const w = handles.current.getActiveCenterWorld();
      if (w) setSeries4D(handles.current.get4DTimeSeries(w));
    }
    // 同步 3D 窗宽窗位（载入后默认取全强度范围）
    const wl3 = handles.current.getWindowLevel3D();
    setWL3DCenter(Math.round(wl3.center));
    setWL3DWidth(Math.round(wl3.width));
      applyWindow(res.window.center, res.window.width, [res.range.min, res.range.max]);
      // 生成缩略图
      const info = handles.current.getVolumeInfo(volumeId);
      if (info) {
        try {
          const thumb = generateThumbnail(info.scalar3D, info.geom.dims, info.range, group.modality);
          setThumbnails((prev) => ({ ...prev, [volumeId]: thumb }));
        } catch {
          // 缩略图失败不影响主流程
        }
      }
      setVolumeOptions(handles.current.listVolumes());
      setActiveVolume(volumeId);
      setLoadedIds((prev) => new Set(prev).add(group.id));
      setStatus(
        `已载入 ${group.label}（${group.modality}，${res.geom.dims.join('×')}，强度 ${res.range.min}~${res.range.max}）`
      );
    } catch (e: any) {
      setErrors((prev) => [...prev, `加载失败 ${group.label}：${e.message}`]);
      setStatus(`加载失败：${group.label}`);
    } finally {
      setLoadingId(null);
    }
  }

  async function switchVolume(volumeId: string) {
    if (!handles.current) return;
    setTagsData(null); // 切换序列时关闭标签弹窗（标签绑定在特定 DICOM 序列）
    await handles.current.setActiveVolume(volumeId);
    setActiveVolume(volumeId);
    setActiveIs4D(handles.current.getActiveIs4D());
    setActive4DIndex(0);
    const infoS = handles.current.getVolumeInfo(volumeId);
    setActive4DTotal(infoS?.is4D && infoS.timeDim ? infoS.timeDim : 0);
    setWLPreset('auto');
    if (handles.current.getActiveIs4D()) {
      const w = handles.current.getActiveCenterWorld();
      if (w) setSeries4D(handles.current.get4DTimeSeries(w));
    }
    // 同步 3D 窗宽窗位
    const wl3 = handles.current.getWindowLevel3D();
    setWL3DCenter(Math.round(wl3.center));
    setWL3DWidth(Math.round(wl3.width));
    const info = handles.current.getVolumeInfo(volumeId);
    if (info) {
      applyWindow(info.window.center, info.window.width, [info.range.min, info.range.max]);
    }
  }

  function handleWLPreset(value: string) {
    setWLPreset(value);
    if (!handles.current) return;
    if (value === 'auto') {
      const info = handles.current.getVolumeInfo(handles.current.getActiveVolumeId());
      if (info) applyWindow(info.window.center, info.window.width, [info.range.min, info.range.max]);
      return;
    }
    const p = WL_PRESETS.find((x) => x.label === value);
    if (p) applyWindow(p.center, p.width);
  }

  function removeVolume(volumeId: string) {
    if (!handles.current) return;
    setTagsData(null); // 移除此序列也关闭标签弹窗
    const wasActive = activeVolume === volumeId;
    const doRemove = () => {
      handles.current!.removeVolume(volumeId);
      setThumbnails((prev) => {
        const next = { ...prev };
        delete next[volumeId];
        return next;
      });
      setVolumeOptions(handles.current!.listVolumes());
      if (wasActive) {
        const nextId = handles.current!.getActiveVolumeId();
        setActiveVolume(nextId);
        setActiveIs4D(handles.current!.getActiveIs4D());
        setActive4DIndex(0);
        const info = handles.current!.getVolumeInfo(nextId);
        setActive4DTotal(info?.is4D && info.timeDim ? info.timeDim : 0);
        if (info) applyWindow(info.window.center, info.window.width, [info.range.min, info.range.max]);
      }
    };
    if (wasActive) {
      handles.current.setActiveVolume(SYNTH_VOLUME_ID).then(doRemove).catch(doRemove);
    } else {
      doRemove();
    }
  }

  // ---- 单视图全屏 ----
  function maximize(key: string) {
    if (!handles.current) return;
    setMaximized(key);
    handles.current.setMaximized(key);
  }
  function exitMaximize() {
    if (!handles.current) return;
    setMaximized(null);
    handles.current.setMaximized(null);
  }

  // ---- DICOM 标签查阅弹窗（从"当前显示序列"卡片点开，读已加载 DICOM 序列的标签）----
  async function openTags(volumeId: string) {
    if (!handles.current) return;
    setTagsData(null);
    setTagsLoadingId(volumeId);
    try {
      const res = await handles.current.getDicomTags(volumeId);
      if (!res) {
        setStatus('该序列不是 DICOM，无标签可查阅。');
        return;
      }
      setTagsData(res);
    } catch (e: any) {
      setStatus('读取 DICOM 标签失败：' + (e?.message || String(e)));
    } finally {
      setTagsLoadingId(null);
    }
  }

  // ---- 读出面板拖动 ----
  function startDragReadout(e: React.MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const base = { ...readoutPos };
    const gridEl = (e.currentTarget as HTMLElement).closest('.grid') as HTMLElement;
    function onMove(ev: MouseEvent) {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      let nx = base.x + dx;
      let ny = base.y + dy;
      if (gridEl) {
        const r = gridEl.getBoundingClientRect();
        nx = Math.max(0, Math.min(nx, r.width - 210));
        ny = Math.max(0, Math.min(ny, r.height - 90));
      }
      setReadoutPos({ x: nx, y: ny });
    }
    function onUp() {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    }
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  // ---- 侧边栏宽度拖拽 ----
  function startResize(e: React.MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    const onMove = (ev: MouseEvent) => {
      const w = Math.max(200, Math.min(560, startW + (ev.clientX - startX)));
      setSidebarWidth(w);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  return (
    <div className="app">
      <header className="toolbar">
        <span className="brand">SegMate · MRI 阅片原型</span>
        <span className="status">{status}</span>
        <label>
          窗位
          <input
            type="number"
            className="wl-num"
            value={wlCenter}
            min={dataRange[0]}
            max={dataRange[1]}
            step={1}
            onChange={(e) => {
              const v = +e.target.value;
              if (Number.isNaN(v)) return;
              setWLCenter(Math.round(v));
              setWLPreset('custom');
              handles.current?.setWindowLevel(v, wlWidth);
            }}
          />
        </label>
        <label>
          窗宽
          <input
            type="number"
            className="wl-num"
            value={wlWidth}
            min={1}
            max={Math.max(2, dataRange[1] - dataRange[0])}
            step={1}
            onChange={(e) => {
              const v = +e.target.value;
              if (Number.isNaN(v)) return;
              setWLWidth(Math.round(v));
              setWLPreset('custom');
              handles.current?.setWindowLevel(wlCenter, v);
            }}
          />
        </label>
        <label>
          预设
          <select value={wlPreset} onChange={(e) => handleWLPreset(e.target.value)}>
            <option value="auto">自动（当前序列）</option>
            {WL_PRESETS.map((p) => (
              <option key={p.label} value={p.label}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Colormap
          <select
            value={colormap}
            onChange={(e) => {
              setColormap(e.target.value);
              handles.current?.setColormap(e.target.value);
            }}
          >
            <option>Grayscale</option>
            <option>Hot</option>
            <option>Jet</option>
            <option>Viridis</option>
          </select>
        </label>
        <button
          className="tb-btn"
          onClick={() => handles.current?.resetView()}
          title="将三个 MPR 视图恢复到默认轴/矢/冠正位（丢弃旋转、平移、缩放）"
        >
          复位正位
        </button>
      </header>

      <div
        className="body"
        style={{ gridTemplateColumns: `${sidebarWidth}px 6px 1fr` }}
      >
        <aside className="sidebar">
          <section className="import">
            <h3>导入数据</h3>
            <div className="btn-row">
              <button onClick={() => fileInputRef.current?.click()}>打开文件（可多选）</button>
              <button onClick={() => folderInputRef.current?.click()}>打开文件夹</button>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".nii,.nii.gz,.hdr,.img,.dcm,.dicom,application/dicom"
              hidden
              onChange={(e) => {
                if (e.target.files) handleFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <input ref={folderInputRef} type="file" hidden onChange={(e) => {
              if (e.target.files) handleFiles(e.target.files);
              e.target.value = '';
            }} />
            <div
              className="dropzone"
              onDragOver={(e) => {
                e.preventDefault();
                (e.currentTarget as HTMLElement).classList.add('over');
              }}
              onDragLeave={(e) => (e.currentTarget as HTMLElement).classList.remove('over')}
              onDrop={(e) => {
                e.preventDefault();
                (e.currentTarget as HTMLElement).classList.remove('over');
                if (e.dataTransfer.files?.length) handleFiles(e.dataTransfer.files);
              }}
            >
              拖拽文件到此处（多文件 / NIfTI / DICOM）
            </div>
            <p className="hint">
              支持：① 单个 NIfTI / DICOM 文件；② 单个 DICOM 序列文件夹；③ 多序列
              （DICOM 文件夹含多个子文件夹，或多个 NIfTI）。程序会自动识别并按序列分组。
            </p>
          </section>

          {errors.length > 0 && (
            <section className="errors">
              <h3>⚠ 识别/加载问题</h3>
              <ul>
                {errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </section>
          )}

          {seriesList.length > 0 && (
            <section className="series">
              <h3>识别到的序列（{seriesList.length}）</h3>
              <ul>
                {seriesList.map((g) => (
                  <li key={g.id} className={'series-item ' + g.modality.toLowerCase()}>
                    <div className="series-head">
                      <span className={'badge ' + g.modality.toLowerCase()}>{g.modality}</span>
                      <span className="series-label" title={g.label}>{g.label}</span>
                    </div>
                    <div className="series-meta">{g.hint ?? (g.modality === 'NIfTI' ? '单文件' : '')}</div>
                    <div className="series-actions">
                      <button
                        disabled={loadingId === g.id || loadedIds.has(g.id)}
                        onClick={() => loadOne(g)}
                      >
                        {loadedIds.has(g.id) ? '已载入' : loadingId === g.id ? '载入中…' : '载入'}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {volumeOptions.length > 1 && (
            <section className="volume-panel">
              <h3>当前显示序列（{volumeOptions.length}）</h3>
              <div className="volume-grid">
                {volumeOptions.map((v) => {
                  const isActive = v.id === activeVolume;
                  return (
                    <div
                      key={v.id}
                      className={'volume-card ' + v.modality.toLowerCase() + (isActive ? ' active' : '')}
                      onClick={() => switchVolume(v.id)}
                      title={v.label}
                    >
                      <div className="volume-thumb">
                        {thumbnails[v.id] ? (
                          <img src={thumbnails[v.id]} alt="" />
                        ) : (
                          <div className="volume-thumb-placeholder">{v.modality[0]}</div>
                        )}
                      </div>
                      <div className="volume-info">
                        <span className={'badge ' + v.modality.toLowerCase()}>{v.modality}</span>
                        <span className="volume-label">{v.seriesDescription || v.label}</span>
                        {v.dims && (
                          <span className="volume-dims">{v.dims.join('×')}</span>
                        )}
                        {v.patientName && (
                          <span className="volume-sub">患者：{v.patientName}</span>
                        )}
                        {(v.studyDate || v.studyTime) && (
                          <span className="volume-sub">
                            扫描：{v.studyDate ?? ''}{v.studyTime ? ' ' + v.studyTime : ''}
                          </span>
                        )}
                      </div>
                      {v.id !== SYNTH_VOLUME_ID && (
                        <div className="volume-card-actions">
                          {v.modality === 'DICOM' && (
                            <button
                              className="volume-tags-btn"
                              title="查阅并导出此 DICOM 序列的标签"
                              disabled={tagsLoadingId === v.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                openTags(v.id);
                              }}
                            >
                              {tagsLoadingId === v.id ? '读取中…' : '标签'}
                            </button>
                          )}
                          <button
                            className="volume-remove"
                            title="移除此序列"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeVolume(v.id);
                            }}
                          >
                            ✕
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </aside>

        <div className="resizer" title="拖拽调整侧边栏宽度" onMouseDown={startResize} />

        <main className="grid">
          <div className="cell">
            <span className="tag">轴位 Axial（滚轮切层 / 左键十字线 / 右键窗宽窗位 / 中键平移 / Ctrl+左键缩放）</span>
            {maximized === 'AXIAL' ? (
              <button className="cell-zoom" title="退出放大，回到四视图" onClick={() => exitMaximize()}>✕</button>
            ) : (
              <button className="cell-zoom" title="放大此视图" onClick={() => maximize('AXIAL')}>⤢</button>
            )}
            <div ref={axial} className="viewport" />
          </div>
          <div className="cell">
            <span className="tag">矢状 Sagittal（滚轮切层）</span>
            {maximized === 'SAGITTAL' ? (
              <button className="cell-zoom" title="退出放大，回到四视图" onClick={() => exitMaximize()}>✕</button>
            ) : (
              <button className="cell-zoom" title="放大此视图" onClick={() => maximize('SAGITTAL')}>⤢</button>
            )}
            <div ref={sagittal} className="viewport" />
          </div>
          <div className="cell">
            <span className="tag">冠状 Coronal（滚轮切层）</span>
            {maximized === 'CORONAL' ? (
              <button className="cell-zoom" title="退出放大，回到四视图" onClick={() => exitMaximize()}>✕</button>
            ) : (
              <button className="cell-zoom" title="放大此视图" onClick={() => maximize('CORONAL')}>⤢</button>
            )}
            <div ref={coronal} className="viewport" />
          </div>
          <div className="cell">
            {maximized === 'VOLUME' ? (
              <button className="cell-zoom" title="退出放大，回到四视图" onClick={() => exitMaximize()}>✕</button>
            ) : (
              <button className="cell-zoom" title="放大此视图" onClick={() => maximize('VOLUME')}>⤢</button>
            )}
            <span className="tag">
              {activeIs4D
                ? '4D 多期序列（十字光标体素 · 滚轮切换多期 · 悬停查看数值）'
                : '3D 立体（左键旋转 / 右键缩放 / 中键平移）'}
            </span>
            {/* volume 视口 div 始终挂载，3D 渲染绑定在此元素上；4D 时仅用覆盖层叠放折线图。
                切换回 3D 后原元素仍在，避免 cornerstone 视口丢失导致无法重新渲染。 */}
            <div ref={volume} className="viewport" style={{ display: 'block' }} />
            {activeIs4D ? (
              <div className="volume-4d-overlay">
                <TimeSeriesChart
                  series={series4D}
                  unit="信号强度"
                  currentIndex={active4DIndex}
                  total={active4DTotal}
                  onPhaseChange={(t: number) => {
                    handles.current?.set4DTimeIndex(t);
                    setActive4DIndex(t);
                  }}
                />
              </div>
            ) : (
              // 3D 专用控制浮层：渲染模式 + 3D 窗宽窗位，集中在 3D 窗口内，
              // 与顶部 MPR 的窗宽窗位区分开，避免混淆。Colormap 已上移到顶部工具栏
              // （4D 模式下 3D 浮层隐藏，放顶部才能随时调色）。
              <div className="volume-3d-controls">
                <label>
                  3D 渲染
                  <select
                    value={mode}
                    onChange={(e) => {
                      const m = e.target.value as 'Composite' | 'MIP' | 'MinIP';
                      setMode(m);
                      handles.current?.setRenderMode(m);
                    }}
                  >
                    <option>Composite</option>
                    <option>MIP</option>
                    <option>MinIP</option>
                  </select>
                </label>
                <label>
                  3D 窗位
                  <input
                    type="number"
                    className="wl-num"
                    value={wl3DCenter}
                    min={dataRange[0]}
                    max={dataRange[1]}
                    step={1}
                    onChange={(e) => {
                      const v = +e.target.value;
                      if (Number.isNaN(v)) return;
                      setWL3DCenter(Math.round(v));
                      handles.current?.setWindowLevel3D(v, wl3DWidth);
                    }}
                  />
                </label>
                <label>
                  3D 窗宽
                  <input
                    type="number"
                    className="wl-num"
                    value={wl3DWidth}
                    min={1}
                    max={Math.max(2, dataRange[1] - dataRange[0])}
                    step={1}
                    onChange={(e) => {
                      const v = +e.target.value;
                      if (Number.isNaN(v)) return;
                      setWL3DWidth(Math.round(v));
                      handles.current?.setWindowLevel3D(wl3DCenter, v);
                    }}
                  />
                </label>
              </div>
            )}
          </div>

          {probe && (
            <div
              className="readout"
              style={{ left: readoutPos.x, top: readoutPos.y }}
            >
              <div className="readout-title" onMouseDown={startDragReadout} title="拖动我移动面板">
                光标 / 体素读出 <span className="readout-grip">⠿</span>
              </div>
              <div className="readout-row">
                <span>坐标 (mm)</span>
                <span>
                  X {probe.world[0].toFixed(1)} · Y {probe.world[1].toFixed(1)} · Z {probe.world[2].toFixed(1)}
                </span>
              </div>
              <div className="readout-row">
                <span>体素 (i,j,k)</span>
                <span>
                  {probe.index[0]}, {probe.index[1]}, {probe.index[2]}
                </span>
              </div>
              <div className="readout-row">
                <span>像素值</span>
                <span>{probe.inBounds ? probe.value.toFixed(1) : '—（范围外）'}</span>
              </div>
            </div>
          )}
        </main>
      </div>

      {tagsData && (
        <DicomTagsModal result={tagsData} onClose={() => setTagsData(null)} />
      )}
    </div>
  );
}
