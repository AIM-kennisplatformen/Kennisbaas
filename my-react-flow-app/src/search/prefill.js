/**
 * What a new concept takes from the filter (design section 6, "Prefill"). Pure functions of the filter's terms.
 *
 * The terms are those of `prepareQuery`: keys are written as the catalogue spells them, so a field reads as its field
 * name and `is a` as `is a`, and positive terms with one key are already folded into one comma list.
 *
 * @typedef {import('./queryLanguage').Term} Term
 */
import { normalizeKey } from './fieldCatalogue';

/**
 * The text of the one value of the one positive term with this key: not negated, one value, written out in full.
 * A wildcard, `*`, a comparison and a range are never prefilled, because the value would be invented.
 * @param {Term[]} terms
 * @param {string} key
 * @returns {string | null}
 */
function onlyPositiveValue(terms, key) {
  const positive = terms.filter((term) => term.key === key && !term.negated);
  if (positive.length !== 1 || positive[0].values.length !== 1) return null;
  const [value] = positive[0].values;
  return value.op === 'eq' && value.text !== '' ? value.text : null;
}

/**
 * The type the type menu highlights: the filter's one positive `is a:` value, as the schema spells the type.
 * @param {Term[]} terms
 * @param {string[]} typeNames  The `type_name` of every concept type of the schema.
 * @returns {string | null}
 */
export function suggestedTypeName(terms, typeNames) {
  const text = onlyPositiveValue(terms, 'is a');
  if (text === null) return null;
  const wanted = normalizeKey(text);
  return typeNames.find((name) => normalizeKey(name) === wanted) ?? null;
}

/**
 * The domain a new concept gets: the filter's one positive value of the subset field, when the team is assigned it.
 * @param {Term[]} terms
 * @param {string} fieldName  The subset field, as the schema names it.
 * @param {string[]} assignedValues  The domains the team is assigned.
 * @returns {string | null}  The domain as the team's assignment spells it.
 */
export function suggestedDomain(terms, fieldName, assignedValues) {
  const text = onlyPositiveValue(terms, fieldName);
  if (text === null) return null;
  const wanted = normalizeKey(text);
  return assignedValues.find((value) => normalizeKey(value) === wanted) ?? null;
}

/**
 * The subset field a concept gets when it receives a type, for `updateEntityType`'s `initialValues`.
 *
 * A type that owns the subset field gets the filter's one assigned domain; otherwise the team's single domain, when
 * it has exactly one; otherwise no domain. A concept that already has a value for the field keeps it.
 *
 * @param {object} options
 * @param {object | null} options.schema
 * @param {string} options.typeName
 * @param {{ fieldName: string | null, assignedValues: string[] }} options.graphSubset
 * @param {object | null | undefined} options.current  The concept as it is before the type changes.
 * @param {Term[]} options.filterTerms
 * @returns {Record<string, string[]>}
 */
export function subsetInitialValues({ schema, typeName, graphSubset, current, filterTerms }) {
  const field = graphSubset.fieldName;
  const ownsSubset = Boolean(field) && schema?.concept_types?.find((type) => type.type_name === typeName)
    ?.attributes?.some((attribute) => attribute.name === field);
  if (!ownsSubset || current?.[field] !== undefined) return {};
  const filtered = suggestedDomain(filterTerms, field, graphSubset.assignedValues);
  if (filtered) return { [field]: [filtered] };
  return { [field]: graphSubset.assignedValues.length === 1 ? [graphSubset.assignedValues[0]] : [] };
}
