import type {
  ChatRequest,
  ChatResponse,
  ChatSource,
  ChatStreamCallbacks,
  FeedbackRequest,
  FeedbackResponse,
  RequestOptions,
} from '../types/api';
import {
  ApiError,
  CHAT_TIMEOUT_MS,
  buildUrl,
  extractBackendError,
  fetchJsonWithTimeout,
  getApiMode,
  getAuthToken,
  isObject,
  isSafeHttpUrl,
  notifyUnauthorized,
  simulateDelay,
} from './httpClient';
import { generateMockChatResponse } from './mockData';

const STREAM_TIMEOUT_MS = 30000;

function toNonEmptyString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function validateChatSource(raw: unknown, index: number): ChatSource {
  if (!isObject(raw)) {
    throw new ApiError('Invalid source item in chat response.');
  }

  const title =
    toNonEmptyString(raw.title) ??
    toNonEmptyString(raw.document_title) ??
    toNonEmptyString(raw.file_name);

  if (!title) {
    throw new ApiError('Chat source missing required title.');
  }

  const normalizedSourceId =
    toNonEmptyString(raw.source_id) ??
    toNonEmptyString(raw.chunk_id);

  const normalizedDocumentId = toNonEmptyString(raw.document_id);
  const sourceId =
    normalizedSourceId ?? normalizedDocumentId ?? `source-${index + 1}`;

  const sourceType =
    toNonEmptyString(raw.source_type) ??
    (raw.file_name ? 'pdf' : 'document');

  const rawPage = raw.page ?? raw.page_number;
  let page: number | null = null;

  if (rawPage !== null && rawPage !== undefined) {
    if (typeof rawPage !== 'number' || !Number.isFinite(rawPage)) {
      throw new ApiError('Chat source page must be a finite number or null.');
    }
    page = rawPage;
  }

  const url =
    typeof raw.url === 'string' && isSafeHttpUrl(raw.url.trim())
      ? raw.url.trim()
      : null;

  return {
    source_id: sourceId,
    document_id: normalizedDocumentId ?? undefined,
    title,
    source_type: sourceType,
    page,
    url,
    source_number:
      typeof raw.source_number === 'number' ? raw.source_number : undefined,
    chunk_index:
      typeof raw.chunk_index === 'number' ? raw.chunk_index : undefined,
    similarity_score:
      typeof raw.similarity_score === 'number'
        ? raw.similarity_score
        : undefined,
    content: typeof raw.content === 'string' ? raw.content : undefined,
    file_name: toNonEmptyString(raw.file_name) ?? undefined,
  };
}

function validateChatResponse(raw: unknown): ChatResponse {
  if (!isObject(raw)) {
    throw new ApiError('Malformed JSON object returned by /api/v1/chat.');
  }
  if (
    typeof raw.conversation_id !== 'string' ||
    typeof raw.answer !== 'string' ||
    (raw.language !== 'en' && raw.language !== 'fr' && raw.language !== 'ar') ||
    (raw.status !== 'answered' && raw.status !== 'not_found' && raw.status !== 'error') ||
    !Array.isArray(raw.sources)
  ) {
    throw new ApiError('Response from /api/v1/chat does not match the expected schema.');
  }
  return {
    conversation_id: raw.conversation_id,
    answer: raw.answer,
    language: raw.language,
    status: raw.status,
    sources: raw.sources.map((item, idx) => validateChatSource(item, idx)),
  };
}

function normalizeBackendChatResponse(
  raw: unknown,
  request: ChatRequest
): ChatResponse {
  if (!isObject(raw)) {
    throw new ApiError('Malformed response returned by the backend.');
  }

  if (typeof raw.answer !== 'string' || !Array.isArray(raw.sources)) {
    throw new ApiError('Backend chat response does not match the expected schema.');
  }

  const answer = raw.answer;

  return {
    conversation_id: request.conversation_id ?? `rag-${Date.now()}`,
    answer,
    language: request.language,
    status: answer.trim() ? 'answered' : 'not_found',
    sources: raw.sources.map((item, index) =>
      validateChatSource(item, index)
    ),
  };
}

export const chatService = {
  async sendChatMessage(
    request: ChatRequest,
    options?: RequestOptions
  ): Promise<ChatResponse> {
    if (getApiMode() === 'mock') {
      await simulateDelay(340, options?.signal);
      return generateMockChatResponse(request);
    }

const endpoint = buildUrl('/api/v1/chat/');
const payload = await fetchJsonWithTimeout(
  endpoint,
  {
    method: 'POST',
    body: JSON.stringify({
      question: request.message,
      top_k: request.top_k ?? 5,
      document_id: request.document_id ?? null,
    }),
  },
  options?.signal,
  CHAT_TIMEOUT_MS
);

return normalizeBackendChatResponse(payload, request);
  },

  async sendChatMessageStream(
    request: ChatRequest,
    callbacks: ChatStreamCallbacks,
    options?: RequestOptions
  ): Promise<{ response: ChatResponse; streamedViaSse: boolean }> {
    if (getApiMode() === 'mock') {
      const response = await chatService.sendChatMessage(request, options);
      return { response, streamedViaSse: false };
    }

    const endpoint = buildUrl('/api/v1/chat/stream');
    const authHeaders: Record<string, string> = {};
    const token = getAuthToken();
    if (token) {
      authHeaders.Authorization = `Bearer ${token}`;
    }

    const streamController = new AbortController();
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      streamController.abort();
    }, STREAM_TIMEOUT_MS);

    const onCallerAbort = () => streamController.abort();
    if (options?.signal) {
      if (options.signal.aborted) {
        streamController.abort();
      } else {
        options.signal.addEventListener('abort', onCallerAbort, { once: true });
      }
    }

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          ...authHeaders,
        },
        body: JSON.stringify(request),
        signal: streamController.signal,
      });

      if (response.status === 404 || response.status === 405 || response.status === 501) {
        const fallback = await chatService.sendChatMessage(request, options);
        return { response: fallback, streamedViaSse: false };
      }

      if (!response.ok) {
        let parsedMessage = `HTTP ${response.status}`;
        let parsedCode: string | undefined;
        try {
          const body = (await response.json()) as unknown;
          const extracted = extractBackendError(body, response.status);
          parsedMessage = extracted.message;
          parsedCode = extracted.code;
        } catch {
          // Ignore non-JSON error body
        }
        if (response.status === 401) {
          parsedCode = parsedCode ?? 'UNAUTHORIZED';
          notifyUnauthorized();
        }
        throw new ApiError(
          `Backend request failed: ${parsedMessage}`,
          response.status,
          parsedCode
        );
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('text/event-stream') || !response.body) {
        const jsonPayload = (await response.json()) as unknown;
        return { response: validateChatResponse(jsonPayload), streamedViaSse: false };
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';
      let finalMetadata: Partial<ChatResponse> | null = null;

      const processSseLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) return;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') return;

        let parsed: Record<string, unknown>;
        try {
          const decoded = JSON.parse(dataStr) as unknown;
          if (!isObject(decoded)) return;
          parsed = decoded;
        } catch {
          // Ignore malformed SSE frame fragments
          return;
        }

        if (typeof parsed.delta === 'string') {
          accumulated += parsed.delta;
          callbacks.onToken(accumulated);
        } else if (typeof parsed.token === 'string') {
          accumulated += parsed.token;
          callbacks.onToken(accumulated);
        }

        if (
          typeof parsed.conversation_id === 'string' &&
          Array.isArray(parsed.sources) &&
          typeof parsed.status === 'string'
        ) {
          const validatedSources = parsed.sources.map((s, idx) => validateChatSource(s, idx));
          finalMetadata = {
            conversation_id: parsed.conversation_id,
            answer: typeof parsed.answer === 'string' ? parsed.answer : accumulated,
            language:
              parsed.language === 'en' || parsed.language === 'fr' || parsed.language === 'ar'
                ? parsed.language
                : request.language,
            sources: validatedSources,
            status:
              parsed.status === 'answered' ||
              parsed.status === 'not_found' ||
              parsed.status === 'error'
                ? parsed.status
                : 'answered',
          };
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          break;
        }
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          processSseLine(rawLine);
        }
      }

      if (buffer.trim().length > 0) {
        for (const trailingLine of buffer.split('\n')) {
          processSseLine(trailingLine);
        }
      }

      if (finalMetadata) {
        return {
          response: validateChatResponse(finalMetadata),
          streamedViaSse: true,
        };
      }

      return {
        response: {
          conversation_id: request.conversation_id ?? `live-${Date.now()}`,
          answer: accumulated,
          language: request.language,
          sources: [],
          status: accumulated.trim() ? 'answered' : 'not_found',
        },
        streamedViaSse: true,
      };
    } catch (error) {
      if (timedOut) {
        throw new ApiError('Chat stream request timed out.', 408, 'TIMEOUT');
      }
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw error;
      }
      if (error instanceof ApiError) {
        throw error;
      }
      const fallback = await chatService.sendChatMessage(request, options);
      return { response: fallback, streamedViaSse: false };
    } finally {
      clearTimeout(timeoutId);
      options?.signal?.removeEventListener('abort', onCallerAbort);
    }
  },

  async submitMessageFeedback(
    feedback: FeedbackRequest,
    options?: RequestOptions
  ): Promise<FeedbackResponse> {
    if (getApiMode() === 'mock') {
      await simulateDelay(120, options?.signal);
      return { ok: true };
    }

    const endpoint = buildUrl('/api/v1/feedback');
    try {
      await fetchJsonWithTimeout(
        endpoint,
        {
          method: 'POST',
          body: JSON.stringify(feedback),
        },
        options?.signal
      );
      return { ok: true };
    } catch (error) {
      if (error instanceof ApiError && (error.statusCode === 404 || error.statusCode === 501)) {
        return { ok: true };
      }
      throw error;
    }
  },
};
