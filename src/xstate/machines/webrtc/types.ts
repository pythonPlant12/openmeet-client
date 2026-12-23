import type { ReceiveQuality, VideoLayer } from '@/lib/receive-quality';
import type { ConnectionQualityStats, DeviceConstraints } from '@/services/webrtc-sfu';

export type ConnectionQuality = 'good' | 'poor';

export interface Participant {
  id: string;
  name: string;
  isLocal: boolean;
  stream: MediaStream | null;
  audioEnabled: boolean;
  videoEnabled: boolean;
  /** Set when this participant is someone's screen share rather than a person. */
  screenShareOf?: string | null;
}

export interface SFUContext {
  // Media
  localStream: MediaStream | null;

  // Participants
  participants: Map<string, Participant>;
  localParticipantId: string | null;
  localParticipantName: string;

  // Room
  roomId: string | null;
  /** Password of a password-protected room, kept so a reconnect can rejoin. */
  roomPassword: string | null;
  /** For a call started from a conversation: its call session and conversation, which the room route needs. */
  callSessionId: string | null;
  conversationId: string | null;
  /** The call screen is collapsed: the call runs on behind the workspace and shows as the mini call. */
  collapsed: boolean;

  // Connection state
  connectionState: RTCPeerConnectionState | null;
  iceConnectionState: RTCIceConnectionState | null;
  connectionQuality: ConnectionQuality;
  connectionQualityReason: string | null;
  packetLossRatio: number;
  /** The call dropped and is reconnecting: signaling was lost or the media connection disconnected. */
  isReconnecting: boolean;

  // Internal tracking
  streamOwnerMap: Map<string, string>;

  /**
   * What you chose to receive of each other participant's video (their camera, or a screen share), by participant
   * ID. A participant without an entry gets the default (Auto). It lasts until you leave the call and is sent again
   * after a rejoin, since the SFU forgets it with the old connection.
   */
  receiveQualities: Map<string, ReceiveQuality>;

  /**
   * The layer Auto picked for each other participant from their tiles' size and your connection, kept while a fixed
   * choice is in use too, so going back to Auto receives it at once. Without an entry Auto receives the top layer.
   */
  autoReceiveLayers: Map<string, VideoLayer>;

  /**
   * A guest's pass to the room's meeting chat, from the join. It ends when this connection leaves the room, so a
   * rejoin brings a new one. `null` for signed-in people, calls, and outside a room.
   */
  guestChatToken: string | null;

  // Error
  error: string | null;
}

// User-initiated events
export type SFUUserEvents =
  | { type: 'INIT_MEDIA'; participantName?: string; deviceConstraints?: DeviceConstraints }
  | {
      type: 'JOIN_ROOM';
      roomId: string;
      participantName?: string;
      password?: string;
      callSessionId?: string;
      conversationId?: string;
    }
  | { type: 'LEAVE_ROOM' }
  | { type: 'COLLAPSE' }
  | { type: 'EXPAND' }
  | { type: 'TOGGLE_AUDIO'; participantId: string; enabled: boolean }
  | { type: 'TOGGLE_VIDEO'; participantId: string; enabled: boolean }
  | { type: 'MUTE_PARTICIPANT'; participantId: string }
  | { type: 'SET_RECEIVE_QUALITY'; participantId: string; quality: ReceiveQuality }
  /** The participant's tiles picked a new layer for Auto. */
  | { type: 'AUTO_RECEIVE_LAYER'; participantId: string; layer: VideoLayer }
  | { type: 'RETRY' };

// Signaling events (from server via WebSocket)
export type SFUSignalingEvents =
  | { type: 'JOINED'; participantId: string; participantName: string; guestChatToken?: string | null }
  | { type: 'PARTICIPANT_JOINED'; participantId: string; participantName: string; screenShareOf?: string | null }
  | { type: 'PARTICIPANT_LEFT'; participantId: string }
  | { type: 'STREAM_OWNER'; streamId: string; participantId: string; participantName: string }
  | { type: 'MEDIA_STATE_CHANGED'; participantId: string; audioEnabled: boolean; videoEnabled: boolean }
  | { type: 'MUTED_BY'; participantName: string }
  | { type: 'SERVER_ERROR'; message: string };

// WebRTC events (from RTCPeerConnection)
export type SFUWebRTCEvents =
  | { type: 'REMOTE_TRACK_RECEIVED'; streamId: string; stream: MediaStream }
  | { type: 'CONNECTION_STATE_CHANGED'; state: RTCPeerConnectionState }
  | { type: 'ICE_CONNECTION_STATE_CHANGED'; state: RTCIceConnectionState }
  | { type: 'CONNECTION_QUALITY_CHANGED'; stats: ConnectionQualityStats }
  | { type: 'CONNECTION_TIMEOUT' }
  | { type: 'SIGNALING_LOST' }
  | { type: 'SIGNALING_RESTORED' };

// Internal machine events
export type SFUInternalEvents =
  | { type: 'MEDIA_INITIALIZED'; localStream: MediaStream }
  | { type: 'MEDIA_INIT_FAILED'; error: string }
  | { type: 'OFFER_SENT' }
  | { type: 'JOIN_FAILED'; error: string };

// All events
export type SFUEvents = SFUUserEvents | SFUSignalingEvents | SFUWebRTCEvents | SFUInternalEvents;

// Actor input types
export interface InitMediaInput {
  participantName?: string;
  deviceConstraints?: DeviceConstraints;
}

export interface JoinRoomInput {
  roomId: string;
  participantName: string;
  password: string | null;
  localStream: MediaStream;
}
