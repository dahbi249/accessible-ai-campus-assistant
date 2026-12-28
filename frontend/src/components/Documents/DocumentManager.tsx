
import { useEffect, useRef, useState } from 'react';
import { FileText, RefreshCw, Upload, CheckCircle2, AlertCircle } from 'lucide-react';
import { campusApi } from '../../services/api';
import type { DocumentItem } from '../../types/api';

interface DocumentManagerProps {
  selectedDocumentId: number | null;
  onSelectedDocumentChange: (id: number | null) => void;
}

export function DocumentManager({
  selectedDocumentId,
  onSelectedDocumentChange,
}: DocumentManagerProps) {
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function loadDocuments() {
    setLoading(true);
    setError(null);

    try {
      const result = await campusApi.getDocuments();
      setDocuments(result);

      // Clear the selection if the selected document is no longer available.
      if (
        selectedDocumentId !== null &&
        !result.some((document) => document.id === selectedDocumentId)
      ) {
        onSelectedDocumentChange(null);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load documents.'
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDocuments();
    // Load the list when the component mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleFileChange(
    event: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = event.target.files?.[0];

    if (!file) return;

    setError(null);
    setNotice(null);

    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setError('Only PDF files are supported.');
      event.target.value = '';
      return;
    }

    if (file.size > 20 * 1024 * 1024) {
      setError('The PDF file must be 20 MB or smaller.');
      event.target.value = '';
      return;
    }

    setUploading(true);

    try {
      const result = await campusApi.uploadDocument(file);

      setNotice(
        result.duplicate
          ? 'This document was already uploaded.'
          : 'PDF uploaded and indexed successfully.'
      );

      await loadDocuments();

      if (result.document_id) {
        onSelectedDocumentChange(result.document_id);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'PDF upload failed.'
      );
    } finally {
      setUploading(false);
      event.target.value = '';
    }
  }

  return (
    <section
      aria-labelledby="document-manager-heading"
      className="mb-5 rounded-xl border border-neutral-800 bg-[#121212] p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id="document-manager-heading"
            className="text-base font-semibold text-neutral-100"
          >
            Knowledge Documents
          </h2>
          <p className="mt-1 text-xs text-neutral-400">
            Upload PDFs and choose which document the assistant should use.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void loadDocuments()}
            disabled={loading || uploading}
            className="inline-flex items-center gap-2 rounded-lg border border-neutral-700 px-3 py-2 text-xs font-medium text-neutral-200 hover:bg-neutral-800 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            {uploading ? 'Uploading...' : 'Upload PDF'}
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,application/pdf"
            className="hidden"
            aria-label="Choose a PDF document"
            onChange={handleFileChange}
          />
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-lg border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="mt-4 flex items-start gap-2 rounded-lg border border-emerald-900/60 bg-emerald-950/30 p-3 text-xs text-emerald-300"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      <div className="mt-4 space-y-2">
        <label
          htmlFor="knowledge-document"
          className="block text-xs font-medium text-neutral-300"
        >
          Chat document
        </label>

        <select
          id="knowledge-document"
          value={selectedDocumentId ?? ''}
          onChange={(event) =>
            onSelectedDocumentChange(
              event.target.value ? Number(event.target.value) : null
            )
          }
          disabled={loading || documents.length === 0}
          className="w-full rounded-lg border border-neutral-700 bg-[#1a1a1a] px-3 py-2.5 text-sm text-neutral-100 outline-none focus:border-emerald-500 disabled:opacity-50"
        >
          <option value="">All documents</option>
          {documents.map((document) => (
            <option key={document.id} value={document.id}>
              {document.title} ({document.file_name})
            </option>
          ))}
        </select>

        <p className="text-[11px] text-neutral-500">
          {loading
            ? 'Loading documents...'
            : `${documents.length} document${documents.length === 1 ? '' : 's'} available`}
        </p>
      </div>

      {!loading && documents.length === 0 && !error && (
        <div className="mt-4 flex items-center gap-2 text-xs text-neutral-400">
          <FileText className="h-4 w-4" aria-hidden="true" />
          No PDFs uploaded yet. Upload a document to get started.
        </div>
      )}
    </section>
  );
}
