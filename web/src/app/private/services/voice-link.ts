/** What the two sides of a call send each other through the server; Android sends the same. */
export type CallSignal =
  | { type: 'offer' | 'answer'; sdp: string }
  | { type: 'candidate'; sdpMid: string | null; sdpMLineIndex: number | null; candidate: string };

/** A phone may start listening a moment after it answers, so an unanswered offer goes out again. */
const OFFER_AGAIN_MS = 2000;

/**
 * The voice of one call: a WebRTC connection to the other person, through the server's relay when
 * it has one, else straight. The caller makes the offer.
 */
export class VoiceLink {
  private readonly peer: RTCPeerConnection;
  private readonly speaker = new Audio();
  /** One signal at a time: each waits until the one before it has been applied. */
  private queue: Promise<unknown> = Promise.resolve();
  /** Candidates that overtook their offer or answer. */
  private waiting: RTCIceCandidateInit[] = [];
  private offerAgain: ReturnType<typeof setInterval> | undefined;

  constructor(
    relays: RTCIceServer[],
    microphone: MediaStream,
    private readonly send: (signal: CallSignal) => void,
    changed: (state: 'connected' | 'failed') => void,
  ) {
    this.peer = new RTCPeerConnection({
      iceServers: relays,
      // Through the relay only, as on Android: it keeps your own addresses from the other person.
      iceTransportPolicy: relays.length > 0 ? 'relay' : 'all',
    });
    microphone.getTracks().forEach((track) => this.peer.addTrack(track, microphone));
    this.peer.ontrack = ({ track }) => {
      this.speaker.srcObject = new MediaStream([track]);
      void this.speaker.play().catch((error) => console.warn("Can't play the call", error));
    };
    this.peer.onicecandidate = ({ candidate }) => {
      // An empty one only says there are no more.
      if (candidate?.candidate) {
        const { sdpMid, sdpMLineIndex } = candidate;
        this.send({ type: 'candidate', sdpMid, sdpMLineIndex, candidate: candidate.candidate });
      }
    };
    this.peer.onconnectionstatechange = () => {
      const state = this.peer.connectionState;
      if (state === 'connected' || state === 'failed') {
        changed(state);
      }
    };
  }

  async offer() {
    await this.peer.setLocalDescription();
    this.sendDescription();
    this.offerAgain = setInterval(() => {
      if (this.peer.signalingState === 'have-local-offer') {
        this.sendDescription(); // by now with the candidates found so far
      } else {
        clearInterval(this.offerAgain);
      }
    }, OFFER_AGAIN_MS);
  }

  /** The other person's input: what makes no sense is dropped, and the connect timeout speaks up. */
  receive(signal: CallSignal) {
    this.queue = this.queue
      .then(() => this.apply(signal))
      .catch((error) => console.warn('Call signal dropped', error));
  }

  close() {
    clearInterval(this.offerAgain);
    this.peer.onconnectionstatechange = null;
    this.peer.close();
    this.speaker.srcObject = null;
  }

  private async apply(signal: CallSignal) {
    if (signal.type === 'candidate') {
      const { candidate, sdpMid, sdpMLineIndex } = signal;
      const init = { candidate, sdpMid, sdpMLineIndex };
      if (this.peer.remoteDescription) {
        await this.peer.addIceCandidate(init);
      } else {
        this.waiting.push(init);
      }
      return;
    }
    // A repeated answer, or one nobody asked for, finds nothing to answer.
    const expected = signal.type === 'offer' ? 'stable' : 'have-local-offer';
    if ((signal.type !== 'offer' && signal.type !== 'answer') || this.peer.signalingState !== expected) {
      return;
    }
    await this.peer.setRemoteDescription({ type: signal.type, sdp: signal.sdp });
    if (signal.type === 'offer') {
      await this.peer.setLocalDescription();
      this.sendDescription();
    }
    for (const candidate of this.waiting.splice(0)) {
      await this.peer.addIceCandidate(candidate).catch(() => undefined); // one bad path isn't the call
    }
  }

  private sendDescription() {
    const { type, sdp } = this.peer.localDescription!;
    this.send({ type: type as 'offer' | 'answer', sdp });
  }
}
