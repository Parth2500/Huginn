import { TestBed } from '@angular/core/testing';
import { CustomSocketService } from './custom-socket.service';

describe('CustomSocketService.request', () => {
  const tooFast = (retryAfter: number) => ({ ok: false, error: 'Too fast.', retryAfter });
  let socket: CustomSocketService;
  let connection: { connected: boolean; timeout: () => object };
  let emitWithAck: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    socket = TestBed.inject(CustomSocketService);
    emitWithAck = vi.fn();
    connection = { connected: true, timeout: () => ({ emitWithAck }) };
    Object.defineProperty(socket, 'ioSocket', { value: connection });
  });
  afterEach(() => vi.useRealTimers());

  it('waits as long as the server asks, then sends the same request again', async () => {
    emitWithAck.mockResolvedValueOnce(tooFast(2)).mockResolvedValueOnce({ ok: true });
    const answer = socket.request('message.send', { text: 'hi' });
    await vi.advanceTimersByTimeAsync(1900);
    expect(emitWithAck).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(await answer).toEqual({ ok: true });
    expect(emitWithAck).toHaveBeenLastCalledWith('message.send', { text: 'hi' });
  });

  it('passes on a long wait, an ordinary refusal, and a limit that keeps coming back', async () => {
    emitWithAck.mockResolvedValueOnce(tooFast(180));
    expect(await socket.request('message.send')).toEqual(tooFast(180));
    emitWithAck.mockResolvedValueOnce({ ok: false, error: 'No.' });
    expect(await socket.request('message.send')).toEqual({ ok: false, error: 'No.' });

    emitWithAck.mockReset().mockResolvedValue(tooFast(1));
    const answer = socket.request('message.send');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await answer).toEqual(tooFast(1));
    expect(emitWithAck).toHaveBeenCalledTimes(5);
  });

  it('counts as offline when the connection drops during the wait', async () => {
    emitWithAck.mockResolvedValue(tooFast(1));
    const answer = socket.request('message.send');
    await vi.advanceTimersByTimeAsync(500);
    connection.connected = false;
    await vi.advanceTimersByTimeAsync(500);
    expect(await answer).toEqual({ ok: false, error: 'offline' });
    expect(emitWithAck).toHaveBeenCalledTimes(1);
  });

  it('never sends one person’s request as the next one to sign in', async () => {
    Object.assign(connection, { active: true });
    vi.spyOn(socket, 'connect').mockImplementation(() => socket);
    vi.spyOn(Object.getPrototypeOf(CustomSocketService.prototype), 'disconnect').mockImplementation(() => socket);
    socket.connectAs(1);
    emitWithAck.mockResolvedValue(tooFast(1));
    const answer = socket.request('message.send');
    await vi.advanceTimersByTimeAsync(500);
    socket.connectAs(2);
    await vi.advanceTimersByTimeAsync(500);
    expect(await answer).toEqual({ ok: false, error: 'offline' });
    expect(emitWithAck).toHaveBeenCalledTimes(1);
  });
});
