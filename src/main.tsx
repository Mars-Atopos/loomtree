import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/index.css";
import { installSpringCssVars } from "@/utils/springMotion";
import App from "@/App";

// 注入 240Hz 数值求解后的真实弹簧曲线 CSS 变量
installSpringCssVars();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
