# SegMate · MRI 阅片平台原型 v0.1

轻量网页端 MRI 阅片原型，基于 **React + Vite + cornerstone3D**。支持程序合成的演示体数据，
也支持导入真实 **DICOM Series** 与 **NIfTI** 文件进行阅片。
后续将加入AI辅助的勾画，和勾画结果更丝滑地融入MRI深度学习网络训练工作流

## 安装与运行

### 方式一：命令行（全平台）

```bash
cd segmate-viewer
npm install
npm run dev
```

打开终端给出的本地地址（默认 http://localhost:5173 ）即可使用。

### 方式二：双击一键部署（Windows）

仓库已附带 `install.bat`，**双击即可自动完成**：检测 Node.js（要求 18+）→ `npm install` → 启动开发服务器并自动打开 http://localhost:5173 。

- 双击 `install.bat`（默认开发模式）
- 或右键「在终端中打开」后运行 `install.bat build`，走生产构建 + 预览（`npm run build` + `npm run preview`）

> macOS / Linux 用户可用等价的 `start.sh`：`bash start.sh`（开发）或 `bash start.sh build`（构建+预览）。

## 主要 Feature

- **四视图联动**：轴位 / 矢状 / 冠状（MPR）+ 3D 立体渲染，十字线跨视图同步定位。
- **交互**：左键十字线、右键窗宽窗位、中键平移、Ctrl+左键缩放；3D 左键旋转。
- **窗宽窗位与配色**：顶部数字输入 / 预设，Colormap 作用于 MPR；3D 独立窗宽窗位 + Composite/MIP 切换。
- **单视图放大**：每视图右上角 `⤢` 放大，放大后变 `✕` 还原回四视图。
- **真实文件读取**：DICOM Series 与 NIfTI 载入，朝向从文件头推导。
- **4D 时间序列**：多期序列自动识别，MPR 滚轮切期，底部信号曲线图联动。
- **DICOM 标签查阅 / 导出**：已载入的 DICOM 序列卡片上 hover 出「标签」按钮（NIfTI 不显示），弹窗内可搜索、看汇总/逐实例、导出 JSON/CSV 或复制。
- **序列卡片信息**：DICOM 卡片显示 Series Description、图像尺寸、患者姓名、扫描时间。
