# E2E Test Isolation Plan: UUID-Based Y.js Document Names

## Problem Statement

E2E tests running in parallel or sequentially can interfere with each other because:
1. Multiple tests may connect to the same Y.js document (room)
2. Documents persist in Hocuspocus server memory for the server's lifetime
3. Earlier test runs can pollute state for later tests

## Solution: Guaranteed Unique Room Names via UUID

Use UUID v4 instead of timestamp-based IDs to guarantee each test gets a completely fresh Y.js document.

## Architecture Overview

```mermaid
flowchart LR
    subgraph Test Run 1
        T1A[Alice Browser] --> |team-uuid-abc| HP[Hocuspocus Server]
        T1B[Bob Browser] --> |team-uuid-abc| HP
    end
    subgraph Test Run 2
        T2A[Alice Browser] --> |team-uuid-xyz| HP
        T2B[Bob Browser] --> |team-uuid-xyz| HP
    end
    HP --> D1[YDoc: uuid-abc]
    HP --> D2[YDoc: uuid-xyz]
```

## Current vs Proposed

### Current Implementation
**File:** [`my-react-flow-app/e2e/fixtures/test.ts`](../my-react-flow-app/e2e/fixtures/test.ts)
```typescript
// Line 23-24: Counter-based ID (can still collide)
let testRunCounter = 0;

// Line 87: Timestamp + counter
const testId = `test-${Date.now()}-${++testRunCounter}`;
```

### Proposed Implementation
```typescript
import { randomUUID } from 'crypto';

// Remove the counter, use UUID instead
const testId = randomUUID();
```

## Implementation Tasks

### Task 1: Install UUID dependency (if needed)
Node.js 14.17+ has `crypto.randomUUID()` built-in, so no additional package is required.
Playwright runs on Node.js, so this is available.

### Task 2: Modify test.ts fixture
**File:** `my-react-flow-app/e2e/fixtures/test.ts`

Changes:
1. Add import for `randomUUID` from `crypto`
2. Replace `test-${Date.now()}-${++testRunCounter}` with `randomUUID()`
3. Remove the unused `testRunCounter` variable

### Task 3: Verify the change
Run the E2E tests to confirm:
- Each test gets a unique document
- Parallel tests don't interfere
- Collaboration tests still work (users in same test share the same document)

## Benefits

| Benefit | Description |
|---------|-------------|
| **Guaranteed Uniqueness** | UUID v4 has 122 random bits, collision probability is negligible |
| **No Race Conditions** | Unlike timestamps, UUIDs don't depend on timing |
| **Simpler Code** | No need for counters or synchronization |
| **Parallel-Safe** | Tests can run fully parallel without conflicts |

## Trade-offs

| Trade-off | Impact | Mitigation |
|-----------|--------|------------|
| Memory Growth | Documents accumulate in server memory | Restart server periodically in CI; add cleanup API later if needed |
| No Document Reuse | Cannot rerun test with same document | Intentional for test isolation |

## Files to Modify

1. **`my-react-flow-app/e2e/fixtures/test.ts`** - Replace timestamp with UUID

## Testing the Change

After implementation, run:
```bash
cd my-react-flow-app
npm run test:e2e
```

Verify:
- [ ] All tests pass
- [ ] No console errors about Y.js conflicts
- [ ] Collaboration tests show users in same room
- [ ] Multiple test runs don't interfere

## Future Considerations

If memory becomes an issue in long-running CI environments:
1. Add an HTTP endpoint to destroy specific documents
2. Add document TTL (auto-destroy after N minutes of inactivity)
3. Add LevelDB persistence with reset capability
