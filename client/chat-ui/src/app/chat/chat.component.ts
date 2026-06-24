import { Component, OnInit, OnDestroy, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ChatService } from './chat.service';
import { MessageComponent } from './message.component';
import { ChatMessage, ChatResponse } from '../shared/models';
import { Subscription } from 'rxjs';

@Component({
  selector: 'app-chat',
  standalone: true,
  imports: [CommonModule, FormsModule, MessageComponent],
  template: `
    <div class="chat">
      <header class="chat__header">
        <h1>Customer Service</h1>
        <button class="chat__new-btn" (click)="newConversation()">New Conversation</button>
      </header>

      <div class="chat__messages" #messageContainer>
        <app-message
          *ngFor="let msg of messages; let i = index"
          [message]="msg"
          [loading]="i === messages.length - 1 && pending"
        ></app-message>
      </div>

      <footer class="chat__footer">
        <div class="chat__input-row">
          <input
            #inputEl
            class="chat__input"
            type="text"
            [(ngModel)]="inputValue"
            (keydown.enter)="onSend($event)"
            placeholder="Type your message..."
            [disabled]="pending"
            maxlength="2000"
          />
          <button
            class="chat__send-btn"
            (click)="onSend($event)"
            [disabled]="!canSend"
          >Send</button>
        </div>
        <div class="chat__counter">{{ inputValue.length }}/2000</div>
      </footer>
    </div>
  `,
  styles: [`
    .chat { display: flex; flex-direction: column; height: 100vh; max-width: 800px; margin: 0 auto; }
    .chat__header {
      display: flex; justify-content: space-between; align-items: center;
      padding: 1rem; border-bottom: 1px solid #e0e0e0; background: #fafafa;
    }
    .chat__header h1 { margin: 0; font-size: 1.25rem; }
    .chat__new-btn {
      padding: 0.5rem 1rem; border: 1px solid #ccc; border-radius: 0.5rem;
      background: #fff; cursor: pointer; font-size: 0.875rem;
    }
    .chat__new-btn:hover { background: #f5f5f5; }
    .chat__messages {
      flex: 1; overflow-y: auto; padding: 1rem;
      display: flex; flex-direction: column;
    }
    .chat__footer {
      padding: 0.75rem 1rem; border-top: 1px solid #e0e0e0; background: #fafafa;
    }
    .chat__input-row { display: flex; gap: 0.5rem; }
    .chat__input {
      flex: 1; padding: 0.75rem 1rem; border: 1px solid #ccc; border-radius: 1.5rem;
      font-size: 1rem; outline: none;
    }
    .chat__input:focus { border-color: #1976d2; }
    .chat__input:disabled { background: #f0f0f0; }
    .chat__send-btn {
      padding: 0.75rem 1.5rem; border: none; border-radius: 1.5rem;
      background: #1976d2; color: #fff; font-weight: bold; cursor: pointer;
    }
    .chat__send-btn:disabled { background: #b0bec5; cursor: not-allowed; }
    .chat__counter { text-align: right; font-size: 0.75rem; color: #999; margin-top: 0.25rem; }
  `]
})
export class ChatComponent implements OnInit, OnDestroy {
  messages: ChatMessage[] = [];
  sessionId: string | null = null;
  pending = false;
  inputValue = '';

  private sub?: Subscription;

  constructor(private chatService: ChatService) {}

  ngOnInit(): void {
    this.sessionId = sessionStorage.getItem('chatSessionId');
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  get canSend(): boolean {
    return this.inputValue.trim().length > 0 && this.inputValue.length <= 2000 && !this.pending;
  }

  @HostListener('document:keydown.enter', ['$event'])
  onSend(event: Event): void {
    if (event.type === 'keydown') {
      const ke = event as KeyboardEvent;
      if (ke.shiftKey) return;
      ke.preventDefault();
    }
    if (!this.canSend) return;

    const text = this.inputValue.trim();
    this.messages.push({ role: 'user', content: text });
    this.pending = true;
    this.inputValue = '';

    const req = {
      sessionId: this.sessionId ?? undefined,
      message: text,
      history: this.messages.slice(0, -1)
    };

    this.sub = this.chatService.sendMessage(req).subscribe({
      next: (res: ChatResponse) => {
        this.sessionId = res.sessionId;
        sessionStorage.setItem('chatSessionId', res.sessionId);
        this.messages.push({ role: 'assistant', content: res.reply });
        this.pending = false;
      },
      error: () => {
        this.messages.push({ role: 'assistant', content: 'Sorry, something went wrong. Please try again.' });
        this.pending = false;
      }
    });
  }

  newConversation(): void {
    this.messages = [];
    this.sessionId = null;
    sessionStorage.removeItem('chatSessionId');
  }
}
