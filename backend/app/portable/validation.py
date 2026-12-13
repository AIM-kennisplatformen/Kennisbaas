"""Bundled Draft 2020-12 schemas and their validator.

The schema files under ``schemas/`` are the single authority; ``plans/`` holds
symlinks to them. ``kb-yaml.schema.json`` references the restricted template
schema and the shared graph record schema by relative URI.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from functools import cache
from importlib import resources
from typing import Any

from jsonschema import Draft202012Validator, validators
from jsonschema.exceptions import ValidationError
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

from .limits import MAX_ISSUES

SCHEMA_BASE = "https://kennisbaas.demopreview.nl/schemas/"
ENVELOPE_SCHEMA = SCHEMA_BASE + "kb-yaml.schema.json"
GRAPH_SCHEMA = SCHEMA_BASE + "kb-graph.schema.json"
TEMPLATE_SCHEMA = SCHEMA_BASE + "custom-schema-templates.schema.json"
CATALOGUE_SCHEMA = ENVELOPE_SCHEMA + "#/$defs/catalogue"

_FILES = {
    ENVELOPE_SCHEMA: "kb-yaml.schema.json",
    GRAPH_SCHEMA: "kb-graph.schema.json",
    TEMPLATE_SCHEMA: "custom-schema-templates.schema.json",
}

# (code, path parts, message)
RawIssue = tuple[str, list[str | int], str]


def schema_document(uri: str) -> dict[str, Any]:
    """The bundled schema published under ``uri`` (one of the ``*_SCHEMA`` URIs)."""

    text = (resources.files("app.portable") / "schemas" / _FILES[uri]).read_text("utf-8")
    return json.loads(text)


def _is_yaml_integer(_checker: Any, instance: Any) -> bool:
    # A YAML integer, not a bool and not a float such as 1.0.
    return type(instance) is int


_Validator = validators.extend(
    Draft202012Validator,
    type_checker=Draft202012Validator.TYPE_CHECKER.redefine("integer", _is_yaml_integer),
)


@cache
def _registry() -> Registry[Any]:
    registry: Registry[Any] = Registry()
    for uri in _FILES:
        # Without "$schema" a $ref'd subschema is evaluated by the validator
        # class we extended; with it jsonschema would switch to the stock
        # Draft 2020-12 class and silently accept 1.0 as an integer.
        contents = {key: value for key, value in schema_document(uri).items() if key != "$schema"}
        registry = registry.with_resource(
            uri, Resource.from_contents(contents, default_specification=DRAFT202012)
        )
    return registry


@cache
def _validator(ref: str) -> Draft202012Validator:
    return _Validator({"$ref": ref}, registry=_registry())


_TYPE_WORDS = {
    "object": "a mapping",
    "array": "a list",
    "string": "a string",
    "boolean": "true or false",
    "integer": "an integer",
    "number": "a number",
    "null": "null",
}


def _describe(instance: Any) -> str:
    if instance is None:
        return "null"
    if isinstance(instance, bool):
        return "a boolean"
    if isinstance(instance, int):
        return "an integer"
    if isinstance(instance, float):
        return "a number"
    if isinstance(instance, str):
        return "a string"
    if isinstance(instance, dict):
        return "a mapping"
    return "a list"


def _short(value: object, limit: int = 60) -> str:
    text = str(value)
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _convert(error: ValidationError) -> Iterator[RawIssue]:
    parts: list[str | int] = list(error.absolute_path)
    keyword = str(error.validator)
    instance = error.instance

    if "propertyNames" in error.absolute_schema_path and isinstance(instance, str):
        yield "invalid_key", [*parts, instance], f"Key '{_short(instance)}' has an unsupported format."
        return
    if keyword == "additionalProperties" and isinstance(instance, dict):
        allowed = error.schema.get("properties", {}) if isinstance(error.schema, dict) else {}
        for key in instance:
            if key not in allowed:
                yield "unknown_key", [*parts, key], f"Unknown key '{_short(key)}'."
        return
    if keyword == "required" and isinstance(instance, dict):
        for key in error.validator_value:
            if key not in instance:
                yield "missing_key", [*parts, key], f"Missing required key '{key}'."
        return
    if keyword == "type":
        expected = error.validator_value
        names = [expected] if isinstance(expected, str) else list(expected)
        words = " or ".join(_TYPE_WORDS.get(name, str(name)) for name in names)
        yield "invalid_type", parts, f"Expected {words}, found {_describe(instance)}."
        return
    if keyword == "enum":
        options = ", ".join(json.dumps(option) for option in error.validator_value)
        yield "invalid_value", parts, f"Expected one of: {options}."
        return
    if keyword == "const":
        yield "invalid_value", parts, f"Expected {json.dumps(error.validator_value)}."
        return
    if keyword == "anyOf":
        # The only anyOf is "schema or graph" on the envelope.
        yield "missing_section", parts, "The file needs a schema section, a graph section, or both."
        return
    limit = error.validator_value
    messages = {
        "minItems": f"Expected at least {limit} item(s).",
        "maxItems": f"Expected at most {limit} items.",
        "minProperties": f"Expected at least {limit} entries.",
        "maxProperties": f"Expected at most {limit} entries.",
        "uniqueItems": "Items must be unique.",
        "minLength": "Value is too short.",
        "maxLength": f"Value is longer than {limit} characters.",
        "pattern": "Value has an unsupported format.",
        "not": "Value must be a single line.",
    }
    yield "invalid_value", parts, messages.get(keyword, "Value is not allowed here.")


def shape_issues(value: Any, ref: str = ENVELOPE_SCHEMA) -> tuple[list[RawIssue], bool]:
    """Validate ``value`` against a bundled schema.

    Returns at most :data:`MAX_ISSUES` issues and whether more were found.
    """

    issues: list[RawIssue] = []
    for error in _validator(ref).iter_errors(value):
        for issue in _convert(error):
            if len(issues) == MAX_ISSUES:
                return issues, True
            issues.append(issue)
    return issues, False
