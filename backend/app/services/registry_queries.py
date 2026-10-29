"""Role-player lookups on registry relations.

TypeBridge 2.x managers filter on owned attributes only; relations are found
through their role players with a typed query instead. Every binding that a
typed query constrains must also be selected, so the query selects the
relation plus each constrained player and returns just the relations.

Typed queries run only on a ``Database`` or a read transaction; TypeBridge
rejects them inside a write transaction, and for relations that own no key
(``knowledgebase_subset_value``). Those lookups match player iids in raw TypeQL
before hydrating only the matching relation iids in the same transaction.
"""

from __future__ import annotations

from typing import Any

from type_bridge.query import QueryBuilder
from type_bridge.session import TransactionContext
from typedb.driver import TransactionType

# Rows per typed-query page. TypeBridge charges every row up to offset + limit
# against fixed per-query budgets (about 65,536 hydrated attribute values), so
# pages continue after the last key instead of using offsets. 1,000 rows of the
# widest registry relation stay well inside those budgets.
PAGE_SIZE = 1_000


def relations_with_players(
    conn: Any,
    relation_cls: type[Any],
    **players: Any,
) -> list[Any]:
    """Return ``relation_cls`` instances whose roles are played by ``players``.

    ``players`` maps a role name to an attached (iid-bearing) player model,
    e.g. ``relations_with_players(db, Membership, team=team, member=user)``.
    ``conn`` is a ``Database`` or an open transaction. With no players this is
    ``relation_cls.manager(conn).all()``.
    """

    if not players:
        return relation_cls.manager(conn).all()
    for role, player in players.items():
        if player.iid is None:
            raise ValueError(f"{role} player must be a stored model with an iid")
    keyed = bool(relation_cls.__projection__["reference_read"]["key_fields"])
    in_write_transaction = (
        isinstance(conn, TransactionContext) and conn.tx_type != TransactionType.READ
    )
    lookup = _all_pages if keyed and not in_write_transaction else _by_player_iids
    if isinstance(conn, TransactionContext):
        return lookup(conn, relation_cls, players)
    # One read transaction gives every page the same snapshot, so concurrent
    # writes cannot shift rows between pages.
    with conn.transaction("read") as tx:
        return lookup(tx, relation_cls, players)


def _all_pages(conn: Any, relation_cls: type[Any], players: dict[str, Any]) -> list[Any]:
    key = relation_cls.__projection__["reference_read"]["key_fields"][0]["attribute"]
    results: list[Any] = []
    while True:
        session = relation_cls.query(conn)
        relation = session.exact(relation_cls)
        key_field = relation.field(getattr(relation_cls, key))
        bindings = []
        predicates = []
        for role, player in players.items():
            binding = session.exact(type(player))
            bindings.append(binding)
            predicates.append(relation.role(getattr(relation_cls, role)).connects(binding))
            predicates.append(binding.iid(player.iid))
        if results:
            predicates.append(key_field.gt(getattr(results[-1], key)))
        rows = session.query(relation, *bindings).where(*predicates).rows(
            limit=PAGE_SIZE, order_by=[key_field.asc()],
        )
        results.extend(row[0] for row in rows)
        if len(rows) < PAGE_SIZE:
            return results


def _by_player_iids(conn: Any, relation_cls: type[Any], players: dict[str, Any]) -> list[Any]:
    variables = {role: f"$player_{index}" for index, role in enumerate(players)}
    query = QueryBuilder.match_relation(relation_cls, "$r", role_players=variables)
    for role, player in players.items():
        query.match(f"{variables[role]} iid {player.iid}")
    rows = conn.execute(f'{query.build()}\nfetch {{"iid": iid($r)}};')
    # Match all identities without hydrating unrelated tenants. Deduplication
    # also covers relations with several players in a constrained role.
    iids = sorted({row["iid"] for row in rows})
    manager = relation_cls.manager(conn)
    results = []
    for iid in iids:
        relation = manager.get_by_iid(iid)
        if relation is None:
            raise RuntimeError(f"Registry relation {iid} could not be hydrated in its lookup transaction")
        results.append(relation)
    return results


def first_relation_with_players(conn: Any, relation_cls: type[Any], **players: Any) -> Any | None:
    matches = relations_with_players(conn, relation_cls, **players)
    return matches[0] if matches else None
