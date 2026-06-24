import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { ChatComponent } from './chat.component';
import { environment } from '../../environments/environment';

describe('ChatComponent', () => {
  let component: ChatComponent;
  let fixture: ComponentFixture<ChatComponent>;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule, ChatComponent],
    });
    fixture = TestBed.createComponent(ChatComponent);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    sessionStorage.clear();
    fixture.detectChanges();
  });

  afterEach(() => {
    httpMock.verify();
    sessionStorage.clear();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should start with empty messages', () => {
    expect(component.messages.length).toBe(0);
    expect(component.pending).toBeFalse();
  });

  it('should append user message on send and call API', fakeAsync(() => {
    component.inputValue = 'Hello';
    component.onSend(new KeyboardEvent('keydown', { key: 'Enter' }));

    expect(component.messages.length).toBe(1);
    expect(component.messages[0]).toEqual({ role: 'user', content: 'Hello' });
    expect(component.pending).toBeTrue();
    expect(component.inputValue).toBe('');

    const req = httpMock.expectOne(`${environment.apiBase}/chat`);
    req.flush({ sessionId: 'sid-1', reply: 'Hi!' });
    tick();

    expect(component.pending).toBeFalse();
    expect(component.messages.length).toBe(2);
    expect(component.messages[1]).toEqual({ role: 'assistant', content: 'Hi!' });
    expect(sessionStorage.getItem('chatSessionId')).toBe('sid-1');
  }));

  it('should show error message on API failure', fakeAsync(() => {
    component.inputValue = 'Hello';
    component.onSend(new KeyboardEvent('keydown', { key: 'Enter' }));

    const req = httpMock.expectOne(`${environment.apiBase}/chat`);
    req.error(new ProgressEvent('error'));
    tick();

    expect(component.pending).toBeFalse();
    expect(component.messages.length).toBe(2);
    expect(component.messages[1].role).toBe('assistant');
    expect(component.messages[1].content).toContain('Something went wrong');
  }));

  it('should not send when pending', () => {
    component.pending = true;
    component.inputValue = 'Hello';
    component.onSend(new KeyboardEvent('keydown', { key: 'Enter' }));
    httpMock.expectNone(`${environment.apiBase}/chat`);
  });

  it('should not send empty or over-limit messages', () => {
    component.inputValue = '';
    expect(component.canSend).toBeFalse();

    component.inputValue = 'x'.repeat(2001);
    expect(component.canSend).toBeFalse();

    component.inputValue = 'valid';
    expect(component.canSend).toBeTrue();
  });

  it('should clear messages and sessionId on new conversation', () => {
    component.messages = [{ role: 'user', content: 'Hi' }];
    component.sessionId = 'some-id';
    sessionStorage.setItem('chatSessionId', 'some-id');

    component.newConversation();

    expect(component.messages.length).toBe(0);
    expect(component.sessionId).toBeNull();
    expect(sessionStorage.getItem('chatSessionId')).toBeNull();
  });
});
