"""Persistent collaboration identity and atomic application receipts."""

from type_bridge import Entity, Flag, Integer, Key, String, TypeFlags


class StreamKnowledgebaseId(String):
    pass


class DataEpoch(String):
    pass


class AppliedSequence(Integer):
    pass


class AppliedBatchId(String):
    pass


class GraphStream(Entity):
    flags = TypeFlags(name="graph_stream")
    kb_id: StreamKnowledgebaseId = Flag(Key)
    data_epoch: DataEpoch
    applied_sequence: AppliedSequence
    applied_batch_id: AppliedBatchId | None = None


class GraphAppliedBatch(Entity):
    flags = TypeFlags(name="graph_applied_batch")
    batch_id: AppliedBatchId = Flag(Key)
    data_epoch: DataEpoch
    sequence: AppliedSequence
