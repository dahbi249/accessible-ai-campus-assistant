import type {
  DocumentItem,
  DocumentUploadResponse,
  RequestOptions,
} from '../types/api';
import {
  ApiError,
  buildUrl,
  fetchJsonWithTimeout,
  getApiMode,
  getAuthToken,
  isObject,
} from './httpClient';

function validateDocumentItem(raw: unknown): DocumentItem {
  if (
    !isObject(raw) ||
    typeof raw.id !== 'number' ||
    typeof raw.title !== 'string' ||
    typeof raw.file_name !== 'string' ||
    typeof raw.source !== 'string' ||
    typeof raw.created_at !== 'string'
  ) {
    throw new ApiError('Invalid document entry returned by the backend.');
  }

  return {
    id: raw.id,
    title: raw.title,
    file_name: raw.file_name,
    source: raw.source,
    created_at: raw.created_at,
  };
}

export const documentService = {
  async getDocuments(
    options?: RequestOptions
  ): Promise<DocumentItem[]> {
    if (getApiMode() === 'mock') {
      return [];
    }

    const payload = await fetchJsonWithTimeout(
      buildUrl('/api/v1/documents/'),
      { method: 'GET' },
      options?.signal
    );

    if (!Array.isArray(payload)) {
      throw new ApiError('Document list response must be an array.');
    }

    return payload.map(validateDocumentItem);
  },

  async uploadDocument(
    file: File,
    options?: RequestOptions
  ): Promise<DocumentUploadResponse> {
    if (getApiMode() === 'mock') {
      throw new ApiError('PDF upload requires the live backend.');
    }

    const formData = new FormData();
    formData.append('file', file);

    const token = getAuthToken();
    const headers: Record<string, string> = {};

    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(buildUrl('/api/v1/documents/upload'), {
      method: 'POST',
      headers,
      body: formData,
      signal: options?.signal,
    });

    const payload: unknown = await response.json();

    if (!response.ok) {
      throw new ApiError(
        isObject(payload) && typeof payload.detail === 'string'
          ? payload.detail
          : `Document upload failed (HTTP ${response.status}).`,
        response.status
      );
    }

    if (
      !isObject(payload) ||
      typeof payload.document_id !== 'number' ||
      typeof payload.title !== 'string' ||
      typeof payload.duplicate !== 'boolean'
    ) {
      throw new ApiError('Invalid document upload response.');
    }

    return payload as unknown as DocumentUploadResponse;
  },
};