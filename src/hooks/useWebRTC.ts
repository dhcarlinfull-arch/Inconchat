import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActiveCallState, ScreenShareQuality, UserProfile } from '../types.ts';
import type { WsEnvelope } from './useWebSocket.ts';

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export const SCREEN_SHARE_PRESETS: Record<
  ScreenShareQuality,
  { label: string; width: number; height: number; frameRate: number; maxBitrate: number; requiresPro: boolean }
> = {
  '480p': { label: '480p SD', width: 854, height: 480, frameRate: 30, maxBitrate: 1_000_000, requiresPro: false },
  '720p': { label: '720p HD', width: 1280, height: 720, frameRate: 30, maxBitrate: 2_500_000, requiresPro: false },
  '1080p': { label: '1080p Full HD', width: 1920, height: 1080, frameRate: 30, maxBitrate: 5_000_000, requiresPro: false },
  '4k': { label: '4K Ultra HD', width: 3840, height: 2160, frameRate: 30, maxBitrate: 12_000_000, requiresPro: true },
};

export function useWebRTC(
  sendFrame: (type: string, payload: Record<string, unknown>) => boolean,
  onCallEnded?: () => void,
  options?: { lowDataCalls?: boolean }
) {
  const [activeCall, setActiveCall] = useState<ActiveCallState | null>(null);
  const [micMuted, setMicMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [screenShareQuality, setScreenShareQuality] = useState<ScreenShareQuality>('720p');
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const activeCallRef = useRef<ActiveCallState | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const ringTimerRef = useRef<number | null>(null);
  const facingModeRef = useRef<'user' | 'environment'>('user');
  const lowDataCallsRef = useRef(Boolean(options?.lowDataCalls));
  lowDataCallsRef.current = Boolean(options?.lowDataCalls);

  activeCallRef.current = activeCall;

  const clearRingTimer = useCallback(() => {
    if (ringTimerRef.current) {
      window.clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
  }, []);

  const cleanupMediaAndPc = useCallback(() => {
    clearRingTimer();
    if (screenTrackRef.current) {
      screenTrackRef.current.onended = null;
      screenTrackRef.current.stop();
      screenTrackRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    remoteStreamRef.current = null;
    pendingIceRef.current = [];
    setLocalStream(null);
    setRemoteStream(null);
    setMicMuted(false);
    setCameraOff(false);
    setIsScreenSharing(false);
  }, [clearRingTimer]);

  const renegotiate = useCallback(
    async (pc: RTCPeerConnection, callId: string, targetUserId: string) => {
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendFrame('call:offer', {
          callId,
          targetUserId,
          sdp: offer,
        });
      } catch {
        // ignore negotiation failure if call already closing
      }
    },
    [sendFrame]
  );

  const createPeerConnection = useCallback(
    (callId: string, targetUserId: string) => {
      const pc = new RTCPeerConnection(ICE_SERVERS);
      const remote = new MediaStream();
      remoteStreamRef.current = remote;
      setRemoteStream(remote);

      pc.onicecandidate = (evt) => {
        if (evt.candidate) {
          sendFrame('call:ice-candidate', {
            callId,
            targetUserId,
            candidate: evt.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (evt) => {
        const targetRemote = remoteStreamRef.current || remote;
        const incomingTracks = evt.streams[0]?.getTracks() || [evt.track];
        incomingTracks.forEach((track) => {
          if (!targetRemote.getTracks().some((t) => t.id === track.id)) {
            targetRemote.addTrack(track);
          }
          track.onended = () => {
            targetRemote.removeTrack(track);
            setRemoteStream(new MediaStream(targetRemote.getTracks()));
          };
        });
        setRemoteStream(new MediaStream(targetRemote.getTracks()));
      };

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        if (state === 'connected') {
          setActiveCall((prev) =>
            prev ? { ...prev, status: 'connected', connectedAt: prev.connectedAt || Date.now() } : null
          );
        } else if (state === 'disconnected') {
          setActiveCall((prev) => (prev ? { ...prev, status: 'reconnecting' } : null));
          try {
            pc.restartIce();
          } catch {
            // ignore unsupported restartIce
          }
        } else if (state === 'failed') {
          setActiveCall((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'failed',
                  errorMessage: 'Conexão WebRTC interrompida. Verifique sua rede.',
                }
              : null
          );
        }
      };

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => {
          const sender = pc.addTrack(track, localStreamRef.current!);
          if (track.kind === 'video' && lowDataCallsRef.current && typeof sender.getParameters === 'function') {
            try {
              const params = sender.getParameters();
              if (params.encodings && params.encodings.length > 0) {
                params.encodings[0].maxBitrate = 250_000;
              } else {
                params.encodings = [{ maxBitrate: 250_000 }];
              }
              sender.setParameters(params).catch(() => {});
            } catch {
              // ignore unsupported bitrate setting
            }
          }
        });
      }

      pcRef.current = pc;
      return pc;
    },
    [sendFrame]
  );

  const acquireMedia = async (type: 'audio' | 'video'): Promise<MediaStream> => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Navegador não suporta captura de áudio/vídeo WebRTC.');
    }
    facingModeRef.current = 'user';
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video:
        type === 'video'
          ? {
              facingMode: 'user',
              width: { ideal: lowDataCallsRef.current ? 640 : 1280 },
              height: { ideal: lowDataCallsRef.current ? 360 : 720 },
            }
          : false,
    });
    localStreamRef.current = stream;
    setLocalStream(stream);
    return stream;
  };

  const startCall = useCallback(
    async (peer: UserProfile, type: 'audio' | 'video', conversationId?: string) => {
      clearRingTimer();
      const callId = crypto.randomUUID();
      setActiveCall({
        callId,
        peer,
        direction: 'outgoing',
        type,
        status: 'ringing',
        startedAt: Date.now(),
        screenShareQuality,
      });

      try {
        await acquireMedia(type);
        const sent = sendFrame('call:initiate', {
          callId,
          targetUserId: peer.id,
          callType: type,
          conversationId: conversationId || null,
        });
        if (!sent) {
          throw new Error('Conexão em tempo real indisponível no momento.');
        }

        ringTimerRef.current = window.setTimeout(() => {
          const cur = activeCallRef.current;
          if (cur && cur.callId === callId && cur.status === 'ringing') {
            sendFrame('call:hangup', { callId, targetUserId: peer.id });
            cleanupMediaAndPc();
            setActiveCall({
              callId,
              peer,
              direction: 'outgoing',
              type,
              status: 'failed',
              errorMessage: 'Sem resposta do contato.',
              startedAt: cur.startedAt,
            });
            onCallEnded?.();
          }
        }, 45_000);
      } catch (err) {
        cleanupMediaAndPc();
        setActiveCall({
          callId,
          peer,
          direction: 'outgoing',
          type,
          status: 'failed',
          errorMessage:
            err instanceof Error
              ? err.message
              : 'Permissão de microfone ou câmera negada pelo navegador.',
          startedAt: Date.now(),
        });
      }
    },
    [cleanupMediaAndPc, clearRingTimer, onCallEnded, screenShareQuality, sendFrame]
  );

  const acceptIncomingCall = useCallback(async () => {
    const current = activeCallRef.current;
    if (!current || current.direction !== 'incoming') return;

    setActiveCall((prev) => (prev ? { ...prev, status: 'connecting' } : null));
    try {
      await acquireMedia(current.type);
      createPeerConnection(current.callId, current.peer.id);
      sendFrame('call:accept', {
        callId: current.callId,
        targetUserId: current.peer.id,
      });
    } catch (err) {
      sendFrame('call:decline', { callId: current.callId, targetUserId: current.peer.id });
      cleanupMediaAndPc();
      setActiveCall({
        ...current,
        status: 'failed',
        errorMessage:
          err instanceof Error ? err.message : 'Não foi possível acessar microfone ou câmera.',
      });
    }
  }, [cleanupMediaAndPc, createPeerConnection, sendFrame]);

  const declineIncomingCall = useCallback(() => {
    const current = activeCallRef.current;
    if (!current) return;
    sendFrame('call:decline', { callId: current.callId, targetUserId: current.peer.id });
    cleanupMediaAndPc();
    setActiveCall(null);
    onCallEnded?.();
  }, [cleanupMediaAndPc, onCallEnded, sendFrame]);

  const hangupCall = useCallback(() => {
    const current = activeCallRef.current;
    if (current) {
      sendFrame('call:hangup', { callId: current.callId, targetUserId: current.peer.id });
    }
    cleanupMediaAndPc();
    setActiveCall(null);
    onCallEnded?.();
  }, [cleanupMediaAndPc, onCallEnded, sendFrame]);

  const dismissCallOverlay = useCallback(() => {
    cleanupMediaAndPc();
    setActiveCall(null);
    onCallEnded?.();
  }, [cleanupMediaAndPc, onCallEnded]);

  const toggleMic = useCallback(() => {
    if (!localStreamRef.current) return;
    const next = !micMuted;
    localStreamRef.current.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    setMicMuted(next);
  }, [micMuted]);

  const toggleCamera = useCallback(() => {
    if (!localStreamRef.current) return;
    const next = !cameraOff;
    localStreamRef.current.getVideoTracks().forEach((t) => {
      if (t !== screenTrackRef.current) {
        t.enabled = !next;
      }
    });
    setCameraOff(next);
  }, [cameraOff]);

  const switchCamera = useCallback(async () => {
    if (!localStreamRef.current || !navigator.mediaDevices?.getUserMedia || isScreenSharing) return;
    const nextFacing = facingModeRef.current === 'user' ? 'environment' : 'user';
    try {
      const nextVideoStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: nextFacing,
          width: { ideal: lowDataCallsRef.current ? 640 : 1280 },
          height: { ideal: lowDataCallsRef.current ? 360 : 720 },
        },
        audio: false,
      });
      const newTrack = nextVideoStream.getVideoTracks()[0];
      if (!newTrack) return;
      facingModeRef.current = nextFacing;
      newTrack.enabled = !cameraOff;

      const oldTracks = localStreamRef.current.getVideoTracks();
      oldTracks.forEach((old) => {
        localStreamRef.current?.removeTrack(old);
        old.stop();
      });
      localStreamRef.current.addTrack(newTrack);

      if (pcRef.current) {
        const videoSender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
        if (videoSender) {
          await videoSender.replaceTrack(newTrack);
        }
      }
      setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
    } catch {
      // ignore if device has single camera
    }
  }, [cameraOff, isScreenSharing]);

  const stopScreenShare = useCallback(async () => {
    const screenTrack = screenTrackRef.current;
    if (screenTrack) {
      screenTrack.onended = null;
      screenTrack.stop();
      screenTrackRef.current = null;
    }
    setIsScreenSharing(false);
    setActiveCall((prev) => (prev ? { ...prev, isScreenSharing: false } : null));

    const stream = localStreamRef.current;
    const pc = pcRef.current;
    const current = activeCallRef.current;
    if (!stream) return;

    stream.getVideoTracks().forEach((t) => {
      stream.removeTrack(t);
    });

    if (current?.type === 'video' && navigator.mediaDevices?.getUserMedia) {
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: facingModeRef.current,
            width: { ideal: lowDataCallsRef.current ? 640 : 1280 },
            height: { ideal: lowDataCallsRef.current ? 360 : 720 },
          },
          audio: false,
        });
        const camTrack = camStream.getVideoTracks()[0];
        if (camTrack) {
          camTrack.enabled = !cameraOff;
          stream.addTrack(camTrack);
          const videoSender = pc?.getSenders().find((s) => s.track?.kind === 'video' || !s.track);
          if (videoSender) {
            await videoSender.replaceTrack(camTrack);
          } else if (pc && current) {
            pc.addTrack(camTrack, stream);
            await renegotiate(pc, current.callId, current.peer.id);
          }
        }
      } catch {
        // camera unavailable
      }
    } else if (pc && current) {
      const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (videoSender) {
        pc.removeTrack(videoSender);
        await renegotiate(pc, current.callId, current.peer.id);
      }
    }

    setLocalStream(new MediaStream(stream.getTracks()));
  }, [cameraOff, renegotiate]);

  const applyScreenSenderBitrate = useCallback(async (pc: RTCPeerConnection | null, maxBitrate: number) => {
    if (!pc) return;
    const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
    if (!videoSender || typeof videoSender.getParameters !== 'function') return;
    try {
      const params = videoSender.getParameters();
      if (params.encodings && params.encodings.length > 0) {
        params.encodings[0].maxBitrate = maxBitrate;
      } else {
        params.encodings = [{ maxBitrate }];
      }
      await videoSender.setParameters(params);
    } catch {
      // ignore unsupported bitrate constraint
    }
  }, []);

  const changeScreenShareQuality = useCallback(
    async (quality: ScreenShareQuality): Promise<{ ok: boolean; requiresPro?: boolean }> => {
      const preset = SCREEN_SHARE_PRESETS[quality];
      if (!preset || preset.requiresPro) {
        return { ok: false, requiresPro: true };
      }

      setScreenShareQuality(quality);
      setActiveCall((prev) => (prev ? { ...prev, screenShareQuality: quality } : null));

      if (screenTrackRef.current) {
        try {
          await screenTrackRef.current.applyConstraints({
            width: { ideal: preset.width },
            height: { ideal: preset.height },
            frameRate: { ideal: preset.frameRate },
          });
        } catch {
          // ignore unsupported runtime constraint adjustment
        }
        await applyScreenSenderBitrate(pcRef.current, preset.maxBitrate);
      }

      return { ok: true };
    },
    [applyScreenSenderBitrate]
  );

  const toggleScreenShare = useCallback(
    async (qualityOverride?: ScreenShareQuality): Promise<{ ok: boolean; requiresPro?: boolean }> => {
      if (isScreenSharing) {
        await stopScreenShare();
        return { ok: true };
      }

      const selectedQuality = qualityOverride || screenShareQuality;
      const preset = SCREEN_SHARE_PRESETS[selectedQuality];
      if (!preset || preset.requiresPro) {
        return { ok: false, requiresPro: true };
      }

      const current = activeCallRef.current;
      const pc = pcRef.current;
      const stream = localStreamRef.current;
      if (!current || !stream || !navigator.mediaDevices?.getDisplayMedia) {
        return { ok: false };
      }

      try {
        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            width: { ideal: preset.width },
            height: { ideal: preset.height },
            frameRate: { ideal: preset.frameRate },
          },
          audio: false,
        });
        const screenTrack = displayStream.getVideoTracks()[0];
        if (!screenTrack) return { ok: false };

        screenTrackRef.current = screenTrack;
        screenTrack.onended = () => {
          void stopScreenShare();
        };

        // Stop/remove old local video tracks before inserting screen track
        stream.getVideoTracks().forEach((old) => {
          stream.removeTrack(old);
          old.stop();
        });
        stream.addTrack(screenTrack);

        if (pc) {
          const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
          if (videoSender) {
            await videoSender.replaceTrack(screenTrack);
          } else {
            pc.addTrack(screenTrack, stream);
            await renegotiate(pc, current.callId, current.peer.id);
          }
          await applyScreenSenderBitrate(pc, preset.maxBitrate);
        }

        setScreenShareQuality(selectedQuality);
        setIsScreenSharing(true);
        setActiveCall((prev) =>
          prev ? { ...prev, isScreenSharing: true, screenShareQuality: selectedQuality } : null
        );
        setLocalStream(new MediaStream(stream.getTracks()));
        return { ok: true };
      } catch {
        // user cancelled display picker or browser denied
        return { ok: false };
      }
    },
    [applyScreenSenderBitrate, isScreenSharing, renegotiate, screenShareQuality, stopScreenShare]
  );

  const handleSignalingEvent = useCallback(
    async (evt: WsEnvelope) => {
      const p = evt.payload || {};

      if (evt.type === 'call:incoming') {
        const caller = p.caller as UserProfile;
        const callId = String(p.callId);
        const callType = p.callType === 'video' ? 'video' : 'audio';
        setActiveCall({
          callId,
          peer: caller,
          direction: 'incoming',
          type: callType,
          status: 'ringing',
          startedAt: Date.now(),
        });
        return;
      }

      if (evt.type === 'call:unavailable' || evt.type === 'call:error') {
        cleanupMediaAndPc();
        setActiveCall((prev) =>
          prev
            ? {
                ...prev,
                status: 'failed',
                errorMessage: String(p.reason || 'Não foi possível completar a chamada.'),
              }
            : null
        );
        onCallEnded?.();
        return;
      }

      if (evt.type === 'call:accepted') {
        clearRingTimer();
        const current = activeCallRef.current;
        if (!current) return;
        setActiveCall((prev) => (prev ? { ...prev, status: 'connecting' } : null));
        const pc = createPeerConnection(current.callId, current.peer.id);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendFrame('call:offer', {
          callId: current.callId,
          targetUserId: current.peer.id,
          sdp: offer,
        });
        return;
      }

      if (evt.type === 'call:offer') {
        clearRingTimer();
        const current = activeCallRef.current;
        if (!current) return;
        const pc = pcRef.current || createPeerConnection(current.callId, current.peer.id);
        if (pc.signalingState === 'have-local-offer') {
          try {
            await pc.setLocalDescription({ type: 'rollback' });
          } catch {
            // ignore rollback error on older implementations
          }
        }
        await pc.setRemoteDescription(new RTCSessionDescription(p.sdp as RTCSessionDescriptionInit));
        for (const cand of pendingIceRef.current) {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        }
        pendingIceRef.current = [];
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendFrame('call:answer', {
          callId: current.callId,
          targetUserId: current.peer.id,
          sdp: answer,
        });
        return;
      }

      if (evt.type === 'call:answer') {
        clearRingTimer();
        const pc = pcRef.current;
        if (!pc || pc.signalingState !== 'have-local-offer') return;
        await pc.setRemoteDescription(new RTCSessionDescription(p.sdp as RTCSessionDescriptionInit));
        for (const cand of pendingIceRef.current) {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        }
        pendingIceRef.current = [];
        return;
      }

      if (evt.type === 'call:ice-candidate') {
        const cand = p.candidate as RTCIceCandidateInit | undefined;
        if (!cand) return;
        const pc = pcRef.current;
        if (pc && pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        } else {
          pendingIceRef.current.push(cand);
        }
        return;
      }

      if (evt.type === 'call:declined' || evt.type === 'call:hangup') {
        cleanupMediaAndPc();
        setActiveCall(null);
        onCallEnded?.();
      }
    },
    [cleanupMediaAndPc, clearRingTimer, createPeerConnection, onCallEnded, sendFrame]
  );

  useEffect(() => {
    return () => cleanupMediaAndPc();
  }, [cleanupMediaAndPc]);

  return {
    activeCall,
    localStream,
    remoteStream,
    micMuted,
    cameraOff,
    isScreenSharing,
    screenShareQuality,
    startCall,
    acceptIncomingCall,
    declineIncomingCall,
    hangupCall,
    dismissCallOverlay,
    toggleMic,
    toggleCamera,
    switchCamera,
    toggleScreenShare,
    changeScreenShareQuality,
    handleSignalingEvent,
  };
}
