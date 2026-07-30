// 程序生成的合成 MRI 体数据（无需真实文件即可运行原型）。
// 一个头部断层：颅骨外壳（亮）、脑组织（中）、脑室（暗）、肿瘤（高亮）。
// 数值范围 0–255，Float32，便于后续直接对接 volume 渲染。

export interface SyntheticVolume {
  dims: [number, number, number];
  spacing: [number, number, number];
  scalarData: Float32Array;
  metadata: Record<string, unknown>;
}

export function createSyntheticVolume(): SyntheticVolume {
  const nx = 128;
  const ny = 128;
  const nz = 96;
  const sx = 1.5;
  const sy = 1.5;
  const sz = 2.0;

  const data = new Float32Array(nx * ny * nz);
  const cx = nx / 2;
  const cy = ny / 2;
  const cz = nz / 2;

  const headRx = 55;
  const headRy = 60;
  const headRz = 42;
  const skullT = 4;
  const brainRx = headRx - skullT;
  const brainRy = headRy - skullT;
  const brainRz = headRz - skullT;

  const tumorC: [number, number, number] = [cx + 18, cy - 10, cz + 6];
  const tumorR = 10;

  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const idx = x + y * nx + z * nx * ny;
        const ex = (x - cx) / headRx;
        const ey = (y - cy) / headRy;
        const ez = (z - cz) / headRz;
        const eHead = ex * ex + ey * ey + ez * ez;
        let v = 0;
        if (eHead <= 1.0) {
          const eb = (x - cx) / brainRx;
          const eb2 = (y - cy) / brainRy;
          const eb3 = (z - cz) / brainRz;
          const eBrain = eb * eb + eb2 * eb2 + eb3 * eb3;
          if (eHead > 0.82) {
            v = 200; // 颅骨
          } else if (eBrain <= 1.0) {
            v = 110 + Math.random() * 20; // 脑组织
            const vx = (x - cx) / 18;
            const vy = (y - cy) / 14;
            const vz = (z - cz) / 26;
            if (vx * vx + vy * vy + vz * vz < 1) v = 40; // 脑室（暗）
            const tx = (x - tumorC[0]) / tumorR;
            const ty = (y - tumorC[1]) / tumorR;
            const tz = (z - tumorC[2]) / tumorR;
            if (tx * tx + ty * ty + tz * tz < 1) v = 235; // 肿瘤（高亮）
          }
        }
        data[idx] = v;
      }
    }
  }

  const metadata = {
    FrameOfReferenceUID: 'synthetic-fo',
    Modality: 'MR',
    PatientID: 'SYNTH',
    PixelSpacing: [sx, sy],
    ImageOrientationPatient: [1, 0, 0, 0, 1, 0],
    Columns: nx,
    Rows: ny,
    ImagePositionPatient: [0, 0, 0],
    windowCenter: 128,
    windowWidth: 256,
  };

  return { dims: [nx, ny, nz], spacing: [sx, sy, sz], scalarData: data, metadata };
}
