import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { mpcAudio } from '../engine/audioEngine';
import {
  barDurationSec,
  computeBarProgress,
  computeExactLoopFrames,
  nextBarBoundaryTime,
  type LiveLoopCaptureSource,
  type LiveLoopLengthBars,
  type LiveLoopRecMode,
} from '../engine/liveLoop';
import {
  createInitialCircleLoops,
  extractRadialWaveformPeaks,
  resolveCircleEffectiveGain,
  resolveCircleTapAction,
  type CircleLoopSlot,
} from '../engine/circleLooper';

export interface UseCircleLooperParams {
  ensureAudioReady: () => boolean;
  bpmRef: React.MutableRefObject<number>;
  isPlayingRef: React.MutableRefObject<boolean>;
  mainMetronomeOnRef: React.MutableRefObject<boolean>;
  barAnchorAudioTimeRef: React.MutableRefObject<number | null>;
  selectedUsbInputId: string;
  notify: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

export function useCircleLooper({
  ensureAudioReady,
  bpmRef,
  isPlayingRef,
  mainMetronomeOnRef,
  barAnchorAudioTimeRef,
  selectedUsbInputId,
  notify,
}: UseCircleLooperParams) {
  const [circles, setCircles] = useState<CircleLoopSlot[]>(() => createInitialCircleLoops(4, 'all'));
  const circlesRef = useRef<CircleLoopSlot[]>(circles);
  const [selectedCircleId, setSelectedCircleId] = useState<string>('L01');
  const [captureSource, setCaptureSource] = useState<LiveLoopCaptureSource>('all');
  const [loopBars, setLoopBars] = useState<LiveLoopLengthBars>(4);
  const [tapMode, setTapMode] = useState<LiveLoopRecMode>('replace');
  const [waitForInput, setWaitForInput] = useState<boolean>(true);
  const [metronomeOn, setMetronomeOn] = useState<boolean>(true);
  const [looperBeat, setLooperBeat] = useState<number>(1);

  const tokenCounterRef = useRef<number>(1);
  const deadlineTimersRef = useRef<Map<string, number>>(new Map());
  const lockedBpmRef = useRef<Map<string, number>>(new Map());
  const captureReadyRef = useRef<Set<string>>(new Set());
  const committingRef = useRef<Set<string>>(new Set());
  const undoBuffersRef = useRef<Map<string, AudioBuffer>>(new Map());

  /** Independent looper bar anchor (never forces the sequencer to start). */
  const looperAnchorTimeRef = useRef<number | null>(null);
  const nextClickBeatIndexRef = useRef<number>(0);
  const metronomeOnRef = useRef<boolean>(metronomeOn);
  useEffect(() => {
    metronomeOnRef.current = metronomeOn;
  }, [metronomeOn]);

  const publishCircles = useCallback((next: CircleLoopSlot[]) => {
    circlesRef.current = next;
    setCircles(next);
  }, []);

  const updateSlot = useCallback(
    (circleId: string, updater: (slot: CircleLoopSlot) => CircleLoopSlot) => {
      const next = circlesRef.current.map((slot) => (slot.id === circleId ? updater(slot) : slot));
      publishCircles(next);
      return next;
    },
    [publishCircles],
  );

  const syncAllCircleGains = useCallback((list: CircleLoopSlot[]) => {
    const anySoloed = list.some((c) => c.hasAudio && c.solo);
    for (const c of list) {
      if (mpcAudio.isCircleLoopPlaying(c.id)) {
        mpcAudio.setCircleLoopGain(c.id, resolveCircleEffectiveGain(c, anySoloed));
      }
    }
  }, []);

  const clearDeadline = useCallback((circleId?: string) => {
    if (circleId) {
      const id = deadlineTimersRef.current.get(circleId);
      if (id !== undefined) {
        window.clearTimeout(id);
        deadlineTimersRef.current.delete(circleId);
      }
      return;
    }
    deadlineTimersRef.current.forEach((id) => window.clearTimeout(id));
    deadlineTimersRef.current.clear();
  }, []);

  const getActiveBarAnchor = useCallback(
    (now: number): number => {
      if (isPlayingRef.current && barAnchorAudioTimeRef.current !== null) {
        return barAnchorAudioTimeRef.current;
      }
      if (looperAnchorTimeRef.current === null) {
        looperAnchorTimeRef.current = now + 0.04;
        nextClickBeatIndexRef.current = 0;
      }
      return looperAnchorTimeRef.current;
    },
    [barAnchorAudioTimeRef, isPlayingRef],
  );

  const commitCircleCapture = useCallback(
    async (circleId: string) => {
      const slot = circlesRef.current.find((c) => c.id === circleId);
      if (!slot || slot.status !== 'recording' || committingRef.current.has(circleId)) return;

      clearDeadline(circleId);
      const claimToken = ++tokenCounterRef.current;
      committingRef.current.add(circleId);
      captureReadyRef.current.delete(circleId);

      const lockedBpm = lockedBpmRef.current.get(circleId) ?? bpmRef.current;
      const loopStartAt = slot.loopStartAt ?? 0;
      const fullLoopSec = barDurationSec(lockedBpm) * slot.lengthBars;
      const stopAt = slot.transitionAt;
      const requestedBars: LiveLoopLengthBars =
        slot.lengthBars > 0 && (stopAt === undefined || stopAt - loopStartAt >= fullLoopSec - 1e-3)
          ? slot.lengthBars
          : 0;

      updateSlot(circleId, (s) => ({ ...s, token: claimToken }));
      const previousBuffer = mpcAudio.getCircleLoopBuffer(circleId);

      try {
        if (slot.isOverdub) {
          const overdub = await mpcAudio.finishCircleLoopOverdub(circleId, { bpm: lockedBpm });
          if (circlesRef.current.find((c) => c.id === circleId)?.token !== claimToken) {
            return;
          }
          undoBuffersRef.current.set(circleId, overdub.previousBuffer);
          const peaks = extractRadialWaveformPeaks(overdub.buffer.getChannelData(0));
          const barSec = barDurationSec(lockedBpm);
          const ovdBars = overdub.bars;
          const ovdClosingAt = loopStartAt + ovdBars * barSec;
          const nowSec = mpcAudio.ctx?.currentTime ?? ovdClosingAt;
          const launchAt = nowSec + 0.008;
          const elapsed = Math.max(0, launchAt - loopStartAt);
          const phaseOffsetSec = overdub.buffer.duration > 0.05 ? elapsed % overdub.buffer.duration : 0;

          const nextList = updateSlot(circleId, (s) => ({
            ...s,
            status: 'playing',
            hasAudio: true,
            isOverdub: false,
            canUndoOverdub: true,
            recordedBars: ovdBars,
            recordedBpm: lockedBpm,
            waveformPeaks: peaks,
            progress: computeBarProgress(nowSec, ovdClosingAt, barSec, Math.max(1, ovdBars)),
            transitionAt: undefined,
            loopStartAt: ovdClosingAt,
            token: claimToken,
          }));
          const updatedSlot = nextList.find((c) => c.id === circleId)!;
          const anySoloed = nextList.some((c) => c.hasAudio && c.solo);
          mpcAudio.startCircleLoop(circleId, resolveCircleEffectiveGain(updatedSlot, anySoloed), launchAt, {
            loopBpm: lockedBpm,
            phaseOffsetSec,
          });
          notify(`Overdub layered on ${updatedSlot.name}.`, 'success');
          return;
        }

        const { buffer, bars } = await mpcAudio.finishCircleLoopCapture(circleId, {
          bpm: lockedBpm,
          requestedBars,
        });
        if (circlesRef.current.find((c) => c.id === circleId)?.token !== claimToken) {
          if (previousBuffer) mpcAudio.setCircleLoopBuffer(circleId, previousBuffer);
          else mpcAudio.setCircleLoopBuffer(circleId, null);
          return;
        }

        undoBuffersRef.current.delete(circleId);
        const peaks = extractRadialWaveformPeaks(buffer.getChannelData(0));
        const barSec = barDurationSec(lockedBpm);
        const closingDownbeatAt = loopStartAt + bars * barSec;
        const nowSec = mpcAudio.ctx?.currentTime ?? closingDownbeatAt;
        const phaseOffsetSec =
          buffer.duration > 0.05 ? Math.max(0, nowSec - closingDownbeatAt) % buffer.duration : 0;
        const launchAt = nowSec + 0.008;

        const nextList = updateSlot(circleId, (s) => ({
          ...s,
          status: 'playing',
          hasAudio: true,
          isOverdub: false,
          canUndoOverdub: false,
          recordedBars: bars,
          recordedBpm: lockedBpm,
          waveformPeaks: peaks,
          progress: computeBarProgress(nowSec, closingDownbeatAt, barSec, Math.max(1, bars)),
          transitionAt: undefined,
          loopStartAt: closingDownbeatAt,
          token: claimToken,
        }));
        const updatedSlot = nextList.find((c) => c.id === circleId)!;
        const anySoloed = nextList.some((c) => c.hasAudio && c.solo);
        mpcAudio.startCircleLoop(circleId, resolveCircleEffectiveGain(updatedSlot, anySoloed), launchAt, {
          loopBpm: lockedBpm,
          phaseOffsetSec,
        });
        notify(
          `Loop captured on ${updatedSlot.name} (${bars} bar${bars === 1 ? '' : 's'}).`,
          'success',
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Could not finish circle loop capture.';
        if (circlesRef.current.find((c) => c.id === circleId)?.token === claimToken) {
          mpcAudio.cancelLiveLoopCapture();
          if (slot.isOverdub) {
            const stillPlaying = mpcAudio.isCircleLoopPlaying(circleId);
            updateSlot(circleId, (s) => ({
              ...s,
              status: stillPlaying ? 'playing' : 'stopped',
              isOverdub: false,
              transitionAt: undefined,
              progress: stillPlaying ? s.progress : 0,
              token: claimToken,
            }));
          } else {
            updateSlot(circleId, (s) => ({
              ...s,
              status: s.hasAudio ? 'stopped' : 'empty',
              isOverdub: false,
              transitionAt: undefined,
              progress: 0,
              token: claimToken,
            }));
          }
          notify(message, 'error');
        }
      } finally {
        committingRef.current.delete(circleId);
      }
    },
    [bpmRef, clearDeadline, notify, updateSlot],
  );

  const scheduleDeadline = useCallback(
    (circleId: string, token: number, targetEndAtAudioSec: number) => {
      clearDeadline(circleId);
      const nowSec = mpcAudio.ctx?.currentTime ?? targetEndAtAudioSec;
      const delayMs = Math.max(50, Math.round((targetEndAtAudioSec - nowSec) * 1000));
      const timerId = window.setTimeout(() => {
        deadlineTimersRef.current.delete(circleId);
        const cur = circlesRef.current.find((c) => c.id === circleId);
        if (!cur || cur.token !== token) return;
        const now = mpcAudio.ctx?.currentTime ?? 0;
        if (cur.status === 'armed' && cur.loopStartAt !== undefined && now >= cur.loopStartAt) {
          updateSlot(circleId, (s) => ({
            ...s,
            status: 'recording',
            transitionAt: undefined,
            progress: 0,
          }));
        }
        if (circlesRef.current.find((c) => c.id === circleId)?.status === 'recording') {
          void commitCircleCapture(circleId);
        }
      }, delayMs);
      deadlineTimersRef.current.set(circleId, timerId);
    },
    [clearDeadline, commitCircleCapture, updateSlot],
  );

  const startOverdubOnCircle = useCallback(
    (slot: CircleLoopSlot) => {
      const ctx = mpcAudio.ctx;
      if (!ctx) return;
      const loopBuffer = mpcAudio.getCircleLoopBuffer(slot.id);
      if (!slot.hasAudio || !loopBuffer) {
        notify(`${slot.name} has no loop to overdub yet.`, 'info');
        return;
      }
      const busy =
        committingRef.current.size > 0 ||
        circlesRef.current.some((c) => c.id !== slot.id && (c.status === 'armed' || c.status === 'recording'));
      if (busy || mpcAudio.isLiveLoopCaptureActive()) {
        notify('Another loop is already recording. Tap it to finish or press Stop Loops.', 'info');
        return;
      }

      const now = ctx.currentTime;
      const lockedBpm = bpmRef.current;
      const existingBars = Math.max(1, slot.recordedBars || 1);
      const anchor = getActiveBarAnchor(now);
      const external = captureSource === 'mic' || captureSource === 'usb';
      const targetStartAt = nextBarBoundaryTime(
        now,
        slot.loopStartAt ?? anchor,
        lockedBpm,
        4 * existingBars,
        external ? 0.3 : 0.05,
      );
      const token = ++tokenCounterRef.current;
      lockedBpmRef.current.set(slot.id, lockedBpm);
      captureReadyRef.current.delete(slot.id);

      // Make sure the existing loop plays underneath while overdubbing (without starting the sequencer!)
      if (!mpcAudio.isCircleLoopPlaying(slot.id)) {
        const anySoloed = circlesRef.current.some((c) => c.hasAudio && c.solo);
        mpcAudio.startCircleLoop(slot.id, resolveCircleEffectiveGain(slot, anySoloed), targetStartAt, {
          loopBpm: slot.recordedBpm || lockedBpm,
        });
      }

      updateSlot(slot.id, (s) => ({
        ...s,
        status: 'armed',
        lengthBars: existingBars as LiveLoopLengthBars,
        captureSource,
        isOverdub: true,
        transitionAt: targetStartAt,
        loopStartAt: targetStartAt,
        progress: 0,
        token,
      }));
      scheduleDeadline(slot.id, token, targetStartAt + barDurationSec(lockedBpm) * existingBars + 0.14);

      mpcAudio
        .startLiveLoopCapture(captureSource, {
          startAtTime: targetStartAt,
          deviceId: selectedUsbInputId || undefined,
        })
        .then(() => {
          if (circlesRef.current.find((c) => c.id === slot.id)?.token === token) {
            captureReadyRef.current.add(slot.id);
          } else {
            mpcAudio.cancelLiveLoopCapture();
          }
        })
        .catch((err: unknown) => {
          if (circlesRef.current.find((c) => c.id === slot.id)?.token !== token) return;
          clearDeadline(slot.id);
          const stillPlaying = mpcAudio.isCircleLoopPlaying(slot.id);
          updateSlot(slot.id, (s) => ({
            ...s,
            status: stillPlaying ? 'playing' : 'stopped',
            isOverdub: false,
            transitionAt: undefined,
            token: ++tokenCounterRef.current,
          }));
          const e = err as { name?: string; message?: string };
          const denied = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
          notify(
            denied
              ? `${captureSource === 'usb' ? 'USB audio input' : 'Microphone'} permission denied.`
              : e?.message || 'Could not start overdub capture.',
            'error',
          );
        });

      notify(`Overdub armed on ${slot.name}: layering starts at the next loop downbeat.`, 'info');
    },
    [
      bpmRef,
      captureSource,
      clearDeadline,
      getActiveBarAnchor,
      notify,
      scheduleDeadline,
      selectedUsbInputId,
      updateSlot,
    ],
  );

  const tapCircle = useCallback(
    (circleId: string) => {
      setSelectedCircleId(circleId);
      if (!ensureAudioReady()) {
        notify('Audio engine unavailable.', 'error');
        return;
      }
      mpcAudio.unlockFromGesture();
      const ctx = mpcAudio.ctx;
      if (!ctx) return;

      const slot = circlesRef.current.find((c) => c.id === circleId);
      if (!slot) return;

      const now = ctx.currentTime;
      const bpmNow = bpmRef.current;

      const action = resolveCircleTapAction(slot.status, slot.hasAudio, tapMode);
      switch (action) {
        case 'arm-record': {
          const busy =
            committingRef.current.size > 0 ||
            circlesRef.current.some((c) => c.id !== circleId && (c.status === 'armed' || c.status === 'recording'));
          if (busy || mpcAudio.isLiveLoopCaptureActive()) {
            notify('Another loop is recording. Tap it to finish or press Stop Loops.', 'info');
            return;
          }

          // Never auto-start the sequencer! Start our independent looper clock + metronome instead.
          const anyCircleLoopPlaying = circlesRef.current.some((c) => c.status === 'playing');
          if (!anyCircleLoopPlaying && !isPlayingRef.current) {
            looperAnchorTimeRef.current = now + 0.04;
            nextClickBeatIndexRef.current = 0;
          }
          const anchor = getActiveBarAnchor(now);
          const lockedBpm = bpmNow;
          const token = ++tokenCounterRef.current;
          lockedBpmRef.current.set(circleId, lockedBpm);
          captureReadyRef.current.delete(circleId);
          const maxBars = loopBars > 0 ? loopBars : 32;

          if (waitForInput) {
            // Wait for Pad, Keyboard, Synth, or Mic/USB audio onset while the metronome ticks!
            updateSlot(circleId, (s) => ({
              ...s,
              status: 'armed',
              lengthBars: loopBars,
              captureSource,
              isOverdub: false,
              progress: 0,
              transitionAt: undefined,
              loopStartAt: undefined,
              token,
            }));

            mpcAudio
              .startLiveLoopCapture(captureSource, {
                startAtTime: now,
                deviceId: selectedUsbInputId || undefined,
                waitForInput: true,
                onInputTriggered: (actualStartSec) => {
                  const current = circlesRef.current.find((c) => c.id === circleId);
                  if (!current || current.token !== token || current.status !== 'armed') return;
                  // Align looper metronome Beat 1 to the user's first hit when no other loop is playing
                  if (!circlesRef.current.some((c) => c.status === 'playing') && !isPlayingRef.current) {
                    looperAnchorTimeRef.current = actualStartSec;
                    nextClickBeatIndexRef.current = 1; // Beat 0 is the hit that just landed
                  }
                  updateSlot(circleId, (s) => ({
                    ...s,
                    status: 'recording',
                    loopStartAt: actualStartSec,
                    transitionAt: undefined,
                    progress: 0,
                  }));
                  scheduleDeadline(
                    circleId,
                    token,
                    actualStartSec + barDurationSec(lockedBpm) * maxBars + 0.14,
                  );
                },
              })
              .then(() => {
                if (circlesRef.current.find((c) => c.id === circleId)?.token === token) {
                  captureReadyRef.current.add(circleId);
                } else {
                  mpcAudio.cancelLiveLoopCapture();
                }
              })
              .catch((err: unknown) => {
                if (circlesRef.current.find((c) => c.id === circleId)?.token !== token) return;
                clearDeadline(circleId);
                updateSlot(circleId, (s) => ({
                  ...s,
                  status: s.hasAudio ? 'stopped' : 'empty',
                  isOverdub: false,
                  transitionAt: undefined,
                  loopStartAt: undefined,
                  progress: 0,
                  token: ++tokenCounterRef.current,
                }));
                const e = err as { name?: string; message?: string };
                const denied = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
                notify(
                  denied
                    ? `${captureSource === 'usb' ? 'USB audio input' : 'Microphone'} permission denied.`
                    : e?.message || 'Could not start loop recording.',
                  'error',
                );
              });

            notify(
              `${slot.name} waiting for input — play a Pad, Key, or Audio on the metronome beat.`,
              'info',
            );
            return;
          }

          // Next-Bar quantized mode (still does NOT start the sequencer!)
          const external = captureSource === 'mic' || captureSource === 'usb';
          const targetStartAt = nextBarBoundaryTime(
            now,
            anchor,
            lockedBpm,
            4,
            external ? 0.3 : 0.05,
          );

          updateSlot(circleId, (s) => ({
            ...s,
            status: 'armed',
            lengthBars: loopBars,
            captureSource,
            isOverdub: false,
            progress: 0,
            transitionAt: targetStartAt,
            loopStartAt: targetStartAt,
            token,
          }));

          scheduleDeadline(circleId, token, targetStartAt + barDurationSec(lockedBpm) * maxBars + 0.14);

          mpcAudio
            .startLiveLoopCapture(captureSource, {
              startAtTime: targetStartAt,
              deviceId: selectedUsbInputId || undefined,
            })
            .then(() => {
              if (circlesRef.current.find((c) => c.id === circleId)?.token === token) {
                captureReadyRef.current.add(circleId);
              } else {
                mpcAudio.cancelLiveLoopCapture();
              }
            })
            .catch((err: unknown) => {
              if (circlesRef.current.find((c) => c.id === circleId)?.token !== token) return;
              clearDeadline(circleId);
              updateSlot(circleId, (s) => ({
                ...s,
                status: s.hasAudio ? 'stopped' : 'empty',
                isOverdub: false,
                transitionAt: undefined,
                progress: 0,
                token: ++tokenCounterRef.current,
              }));
              const e = err as { name?: string; message?: string };
              const denied = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
              notify(
                denied
                  ? `${captureSource === 'usb' ? 'USB audio input' : 'Microphone'} permission denied.`
                  : e?.message || 'Could not start loop recording.',
                'error',
              );
            });

          notify(`Armed ${slot.name}: recording starts on the next bar.`, 'info');
          return;
        }
        case 'arm-overdub': {
          startOverdubOnCircle(slot);
          return;
        }
        case 'cancel-arm': {
          tokenCounterRef.current += 1;
          clearDeadline(circleId);
          mpcAudio.cancelLiveLoopCapture();
          captureReadyRef.current.delete(circleId);
          lockedBpmRef.current.delete(circleId);
          if (slot.isOverdub) {
            const stillPlaying = mpcAudio.isCircleLoopPlaying(circleId);
            updateSlot(circleId, (s) => ({
              ...s,
              status: stillPlaying ? 'playing' : 'stopped',
              isOverdub: false,
              transitionAt: undefined,
              token: ++tokenCounterRef.current,
            }));
          } else {
            updateSlot(circleId, (s) => ({
              ...s,
              status: s.hasAudio ? 'stopped' : 'empty',
              isOverdub: false,
              transitionAt: undefined,
              loopStartAt: undefined,
              progress: 0,
              token: ++tokenCounterRef.current,
            }));
          }
          return;
        }
        case 'finish-record': {
          if (slot.transitionAt !== undefined) return;
          const lockedBpm = lockedBpmRef.current.get(circleId) ?? bpmNow;
          const stopAt = nextBarBoundaryTime(now, slot.loopStartAt ?? now, lockedBpm);
          updateSlot(circleId, (s) => ({ ...s, transitionAt: stopAt }));
          scheduleDeadline(circleId, slot.token, stopAt + 0.14);
          notify(`${slot.name} closes on the next bar.`, 'info');
          return;
        }
        case 'toggle-stop': {
          const clockRunning =
            isPlayingRef.current ||
            circlesRef.current.some((c) => c.id !== circleId && c.status === 'playing');
          if (clockRunning) {
            const anchor = getActiveBarAnchor(now);
            const stopAt = nextBarBoundaryTime(now, anchor, bpmNow);
            mpcAudio.stopCircleLoop(circleId, stopAt);
            updateSlot(circleId, (s) => ({
              ...s,
              status: 'queued-stop',
              transitionAt: stopAt,
              token: ++tokenCounterRef.current,
            }));
          } else {
            mpcAudio.stopCircleLoop(circleId);
            updateSlot(circleId, (s) => ({
              ...s,
              status: 'stopped',
              progress: 0,
              transitionAt: undefined,
              token: ++tokenCounterRef.current,
            }));
          }
          return;
        }
        case 'toggle-start': {
          if (!mpcAudio.getCircleLoopBuffer(circleId)) return;
          const anySoloed = circlesRef.current.some((c) => c.hasAudio && c.solo);
          const effectiveGain = resolveCircleEffectiveGain(slot, anySoloed);
          const clockRunning =
            isPlayingRef.current || circlesRef.current.some((c) => c.status === 'playing');
          if (clockRunning) {
            const anchor = getActiveBarAnchor(now);
            const startAt = nextBarBoundaryTime(now, anchor, bpmNow);
            mpcAudio.startCircleLoop(circleId, effectiveGain, startAt, {
              loopBpm: slot.recordedBpm || bpmNow,
            });
            updateSlot(circleId, (s) => ({
              ...s,
              status: 'queued-start',
              transitionAt: startAt,
              loopStartAt: startAt,
              progress: 0,
              token: ++tokenCounterRef.current,
            }));
          } else {
            const startAt = now + 0.015;
            looperAnchorTimeRef.current = startAt;
            nextClickBeatIndexRef.current = 0;
            mpcAudio.startCircleLoop(circleId, effectiveGain, startAt, {
              loopBpm: slot.recordedBpm || bpmNow,
            });
            updateSlot(circleId, (s) => ({
              ...s,
              status: 'playing',
              transitionAt: undefined,
              loopStartAt: startAt,
              progress: 0,
              token: ++tokenCounterRef.current,
            }));
          }
          return;
        }
        case 'cancel-queue': {
          if (slot.status === 'queued-start') {
            mpcAudio.stopCircleLoop(circleId);
            updateSlot(circleId, (s) => ({
              ...s,
              status: 'stopped',
              progress: 0,
              transitionAt: undefined,
              token: ++tokenCounterRef.current,
            }));
          } else {
            const anchor = getActiveBarAnchor(now);
            const pendingStopAt = slot.transitionAt ?? 0;
            const relaunchAt =
              pendingStopAt > now + 0.02 ? pendingStopAt : nextBarBoundaryTime(now, anchor, bpmNow);
            const anySoloed = circlesRef.current.some((c) => c.hasAudio && c.solo);
            mpcAudio.startCircleLoop(circleId, resolveCircleEffectiveGain(slot, anySoloed), relaunchAt, {
              loopBpm: slot.recordedBpm || bpmNow,
            });
            updateSlot(circleId, (s) => ({
              ...s,
              status: 'playing',
              transitionAt: undefined,
              loopStartAt: relaunchAt,
              progress: 0,
              token: ++tokenCounterRef.current,
            }));
          }
          return;
        }
      }
    },
    [
      bpmRef,
      captureSource,
      clearDeadline,
      ensureAudioReady,
      getActiveBarAnchor,
      isPlayingRef,
      loopBars,
      notify,
      scheduleDeadline,
      selectedUsbInputId,
      startOverdubOnCircle,
      tapMode,
      updateSlot,
      waitForInput,
    ],
  );

  const armOverdubCircle = useCallback(
    (circleId: string) => {
      setSelectedCircleId(circleId);
      if (!ensureAudioReady()) return;
      mpcAudio.unlockFromGesture();
      const slot = circlesRef.current.find((c) => c.id === circleId);
      if (!slot) return;
      startOverdubOnCircle(slot);
    },
    [ensureAudioReady, startOverdubOnCircle],
  );

  const undoCircleOverdub = useCallback(
    (circleId: string) => {
      const previous = undoBuffersRef.current.get(circleId);
      const slot = circlesRef.current.find((c) => c.id === circleId);
      if (!previous || !slot) {
        notify(`Nothing to undo on ${circleId}.`, 'info');
        return;
      }
      if (slot.status === 'armed' || slot.status === 'recording' || committingRef.current.has(circleId)) {
        notify('Finish or cancel recording before undoing.', 'info');
        return;
      }
      undoBuffersRef.current.delete(circleId);
      mpcAudio.setCircleLoopBuffer(circleId, previous);
      const peaks = extractRadialWaveformPeaks(previous.getChannelData(0));
      const nextList = updateSlot(circleId, (s) => ({
        ...s,
        canUndoOverdub: false,
        waveformPeaks: peaks,
      }));
      const ctx = mpcAudio.ctx;
      if (ctx && slot.status === 'playing' && mpcAudio.isCircleLoopPlaying(circleId)) {
        const nowSec = ctx.currentTime;
        const phaseOffsetSec =
          previous.duration > 0.05 ? Math.max(0, nowSec - (slot.loopStartAt ?? nowSec)) % previous.duration : 0;
        const anySoloed = nextList.some((c) => c.hasAudio && c.solo);
        mpcAudio.startCircleLoop(circleId, resolveCircleEffectiveGain(slot, anySoloed), nowSec + 0.008, {
          loopBpm: slot.recordedBpm || bpmRef.current,
          phaseOffsetSec,
        });
      }
      notify(`Overdub undone on ${slot.name}.`, 'success');
    },
    [bpmRef, notify, updateSlot],
  );

  const clearCircle = useCallback(
    (circleId: string) => {
      if (committingRef.current.has(circleId)) {
        notify('Loop is still finalizing — try again in a moment.', 'info');
        return;
      }
      const slot = circlesRef.current.find((c) => c.id === circleId);
      if (!slot) return;
      if (slot.status === 'armed' || slot.status === 'recording') {
        tokenCounterRef.current += 1;
        clearDeadline(circleId);
        mpcAudio.cancelLiveLoopCapture();
      }
      captureReadyRef.current.delete(circleId);
      lockedBpmRef.current.delete(circleId);
      undoBuffersRef.current.delete(circleId);
      mpcAudio.setCircleLoopBuffer(circleId, null);

      const nextList = updateSlot(circleId, (s) => ({
        ...s,
        status: 'empty',
        hasAudio: false,
        recordedBars: 0,
        recordedBpm: 0,
        progress: 0,
        isOverdub: false,
        canUndoOverdub: false,
        solo: false,
        muted: false,
        transitionAt: undefined,
        loopStartAt: undefined,
        waveformPeaks: [],
        token: ++tokenCounterRef.current,
      }));
      syncAllCircleGains(nextList);
      notify(`${slot.name} cleared.`, 'info');
    },
    [clearDeadline, notify, syncAllCircleGains, updateSlot],
  );

  const updateCircle = useCallback(
    (
      circleId: string,
      patch: Partial<Pick<CircleLoopSlot, 'name' | 'color' | 'volume' | 'muted' | 'solo'>>,
    ) => {
      const nextList = updateSlot(circleId, (s) => ({
        ...s,
        ...patch,
      }));
      if ('volume' in patch || 'muted' in patch || 'solo' in patch) {
        syncAllCircleGains(nextList);
      }
    },
    [syncAllCircleGains, updateSlot],
  );

  const playAllCircles = useCallback(() => {
    if (!ensureAudioReady()) return;
    mpcAudio.unlockFromGesture();
    const ctx = mpcAudio.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const bpmNow = bpmRef.current;
    const recorded = circlesRef.current.filter((c) => c.hasAudio && c.status === 'stopped');
    if (recorded.length === 0) return;

    const clockRunning =
      isPlayingRef.current || circlesRef.current.some((c) => c.status === 'playing');
    const anchor = getActiveBarAnchor(now);
    const startAt = clockRunning ? nextBarBoundaryTime(now, anchor, bpmNow) : now + 0.015;
    if (!clockRunning) {
      looperAnchorTimeRef.current = startAt;
      nextClickBeatIndexRef.current = 0;
    }
    const nextStatus = clockRunning ? 'queued-start' : 'playing';
    const anySoloed = circlesRef.current.some((c) => c.hasAudio && c.solo);

    const nextList = circlesRef.current.map((c) => {
      if (!c.hasAudio || c.status !== 'stopped') return c;
      mpcAudio.startCircleLoop(c.id, resolveCircleEffectiveGain(c, anySoloed), startAt, {
        loopBpm: c.recordedBpm || bpmNow,
      });
      return {
        ...c,
        status: nextStatus as CircleLoopSlot['status'],
        transitionAt: nextStatus === 'queued-start' ? startAt : undefined,
        loopStartAt: startAt,
        progress: 0,
        token: ++tokenCounterRef.current,
      };
    });
    publishCircles(nextList);
  }, [bpmRef, ensureAudioReady, getActiveBarAnchor, isPlayingRef, publishCircles]);

  const stopAllCircles = useCallback(
    (silent = false) => {
      const hadCapture = circlesRef.current.some((c) => c.status === 'armed' || c.status === 'recording');
      tokenCounterRef.current += 1;
      clearDeadline();
      if (hadCapture) {
        mpcAudio.cancelLiveLoopCapture();
      }
      captureReadyRef.current.clear();
      lockedBpmRef.current.clear();
      looperAnchorTimeRef.current = null;
      nextClickBeatIndexRef.current = 0;
      setLooperBeat(1);
      mpcAudio.stopAllCircleLoops();

      let changed = false;
      const nextList = circlesRef.current.map((c) => {
        if (c.status === 'empty' || c.status === 'stopped') return c;
        changed = true;
        return {
          ...c,
          status: (c.hasAudio ? 'stopped' : 'empty') as CircleLoopSlot['status'],
          isOverdub: false,
          progress: 0,
          transitionAt: undefined,
          loopStartAt: c.hasAudio ? c.loopStartAt : undefined,
          token: tokenCounterRef.current,
        };
      });
      if (changed) {
        publishCircles(nextList);
        if (!silent) notify('All loop circles stopped.', 'info');
      }
    },
    [clearDeadline, notify, publishCircles],
  );

  const clearAllCircles = useCallback(() => {
    tokenCounterRef.current += 1;
    clearDeadline();
    if (circlesRef.current.some((c) => c.status === 'armed' || c.status === 'recording')) {
      mpcAudio.cancelLiveLoopCapture();
    }
    captureReadyRef.current.clear();
    lockedBpmRef.current.clear();
    undoBuffersRef.current.clear();
    looperAnchorTimeRef.current = null;
    nextClickBeatIndexRef.current = 0;
    setLooperBeat(1);
    mpcAudio.clearAllCircleLoops();
    publishCircles(createInitialCircleLoops(loopBars, captureSource));
    notify('All 16 loop circles cleared.', 'info');
  }, [captureSource, clearDeadline, loopBars, notify, publishCircles]);

  const hasActiveCircles = useMemo(
    () =>
      circles.some(
        (c) =>
          c.status === 'armed' ||
          c.status === 'recording' ||
          c.status === 'playing' ||
          c.status === 'queued-start' ||
          c.status === 'queued-stop',
      ),
    [circles],
  );

  // Dedicated standalone looper metronome (sample-accurate Web Audio click that NEVER bleeds into recordings!)
  useEffect(() => {
    if (!hasActiveCircles) {
      setLooperBeat(1);
      return;
    }
    const LOOKAHEAD_SEC = 0.12;
    const id = window.setInterval(() => {
      const ctx = mpcAudio.ctx;
      if (!ctx) return;
      const now = ctx.currentTime;
      const bpm = Math.max(30, bpmRef.current || 92);
      const beatSec = 60 / bpm;

      if (looperAnchorTimeRef.current === null) {
        looperAnchorTimeRef.current = now + 0.04;
        nextClickBeatIndexRef.current = 0;
      }
      const anchor = looperAnchorTimeRef.current;

      // Update live beat indicator (1..4)
      const elapsed = Math.max(0, now - anchor);
      const beatNum = (Math.floor(elapsed / beatSec) % 4) + 1;
      setLooperBeat((prev) => (prev === beatNum ? prev : beatNum));

      // Skip scheduling duplicate clicks if main sequencer transport + main metronome are already ticking
      const mainAlreadyClicking = isPlayingRef.current && mainMetronomeOnRef.current;
      if (!metronomeOnRef.current || mainAlreadyClicking) {
        // Keep beat index caught up so toggling Click back ON resumes in phase without bursting
        nextClickBeatIndexRef.current = Math.max(0, Math.ceil((now - anchor) / beatSec));
        return;
      }

      // Catch up if tab was backgrounded so we never burst clicks
      const minIndex = Math.max(0, Math.floor((now - anchor) / beatSec));
      if (nextClickBeatIndexRef.current < minIndex) {
        nextClickBeatIndexRef.current = minIndex;
      }

      while (anchor + nextClickBeatIndexRef.current * beatSec <= now + LOOKAHEAD_SEC) {
        const beatIdx = nextClickBeatIndexRef.current;
        const when = anchor + beatIdx * beatSec;
        if (when >= now - 0.015) {
          mpcAudio.triggerMetronomeClick(beatIdx % 4 === 0, Math.max(now, when));
        }
        nextClickBeatIndexRef.current += 1;
      }
    }, 25);

    return () => window.clearInterval(id);
  }, [bpmRef, hasActiveCircles, isPlayingRef, mainMetronomeOnRef]);

  // Smooth 50ms progress ring & bar-boundary transition ticker
  useEffect(() => {
    if (!hasActiveCircles) return;
    const id = window.setInterval(() => {
      const ctx = mpcAudio.ctx;
      if (!ctx) return;
      const now = ctx.currentTime;
      const sampleRate = ctx.sampleRate;
      const toCommit: string[] = [];
      let changed = false;

      const nextList = circlesRef.current.map((slot) => {
        const lockedBpm = lockedBpmRef.current.get(slot.id) ?? (slot.recordedBpm || bpmRef.current);
        const barSec = barDurationSec(lockedBpm);

        // Next-bar armed mode transitions when loopStartAt arrives (wait-for-input keeps loopStartAt undefined until audio arrives)
        if (slot.status === 'armed' && slot.loopStartAt !== undefined && now >= slot.loopStartAt) {
          changed = true;
          return {
            ...slot,
            status: 'recording' as const,
            transitionAt: undefined,
            progress: 0,
          };
        }

        if (slot.status === 'recording' && slot.loopStartAt !== undefined) {
          const barsForRing = slot.lengthBars > 0 ? slot.lengthBars : 1;
          const nextProg = computeBarProgress(now, slot.loopStartAt, barSec, barsForRing);
          const ready = captureReadyRef.current.has(slot.id);

          if (ready && !committingRef.current.has(slot.id)) {
            if (slot.transitionAt !== undefined && now >= slot.transitionAt + 0.06) {
              toCommit.push(slot.id);
            } else if (slot.lengthBars > 0) {
              const exactFrames = computeExactLoopFrames(sampleRate, lockedBpm, slot.lengthBars);
              const captured = mpcAudio.getLiveLoopCapturedFrames(slot.loopStartAt);
              const tailFrames = Math.round(sampleRate * 0.06);
              if (captured >= exactFrames + tailFrames) {
                toCommit.push(slot.id);
              }
            }
          }

          if (Math.abs(nextProg - slot.progress) > 0.004) {
            changed = true;
            return { ...slot, progress: nextProg };
          }
          return slot;
        }

        if (slot.status === 'queued-start' && slot.transitionAt !== undefined && now >= slot.transitionAt) {
          changed = true;
          return {
            ...slot,
            status: 'playing' as const,
            transitionAt: undefined,
            progress: 0,
          };
        }

        if (slot.status === 'queued-stop' && slot.transitionAt !== undefined && now >= slot.transitionAt) {
          changed = true;
          return {
            ...slot,
            status: 'stopped' as const,
            transitionAt: undefined,
            progress: 0,
          };
        }

        if (slot.status === 'playing' && slot.loopStartAt !== undefined) {
          const barsForRing = Math.max(1, slot.recordedBars || 1);
          const nextProg = computeBarProgress(now, slot.loopStartAt, barSec, barsForRing);
          if (Math.abs(nextProg - slot.progress) > 0.004) {
            changed = true;
            return { ...slot, progress: nextProg };
          }
        }

        return slot;
      });

      if (changed) {
        publishCircles(nextList);
      }
      for (const cid of toCommit) {
        void commitCircleCapture(cid);
      }
    }, 50);

    return () => window.clearInterval(id);
  }, [bpmRef, commitCircleCapture, hasActiveCircles, publishCircles]);

  // Cleanup deadline timers on unmount
  useEffect(() => {
    return () => {
      clearDeadline();
    };
  }, [clearDeadline]);

  const activeCaptureCircle = useMemo(
    () => circles.find((c) => c.status === 'armed' || c.status === 'recording') ?? null,
    [circles],
  );

  return {
    circles,
    selectedCircleId,
    setSelectedCircleId,
    captureSource,
    setCaptureSource,
    loopBars,
    setLoopBars,
    tapMode,
    setTapMode,
    waitForInput,
    setWaitForInput,
    metronomeOn,
    setMetronomeOn,
    looperBeat,
    looperClockActive: hasActiveCircles,
    activeCaptureCircle,
    tapCircle,
    updateCircle,
    armOverdubCircle,
    undoCircleOverdub,
    clearCircle,
    playAllCircles,
    stopAllCircles,
    clearAllCircles,
  };
}
