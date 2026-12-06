import { useEffect, useState } from "react";
import {
  AdminClientError,
  fetchAdminModelConfig,
  resetAdminModelConfig,
  saveAdminModelConfig,
  testAdminModelCandidate,
} from "../../lib/admin-client";
import { t, type Locale } from "../../lib/i18n";
import { AdminModelRoleFields } from "./AdminModelRoleFields";
import {
  draftOf,
  modelsFor,
  type Candidate,
  type Config,
  type Draft,
  type TestResult,
} from "./admin-model-config-draft";

/**
 * The model-config screen: which provider and model each LLM role serves with.
 *
 * The page edits a draft of every serving role's ordered chain and saves the whole set
 * in one write, so a save cannot leave half the roles on a new set and half on the old.
 * The catalog — vendors, terms, models, prices — is read-only here: an operator chooses
 * among reviewed entries, and adding an entry stays a code review and a register row.
 *
 * A vendor whose key this process lacks is shown rather than hidden: the entry is
 * selectable, and the row says the key is missing, because "the model is not in the
 * catalog" and "the key was not bound on this box" are different findings and only the
 * second is fixed by an operator action outside this page.
 */
export function AdminModelConfig({ locale, csrfToken }: { locale: Locale; csrfToken: string }) {
  const [config, setConfig] = useState<Config | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<"idle" | "saved" | "reset" | "failed">("idle");
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const [confirmingReset, setConfirmingReset] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchAdminModelConfig(controller.signal)
      .then((next) => {
        setConfig(next);
        setDraft(draftOf(next));
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, []);

  if (failed) {
    return (
      <p role="alert" data-testid="admin-model-error" className="text-sm text-muted-foreground">
        {t(locale, "adminModelsError")}
      </p>
    );
  }
  if (config === null) {
    return (
      <p data-testid="admin-model-loading" className="text-sm text-muted-foreground">
        {t(locale, "adminLoading")}
      </p>
    );
  }

  const updateCandidate = (role: string, index: number, candidate: Draft[string][number]): void => {
    setDraft((current) => {
      const chain = [...(current[role] ?? [])];
      chain[index] = candidate;
      return { ...current, [role]: chain };
    });
    setOutcome("idle");
  };

  const changeProvider = (role: Config["roles"][number], index: number, provider: string) => {
    const first = modelsFor(config, role).find((model) => model.provider === provider);
    updateCandidate(role.role, index, { provider, modelId: first?.modelId ?? "" });
  };

  const addCandidate = (role: Config["roles"][number]) => {
    const chain = draft[role.role] ?? [];
    const firstVendor =
      config.catalog.vendors.find((vendor) => vendor.keyPresent) ?? config.catalog.vendors[0];
    const first = modelsFor(config, role).find((model) => model.provider === firstVendor?.provider);
    updateCandidate(role.role, chain.length, {
      provider: firstVendor?.provider ?? "",
      modelId: first?.modelId ?? "",
    });
  };

  const removeCandidate = (role: string, index: number) => {
    setDraft((current) => ({
      ...current,
      [role]: (current[role] ?? []).filter((_, position) => position !== index),
    }));
    setOutcome("idle");
  };

  const applyServerAnswer = (next: Config, result: "saved" | "reset") => {
    setConfig(next);
    setDraft(draftOf(next));
    setOutcome(result);
    setRefusal(undefined);
    setConfirmingReset(false);
  };

  const testCandidate = async (role: string, candidate: Candidate): Promise<TestResult> => {
    try {
      return await testAdminModelCandidate(csrfToken, { role, ...candidate });
    } catch (err) {
      return {
        ok: false,
        provider: candidate.provider,
        modelId: candidate.modelId,
        latencyMs: 0,
        error:
          err instanceof AdminClientError
            ? (err.detail ?? err.message)
            : t(locale, "adminModelsTestFailed"),
      };
    }
  };

  const save = async () => {
    setBusy(true);
    setOutcome("idle");
    try {
      applyServerAnswer(await saveAdminModelConfig(csrfToken, { roles: draft }), "saved");
    } catch (err) {
      setOutcome("failed");
      setRefusal(err instanceof AdminClientError ? err.detail : undefined);
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (!confirmingReset) {
      setConfirmingReset(true);
      return;
    }
    setBusy(true);
    setOutcome("idle");
    try {
      applyServerAnswer(await resetAdminModelConfig(csrfToken), "reset");
    } catch (err) {
      setOutcome("failed");
      setRefusal(err instanceof AdminClientError ? err.detail : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section data-testid="admin-model-config" className="space-y-4">
      <div className="space-y-1">
        <h2 className="font-serif text-lg font-semibold">{t(locale, "adminModelsHeading")}</h2>
        <p className="max-w-3xl text-sm text-muted-foreground">{t(locale, "adminModelsLead")}</p>
      </div>

      {config.roles.map((role) => (
        <AdminModelRoleFields
          key={role.role}
          config={config}
          role={role}
          chain={draft[role.role] ?? []}
          locale={locale}
          onChangeProvider={(index, provider) => changeProvider(role, index, provider)}
          onChangeModel={(index, candidate) => updateCandidate(role.role, index, candidate)}
          onAdd={() => addCandidate(role)}
          onRemove={(index) => removeCandidate(role.role, index)}
          onTest={(candidate) => testCandidate(role.role, candidate)}
        />
      ))}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="admin-model-save"
          className="rounded-lg border border-rule px-3 py-1.5 text-sm"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? t(locale, "adminModelsSaving") : t(locale, "adminModelSave")}
        </button>
        <button
          type="button"
          data-testid="admin-model-reset"
          className="rounded-lg border border-rule px-3 py-1.5 text-sm"
          disabled={busy}
          onClick={() => void reset()}
        >
          {confirmingReset ? t(locale, "adminModelsResetConfirm") : t(locale, "adminModelsReset")}
        </button>
        {confirmingReset && (
          <button
            type="button"
            data-testid="admin-model-reset-cancel"
            className="rounded-lg px-2 py-1 text-xs text-muted-foreground"
            onClick={() => setConfirmingReset(false)}
          >
            {t(locale, "adminCancel")}
          </button>
        )}
      </div>

      <p
        role={outcome === "failed" ? "alert" : "status"}
        data-testid="admin-model-status"
        className="text-sm text-muted-foreground"
      >
        {outcome === "saved" && t(locale, "adminModelsSaved")}
        {outcome === "reset" && t(locale, "adminModelsResetDone")}
        {outcome === "failed" &&
          (refusal === undefined ? t(locale, "adminModelsSaveFailed") : refusal)}
      </p>
    </section>
  );
}
