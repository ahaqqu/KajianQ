import { useState } from "react";
import { t, type Locale } from "../../lib/i18n";
import { ADMIN_MODEL_CHAIN_MAX, type AdminModelCandidate } from "@app/contracts";
import {
  CAPABILITY_KEY,
  modelsFor,
  vendorOf,
  type Candidate,
  type Config,
  type Role,
  type TestResult,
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
  onTest,
}: {
  config: Config;
  role: Role;
  chain: readonly AdminModelCandidate[];
  locale: Locale;
  onChangeProvider: (index: number, provider: string) => void;
  onChangeModel: (index: number, candidate: AdminModelCandidate) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
  onTest: (candidate: Candidate) => Promise<TestResult>;
}) {
  const options = modelsFor(config, role);
  const [testing, setTesting] = useState<string | null>(null);
  const [results, setResults] = useState<Record<number, TestResult>>({});

  const runTest = async (index: number, candidate: Candidate) => {
    const key = `${candidate.provider}:${candidate.modelId}`;
    setTesting(key);
    try {
      const result = await onTest(candidate);
      setResults((current) => ({ ...current, [index]: result }));
    } finally {
      setTesting(null);
    }
  };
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
          const result = results[index];
          const fresh =
            result !== undefined &&
            result.provider === candidate.provider &&
            result.modelId === candidate.modelId
              ? result
              : undefined;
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
              <div className="flex w-full flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  data-testid={`admin-model-test-${role.role}-${index}`}
                  title={t(locale, "adminModelsTestHint")}
                  className="rounded-lg border border-rule px-2 py-1 text-xs"
                  disabled={testing !== null}
                  onClick={() => void runTest(index, candidate)}
                >
                  {testing === `${candidate.provider}:${candidate.modelId}`
                    ? t(locale, "adminModelsTesting")
                    : t(locale, "adminModelsTest")}
                </button>
                {fresh && (
                  <span
                    role="status"
                    aria-live="polite"
                    data-testid={`admin-model-test-status-${role.role}-${index}`}
                    className={
                      fresh.ok
                        ? "text-xs text-emerald-700 dark:text-emerald-400"
                        : "text-xs text-red-700 dark:text-red-400"
                    }
                  >
                    {fresh.ok
                      ? `${t(locale, "adminModelsTestWorks")} · ${fresh.latencyMs} ms${fresh.detail === undefined ? "" : ` · ${fresh.detail}`}`
                      : `${t(locale, "adminModelsTestFailed")} ${fresh.error ?? ""}`}
                  </span>
                )}
              </div>{" "}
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
