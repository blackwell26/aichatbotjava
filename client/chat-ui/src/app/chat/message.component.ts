import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MarkdownModule } from 'ngx-markdown';
import { ChatMessage } from '../shared/models';

@Component({
  selector: 'app-message',
  standalone: true,
  imports: [CommonModule, MarkdownModule],
  template: `
    <div class="message" [ngClass]="{
      'message--user': message.role === 'user',
      'message--assistant': message.role === 'assistant',
      'message--loading': loading
    }">
      <div class="message__avatar">{{ message.role === 'user' ? 'U' : 'A' }}</div>
      <div class="message__bubble">
        <ng-container *ngIf="message.role === 'assistant' && !loading; else plainText">
          <markdown [data]="message.content"></markdown>
        </ng-container>
        <ng-template #plainText>
          {{ message.content }}
        </ng-template>
        <div *ngIf="loading" class="message__typing">
          <span class="dot"></span><span class="dot"></span><span class="dot"></span>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .message { display: flex; gap: 0.75rem; margin-bottom: 1rem; }
    .message--user { justify-content: flex-end; }
    .message--assistant { justify-content: flex-start; }
    .message__avatar {
      width: 32px; height: 32px; border-radius: 50%;
      display: flex; align-items: center; justify-content: center;
      font-weight: bold; color: #fff; font-size: 0.875rem; flex-shrink: 0;
    }
    .message--user .message__avatar { background: #1976d2; }
    .message--assistant .message__avatar { background: #388e3c; }
    .message__bubble {
      max-width: 70%; padding: 0.75rem 1rem; border-radius: 1rem;
      line-height: 1.5; word-wrap: break-word;
    }
    .message--user .message__bubble { background: #e3f2fd; border-bottom-right-radius: 0.25rem; }
    .message--assistant .message__bubble { background: #f1f8e9; border-bottom-left-radius: 0.25rem; }
    .message__typing { display: flex; gap: 4px; padding: 0.5rem 0; }
    .dot {
      width: 8px; height: 8px; border-radius: 50%; background: #666;
      animation: bounce 1.4s infinite ease-in-out both;
    }
    .dot:nth-child(1) { animation-delay: -0.32s; }
    .dot:nth-child(2) { animation-delay: -0.16s; }
    @keyframes bounce {
      0%, 80%, 100% { transform: scale(0); }
      40% { transform: scale(1); }
    }
  `]
})
export class MessageComponent {
  @Input() message!: ChatMessage;
  @Input() loading = false;
}
