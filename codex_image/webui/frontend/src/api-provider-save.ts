import { supportsSvgAuthorModel, type ApiProviderSettings } from "./api-provider-model";

import type { ProviderOriginChangeConfirmation } from "./api-provider-credentials";
import { translate } from "./i18n";

export function apiSettingsSavePayload(settings: ApiProviderSettings, confirmedOriginChange: ProviderOriginChangeConfirmation | null = null): any {
  const payload: any = {
    schema_version: 2,
    codex_mode: settings.codex_mode,
    active_provider_id: settings.active_provider_id,
    default_provider_by_model: settings.default_provider_by_model,
    providers: settings.providers.map((provider) => {
      const item: any = {
        id: provider.id,
        name: provider.name,
        icon_emoji: provider.icon_emoji || "",
        base_url: provider.base_url,
        concurrency: provider.concurrency,
        bindings: provider.bindings,
      };
      // Omission keeps the stored override when its editor is unavailable.
      if (supportsSvgAuthorModel(provider.base_url)) item.svg_author_model = provider.svg_author_model;
      // Copies have no stored record yet. Preserve only the source value, never hidden edits.
      else if (provider.copiedSvgAuthorModel) item.svg_author_model = provider.copiedSvgAuthorModel;
      if (provider.api_key || !provider.api_key_set) item.api_key = provider.api_key;
      if (!provider.api_key && provider.api_key_source_provider_id) {
        item.api_key_source_provider_id = provider.api_key_source_provider_id;
      }
      if (provider.id === confirmedOriginChange?.providerId) {
        item.preserve_api_key_on_origin_change = true;
      }
      return item;
    }),
  };
  return payload;
}

export async function patchApiSettings(payload: unknown, request: typeof fetch = fetch): Promise<any> {
  const response = await request("/api/api-settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) {
    const detail = String(data.detail || "");
    if (detail === "default_provider_mapping_missing" || detail === "invalid_default_provider_mapping") {
      throw new Error(translate("apiSettings.defaultMappingInvalid"));
    }
    if (detail === "invalid_vertex_base_url") throw new Error(translate("apiSettings.vertexHint"));
    if (detail === "invalid_interactions_base_url") throw new Error(translate("apiSettings.interactionsHint"));
    if (detail === "api_key_required") throw new Error(translate("apiSettings.apiKeyRequired"));
    if (detail === "invalid_svg_author_model") throw new Error(translate("apiSettings.invalidSvgAuthorModel"));
    if (detail === "api_key_origin_change_confirmation_required") {
      throw new Error(translate("apiSettings.originChangeConfirmationRequired"));
    }
    throw new Error(detail || translate("apiSettings.saveFailed"));
  }
  return data;
}
