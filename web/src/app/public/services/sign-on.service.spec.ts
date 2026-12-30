import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SignOnService } from './sign-on.service';

describe('SignOnService.search', () => {
  let service: SignOnService;
  let http: HttpTestingController;
  const URL = 'api/search?q=ma&limit=5';

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [SignOnService, provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(SignOnService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    http.verify();
    vi.useRealTimers();
  });

  it('waits and searches again when it was too fast', async () => {
    const found = vi.fn();
    service.search('ma', 5).subscribe(found);
    http.expectOne(URL).flush(null, { status: 429, statusText: 'Too Many Requests', headers: { 'Retry-After': '1' } });
    await vi.advanceTimersByTimeAsync(900);
    http.expectNone(URL);
    await vi.advanceTimersByTimeAsync(100);
    http.expectOne(URL).flush({ people: [] });
    expect(found).toHaveBeenCalledWith({ people: [] });
  });

  it('fails at once on any other error', () => {
    const failed = vi.fn();
    service.search('ma', 5).subscribe({ error: failed });
    http.expectOne(URL).flush(null, { status: 500, statusText: 'Server Error' });
    expect(failed).toHaveBeenCalledOnce();
  });
});
