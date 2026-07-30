import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';

// 让 itk-wasm 从本地目录（随应用打包、可离线）按需拉取 wasm pipeline，
// 而不是默认的 JsDelivr CDN。符合"影像不出本机 / 隐私优先"的定位。
// 注意：该路径由 vite-plugin-static-copy 提供（非 public/），否则 Vite 会对
// 动态 import 的 public 文件拒绝 transform 而 500。
import { setPipelinesBaseUrl } from 'itk-wasm';
setPipelinesBaseUrl(`${import.meta.env.BASE_URL}itk-assets/pipelines`);

// 不用 StrictMode：避免开发模式下 effect 双调用导致 cornerstone 重复初始化。
ReactDOM.createRoot(document.getElementById('root')!).render(<App />);
