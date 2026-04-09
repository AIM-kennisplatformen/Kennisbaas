"""Compatibility monkey-patches for TypeBridge.

Previously patched RelationStrategy.build_fetch_query() for TypeDB 3.8 empty
tuple syntax. No longer needed as of TypeBridge 1.4.3 which includes the fix
upstream.
"""
