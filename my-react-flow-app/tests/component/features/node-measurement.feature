Feature: Shared node measurement refresh
  Scenario: Repositioned handles are measured before their refresh completes
    Then relocating both connection handles updates the shared edge and completes only with current geometry
