import {
  registerAppearanceOption,
  type AppearanceOption,
  type AppearanceSlot,
} from "./appearance-registry";

/**
 * 内置外观档位（docs/PLUGIN-ROADMAP.md §4 P1）：原硬编码在
 * appearance-toolbar 的选项数组全部收拢到这里，经注册表登记。
 * ui-preferences-store 的 normalize 依赖本模块先注册完成（import 顺序保证）。
 */

function registerAll(slot: AppearanceSlot, options: AppearanceOption[]) {
  for (const option of options) {
    registerAppearanceOption(slot, { ...option, builtin: true });
  }
}

registerAll("canvasVisualStyle", [
  { id: "airy", label: "疏朗" },
  { id: "studio", label: "无界" },
  { id: "classic", label: "经典" },
  { id: "onyx", label: "纯黑" },
  // 巨幕只在节点档出现（界面档没有），与旧 NodeVisualStyle 的并集一致。
  { id: "imax", label: "巨幕" },
  // 敛锋：连续曲率收角。只换几何与边光，颜色仍走 --wc-* 令牌。
  { id: "facet", label: "敛锋" },
  { id: "orbit", label: "取景" },
]);

registerAll("chromeVisualStyle", [
  { id: "airy", label: "疏朗" },
  { id: "studio", label: "无界" },
  { id: "classic", label: "经典" },
  { id: "onyx", label: "纯黑" },
  { id: "orbit", label: "舷窗" },
]);

registerAll("canvasBackgroundStyle", [
  { id: "layered-grid", label: "网格" },
  { id: "zoom-dots", label: "点阵" },
  { id: "starfield", label: "星空" },
  { id: "water", label: "水面" },
  { id: "onyx", label: "纯黑" },
  { id: "orbit", label: "星图" },
]);

registerAll("generationEffectStyle", [
  { id: "beam", label: "流光" },
  { id: "nebula", label: "星云" },
  { id: "water", label: "水镜" },
  { id: "quiet", label: "光环" },
  { id: "orbit", label: "星蚀" },
]);

registerAll("edgePathStyle", [
  { id: "taut", label: "张力", geometry: "taut", pathCurvature: 0.42 },
  { id: "gravity", label: "柔弧", geometry: "gravity", pathCurvature: 0.25 },
  // 翡翠是纯 CSS 换肤档：几何复用张力，颜色交给 emerald-edge.css。
  { id: "emerald", label: "翡翠", geometry: "taut", pathCurvature: 0.32 },
  // 游丝同理，且刻意与张力同曲率：这根丝的区别只在粗细与颜色。
  // 备忘——pathCurvature 只在**回流边**（目标在源左侧）起作用：xyflow 的
  // calculateControlOffset 在 distance>=0 时把控制点偏移钉死为 0.5*distance，
  // 普通左→右连线的弧度与曲率无关。想改常规弧度得换 geometry，别调这个数。
  { id: "gossamer", label: "游丝", geometry: "taut", pathCurvature: 0.42 },
  { id: "orbit", label: "航迹", geometry: "orbit" },
]);

registerAll("edgeFlowStyle", [
  { id: "stream", label: "流光" },
  { id: "stardust", label: "星点" },
  // 多巴胺：四色糖果粒子沿连线循环，闲置也常驻（小画布），见 weftcanvas-edge.tsx。
  { id: "dopamine", label: "多巴胺" },
  { id: "orbit", label: "彗尾" },
]);

registerAll("cursorStyle", [
  { id: "classic", label: "质感" },
  { id: "precision", label: "精确" },
  { id: "orbit", label: "星芒" },
]);

registerAll("nodePortStyle", [
  { id: "classic", label: "质感" },
  { id: "compact", label: "简洁" },
  { id: "orbit", label: "星标" },
]);
