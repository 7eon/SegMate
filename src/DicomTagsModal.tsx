// DICOM 标签查阅 / 导出弹窗。
// 设计为页面内浮层（非新浏览器窗口）：覆盖层 + 居中卡片，含搜索过滤、汇总 / 逐实例切换、表格展示，
// 以及 JSON / CSV 导出与复制到剪贴板。数值 / 二进制 VR 已由 dicomTags 处理成可读文本。

import { useEffect, useMemo, useState } from 'react';
import type { DicomTagsResult, DicomSummaryRow, DicomTagRow } from './io/dicomTags';

interface Props {
  result: DicomTagsResult;
  onClose: () => void;
}

type RowLike = Pick<DicomSummaryRow, 'tag' | 'vr' | 'keyword' | 'value'>;

function csvEscape(s: string): string {
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function download(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function DicomTagsModal({ result, onClose }: Props) {
  const [mode, setMode] = useState<'summary' | 'instance'>('summary');
  const [filter, setFilter] = useState('');
  const [instanceIdx, setInstanceIdx] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const f = filter.trim().toLowerCase();
  const match = (r: RowLike): boolean => {
    if (!f) return true;
    return (
      r.tag.toLowerCase().includes(f) ||
      r.vr.toLowerCase().includes(f) ||
      r.keyword.toLowerCase().includes(f) ||
      r.value.toLowerCase().includes(f)
    );
  };

  const filteredSummary = useMemo<DicomSummaryRow[]>(
    () => result.summary.filter(match),
    [result, f]
  );
  const instRows: DicomTagRow[] = result.instances[instanceIdx]?.rows ?? [];
  const filteredInstance = useMemo<DicomTagRow[]>(
    () => instRows.filter(match),
    [instRows, f]
  );

  function buildText(tsv: boolean): string {
    const sep = tsv ? '\t' : ',';
    const header =
      mode === 'summary'
        ? ['Tag', 'VR', 'Keyword', 'Value', 'Varies', 'DistinctCount']
        : ['Tag', 'VR', 'Keyword', 'Value'];
    const lines = [header.join(sep)];
    if (mode === 'summary') {
      for (const r of filteredSummary) {
        lines.push(
          [r.tag, r.vr, r.keyword, r.value, r.varies ? 'yes' : 'no', String(r.distinctCount)]
            .map(csvEscape)
            .join(sep)
        );
      }
    } else {
      for (const r of filteredInstance) {
        lines.push([r.tag, r.vr, r.keyword, r.value].map(csvEscape).join(sep));
      }
    }
    return lines.join('\n');
  }

  function exportJSON() {
    const payload =
      mode === 'summary'
        ? {
            mode: 'summary',
            instanceCount: result.instanceCount,
            tags: result.summary,
          }
        : {
            mode: 'instance',
            instanceLabel: result.instances[instanceIdx]?.label ?? '',
            index: instanceIdx,
            rows: instRows,
          };
    download('dicom_tags.json', JSON.stringify(payload, null, 2), 'application/json');
  }

  async function copyText() {
    try {
      await navigator.clipboard.writeText(buildText(true));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // 剪贴板不可用时静默失败
    }
  }

  const total =
    mode === 'summary' ? result.summary.length : instRows.length;
  const shown =
    mode === 'summary' ? filteredSummary.length : filteredInstance.length;

  return (
    <div className="dcmtags-overlay" onMouseDown={onClose}>
      <div className="dcmtags-card" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dcmtags-head">
          <div className="dcmtags-title">
            DICOM 标签
            <span className="dcmtags-sub">
              {result.instanceCount} 个实例 · {total} 个标签
              {f ? ` · 筛选命中 ${shown}` : ''}
            </span>
          </div>
          <button className="dcmtags-close" title="关闭 (Esc)" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="dcmtags-bar">
          <input
            className="dcmtags-search"
            placeholder="搜索 Tag / VR / 关键字 / 值…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="dcmtags-modes">
            <button
              className={'dcmtags-tab' + (mode === 'summary' ? ' active' : '')}
              onClick={() => setMode('summary')}
            >
              汇总
            </button>
            <button
              className={'dcmtags-tab' + (mode === 'instance' ? ' active' : '')}
              onClick={() => setMode('instance')}
            >
              逐实例
            </button>
          </div>
          {mode === 'instance' && (
            <select
              className="dcmtags-inst"
              value={instanceIdx}
              onChange={(e) => setInstanceIdx(Number(e.target.value))}
            >
              {result.instances.map((inst) => (
                <option key={inst.index} value={inst.index}>
                  {inst.label}
                </option>
              ))}
            </select>
          )}
          <div className="dcmtags-exports">
            <button onClick={copyText} title="复制为 TSV（可直接粘贴到 Excel）">
              {copied ? '已复制 ✓' : '复制'}
            </button>
            <button onClick={exportJSON} title="导出 JSON">JSON</button>
            <button onClick={() => download('dicom_tags.csv', buildText(false), 'text/csv;charset=utf-8')} title="导出 CSV">
              CSV
            </button>
          </div>
        </div>

        <div className="dcmtags-table-wrap">
          <table className="dcmtags-table">
            <thead>
              <tr>
                <th className="c-tag">Tag</th>
                <th className="c-vr">VR</th>
                <th className="c-kw">关键字 Keyword</th>
                <th className="c-val">值 Value</th>
                {mode === 'summary' && <th className="c-flag">跨实例</th>}
              </tr>
            </thead>
            <tbody>
              {mode === 'summary' ? (
                filteredSummary.length ? (
                  filteredSummary.map((r) => (
                    <tr key={r.tag + r.vr}>
                      <td className="c-tag">{r.tag}</td>
                      <td className="c-vr">{r.vr}</td>
                      <td className="c-kw">{r.keyword || <span className="muted">—</span>}</td>
                      <td className="c-val" title={r.value}>{r.value || <span className="muted">（空）</span>}</td>
                      <td className={'c-flag' + (r.varies ? ' varies' : '')}>
                        {r.varies ? `不一致 (${r.distinctCount})` : '一致'}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr><td colSpan={5} className="empty">无匹配的标签</td></tr>
                )
              ) : filteredInstance.length ? (
                filteredInstance.map((r, i) => (
                  <tr key={r.tag + i}>
                    <td className="c-tag">{r.tag}</td>
                    <td className="c-vr">{r.vr}</td>
                    <td className="c-kw">{r.keyword || <span className="muted">—</span>}</td>
                    <td className="c-val" title={r.value}>{r.value || <span className="muted">（空）</span>}</td>
                  </tr>
                ))
              ) : (
                <tr><td colSpan={4} className="empty">无匹配的标签</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="dcmtags-foot">
          <span className="muted">
            注：未收录的标签按「组,元素」编码显示；“（二进制数据）”“（像素数据 PixelData）”为不导出文本内容的 VR。
          </span>
        </div>
      </div>
    </div>
  );
}
