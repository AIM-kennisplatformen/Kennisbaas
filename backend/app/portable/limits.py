"""Hard limits of the native ``.kb.yaml`` transfer format."""

from __future__ import annotations

# The existing native transfer limit, applied to the whole file.
MAX_FILE_BYTES = 16 * 1024 * 1024

# Collection nesting of the whole document (the root mapping is level 1).
MAX_DEPTH = 32
# Every scalar, mapping and sequence counts; bounds the materialized value.
MAX_NODES = 1_000_000
# Concepts plus arrows, matching the collaboration capacity guard.
MAX_GRAPH_RECORDS = 10_000

# The restricted schema template nested at schema.source.template.
TEMPLATE_MAX_BYTES = 128 * 1024
TEMPLATE_MAX_DEPTH = 16  # the template mapping itself is level 1
TEMPLATE_MAX_NODES = 32_768

# Issues returned to a caller; the rest are summarized by ``truncated``.
MAX_ISSUES = 100

# YAML integers must survive a round trip through JSON numbers.
MAX_SAFE_INTEGER = 2**53 - 1
