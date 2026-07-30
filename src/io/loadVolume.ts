// 把检测到的"序列"读成体数据，并转换成 cornerstone 本地 volume。
//
// 朝向处理（本文件的核心修正，全部由文件头推导，无任何硬编码旋转 / 反射）：
//   cornerstone / VTK 的 volume.direction 是「列主序 mat3」，其每一列是对应体素
//   索引轴（axis0=x, axis1=y, axis2=z）在世界空间中的单位方向向量；几何关系为
//       world = origin + direction · (index · spacing)
//
//   • NIfTI：用 MRIcroGL 同款库 nifti-reader-js 读取「真·RAS」affine，RAS→LPS 后
//     直接得到 direction / origin / spacing。数据阵列为 Fortran 序（x 最快），与 affine
//     完全自洽，**无需任何转置或旋转**。qfac = -1（左手系）按 FSL/MRIcroGL/SPM 方法
//     沿 k 翻转 + 取反第 3 列 + 平移 origin，使矩阵右手化且世界位置不变（无反射）。
//
//   • DICOM：像素数据仍由 itk-wasm 解码（其数据阵列为正确的 col,row,slice 布局），
//     但 direction / origin / spacing 改为直接从 DICOM 头推导：
//       ImageOrientationPatient → 三列方向；ImagePositionPatient → origin；
//       PixelSpacing + 层间 IPP 差 → spacing。DICOM 病人坐标系即 LPS，无需 x/y 翻转。
//
//   退化保护：若方向退化（某列≈0 或 det≈0）退回单位阵，避免黑屏 / 切片错位。

import { readImageDicomFileSeries } from '@itk-wasm/dicom';
import * as nifti from 'nifti-reader-js';
import dicomParser from 'dicom-parser';
import { volumeLoader } from '@cornerstonejs/core';
import type { SeriesGroup } from './detect';
import {
  affineRAS2LPSGeom,
  dicomOrientationToGeom,
  dicomSliceGeometry,
  flipKIfHandedness,
  type LPSGeom,
} from './orientation';

export interface VolumeGeometry {
  dims: number[]; // [nx, ny, nz] 空间维度
  spacing: number[];
  origin: number[];
  direction: number[]; // 列主序 3x3（长度 9），与 cornerstone/VTK mat3 一致
}

export interface LoadResult {
  geom: VolumeGeometry;
  range: { min: number; max: number };
  window: { center: number; width: number };
  scalar3D: any;
  is4D: boolean;
  timeDim: number;
  spatialDims: number[];
  scalar4D: any | null;
}

// ---- NIfTI：nifti-reader-js ------------------------------------------------

// 按 nifti-reader-js 自带 datatype 枚举把原始字节包装成 TypedArray。
function wrapNiftiData(header: any, raw: ArrayBuffer): {
  arr: any;
  bitsAllocated: number;
  pixelRepresentation: number;
} {
  const dt = header.datatypeCode;
  switch (dt) {
    case 2: return { arr: new Uint8Array(raw), bitsAllocated: 8, pixelRepresentation: 0 };
    case 4: return { arr: new Int16Array(raw), bitsAllocated: 16, pixelRepresentation: 1 };
    case 8: return { arr: new Int32Array(raw), bitsAllocated: 32, pixelRepresentation: 1 };
    case 16: return { arr: new Float32Array(raw), bitsAllocated: 32, pixelRepresentation: 0 };
    case 64: return { arr: new Float64Array(raw), bitsAllocated: 64, pixelRepresentation: 0 };
    case 256: return { arr: new Int8Array(raw), bitsAllocated: 8, pixelRepresentation: 1 };
    case 512: return { arr: new Uint16Array(raw), bitsAllocated: 16, pixelRepresentation: 0 };
    case 768: return { arr: new Uint32Array(raw), bitsAllocated: 32, pixelRepresentation: 0 };
    default: {
      // 退化为 Float32 拷贝（精度足够显示用）
      const f = new Float32Array(raw);
      const out = new Float32Array(f.length);
      out.set(f);
      return { arr: out, bitsAllocated: 32, pixelRepresentation: 0 };
    }
  }
}

// 浏览器/Node 通用的 gunzip（仅 .nii.gz 需要）。
async function maybeGunzip(ab: ArrayBuffer, name: string): Promise<ArrayBuffer> {
  if (!name.toLowerCase().endsWith('.gz')) return ab;
  // 浏览器 DecompressionStream
  const anyStream = (globalThis as any).DecompressionStream;
  if (typeof anyStream === 'function') {
    const ds = new anyStream('gzip');
    const stream = new Response(ab).body!.pipeThrough(ds as any);
    const buf = await new Response(stream).arrayBuffer();
    return buf;
  }
  throw new Error('.nii.gz 解压不可用（当前环境缺少 DecompressionStream）');
}

async function readNifti(file: File): Promise<{
  data: any;
  nx: number; ny: number; nz: number;
  dims: number[];
  spacing: number[]; origin: number[]; direction: number[];
  dim: number; nt: number;
  bitsAllocated: number; pixelRepresentation: number;
}> {
  let ab = await file.arrayBuffer();
  ab = await maybeGunzip(ab, file.name);
  if (!nifti.isNIFTI(ab)) throw new Error('不是有效的 NIfTI 文件');
  const header = nifti.readHeader(ab);
  const nx = header.dims[1];
  const ny = header.dims[2];
  const nz = header.dims[3];
  const nt = header.dims[4] || 1;
  const dim = nt > 1 ? 4 : 3;

  const raw = nifti.readImage(header, ab) as ArrayBuffer;
  const wrapped = wrapNiftiData(header, raw);
  let arr = wrapped.arr;

  // 应用 scl_slope / scl_inter（与 nibabel.get_fdata 一致），非默认时转到 Float32。
  const slope = header.scl_slope;
  const inter = header.scl_inter;
  if (slope && (slope !== 1 || (inter !== 0 && inter !== undefined && inter !== null))) {
    const out = new Float32Array(arr.length);
    for (let i = 0; i < arr.length; i++) out[i] = arr[i] * slope + (inter || 0);
    arr = out;
  }

  // 朝向：真·RAS affine → LPS，再处理左手系。
  // zooms = pixDims[1..3]（NIfTI 规范里的权威体素尺寸）：当 affine 为纯旋转矩阵时，
  // 真实 spacing 只在 pixDims 中，用它避免切片被压缩成长方形。
  const zooms = (header.pixDims as number[] | undefined)?.slice(1, 4);
  const geom: LPSGeom = affineRAS2LPSGeom(header.affine as number[][], zooms);
  const { geom: fixed, data } = flipKIfHandedness(geom, arr, [nx, ny, nz], nt);

  return {
    data,
    nx, ny, nz,
    dims: [nx, ny, nz],
    spacing: fixed.spacing,
    origin: fixed.origin,
    direction: fixed.direction,
    dim, nt,
    bitsAllocated: wrapped.bitsAllocated,
    pixelRepresentation: wrapped.pixelRepresentation,
  };
}

// ---- DICOM：itk-wasm 解码像素 + dicom-parser 读朝向 ------------------------

async function readDicomOrientation(files: File[]): Promise<{
  iop: number[];
  ipp0: number[];
  pixelSpacing: number[];
  sliceSpacing: number;
}> {
  const parseOne = async (f: File) => {
    const buf = await f.arrayBuffer();
    const ds = dicomParser.parseDicom(new Uint8Array(buf));
    const num = (tag: string): number[] | undefined => {
      const s = ds.string(tag);
      if (!s) return undefined;
      return s.split('\\').map((x) => parseFloat(x));
    };
    return {
      iop: num('x00200037'),
      ipp: num('x00200032'),
      ps: num('x00280030'),
    };
  };

  if (files.length === 0) throw new Error('DICOM 序列没有文件');
  const parsed = await Promise.all(files.map(parseOne));
  const first = parsed[0];

  if (!first.iop || !first.ipp || !first.ps) {
    throw new Error('DICOM 头缺少 ImageOrientationPatient / ImagePositionPatient / PixelSpacing');
  }

  // 层几何：必须用「全部层」的 IPP 投影到层法线排序后推导，不能取文件首/末层
  // （DICOM 文件在磁盘上往往不按解剖顺序命名，取首末会得到错误的层间距，使轴向/冠位被压扁）。
  const allIpp = parsed.map((p) => p.ipp).filter((p): p is number[] => Array.isArray(p) && p.length === 3);
  const sliceGeom = dicomSliceGeometry(first.iop, allIpp);

  return {
    iop: first.iop,
    ipp0: sliceGeom.origin,
    pixelSpacing: first.ps,
    sliceSpacing: sliceGeom.sliceSpacing,
  };
}

async function readDicom(group: SeriesGroup): Promise<{
  data: any;
  dims: number[];
  spacing: number[]; origin: number[]; direction: number[];
  dim: number; nt: number;
  bitsAllocated: number; pixelRepresentation: number;
}> {
  const itk = (await readImageDicomFileSeries({ inputImages: group.files })).outputImage;
  const { iop, ipp0, pixelSpacing, sliceSpacing } = await readDicomOrientation(group.files);

  const geom: LPSGeom = dicomOrientationToGeom({ iop, ipp0, pixelSpacing, sliceSpacing });

  const size: number[] = Array.from(itk.size);
  const dim = size.length >= 4 ? 4 : 3;
  const spatialDims = dim === 4 ? size.slice(0, 3) : size.slice();

  const data = itk.data;
  const bitsAllocated = itk.imageType?.componentType ? 16 : 16;
  const pixelRepresentation = 1;

  return {
    data,
    dims: spatialDims,
    spacing: geom.spacing,
    origin: geom.origin,
    direction: geom.direction,
    dim, nt: dim === 4 ? size[3] : 1,
    bitsAllocated,
    pixelRepresentation,
  };
}

// ---- 公共入口 -------------------------------------------------------------

function computeRange(arr: any): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (let k = 0; k < arr.length; k++) {
    const v = arr[k];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!isFinite(min) || !isFinite(max)) {
    min = 0;
    max = 255;
  }
  return { min, max };
}

function computeWindow(arr: any, lowP = 0.001, highP = 0.999): { center: number; width: number } {
  const n = arr.length;
  if (!n) return { center: 128, width: 256 };
  let sample: number[];
  if (n <= 200000) {
    sample = Array.from(arr as ArrayLike<number>).sort((a, b) => a - b);
  } else {
    const step = Math.max(1, Math.floor(n / 200000));
    sample = [];
    for (let i = 0; i < n; i += step) sample.push(arr[i]);
    sample.sort((a, b) => a - b);
  }
  const low = sample[Math.max(0, Math.floor(lowP * (sample.length - 1)))];
  const high = sample[Math.min(sample.length - 1, Math.floor(highP * (sample.length - 1)))];
  const width = Math.max(1, high - low);
  const center = (low + high) / 2;
  return { center, width };
}

export async function loadSeriesToVolume(group: SeriesGroup, volumeId: string): Promise<LoadResult> {
  let read:
    | Awaited<ReturnType<typeof readNifti>>
    | Awaited<ReturnType<typeof readDicom>>;

  try {
    if (group.modality === 'NIfTI') {
      if (group.files.length !== 1) {
        throw new Error('NIfTI 序列应只包含 1 个文件，实际收到 ' + group.files.length + ' 个');
      }
      read = await readNifti(group.files[0]);
    } else {
      read = await readDicom(group);
    }
  } catch (e: any) {
    const msg = e?.message || String(e);
    throw new Error(`读取${group.modality}失败（${group.label}）：${msg}`);
  }

  const { data, dims, spacing, origin, direction, dim, nt, bitsAllocated, pixelRepresentation } = read;
  const spatialDims = dims.slice();
  const nVox = spatialDims[0] * spatialDims[1] * spatialDims[2];

  // 退化保护：方向接近奇异时退回单位阵。
  const degenerate =
    Math.hypot(direction[0], direction[1], direction[2]) < 0.5 ||
    Math.hypot(direction[3], direction[4], direction[5]) < 0.5 ||
    Math.hypot(direction[6], direction[7], direction[8]) < 0.5;

  const finalDirection = degenerate ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : direction;

  const geom: VolumeGeometry = { dims: spatialDims, spacing, origin, direction: finalDirection };

  const scalar3D = dim === 4 ? data.slice(0, nVox) : data;
  const scalar4D = dim === 4 ? data : null;

  const metadata: Record<string, any> = {
    BitsAllocated: bitsAllocated,
    SamplesPerPixel: 1,
    PhotometricInterpretation: 'MONOCHROME2',
    PixelRepresentation: pixelRepresentation,
    Modality: 'MR',
    // DICOM 约定：ImageOrientationPatient = [rowCosine(=axis0 方向), colCosine(=axis1 方向)]
    ImageOrientationPatient: [finalDirection[0], finalDirection[1], finalDirection[2], finalDirection[3], finalDirection[4], finalDirection[5]],
    // PixelSpacing = [rowSpacing(=axis1), colSpacing(=axis0)]
    PixelSpacing: [spacing[1], spacing[0]],
    FrameOfReferenceUID: 'segmate-' + volumeId,
  };

  volumeLoader.createLocalVolume(volumeId, {
    metadata,
    dimensions: geom.dims,
    spacing: geom.spacing,
    origin: geom.origin,
    direction: geom.direction,
    scalarData: scalar3D,
  } as any);

  const range = computeRange(scalar3D);
  const window = computeWindow(scalar3D, 0.001, 0.999);

  return {
    geom,
    range,
    window,
    scalar3D,
    is4D: dim === 4,
    timeDim: nt,
    spatialDims,
    scalar4D,
  };
}
