* handle locations
* panel resizing
* arrow directions
* properties form
* type changing
* node editing
* viewport movement
  * not always centring sel. node
  * fit to view after layout button
  

* Integration testing: Run the full stack (Docker Compose) to verify end-to-end data flow
* E2E test updates: Existing Playwright tests reference old field names/IDs — need updating for UUID-based identities
* Load testing: Concurrent users editing → TypeDB consistency verification
* Wiki persistence: Currently out of scope — wiki collaboration state remains in Y.js only
* TypeDB schema sync verification: The local Python 3.14 environment had a segfault with the TypeDB native driver; the Docker container (Python 3.11) should work correctly
* backend/pyproject.toml: Was created during Phase 6 to replace requirements.txt — verify type-bridge dependency is properly included