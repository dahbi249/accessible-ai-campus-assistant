
from pydantic import BaseModel, Field


class ChatSource(BaseModel):
    source_number: int
    document_id: int
    chunk_id: str
    document_title: str
    file_name: str
    page_number: int
    chunk_index: int
    similarity_score: float = Field(ge=-1.0, le=1.0)
    content: str
