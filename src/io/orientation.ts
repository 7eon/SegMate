// 纯几何数学：从文件头推导体数据的朝向（direction / origin / spacing），不含任何 IO 或 wasm。
// cornerstone / VTK 的 volume.direction 是「列主序 3x3」，每一列 = 对应索引轴（axis0=x,
// axis1=y, axis2=z）在世界空间中的单位方向向量；几何关系：
//     world = origin + direction · (index · spacing)
// 该模块被 loadVolume.ts（浏览器/应用）与 verify_orient.mjs（Node 回归测试）共用，
// 以保证「应用实际运行的算法」与「测试验证的算法」是同一份代码，避免对拍漂移。

export type Vec3 = [number, number, number];
export type Mat3Col = number[]; // 长度 9，列主序

export function cross(a: number[], b: number[]): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function sub3(a: number[], b: number[]): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

// 列主序 3x3 行列式：col_c = [d[3c], d[3c+1], d[3c+2]]
export function detColMajor(d: number[]): number {
  const c0 = [d[0], d[1], d[2]];
  const c1 = [d[3], d[4], d[5]];
  const c2 = [d[6], d[7], d[8]];
  return (
    c0[0] * (c1[1] * c2[2] - c1[2] * c2[1]) -
    c0[1] * (c1[0] * c2[2] - c1[2] * c2[0]) +
    c0[2] * (c1[0] * c2[1] - c1[1] * c2[0])
  );
}

// 沿 k 轴（索引轴 2）翻转体素数据。data 为 Fortran 序（x 最快）：idx = x + nx*y + nx*ny*z
// （+ t*nx*ny*nz）。翻转不改变各体素的世界坐标含义（配合 direction 第 3 列取反 + origin 平移）。
export function flipAlongK(data: any, dims: number[], nt: number): any {
  const [nx, ny, nz] = dims;
  const slice = nx * ny;
  const vol = slice * nz;
  const out = new (data.constructor as any)(data.length);
  for (let t = 0; t < nt; t++) {
    for (let z = 0; z < nz; z++) {
      const srcBase = t * vol + (nz - 1 - z) * slice;
      const dstBase = t * vol + z * slice;
      out.set(data.subarray(srcBase, srcBase + slice), dstBase);
    }
  }
  return out;
}

export interface LPSGeom {
  direction: Mat3Col; // 列主序 3x3
  spacing: number[];
  origin: number[];
}

// NIfTI：输入 nifti-reader-js 返回的「真·RAS」4x4 affine（row-major 嵌套数组，即 affine[row][col]）。
// cornerstone 使用 LPS（x,y 取反），故做 diag(-1,-1,1) @ A。
// 朝向（direction）直接由各列归一化得到（单位向量）。
// spacing（每索引轴的真实体素尺寸）的取法：
//   • 多数 NIfTI 的 affine 已把缩放/剪切烤进各列 → 用「列模长」即可（= 该轴真实体素尺寸）。
//   • 但有些 NIfTI 的 affine 只是「纯旋转矩阵」（列模长≈1），真实体素尺寸只写在 pixDims 里
//     → 此时若只用列模长会得到 [1,1,1]，体素尺寸被丢掉，MPR 切片会被压成长方形。
//     故当 affine 某列接近单位向量、而 pixDims 对应分量明显非 1 时，改用 pixDims（NIfTI 规范里
//     体素尺寸的唯一权威来源，MRIcroGL / nibabel 同此）。
export function affineRAS2LPSGeom(A: number[][], zooms?: number[]): LPSGeom {
  // M = diag(-1,-1,1) @ A
  const M = [
    [-A[0][0], -A[0][1], -A[0][2], -A[0][3]],
    [-A[1][0], -A[1][1], -A[1][2], -A[1][3]],
    [A[2][0], A[2][1], A[2][2], A[2][3]],
    [0, 0, 0, 1],
  ];
  const cols: Vec3[] = [];
  const spacing: number[] = [];
  for (let c = 0; c < 3; c++) {
    const col: Vec3 = [M[0][c], M[1][c], M[2][c]];
    const n = Math.hypot(col[0], col[1], col[2]) || 1;
    const isUnit = Math.abs(n - 1) < 1e-3; // affine 该列只是单位方向（纯旋转，无缩放/剪切）
    const zoom = zooms?.[c];
    let sp = n;
    // 纯旋转 affine + pixDims 给出真实尺寸 → 用 pixDims；否则用列模长（含缩放/剪切）。
    if (isUnit && zoom && zoom > 1e-6 && Math.abs(zoom - 1) > 1e-3) {
      sp = zoom;
    }
    spacing.push(sp);
    cols.push([col[0] / n, col[1] / n, col[2] / n]);
  }
  const direction = [...cols[0], ...cols[1], ...cols[2]];
  const origin = [M[0][3], M[1][3], M[2][3]];
  return { direction, spacing, origin };
}

// DICOM：从 ImageOrientationPatient / ImagePositionPatient / PixelSpacing 推导。
// DICOM 病人坐标系即 LPS，无需 x/y 翻转。
//   IOP = [rowX,rowY,rowZ, colX,colY,colZ]（row=影像行轴，col=影像列轴）
//   体素索引轴约定与数据阵列一致：axis0 = 列(col, x)，axis1 = 行(row, y)，axis2 = 层(slice, z)
//   因此 direction 列0=rowCosine、列1=colCosine、列2=层法线；spacing=[colSpacing,rowSpacing,层间距]。
//   sliceSpacing 为层间物理距离（由调用方根据各层 IPP 差计算，通常为 总跨度/(层数-1)）。
export function dicomOrientationToGeom(args: {
  iop: number[]; // 长度 6
  ipp0: number[]; // 首层（沿层法线投影最小的那一层）位置 [x,y,z]
  pixelSpacing: number[]; // [rowSpacing, colSpacing]
  sliceSpacing: number; // 层间物理距离
}): LPSGeom {
  const row = args.iop.slice(0, 3);
  const col = args.iop.slice(3, 6);
  const n = cross(row, col);
  const direction = [...row, ...col, ...n]; // 列主序：col0=row, col1=col, col2=sliceN
  const origin = args.ipp0.slice(0, 3);
  const rowSpacing = args.pixelSpacing[0];
  const colSpacing = args.pixelSpacing[1];
  const sz = isFinite(args.sliceSpacing) && args.sliceSpacing > 0 ? args.sliceSpacing : rowSpacing;
  const spacing = [colSpacing, rowSpacing, sz];
  return { direction, spacing, origin };
}

// 由「全部层」的 IOP 与 IPP 推导切片几何（层间距 + 第一层 origin）。
// 关键：DICOM 文件在磁盘上**不一定按解剖顺序排列**（尤其西门子/Philips 有时乱序），
// 因此不能取 files[0]/files[last] 的 IPP 差当层间距——那样会得到错误值（甚至小几倍），
// 导致 MPR 轴向/冠位被压缩成长方形。
// 正确做法：把每层 IPP 投影到「层法线 n」得到 s_k，排序后：
//   • sliceSpacing = 相邻 s_k 差的中位数（对缺片/异常片稳健，与 itk-wasm 一致）
//   • origin      = 投影最小（s_min）那一层（k=0）的 IPP
// 这样 direction 列2(+n) 指向 k 增大的方向，世界坐标与 itk-wasm 排序后的数据完全自洽。
export function dicomSliceGeometry(
  iop: number[],
  ipps: number[][],
): { sliceSpacing: number; origin: number[] } {
  const row = iop.slice(0, 3);
  const col = iop.slice(3, 6);
  const n = cross(row, col);
  const projs = ipps.map((p) => n[0] * p[0] + n[1] * p[1] + n[2] * p[2]);
  const order = projs.map((v, i) => [v, i] as [number, number]).sort((a, b) => a[0] - b[0]);
  const sMin = order[0][0];
  const sMax = order[order.length - 1][0];
  // 相邻差中位数（稳健层间距）
  const diffs: number[] = [];
  for (let k = 1; k < order.length; k++) diffs.push(order[k][0] - order[k - 1][0]);
  diffs.sort((a, b) => a - b);
  const median = diffs.length
    ? diffs[Math.floor(diffs.length / 2)]
    : (sMax - sMin) / Math.max(1, order.length - 1);
  const spacing = median > 1e-6 ? median : (sMax - sMin) / Math.max(1, order.length - 1);
  const origin = ipps[order[0][1]];
  return { sliceSpacing: spacing, origin: [origin[0], origin[1], origin[2]] };
}

// 处理左手系（det < 0，如 NIfTI qfac = -1）：与 FSL / MRIcroGL / SPM 一致——
// 沿 k 翻转数据 + 取反第 3 列 + 平移 origin，使矩阵变右手系（det = +1）且**世界位置完全不变**。
// 绝不引入反射/镜像：物理体素与其世界坐标的对应被精确保持。
export function flipKIfHandedness(
  geom: LPSGeom,
  data: any,
  dims: number[],
  nt: number,
): { geom: LPSGeom; data: any } {
  if (detColMajor(geom.direction) >= 0) return { geom, data };
  const kAxis: Vec3 = [geom.direction[6], geom.direction[7], geom.direction[8]];
  const flipped = flipAlongK(data, dims, nt);
  const [nx, ny, nz] = dims;
  const shift: Vec3 = [
    kAxis[0] * geom.spacing[2] * (nz - 1),
    kAxis[1] * geom.spacing[2] * (nz - 1),
    kAxis[2] * geom.spacing[2] * (nz - 1),
  ];
  const origin = [
    geom.origin[0] + shift[0],
    geom.origin[1] + shift[1],
    geom.origin[2] + shift[2],
  ];
  const direction = [
    geom.direction[0], geom.direction[1], geom.direction[2],
    geom.direction[3], geom.direction[4], geom.direction[5],
    -kAxis[0], -kAxis[1], -kAxis[2],
  ];
  return { geom: { direction, spacing: geom.spacing, origin }, data: flipped };
}

// 由几何 + 索引反解世界坐标（供验证 / 探针使用）。direction 列主序。
export function indexToWorld(
  geom: LPSGeom,
  idx: [number, number, number],
): [number, number, number] {
  const d = geom.direction;
  const s = geom.spacing;
  const o = geom.origin;
  const a0 = idx[0] * s[0];
  const a1 = idx[1] * s[1];
  const a2 = idx[2] * s[2];
  return [
    o[0] + d[0] * a0 + d[3] * a1 + d[6] * a2,
    o[1] + d[1] * a0 + d[4] * a1 + d[7] * a2,
    o[2] + d[2] * a0 + d[5] * a1 + d[8] * a2,
  ];
}
