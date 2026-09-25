@component @management @a11y
Feature: The Users and Knowledge bases panels work from the keyboard

  Selecting a user is reachable without a mouse, a row action acts only on
  its own subject, and every form submits on Enter with its button always
  reachable: an incomplete form says what is missing instead of hiding its
  button behind a disabled state.

  Scenario: A user is selected from the keyboard
    Then Tab reaches a user's select control, and Enter shows that user's details and marks the row current

  Scenario: Deleting a user does not also select them
    Then clicking a user's Delete button opens the confirmation and leaves the selection unchanged

  Scenario: Adding a user without an email or name says what is missing
    Then the Add a user submit can be reached with Tab, and using it empty explains each missing field

  Scenario: A row action on a knowledgebase acts only on that action
    Then clicking a knowledgebase's Delete button opens only the delete confirmation

  Scenario: Enter in the knowledgebase rename field saves the name
    Then editing a knowledgebase name and pressing Enter renames it

  Scenario: Creating a knowledgebase without a name says what is missing
    Then the New knowledgebase submit can be reached with Tab, and using it empty explains why nothing was created

  Scenario: Adding an empty subset value says what is missing
    Then the subset Add button can be reached with Tab, and using it empty explains why nothing was added

  Scenario: Changing a password with empty fields says what is missing
    Then the Change password button can be reached with Tab, and using it empty explains why nothing was sent
