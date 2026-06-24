export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  sessionId?: string;
  message: string;
  history: ChatMessage[];
}

export interface ChatResponse {
  sessionId: string;
  reply: string;
  retrievalSkipped?: boolean;
  historyUnavailable?: boolean;
}
