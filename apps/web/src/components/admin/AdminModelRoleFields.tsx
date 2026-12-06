import { t, type Locale } from "../../lib/i18n";
import { ADMIN_MODEL_CHAIN_MAX, type AdminModelCandidate } from "@app/contracts";
import {
  CAPABILITY_KEY,
  modelsFor,
  vendorOf,
  type Config,
  type Role,
} from "./admin-model-config-draft";

/**
 * One role's fieldset: its ordered chain, each candidate's provider/model pair, the
 * missing-key hint, and the add/remove controls. Kept apart from the screen's state so
 * the row markup has one home and the screen reads as the write it performs.
 */
export function AdminModelRoleFields({
  config,
  role,
  chain,
  locale,
  onChangeProvider,
  onChangeModel,
  onAdd,
  onRemove,
}: {
  config: Config;
  role: Role;
  chain: readonly AdminModelCandidate[];
  locale: Locale;
  onChangeProvider: (index: number, provider: string) => void;
  onChangeModel: (index: number, candidate: AdminModelCandidate) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
}) {
  const options = modelsFor(config, role);
  return (
    <fieldset
      data-testid={`admin-model-role-${role.role}`}
      className="rounded-lg border border-rule p-3"
    >
      <legend className="px-1 font-mono text-xs uppercase tracking-wide text-muted-foreground">
        {role.role}
      </legend>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span data-testid={`admin-model-capability-${role.role}`}>
          {t(locale, CAPABILITY_KEY[role.capability])}
        </span>
        {role.personalData && (
          <span
            data-testid={`admin-model-personal-${role.role}`}
            className="rounded border border-rule px-1.5 py-0.5"
          >
            {t(locale, "adminModelsPersonalBadge")}
          </span>
        )}
        {role.missingKeys.length > 0 && (
          <span
            data-testid={`admin-model-missing-${role.role}`}
            className="text-amber-700 dark:text-amber-400"
          >
            {t(locale, "adminModelsMissingKey")} {role.missingKeys.join(", ")}
          </span>
        )}
      </div>

      <ol className="space-y-2">
        {chain.map((candidate, index) => {
          const vendor = vendorOf(config, candidate.provider);
          return (
            <li key={`${role.role}-${index}`} className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">
                  {t(locale, "adminModelProviderLabel")}
                </span>
                <select
                  data-testid={`admin-model-provider-${role.role}-${index}`}
                  className="rounded-lg border border-rule bg-transparent px-2 py-1"
                  value={candidate.provider}
                  onChange={(event) => onChangeProvider(index, event.target.value)}
                >
                  {config.catalog.vendors.map((option) => (
                    <option key={option.provider} value={option.provider}>
                      {option.provider}
                      {option.keyPresent ? "" : " · key missing"}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">{t(locale, "adminModelModelLabel")}</span>
                <select
                  data-testid={`admin-model-model-${role.role}-${index}`}
                  className="rounded-lg border border-rule bg-transparent px-2 py-1"
                  value={`${candidate.provider}:${candidate.modelId}`}
                  onChange={(event) => {
                    const chosen = options.find(
                      (model) => `${model.provider}:${model.modelId}` === event.target.value,
                    );
                    if (chosen !== undefined) {
                      onChangeModel(index, {
                        provider: chosen.provider,
                        modelId: chosen.modelId,
                      });
                    }
                  }}
                >
                  {options
                    .filter((model) => model.provider === candidate.provider)
                    .map((model) => (
                      <option
                        key={`${model.provider}:${model.modelId}`}
                        value={`${model.provider}:${model.modelId}`}
                      >
                        {model.modelId}
                      </option>
                    ))}
                </select>
              </label>

              {vendor !== undefined && !vendor.keyPresent && (
                <span
                  data-testid={`admin-model-key-missing-${role.role}-${index}`}
                  className="text-xs text-amber-700 dark:text-amber-400"
                >
                  {t(locale, "adminModelsKeyMissingHint")} {vendor.keyEnv}
                </span>
              )}

              {index === 0 ? (
                <span className="text-xs text-muted-foreground">
                  {t(locale, "adminModelsPrimary")}
                </span>
              ) : (
                <button
                  type="button"
                  data-testid={`admin-model-remove-${role.role}-${index}`}
                  className="rounded-lg border border-rule px-2 py-1 text-xs"
                  onClick={() => onRemove(index)}
                >
                  {t(locale, "adminModelRemove")}
                </button>
              )}
            </li>
          );
        })}
      </ol>

      {chain.length < ADMIN_MODEL_CHAIN_MAX && (
        <button
          type="button"
          data-testid={`admin-model-add-${role.role}`}
          className="mt-2 rounded-lg border border-rule px-2 py-1 text-xs"
          onClick={onAdd}
        >
          {t(locale, "adminModelAddFallback")}
        </button>
      )}
    </fieldset>
  );
}
