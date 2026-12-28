from typing import Any

from sqlalchemy import select

from app.database.session import SessionLocal
from app.database.models import Document, DocumentChunk

from ai.rag.embeddings import get_embedding_service


def retrieve_relevant_chunks(
    query: str,
    top_k: int = 5,
    document_id: int | None = None,
) -> list[dict[str, Any]]:
    """
    Retrieve the most relevant document chunks using
    BGE-M3 embeddings and PostgreSQL cosine similarity.

    Args:
        query: Natural-language user question.
        top_k: Maximum number of chunks to retrieve.
        document_id: Optional database document ID filter.

    Returns:
        Ranked chunks containing document metadata,
        page references, text, and similarity scores.
    """

    if not isinstance(query, str) or not query.strip():
        raise ValueError("query must be a non-empty string.")

    if isinstance(top_k, bool) or not isinstance(top_k, int) or top_k < 1:
        raise ValueError("top_k must be a positive integer.")

    if document_id is not None:
        if (
            isinstance(document_id, bool)
            or not isinstance(document_id, int)
            or document_id < 1
        ):
            raise ValueError("document_id must be a positive integer.")

    # Step 1: Generate the question embedding.
    embedding_service = get_embedding_service()
    query_embedding = embedding_service.embed_query(query)

    # Convert NumPy vector to a Python list for pgvector.
    query_vector = query_embedding.tolist()

    # Step 2: Calculate cosine distance.
    distance = DocumentChunk.embedding.cosine_distance(
        query_vector
    ).label("cosine_distance")

    # Step 3: Build the retrieval query.
    statement = (
        select(
            DocumentChunk,
            Document.title,
            Document.file_name,
            distance,
        )
        .join(
            Document,
            DocumentChunk.document_id == Document.id,
        )
    )

    if document_id is not None:
        statement = statement.where(
            DocumentChunk.document_id == document_id
        )

    statement = (
        statement
        .order_by(distance)
        .limit(top_k)
    )

    # Step 4: Execute the query.
    with SessionLocal() as db:
        rows = db.execute(statement).all()

        results = []

        for chunk, document_title, file_name, cosine_distance in rows:
            distance_value = float(cosine_distance)

            results.append(
                {
                    "chunk_id": chunk.chunk_id,
                    "document_id": chunk.document_id,
                    "document_title": document_title,
                    "file_name": file_name,
                    "page_number": chunk.page_number,
                    "chunk_index": chunk.chunk_index,
                    "content": chunk.content,
                    "similarity_score": 1.0 - distance_value,
                    "metadata": chunk.chunk_metadata,
                }
            )

    return results
