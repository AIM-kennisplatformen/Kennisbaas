Feature: Video instructions in the manual

  Scenario: Play all published videos in manual order from any help topic
    Given I open the public help page on a single topic
    When I choose Play all
    Then the introduction starts first and only published topics are listed
    When I choose English and the introduction ends
    Then the same player continues in English with the next topic and its captions
    When the final video ends
    Then playback stays at the last topic and I can close the player

  Scenario: Watch the introduction once and find it again in Help
    Given I open the editor for the first time
    Then I see a Dutch preview without playback
    When I choose English and start the introduction
    Then the English welcome video has captions
    When I dismiss the welcome window and reopen the editor
    Then I can replay the introduction from Help without another welcome window
    When another account opens the editor in this browser
    Then that account can choose to watch later

  Scenario: Use the keyboard to watch a topic in another language
    Given I am reading the selection topic with a video available
    Then the topic loads no video before I open it
    When I open the video with Enter
    Then the Dutch clip offers controls and captions without autoplay
    When I switch to English
    Then the English clip replaces the Dutch one
    When the video cannot load
    Then the English instructions and the original figure remain available
    When I close the player with the keyboard
    Then the topic contains no player
