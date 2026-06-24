import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { ChatService } from './chat.service';
import { ChatRequest, ChatResponse } from '../shared/models';
import { environment } from '../../environments/environment';

describe('ChatService', () => {
  let service: ChatService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [ChatService],
    });
    service = TestBed.inject(ChatService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should POST to the correct URL with the request body', () => {
    const req: ChatRequest = {
      message: 'Hello',
      history: [],
    };
    const mockResponse: ChatResponse = {
      sessionId: 'abc-123',
      reply: 'Hi there!',
    };

    service.sendMessage(req).subscribe((res) => {
      expect(res).toEqual(mockResponse);
    });

    const httpReq = httpMock.expectOne(`${environment.apiBase}/chat`);
    expect(httpReq.request.method).toBe('POST');
    expect(httpReq.request.body).toEqual(req);
    httpReq.flush(mockResponse);
  });

  it('should include sessionId when provided', () => {
    const req: ChatRequest = {
      sessionId: 'existing-session',
      message: 'Hello again',
      history: [{ role: 'user', content: 'Hello' }],
    };

    service.sendMessage(req).subscribe();

    const httpReq = httpMock.expectOne(`${environment.apiBase}/chat`);
    expect(httpReq.request.body.sessionId).toBe('existing-session');
    expect(httpReq.request.body.history.length).toBe(1);
    httpReq.flush({ sessionId: 'existing-session', reply: 'Hello!' });
  });
});
