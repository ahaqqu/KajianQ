# language: en
@local
Feature: Admin feedback review queue

  The monthly sweep over what readers flagged. An operator reads a report against
  the answer and trace element it names, records an accept or a reject, and
  exports the queue for a reviewer working offline. A decision is a record, not
  an action: accepting promotes nothing and calls no model.

  Sign-in and the guard are real against the embedded host; only the queue's own
  endpoints are stubbed, because the e2e host has no database.

  Background:
    Given the feedback queue is stubbed

  Scenario: The surface is closed until the operator signs in
    When I open the admin surface
    Then I am asked for the admin password

  Scenario: An operator reads a report and accepts it
    When I open the admin surface
    And I sign in with the admin password
    And I open the feedback tab
    Then I see the pending report with its category and question
    And the summary shows one report waiting
    When I accept the report with the note "confirmed on the trace"
    Then the report shows as accepted

  Scenario: A rejection needs a reason
    When I open the admin surface
    And I sign in with the admin password
    And I open the feedback tab
    And I open the pending report
    Then the reject action is unavailable
    When I type the reason "the user misread the citation"
    Then the reject action is available

  Scenario: The queue exports as one document
    When I open the admin surface
    And I sign in with the admin password
    And I open the feedback tab
    And I export the queue
    Then the export reports one report
