// Extra free-tier OpenAI-compatible gateways, ported from FreeLLMAPI
// (github.com/tashfeenahmed/freellmapi, MIT). Their model rows arrive from the
// signed FreeLLMAPI public catalog (services/free-catalog.ts) — together with
// the original providers that is what stacks up to ~10B free tokens/month.
//
// Typed as Record<GatewayPlatform, …> so the compiler forces this table and
// the GatewayPlatform union in shared/types.ts to stay in sync.
import type { GatewayPlatform } from '@rizoticllm/shared/types.js';

export interface GatewayDef {
  name: string;
  baseUrl: string;
  /** Where the user gets a free key. */
  url: string;
  keyless?: boolean;
  extraHeaders?: Record<string, string>;
  timeoutMs?: number;
}

export const CATALOG_GATEWAYS: Record<GatewayPlatform, GatewayDef> = {
  electronhub: { name: 'ElectronHub', baseUrl: 'https://api.electronhub.ai/v1', url: 'https://app.electronhub.ai', timeoutMs: 90_000 },
  inferbase: { name: 'Inferbase', baseUrl: 'https://api.inferbase.ai/v1', url: 'https://inferbase.ai' },
  airforce: { name: 'Api.Airforce', baseUrl: 'https://api.airforce/v1', url: 'https://api.airforce' },
  waterfall: { name: 'Waterfall', baseUrl: 'https://api.getwaterfall.org/v1', url: 'https://getwaterfall.org' },
  dreamprompting: { name: 'DreamPrompting', baseUrl: 'https://dreamprompting.com/api/v1', url: 'https://dreamprompting.com' },
  router9: { name: 'Router9', baseUrl: 'https://api.router9.com/v1', url: 'https://www.router9.com' },
  septor: { name: 'Septor Labs', baseUrl: 'https://api.septorlabs.com/v1', url: 'https://septorlabs.com/dashboard', extraHeaders: { 'User-Agent': 'RizoticLLM/1.0' } },
  gizmo: { name: 'Gizmo', baseUrl: 'https://api.gizmoplatforms.com/api/v1', url: 'https://gizmoplatforms.com/developers' },
  kenari: { name: 'Kenari', baseUrl: 'https://kenari.id/v1', url: 'https://kenari.id' },
  modelscope: { name: 'ModelScope', baseUrl: 'https://api-inference.modelscope.cn/v1', url: 'https://modelscope.cn/my/myaccesstoken', timeoutMs: 60_000 },
  clod: { name: 'CLōD', baseUrl: 'https://api.clod.io/v1', url: 'https://app.clod.io', extraHeaders: { 'User-Agent': 'RizoticLLM/1.0' } },
  blockrun: { name: 'BlockRun', baseUrl: 'https://api.blockrun.ai/v1', url: 'https://user.blockrun.ai/dashboard/keys' },
  llmtr: { name: 'LLMTR', baseUrl: 'https://llmtr.com/v1', url: 'https://llmtr.com' },
  simplellm: { name: 'SimpleLLM', baseUrl: 'https://api.simplellm.eu/v1', url: 'https://app.simplellm.eu' },
  kiosapi: { name: 'KiosAPI', baseUrl: 'https://api.kiosapi.id/v1', url: 'https://kiosapi.id/dashboard/keys' },
  plugsky: { name: 'Plugsky', baseUrl: 'https://plugsky.com/v1', url: 'https://plugsky.com/dashboard' },
  typhoon: { name: 'Typhoon', baseUrl: 'https://api.opentyphoon.ai/v1', url: 'https://playground.opentyphoon.ai' },
  nabh: { name: 'nabh.cloud', baseUrl: 'https://api.nabh.cloud/v1', url: 'https://app.nabh.cloud' },
  logfare: { name: 'Logfare', baseUrl: 'https://logfare.ai/v1', url: 'https://logfare.ai' },
  blaze: { name: 'BlazeAPI', baseUrl: 'https://api.blazeapi.org/paid/v1', url: 'https://blazeapi.org/dashboard' },
  radeon: { name: 'AMD Radeon Cloud', baseUrl: 'https://developer.amd.com.cn/radeon/api/v1', url: 'https://developer.amd.com.cn/radeon/tokenfactory' },
  ovh: { name: 'OVH AI Endpoints', baseUrl: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1', url: 'https://endpoints.ai.cloud.ovh.net', keyless: true },
  agnes: { name: 'Agnes AI', baseUrl: 'https://apihub.agnes-ai.com/v1', url: 'https://platform.agnes-ai.com' },
  routeway: { name: 'Routeway', baseUrl: 'https://api.routeway.ai/v1', url: 'https://routeway.ai', extraHeaders: { 'User-Agent': 'Mozilla/5.0 RizoticLLM/1.0' } },
  bazaarlink: { name: 'BazaarLink', baseUrl: 'https://bazaarlink.ai/api/v1', url: 'https://bazaarlink.ai' },
  aion: { name: 'Aion Labs', baseUrl: 'https://api.aionlabs.ai/v1', url: 'https://www.aionlabs.ai' },
  requesty: { name: 'Requesty', baseUrl: 'https://router.requesty.ai/v1', url: 'https://www.requesty.ai' },
  sealion: { name: 'SEA-LION', baseUrl: 'https://api.sea-lion.ai/v1', url: 'https://sea-lion.ai' },
  unorouter: { name: 'UnoRouter', baseUrl: 'https://api.unorouter.com/v1', url: 'https://unorouter.com' },
  xkiro: { name: 'xKiro', baseUrl: 'https://api.xkiro.com/v1', url: 'https://xkiro.com' },
};

export const GATEWAY_PLATFORMS = Object.keys(CATALOG_GATEWAYS) as GatewayPlatform[];
