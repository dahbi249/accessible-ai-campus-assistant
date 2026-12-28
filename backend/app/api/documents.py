
import hashlib
import shutil
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.database.models import Document
from ai.rag.ingestion import process_pdf


router = APIRouter(
    prefix="/api/v1/documents",
    tags=["Documents"],
)

MAX_FILE_SIZE = 20 * 1024 * 1024  # 20 MB

# Permanent storage directory at the project root.
UPLOAD_DIR = Path(__file__).resolve().parents[2] / "uploads"


@router.post("/upload")
def upload_document(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    if (
        not file.filename
        or Path(file.filename.replace("\\", "/")).suffix.lower() != ".pdf"
    ):
        raise HTTPException(
            status_code=400,
            detail="Only PDF files are accepted.",
        )

    stored_path = None

    try:
        # Copy the upload to a temporary staging file.
        UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

        staging_path = UPLOAD_DIR / f"staging_{id(file)}.pdf"

        file.file.seek(0)

        with staging_path.open("wb") as destination:
            shutil.copyfileobj(file.file, destination)

        # Validate file size.
        file_size = staging_path.stat().st_size

        if file_size == 0:
            raise HTTPException(
                status_code=400,
                detail="The uploaded file is empty.",
            )

        if file_size > MAX_FILE_SIZE:
            raise HTTPException(
                status_code=413,
                detail="PDF file must not exceed 20 MB.",
            )

        # Validate the actual PDF signature.
        with staging_path.open("rb") as pdf_file:
            if pdf_file.read(5) != b"%PDF-":
                raise HTTPException(
                    status_code=400,
                    detail="The uploaded file is not a valid PDF.",
                )

        # Calculate SHA-256.
        sha256 = hashlib.sha256()

        with staging_path.open("rb") as pdf_file:
            for block in iter(
                lambda: pdf_file.read(1024 * 1024),
                b"",
            ):
                sha256.update(block)

        document_hash = sha256.hexdigest()

        # Check for an existing document.
        existing_document = db.scalar(
            select(Document).where(
                Document.content_hash == document_hash
            )
        )

        if existing_document is not None:
            staging_path.unlink()

            return {
                "message": "This document has already been uploaded.",
                "document_id": existing_document.id,
                "title": existing_document.title,
                "duplicate": True,
            }

        # Preserve the PDF permanently using its content hash.
        stored_path = UPLOAD_DIR / f"{document_hash}.pdf"
        staging_path.replace(stored_path)

        # Extract, chunk, embed and store in PostgreSQL.
        result = process_pdf(
            pdf_path=stored_path,
            persist=True,
        )

        # Retrieve the actual database record.
        document = db.scalar(
            select(Document).where(
                Document.content_hash == document_hash
            )
        )

        if document is None:
            raise RuntimeError(
                "PDF processing completed but the document "
                "was not found in the database."
            )

        # Preserve the original filename for display.
        original_filename = Path(
            file.filename.replace("\\", "/")
        ).name

        document.file_name = original_filename

        # Use the original filename as fallback title.
        if document.title == stored_path.stem:
            document.title = Path(original_filename).stem

        db.commit()
        db.refresh(document)

        return {
            "message": "PDF uploaded and processed successfully.",
            "document_id": document.id,
            "title": document.title,
            "file_name": document.file_name,
            "statistics": result["statistics"],
            "warnings": result["warnings"],
            "duplicate": False,
        }

    except HTTPException:
        raise

    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(
            status_code=400,
            detail=str(exc),
        ) from exc

    except RuntimeError as exc:
        raise HTTPException(
            status_code=503,
            detail=str(exc),
        ) from exc

    except Exception as exc:
        db.rollback()

        raise HTTPException(
            status_code=500,
            detail="An unexpected error occurred during PDF processing.",
        ) from exc

    finally:
        # Remove any remaining staging file.
        if "staging_path" in locals() and staging_path.exists():
            staging_path.unlink()

        file.file.close()


@router.get("/")
def list_documents(db: Session = Depends(get_db)):
    documents = db.scalars(
        select(Document).order_by(Document.created_at.desc())
    ).all()

    return [
        {
            "id": document.id,
            "title": document.title,
            "file_name": document.file_name,
            "source": document.source,
            "created_at": document.created_at,
        }
        for document in documents
    ]
