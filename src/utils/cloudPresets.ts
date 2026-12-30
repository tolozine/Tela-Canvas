import type { CloudProtocol, CloudProvider } from '../types';

export interface CloudPreset {
  key: string;
  name: string;
  desc: string;
  badge: string;
  protocol: CloudProtocol;
  factory: () => CloudProvider;
}

export const PROTOCOL_LABELS: Record<CloudProtocol, string> = {
  'openai-compat': 'OpenAI 兼容',
  'volcengine-ark': '火山方舟',
  kling: '可灵 AI',
  gemini: 'Google Gemini',
  minimax: 'MiniMax 海螺',
  dashscope: '阿里百炼',
  fal: 'fal.ai 队列',
  'custom-http': '自定义 HTTP'
};

const uid = (prefix: string) => `prov-${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;

export const CLOUD_PRESETS: CloudPreset[] = [
  {
    key: 'openai-compat',
    name: 'OpenAI / 聚合中转站',
    desc: '支持 OpenAI、NewAPI、OneAPI、302.ai、硅基流动、Nano-Banana 中转的生图与视频接口',
    badge: '生图 + 视频',
    protocol: 'openai-compat',
    factory: () => ({
      id: uid('openai'),
      name: 'OpenAI / 聚合中转',
      protocol: 'openai-compat',
      enabled: true,
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      authHeader: 'Authorization',
      authPrefix: 'Bearer ',
      models: [
        { id: 'gpt-image-1', label: 'GPT Image 1', kind: 'image', imageMode: 'images-api' },
        { id: 'gemini-2.5-flash-image', label: 'Nano Banana (Chat生图)', kind: 'image', imageMode: 'chat-completions' },
        { id: 'sora-2', label: 'Sora 2', kind: 'video', videoEndpoint: '/videos', pollEndpoint: '/videos/{{TASK_ID}}' }
      ]
    })
  },
  {
    key: 'volcengine-ark',
    name: '火山方舟 / 豆包 (Seedream + Seedance)',
    desc: '官方方舟接口，支持 Seedream 4.0 多图参考生图与 Seedance 首尾帧视频',
    badge: '生图 + 视频',
    protocol: 'volcengine-ark',
    factory: () => ({
      id: uid('ark'),
      name: '火山方舟',
      protocol: 'volcengine-ark',
      enabled: true,
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      apiKey: '',
      authHeader: 'Authorization',
      authPrefix: 'Bearer ',
      models: [
        { id: 'doubao-seedream-4-0-250828', label: 'Seedream 4.0', kind: 'image' },
        { id: 'doubao-seedance-1-5-pro-251215', label: 'Seedance 1.5 Pro', kind: 'video' }
      ]
    })
  },
  {
    key: 'kling',
    name: '可灵 AI (Kling)',
    desc: '支持官方 AccessKey+SecretKey JWT 或中转 Bearer Token，含首尾帧图生视频',
    badge: '生图 + 视频',
    protocol: 'kling',
    factory: () => ({
      id: uid('kling'),
      name: '可灵 AI',
      protocol: 'kling',
      enabled: true,
      baseUrl: 'https://api-beijing.klingai.com',
      apiKey: '',
      secretKey: '',
      models: [
        { id: 'kling-v2', label: '可灵生图 V2', kind: 'image' },
        { id: 'kling-v2-master', label: '可灵视频 V2 Master', kind: 'video' },
        { id: 'kling-v1-6', label: '可灵视频 V1.6', kind: 'video' }
      ]
    })
  },
  {
    key: 'gemini',
    name: 'Google Gemini / Imagen / Veo',
    desc: '原生 Gemini API（可改反代地址），支持多图参考生图、Imagen 与 Veo 异步视频',
    badge: '生图 + 视频',
    protocol: 'gemini',
    factory: () => ({
      id: uid('gemini'),
      name: 'Google Gemini',
      protocol: 'gemini',
      enabled: true,
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: '',
      models: [
        { id: 'gemini-2.5-flash-image', label: 'Gemini Flash Image', kind: 'image' },
        { id: 'imagen-3.0-generate-002', label: 'Imagen 3', kind: 'image' },
        { id: 'veo-3.0-generate-001', label: 'Veo 3', kind: 'video' }
      ]
    })
  },
  {
    key: 'minimax',
    name: 'MiniMax / 海螺官方 API',
    desc: '支持 image-01 主体参考生图与海螺 Hailuo 视频异步轮询下载',
    badge: '生图 + 视频',
    protocol: 'minimax',
    factory: () => ({
      id: uid('minimax'),
      name: 'MiniMax 海螺',
      protocol: 'minimax',
      enabled: true,
      baseUrl: 'https://api.minimax.chat/v1',
      apiKey: '',
      authHeader: 'Authorization',
      authPrefix: 'Bearer ',
      models: [
        { id: 'image-01', label: 'MiniMax Image-01', kind: 'image' },
        { id: 'MiniMax-Hailuo-2.3', label: '海螺 2.3', kind: 'video' },
        { id: 'S2V-01', label: '主体参考 S2V-01', kind: 'video' }
      ]
    })
  },
  {
    key: 'qwen-happywan',
    name: 'Qwen · HappyWan / Wan 3.0 (千问 MaaS)',
    desc: '千问官方视频接口 (qianwenaiapi.com)，支持 HappyWan / HappyWan-Prime（最长 45 秒、多图/首尾帧/音视频参考）',
    badge: 'HappyWan + Wan3',
    protocol: 'dashscope',
    factory: () => ({
      id: uid('happywan'),
      name: 'Qwen · HappyWan',
      protocol: 'dashscope',
      enabled: true,
      baseUrl: 'https://cn-beijing.maas.qianwenaiapi.com',
      apiKey: '',
      authHeader: 'Authorization',
      authPrefix: 'Bearer ',
      models: [
        { id: 'happywan-prime', label: 'HappyWan Prime (推荐)', kind: 'video' },
        { id: 'happywan', label: 'HappyWan 全能视频', kind: 'video' },
        { id: 'wan3.0-video', label: 'Wan 3.0 Video', kind: 'video' },
        { id: 'wan2.6-r2v', label: 'Wan 2.6 多参考视频', kind: 'video' },
        { id: 'qwen-image', label: 'Qwen Image 生图', kind: 'image' }
      ]
    })
  },
  {
    key: 'dashscope',
    name: '阿里百炼 DashScope (通义万相公共域名)',
    desc: '支持通义万相 Wan 2.2 / 2.6 / 2.7 生图与视频异步队列（公共域名）',
    badge: '生图 + 视频',
    protocol: 'dashscope',
    factory: () => ({
      id: uid('dashscope'),
      name: '阿里百炼',
      protocol: 'dashscope',
      enabled: true,
      baseUrl: 'https://dashscope.aliyuncs.com',
      apiKey: '',
      authHeader: 'Authorization',
      authPrefix: 'Bearer ',
      models: [
        { id: 'qwen-image', label: 'Qwen Image 生图', kind: 'image' },
        { id: 'wanx2.1-t2i-turbo', label: '万相 2.1 生图', kind: 'image' },
        { id: 'wan2.6-r2v', label: '万相 2.6 多参考视频', kind: 'video' },
        { id: 'wan2.6-i2v', label: '万相 2.6 图生视频', kind: 'video' },
        { id: 'wan2.2-i2v-plus', label: '万相 2.2 图生视频', kind: 'video' }
      ]
    })
  },
  {
    key: 'fal',
    name: 'fal.ai 聚合队列',
    desc: '一个 Key 调用 Flux、Kling、Seedance、Veo、Wan 等全平台热门模型',
    badge: '生图 + 视频',
    protocol: 'fal',
    factory: () => ({
      id: uid('fal'),
      name: 'fal.ai',
      protocol: 'fal',
      enabled: true,
      baseUrl: 'https://queue.fal.run',
      apiKey: '',
      models: [
        { id: 'fal-ai/flux-pro/v1.1', label: 'Flux Pro 1.1', kind: 'image' },
        { id: 'fal-ai/kling-video/v2/master/image-to-video', label: 'Kling V2 I2V', kind: 'video' },
        { id: 'fal-ai/veo3', label: 'Veo 3', kind: 'video' }
      ]
    })
  },
  {
    key: 'custom-http',
    name: '自定义 HTTP / 异步模板',
    desc: '面向 Runway、Vidu、即梦代理、Liblib 或私有后端，自由配置请求体 JSON 与轮询路径',
    badge: '通用扩展',
    protocol: 'custom-http',
    factory: () => ({
      id: uid('custom'),
      name: '自定义云端平台',
      protocol: 'custom-http',
      enabled: true,
      baseUrl: 'https://api.example.com',
      apiKey: '',
      authHeader: 'Authorization',
      authPrefix: 'Bearer ',
      customImageEndpoint: '/v1/images',
      customVideoEndpoint: '/v1/videos',
      customPollEndpoint: '/v1/tasks/{{TASK_ID}}',
      customImageBodyTemplate: '{"model":"{{MODEL}}","prompt":"{{PROMPT}}","width":{{WIDTH}},"height":{{HEIGHT}}}',
      customVideoBodyTemplate: '{"model":"{{MODEL}}","prompt":"{{PROMPT}}","aspect_ratio":"{{RATIO}}","duration":{{DURATION}},"image":"{{REF_IMAGE_1_DATAURL}}"}',
      models: [
        { id: 'custom-image-v1', label: '自定义生图', kind: 'image' },
        { id: 'custom-video-v1', label: '自定义视频', kind: 'video' }
      ]
    })
  }
];
