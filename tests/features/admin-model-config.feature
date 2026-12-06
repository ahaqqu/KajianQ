# language: en
@local
Feature: Admin model roles

  The operator's model switch: which provider and model each kind of LLM call runs on.
  The page reads the deployment's effective chains from the API and offers only the
  reviewed catalog, so a save can move a role between reviewed entries but cannot add a
  vendor. The e2e host has no database, so the catalog and the write's answer are
  stubbed here; the route's own guard, validation and persistence are covered by the
  route-integration and real-Postgres suites.

  Background:
    Given the admin model catalog is stubbed

  Scenario: The Models tab shows which model serves each call
    When I open the admin surface
    And I sign in with the admin password
    And I open the Models tab
    Then I see the generator role on its current model
    And I see every serving role the catalog declares
    And I see the embedder's missing key warning

  Scenario: An operator switches the generator's model and saves
    When I open the admin surface
    And I sign in with the admin password
    And I open the Models tab
    And I choose "glm-5.3" for the generator role
    And I save the model roles
    Then I am told the model roles were saved
    And the generator role serves "glm-5.3"

  Scenario: A refused save keeps the operator's draft and says why
    When I open the admin surface
    And I sign in with the admin password
    And I open the Models tab
    And I choose "glm-5.3" for the generator role
    And the next save is refused
    And I save the model roles
    Then I am told the change was refused
    And the generator role serves "glm-5.3"

  Scenario: Resetting asks once, then restores the catalog defaults
    When I open the admin surface
    And I sign in with the admin password
    And I open the Models tab
    And I reset the model roles
    Then I am asked to confirm the reset
    When I confirm the reset
    Then I am told the model roles were reset
    And the generator role serves "deepseek-v4.1-flash"

  Scenario: An operator switches the generator to another provider
    When I open the admin surface
    And I sign in with the admin password
    And I open the Models tab
    And I choose provider "openrouter" for the generator role
    And I choose "google/gemini-3.8-flash" for the generator role
    And I save the model roles
    Then I am told the model roles were saved
    And the generator role's provider is "openrouter"
    And the generator role serves "google/gemini-3.8-flash"
    And the generator role says the "OPENROUTER_API_KEY" key is missing

  Scenario: An operator checks a candidate before trusting it
    When I open the admin surface
    And I sign in with the admin password
    And I open the Models tab
    And I test the generator role's current candidate
    Then the generator role's test reports it works
    And I test the embedder role's current candidate
    Then the embedder role's test reports a failure naming "GOOGLE_EMBEDDING_API_KEY"
