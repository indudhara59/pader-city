import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Input, type CaptureMode } from './Input';

/** Minimal stand-ins for the browser globals Input uses (tests run in Node). */
class FakeDocument extends EventTarget {
  pointerLockElement: unknown = null;
  exitPointerLock = vi.fn(() => {
    this.pointerLockElement = null;
    this.dispatchEvent(new Event('pointerlockchange'));
  });
}

class FakeCanvas extends EventTarget {
  readonly classes = new Set<string>();
  readonly classList = {
    toggle: (name: string, on: boolean) => {
      if (on) this.classes.add(name);
      else this.classes.delete(name);
    },
  };
  requestPointerLock = vi.fn((): unknown => undefined);
}

const event = (type: string, fields: object): Event => Object.assign(new Event(type), fields);

let doc: FakeDocument;
let canvas: FakeCanvas;
let input: Input;
let changes: [boolean, CaptureMode][];

beforeEach(() => {
  doc = new FakeDocument();
  canvas = new FakeCanvas();
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', new EventTarget());
  input = new Input(canvas as unknown as HTMLElement);
  changes = [];
  input.onCaptureChanged((active, mode) => changes.push([active, mode]));
});

afterEach(() => {
  input.dispose();
  vi.unstubAllGlobals();
});

const grantLock = () => {
  doc.pointerLockElement = canvas;
  doc.dispatchEvent(new Event('pointerlockchange'));
};

describe('Input capture', () => {
  it('uses pointer lock when the browser grants it', () => {
    input.capture();
    expect(canvas.requestPointerLock).toHaveBeenCalledOnce();
    expect(input.captured).toBe(false);
    grantLock();
    expect(input.captureMode).toBe('locked');
    expect(changes).toEqual([[true, 'locked']]);
  });

  it('falls back to drag-to-look when pointer lock is refused', () => {
    input.capture();
    doc.dispatchEvent(new Event('pointerlockerror'));
    expect(input.captureMode).toBe('drag');
    expect(canvas.classes.has('drag-look')).toBe(true);
    expect(changes).toEqual([[true, 'drag']]);
  });

  it('falls back when the lock promise rejects', async () => {
    canvas.requestPointerLock.mockReturnValue(Promise.reject(new Error('denied')));
    input.capture();
    await Promise.resolve();
    await Promise.resolve();
    expect(input.captureMode).toBe('drag');
  });

  it('falls back when pointer lock is not supported at all', () => {
    (canvas as { requestPointerLock?: unknown }).requestPointerLock = undefined;
    input.capture();
    expect(input.captureMode).toBe('drag');
  });

  it('ignores pointer lock errors nobody asked for', () => {
    doc.dispatchEvent(new Event('pointerlockerror'));
    expect(input.captured).toBe(false);
  });

  it('turns the camera only while a button is held in drag mode', () => {
    input.capture();
    doc.dispatchEvent(new Event('pointerlockerror'));
    doc.dispatchEvent(event('mousemove', { movementX: 5, movementY: 2, buttons: 0 }));
    expect(input.consumeMouseDelta()).toEqual({ x: 0, y: 0 });
    doc.dispatchEvent(event('mousemove', { movementX: 5, movementY: 2, buttons: 1 }));
    expect(input.consumeMouseDelta()).toEqual({ x: 5, y: 2 });
  });

  it('leaves drag mode on Esc and tries pointer lock again next time', () => {
    input.capture();
    doc.dispatchEvent(new Event('pointerlockerror'));
    window.dispatchEvent(event('keydown', { code: 'Escape', repeat: false }));
    expect(input.captured).toBe(false);
    expect(input.wasPressed('Escape')).toBe(false);
    expect(changes).toEqual([
      [true, 'drag'],
      [false, 'none'],
    ]);
    input.capture();
    expect(canvas.requestPointerLock).toHaveBeenCalledTimes(2);
    grantLock();
    expect(input.captureMode).toBe('locked');
  });

  it('reports leaving pointer lock', () => {
    input.capture();
    grantLock();
    input.release();
    expect(doc.exitPointerLock).toHaveBeenCalledOnce();
    expect(changes.at(-1)).toEqual([false, 'none']);
  });
});
