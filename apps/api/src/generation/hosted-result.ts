/**
 * 托管（hosted）生成结果的中立信封（docs/PLUGIN-ROADMAP.md §5 P2）：
 * app 的 GenerationApi 既服务原生 durable 任务（返回裸 job），也服务
 * provider 托管任务（返回带 refreshedToken/expiresAt 的信封）。信封形状
 * 本身是 provider 无关的，单独成模块，避免 app 依赖任何具体 provider 实现。
 */
export type HostedGenerationResult<T> = {
  data: T;
  refreshedToken?: string;
  expiresAt?: string;
};

export type HostedMediaResponse = HostedGenerationResult<Response> & {
  /**
   * 这条字节响应的交付头策略。
   *
   * 派生缩略图可以长缓存（同一素材对象键对应同一份像素），而原图字节只能
   * 短缓存甚至不能缓存。读取实现最清楚自己交付的是哪一种，所以由它给出策略，
   * 路由照抄——路由层的默认值仍然是「不进任何缓存」。
   */
  cacheControl?: string;
};

/**
 * 读取托管结果时请求的字节变体。
 *
 * `thumb` 表示“只要一张陈列用的展示图”：画布节点与工作台画廊的瓦片都只有
 * 一两百像素见方，却曾经因为托管线路完全没有派生变体、只能拿到原图，于是
 * 每一块瓦片都要跨公网拉一份 4K 原图再解码。这里只对图片生效，视频/音频与
 * 显式下载一律按原字节交付。
 */
export type HostedMediaVariant = "thumb";
