import type { AdminModelCandidate, AdminModelConfig, AdminModelTestResult } from "@app/contracts";
import type { MessageKey } from "../../lib/i18n";

/**
 * The model-config screen's pure value helpers: the draft shape, the catalog lookups,
 * and the capability gate the select filters by. Split from the components so the
 * screen and one role's fieldset each stay small, and so the gate that decides which
 * models a role may choose is stated once.
 */

export type Config = AdminModelConfig;
export type CatalogModel = Config["catalog"]["models"][number];
export type CatalogVendor = Config["catalog"]["vendors"][number];
export type Role = Config["roles"][number];
export type Draft = Record<string, AdminModelCandidate[]>;
export type Candidate = AdminModelCandidate;
export type TestResult = AdminModelTestResult;

export function draftOf(config: Config): Draft {
  return Object.fromEntries(
    config.roles.map((role) => [role.role, role.chain.map((candidate) => ({ ...candidate }))]),
  );
}

/** What one candidate's provider and model pair as, for `<select>` values. */
export function keyOf(candidate: AdminModelCandidate): string {
  return `${candidate.provider}:${candidate.modelId}`;
}

/** The copy key per role capability. A named map rather than a template literal: a
 * capability added to the contract must fail the type check here, not render a key. */
export const CAPABILITY_KEY: Readonly<Record<"chat" | "embed" | "decide", MessageKey>> = {
  chat: "adminModelsCapability_chat",
  embed: "adminModelsCapability_embed",
  decide: "adminModelsCapability_decide",
};

/** Does the catalog model declare what the role buys? Mirrors the server's gate: a
 * chat role needs generation and streaming, an embed role needs embed, a decide role
 * needs decide. */
export function supports(capability: "chat" | "embed" | "decide", model: CatalogModel): boolean {
  switch (capability) {
    case "chat":
      return model.capabilities.includes("generate") && model.capabilities.includes("stream");
    case "embed":
      return model.capabilities.includes("embed");
    case "decide":
      return model.capabilities.includes("decide");
  }
}

export function modelsFor(config: Config, role: Role): CatalogModel[] {
  return config.catalog.models.filter((model) => supports(role.capability, model));
}

export function vendorOf(config: Config, provider: string): CatalogVendor | undefined {
  return config.catalog.vendors.find((vendor) => vendor.provider === provider);
}
