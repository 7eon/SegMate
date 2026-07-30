// 文件类型自动识别与序列分组。
// 目标：把任意 FileList（单文件 / 单序列文件夹 / 多序列）自动识别为若干"序列"，
// 每个序列后续会被读成一个 cornerstone volume。无法识别的文件收集到 errors 反馈给用户。

import dicomParser from 'dicom-parser';

export type FileKind = 'nifti' | 'dicom' | 'unknown';

export interface SeriesGroup {
  id: string;
  modality: 'NIfTI' | 'DICOM';
  label: string; // 文件名 / 子文件夹名 / SeriesInstanceUID
  files: File[];
  hint?: string; // 附加说明（如文件数、UID）
}

export interface DetectResult {
  groups: SeriesGroup[];
  errors: string[];
}

// ---- 类型嗅探 ----------------------------------------------------------

async function sniff(file: File): Promise<FileKind> {
  const name = file.name.toLowerCase();
  // 扩展名优先
  if (name.endsWith('.nii') || name.endsWith('.nii.gz') || name.endsWith('.hdr') || name.endsWith('.img')) {
    return 'nifti';
  }
  if (name.endsWith('.dcm') || name.endsWith('.dicom')) return 'dicom';

  // 内容嗅探（取前 400 字节足够覆盖 NIfTI magic@344 与 DICM@128）
  const head = await file.slice(0, 400).arrayBuffer();
  const bytes = new Uint8Array(head);
  const dv = new DataView(head);

  // NIfTI-1：sizeof(hdr)=348，magic 在 [344..347] = "n+1"/"ni1"
  if (head.byteLength >= 348) {
    const sizeof = dv.getUint32(0, true);
    if (sizeof === 348) {
      const magic = String.fromCharCode(bytes[344], bytes[345], bytes[346]);
      if (magic === 'n+1' || magic === 'ni1') return 'nifti';
    }
    // NIfTI-2：sizeof=540，magic 在 [4..7] = "n+2"/"ni2"
    if (sizeof === 540) {
      const magic = String.fromCharCode(bytes[4], bytes[5], bytes[6]);
      if (magic === 'n+2' || magic === 'ni2') return 'nifti';
    }
  }
  // DICOM："DICM" 固定在偏移 128
  if (head.byteLength >= 132 && bytes[128] === 0x44 && bytes[129] === 0x49 && bytes[130] === 0x43 && bytes[131] === 0x4d) {
    return 'dicom';
  }
  return 'unknown';
}

// 读取 DICOM 的 SeriesInstanceUID（0020,000E）。纯 JS 解析，无 worker，速度快。
async function readSeriesUID(file: File): Promise<string | null> {
  try {
    const buf = await file.arrayBuffer();
    const ds = dicomParser.parseDicom(new Uint8Array(buf));
    const uid = ds.string('x0020000e');
    return uid || null;
  } catch {
    return null;
  }
}

// ---- 分组 --------------------------------------------------------------

async function groupDicomFlat(files: File[]): Promise<Array<[string, File[]]>> {
  // 平铺 DICOM（无子文件夹）：按 SeriesInstanceUID 分组。
  const byUID = new Map<string, File[]>();
  for (const f of files) {
    const uid = await readSeriesUID(f);
    const key = uid || '__NO_UID__';
    if (!byUID.has(key)) byUID.set(key, []);
    byUID.get(key)!.push(f);
  }
  return [...byUID.entries()];
}

export async function detectSeries(files: File[]): Promise<DetectResult> {
  const groups: SeriesGroup[] = [];
  const errors: string[] = [];

  if (!files.length) {
    return { groups, errors: ['未选择任何文件'] };
  }

  const kinds = await Promise.all(files.map(sniff));
  const niftiFiles: File[] = [];
  const dicomFiles: File[] = [];
  let hasDicom = false;

  files.forEach((f, i) => {
    const k = kinds[i];
    if (k === 'nifti') {
      niftiFiles.push(f);
    } else if (k === 'dicom') {
      dicomFiles.push(f);
      hasDicom = true;
    } else {
      // 模糊匹配：无扩展名的文件，若同批已识别到 DICOM，则大概率也是 DICOM（常见于无扩展名序列）。
      const ext = f.name.includes('.') ? f.name.split('.').pop()!.toLowerCase() : '';
      if (!ext && hasDicom) {
        dicomFiles.push(f);
        hasDicom = true;
      } else {
        errors.push(`无法识别文件类型：${f.name}（既不是 NIfTI 也不是 DICOM）。若确为 DICOM，请确认文件未损坏或带有 .dcm 扩展名。`);
      }
    }
  });

  // NIfTI：每个文件即一个序列。id 用文件名（同批次唯一），避免不同文件跨批次拿到相同索引 id 而被误判"已载入"。
  niftiFiles.forEach((f) => {
    groups.push({ id: `nifti-${f.name}`, modality: 'NIfTI', label: f.name, files: [f] });
  });

  // DICOM：分组
  if (dicomFiles.length) {
    // 先看是否按子文件夹自然分序列（用户描述的"单个文件夹下不同子文件夹"场景）
    const byFolder = new Map<string, File[]>();
    let hasSubfolder = false;
    for (const f of dicomFiles) {
      const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath;
      const seg = rel ? rel.split('/')[0] : '';
      if (seg) hasSubfolder = true;
      const key = seg || '__ROOT__';
      if (!byFolder.has(key)) byFolder.set(key, []);
      byFolder.get(key)!.push(f);
    }

    let entries: Array<[string, File[]]>;
    if (hasSubfolder && byFolder.size > 1) {
      entries = [...byFolder.entries()];
    } else {
      // 平铺：按 SeriesInstanceUID 分组（覆盖"一个文件夹内含多序列"的情况）
      entries = await groupDicomFlat(dicomFiles);
    }

    entries.forEach(([key, fs], idx) => {
      const label = hasSubfolder && byFolder.size > 1 ? key : key === '__NO_UID__' ? '未知序列(无UID)' : key;
      groups.push({
        id: `dicom-${idx}`,
        modality: 'DICOM',
        label,
        files: fs,
        hint: `${fs.length} 个文件`,
      });
    });
  }

  if (!groups.length && !errors.length) {
    errors.push('未识别到任何可读取的 NIfTI 或 DICOM 数据');
  }

  return { groups, errors };
}
