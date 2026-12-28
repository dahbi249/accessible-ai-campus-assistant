
import { ChatInterface } from '../components/Chat/ChatInterface';
import { DocumentManager } from '../components/Documents/DocumentManager';
import type { TranslationStrings } from '../i18n/translations';
import type { ApiMode, ChatMessage, SupportedLanguage } from '../types/api';

interface AssistantPageProps {
  language: SupportedLanguage;
  apiMode: ApiMode;
  isDevMode: boolean;
  announceResponses?: boolean;
  focusInputTrigger?: number;
  messages: ChatMessage[];
  conversationId: string | null;
  selectedDocumentId: number | null;
  onSelectedDocumentChange: (id: number | null) => void;
  onMessagesChange: (messages: ChatMessage[]) => void;
  onConversationIdChange: (id: string | null) => void;
  pendingPrompt?: string | null;
  onConsumePendingPrompt?: () => void;
  t: TranslationStrings;
}

export function AssistantPage({
  selectedDocumentId,
  onSelectedDocumentChange,
  ...chatProps
}: AssistantPageProps) {
  return (
    <>
      <DocumentManager
        selectedDocumentId={selectedDocumentId}
        onSelectedDocumentChange={onSelectedDocumentChange}
      />

      <ChatInterface
        {...chatProps}
        selectedDocumentId={selectedDocumentId}
      />
    </>
  );
}
