import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPACT_MOBILE_BREAKPOINT_PX,
  DESKTOP_WORKSTATION_BREAKPOINT_PX,
  IOS_MIN_TOUCH_TARGET_PX,
  MOBILE_DECK_ITEMS,
  PointerNoteTracker,
  getScreenShortLabel,
  isIosDevice,
  isStandalonePwaMode,
  resolveKeybedOctaveSpan,
  resolveMobileDeckForScreenNavigation,
} from './mobileLayout';

describe('mobileLayout', () => {
  it('detects iPhone, iPad, iPod, and iPadOS desktop Safari user agents', () => {
    assert.equal(
      isIosDevice(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
        5,
      ),
      true,
    );
    assert.equal(
      isIosDevice(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
        5,
      ),
      true,
    );
    assert.equal(
      isIosDevice(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        0,
      ),
      false,
    );
    assert.equal(
      isIosDevice(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
        5,
      ),
      false,
    );
  });

  it('detects standalone Home Screen web app mode', () => {
    assert.equal(isStandalonePwaMode(true, false), true);
    assert.equal(isStandalonePwaMode(false, true), true);
    assert.equal(isStandalonePwaMode(false, false), false);
  });

  it('resolves 1-octave compact keybed on iPhone widths and 2-octave on wider screens', () => {
    assert.equal(resolveKeybedOctaveSpan(375, 'auto'), 1);
    assert.equal(resolveKeybedOctaveSpan(390, 'auto'), 1);
    assert.equal(resolveKeybedOctaveSpan(430, 'auto'), 1);
    assert.equal(resolveKeybedOctaveSpan(COMPACT_MOBILE_BREAKPOINT_PX, 'auto'), 2);
    assert.equal(resolveKeybedOctaveSpan(1440, 'auto'), 2);

    // Explicit overrides always win
    assert.equal(resolveKeybedOctaveSpan(390, '2oct'), 2);
    assert.equal(resolveKeybedOctaveSpan(1440, '1oct'), 1);
  });

  it('provides concise labels and valid deck tab constants', () => {
    assert.equal(MOBILE_DECK_ITEMS.length, 4);
    assert.equal(IOS_MIN_TOUCH_TARGET_PX, 44);
    assert.equal(DESKTOP_WORKSTATION_BREAKPOINT_PX, 1024);
    assert.equal(getScreenShortLabel('sequencer'), 'Seq');
    assert.equal(getScreenShortLabel('pianoRoll'), 'Piano');
    assert.equal(getScreenShortLabel('unknown'), 'Studio');
    assert.equal(resolveMobileDeckForScreenNavigation('pads'), 'screen');
  });

  it('supports multi-touch chords, glissando slides, and shared-note finger handoff', () => {
    const tracker = new PointerNoteTracker();

    // Play a 3-note C major chord simultaneously with 3 fingers
    assert.deepEqual(tracker.press(1, 'C3'), { noteOn: 'C3', noteOff: null });
    assert.deepEqual(tracker.press(2, 'E3'), { noteOn: 'E3', noteOff: null });
    assert.deepEqual(tracker.press(3, 'G3'), { noteOn: 'G3', noteOff: null });
    assert.deepEqual(tracker.activeNotes().sort(), ['C3', 'E3', 'G3']);
    assert.equal(tracker.size(), 3);

    // Slide finger 3 from G3 to A3 — C3 and E3 must stay untouched
    assert.deepEqual(tracker.move(3, 'A3'), { noteOn: 'A3', noteOff: 'G3' });
    assert.deepEqual(tracker.activeNotes().sort(), ['A3', 'C3', 'E3']);

    // A 4th finger lands on C3 (already held by finger 1) -> no duplicate noteOn
    assert.deepEqual(tracker.press(4, 'C3'), { noteOn: null, noteOff: null });
    // Releasing finger 1 must NOT turn off C3 while finger 4 still holds it
    assert.equal(tracker.release(1), null);
    assert.deepEqual(tracker.activeNotes().sort(), ['A3', 'C3', 'E3']);

    // Releasing finger 4 now releases C3
    assert.equal(tracker.release(4), 'C3');
    assert.deepEqual(tracker.activeNotes().sort(), ['A3', 'E3']);

    // Moving finger 2 off the keyboard releases E3
    assert.deepEqual(tracker.move(2, null), { noteOn: null, noteOff: 'E3' });
    assert.deepEqual(tracker.activeNotes(), ['A3']);

    // Moving an untracked pointer does nothing
    assert.deepEqual(tracker.move(99, 'D3'), { noteOn: null, noteOff: null });

    // releaseAll clears remaining notes safely
    assert.deepEqual(tracker.releaseAll(), ['A3']);
    assert.equal(tracker.size(), 0);
    assert.deepEqual(tracker.releaseAll(), []);
  });
});
