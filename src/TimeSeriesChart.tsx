import { useEffect, useRef, useState } from 'react';

interface Props {
  series: number[] | null;
  unit?: string;
  // 4D 多期：当前显示的期号（0 基）与总期数。提供后启用滚轮切期。
  currentIndex?: number;
  total?: number;
  // 滚轮切换期时回调（传出新的期号，0 基）。
  onPhaseChange?: (t: number) => void;
}

// 无依赖的 canvas 2D 时间序列折线图：展示某个体素在多期（时间）维度上的信号强度趋势。
// 用于 4D 多期图像（BOLD / T2 mapping 等）的"十字光标体素时间曲线"。
// 交互：悬停折线点时显示对应（期号, 数值）tooltip；在图上滚动滚轮切换展示的多期图像。
export default function TimeSeriesChart({
  series,
  unit = '信号强度',
  currentIndex = 0,
  total = 0,
  onPhaseChange,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  // 用 ref 持有最新值，使事件监听只需挂载一次、又能读到最新数据。
  const seriesRef = useRef(series);
  seriesRef.current = series;
  const curIdxRef = useRef(currentIndex);
  curIdxRef.current = currentIndex;
  const totalRef = useRef(total);
  totalRef.current = total;
  const onPhaseRef = useRef(onPhaseChange);
  onPhaseRef.current = onPhaseChange;

  // 计算绘图几何（与 draw 共用），供事件处理映射鼠标坐标 ↔ 数据点。
  function computeGeom(cssW: number, cssH: number, s: number[]) {
    const padL = 48;
    const padR = 12;
    const padT = 46; // 顶部预留空间，避开左上角 cell 标签（tag）浮层，避免与图表标题重叠
    const padB = 28;
    const plotW = cssW - padL - padR;
    const plotH = cssH - padT - padB;
    let min = Infinity;
    let max = -Infinity;
    for (const v of s) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const range = max - min || 1;
    const yLo = min - range * 0.08;
    const yHi = max + range * 0.08;
    const ySpan = yHi - yLo || 1;
    const xAt = (i: number) => padL + (s.length === 1 ? plotW / 2 : (i / (s.length - 1)) * plotW);
    const yAt = (v: number) => padT + plotH - ((v - yLo) / ySpan) * plotH;
    return { padL, padR, padT, padB, plotW, plotH, xAt, yAt, yLo, yHi, ySpan };
  }

  // ---- 事件监听（挂载一次） ----
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onMove = (e: MouseEvent) => {
      const s = seriesRef.current;
      if (!s || s.length === 0) return;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const g = computeGeom(rect.width, rect.height, s);
      let i = s.length === 1 ? 0 : Math.round(((x - g.padL) / g.plotW) * (s.length - 1));
      i = Math.max(0, Math.min(s.length - 1, i));
      setHoverIndex(i);
    };
    const onLeave = () => setHoverIndex(null);
    const onWheel = (e: WheelEvent) => {
      const t = totalRef.current;
      if (!t || t <= 1) return;
      e.preventDefault();
      e.stopPropagation();
      const dir = e.deltaY > 0 ? 1 : -1;
      let next = (curIdxRef.current ?? 0) + dir;
      next = Math.max(0, Math.min(t - 1, next));
      onPhaseRef.current?.(next);
    };
    canvas.addEventListener('mousemove', onMove);
    canvas.addEventListener('mouseleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      canvas.removeEventListener('mousemove', onMove);
      canvas.removeEventListener('mouseleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, []);

  // ---- 绘制 ----
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth || 300;
    const cssH = canvas.clientHeight || 220;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // 背景
    ctx.fillStyle = '#0c0f14';
    ctx.fillRect(0, 0, cssW, cssH);

    if (!series || series.length === 0) {
      ctx.fillStyle = '#7a8694';
      ctx.font = '13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('当前体素无多期数据', cssW / 2, cssH / 2);
      return;
    }

    const n = series.length;
    const g = computeGeom(cssW, cssH, series);
    const { xAt, yAt } = g;

    // 网格 + Y 轴刻度
    ctx.strokeStyle = '#1c222b';
    ctx.fillStyle = '#8a95a3';
    ctx.font = '10px system-ui, sans-serif';
    ctx.lineWidth = 1;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let k = 0; k <= 4; k++) {
      const y = g.padT + (k / 4) * g.plotH;
      ctx.beginPath();
      ctx.moveTo(g.padL, y);
      ctx.lineTo(g.padL + g.plotW, y);
      ctx.stroke();
      const val = g.yHi - (k / 4) * g.ySpan;
      ctx.fillText(val.toFixed(1), g.padL - 6, y);
    }

    // X 轴刻度（期号）
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const xticks = Math.min(n, 10);
    for (let k = 0; k < xticks; k++) {
      const i = Math.round((k / (xticks - 1 || 1)) * (n - 1));
      const x = xAt(i);
      ctx.fillText(String(i), x, g.padT + g.plotH + 6);
    }

    // 折线
    ctx.strokeStyle = '#36c2ff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = xAt(i);
      const y = yAt(series[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // 当前显示期标记（黄色环），仅在 4D 多期时
    if (total > 1 && currentIndex >= 0 && currentIndex < n) {
      ctx.strokeStyle = '#ffd54a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(xAt(currentIndex), yAt(series[currentIndex]), 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 数据点
    ctx.fillStyle = '#36c2ff';
    for (let i = 0; i < n; i++) {
      ctx.beginPath();
      ctx.arc(xAt(i), yAt(series[i]), 2, 0, Math.PI * 2);
      ctx.fill();
    }

    // 悬停高亮 + tooltip
    if (hoverIndex !== null && hoverIndex >= 0 && hoverIndex < n) {
      const hx = xAt(hoverIndex);
      const hy = yAt(series[hoverIndex]);
      // 竖直虚线
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, g.padT);
      ctx.lineTo(hx, g.padT + g.plotH);
      ctx.stroke();
      ctx.restore();
      // 高亮点
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(hx, hy, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#36c2ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(hx, hy, 4, 0, Math.PI * 2);
      ctx.stroke();

      // tooltip 文本
      const lines = [`第 ${hoverIndex} 期`, `${series[hoverIndex].toFixed(1)} ${unit}`];
      ctx.font = '11px system-ui, sans-serif';
      const tw = Math.max(ctx.measureText(lines[0]).width, ctx.measureText(lines[1]).width) + 14;
      const th = 30;
      let bx = hx + 10;
      let by = hy - th - 8;
      if (bx + tw > g.padL + g.plotW) bx = hx - tw - 10;
      if (by < g.padT) by = hy + 8;
      ctx.fillStyle = 'rgba(8,11,16,0.92)';
      ctx.strokeStyle = '#2c3a4d';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.rect(bx, by, tw, th);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#e6e6e6';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(lines[0], bx + 7, by + 4);
      ctx.fillStyle = '#36c2ff';
      ctx.fillText(lines[1], bx + 7, by + 16);
    }

    // 标题已移至 cell 左上角标签（tag），此处不再绘制，避免与标签重叠
    ctx.fillStyle = '#8a95a3';
    ctx.textAlign = 'right';
    ctx.fillText(unit, cssW - g.padR, g.padT + g.plotH + 6);
  }, [series, unit, hoverIndex, currentIndex, total]);

  return (
    <div className="timeseries">
      <canvas ref={canvasRef} className="timeseries-canvas" />
    </div>
  );
}
