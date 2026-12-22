/**
 * WebRTC peer-to-peer connection for multiplayer.
 * Uses manual SDP copy-paste for signaling — no server required.
 * Host creates an offer code, guest pastes it and returns an answer code.
 */

export type PeerRole = 'host' | 'guest';
export type PeerState = 'idle' | 'waiting' | 'connected' | 'failed';

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export class PeerConnection {
  private pc: RTCPeerConnection;
  private dc: RTCDataChannel | null = null;
  readonly role: PeerRole;
  state: PeerState = 'idle';

  onConnected: (() => void) | null = null;
  onDisconnected: (() => void) | null = null;
  onMessage: ((data: string) => void) | null = null;

  constructor(role: PeerRole) {
    this.role = role;
    this.pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  }

  /** HOST: create offer; returns a base64 code to share with the guest. */
  async createOffer(): Promise<string> {
    this.state = 'waiting';
    this.dc = this.pc.createDataChannel('game', { ordered: true });
    this.setupChannel(this.dc);

    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    return this.waitForIce();
  }

  /** GUEST: paste the host's offer code; returns an answer code to give back. */
  async acceptOffer(offerCode: string): Promise<string> {
    this.state = 'waiting';
    const sdp = JSON.parse(atob(offerCode)) as RTCSessionDescriptionInit;
    await this.pc.setRemoteDescription(sdp);

    this.pc.ondatachannel = (evt) => {
      this.dc = evt.channel;
      this.setupChannel(evt.channel);
    };

    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    return this.waitForIce();
  }

  /** HOST: paste the guest's answer code to complete the handshake. */
  async acceptAnswer(answerCode: string): Promise<void> {
    const sdp = JSON.parse(atob(answerCode)) as RTCSessionDescriptionInit;
    await this.pc.setRemoteDescription(sdp);
  }

  send(data: string): void {
    if (this.dc?.readyState === 'open') {
      this.dc.send(data);
    }
  }

  close(): void {
    this.dc?.close();
    this.pc.close();
    this.state = 'idle';
  }

  private setupChannel(ch: RTCDataChannel): void {
    ch.onopen = () => {
      this.state = 'connected';
      this.onConnected?.();
    };
    ch.onclose = () => {
      this.state = 'idle';
      this.onDisconnected?.();
    };
    ch.onmessage = (evt: MessageEvent<string>) => {
      this.onMessage?.(evt.data);
    };
  }

  /** Wait for ICE gathering to finish, then return the encoded local SDP. */
  private waitForIce(): Promise<string> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('ICE timeout')), 15_000);
      this.pc.onicecandidate = (evt) => {
        if (evt.candidate === null) {
          clearTimeout(timeout);
          resolve(btoa(JSON.stringify(this.pc.localDescription)));
        }
      };
      // Already done (trickle ice finished before we registered)
      if (this.pc.iceGatheringState === 'complete') {
        clearTimeout(timeout);
        resolve(btoa(JSON.stringify(this.pc.localDescription)));
      }
    });
  }
}
