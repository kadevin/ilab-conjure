import { isGptImageModel } from "./gpt-image-family";
export interface ModeSettingsVisibilityInput {
  catalogAvailable: boolean;
  modelId: string | null;
  protocolProfile: string | null;
  legacyDirectApi: boolean;
}

export interface ModeSettingsVisibility {
  showMainModel: boolean;
  showPromptFidelity: boolean;
}

export function resolveModeSettingsVisibility({
  catalogAvailable,
  modelId,
  protocolProfile,
  legacyDirectApi,
}: ModeSettingsVisibilityInput): ModeSettingsVisibility {
  if (!catalogAvailable) {
    return {
      showMainModel: !legacyDirectApi,
      showPromptFidelity: true,
    };
  }

  // The catalog-origin modelId is classified by the versioned-id heuristic:
  // catalog GPT Image members are exactly `gpt-image-2` and `gpt-image-2.x-*`
  // variants, so no hardcoded release list is needed here.
  if (!isGptImageModel(null, modelId)) {
    return {
      showMainModel: false,
      showPromptFidelity: false,
    };
  }

  if (!protocolProfile) {
    return {
      showMainModel: false,
      showPromptFidelity: true,
    };
  }

  const usesResponses = protocolProfile.endsWith("_responses");
  return {
    showMainModel: usesResponses,
    showPromptFidelity: true,
  };
}
