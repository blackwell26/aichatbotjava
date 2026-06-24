import logging
import os
import uuid

from qdrant_client import QdrantClient
from qdrant_client.http.exceptions import UnexpectedResponse
from qdrant_client.models import Filter, FieldCondition, MatchValue, PointStruct

log = logging.getLogger(__name__)

_COLLECTION = os.environ.get("VECTOR_DB_COLLECTION", "knowledge_base")
_client = QdrantClient(url=os.environ.get("VECTOR_DB_URL", "http://qdrant:6333"))


class VectorDbError(Exception):
    pass


def delete_by_source(source_path: str) -> None:
    try:
        _client.delete(
            collection_name=_COLLECTION,
            points_selector=Filter(
                must=[FieldCondition(key="source", match=MatchValue(value=source_path))]
            ),
        )
    except Exception as e:
        raise VectorDbError(f"Failed to delete chunks for {source_path}: {e}") from e


def upsert_chunks(source_path: str, chunks: list[str], embeddings: list) -> None:
    points = []
    for idx, (text, emb) in enumerate(zip(chunks, embeddings)):
        payload = {"source": source_path, "chunk_index": idx, "text": text}
        if emb is not None:
            points.append(PointStruct(id=str(uuid.uuid4()), vector=emb, payload=payload))
        else:
            # Store without vector (embedding failed)
            points.append(PointStruct(id=str(uuid.uuid4()), vector={}, payload=payload))

    if not points:
        return
    try:
        _client.upsert(collection_name=_COLLECTION, points=points)
    except Exception as e:
        raise VectorDbError(f"Failed to upsert chunks for {source_path}: {e}") from e
