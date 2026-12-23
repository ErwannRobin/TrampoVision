import { useEffect, useState } from 'react';

/**
 * Whether the ultra mode can be offered here. `phone`: no, a phone or a tablet has neither the memory nor the patience of its battery for
 * it. `slow`: yes, but without a graphics card it runs on the processor alone, which takes hours for a routine. `ready`: yes.
 */
export type UltraSupport = 'ready' | 'slow' | 'phone';

export interface DeviceFacts {
  /** The main pointer is a finger. */
  coarsePointer: boolean;
  /** Shortest side of the screen (not of the window), CSS pixels. */
  screenSide: number;
  userAgent: string;
  touchPoints: number;
  /** WebGPU is there, and gave a graphics card when asked. */
  webgpu: boolean;
}

const SMALL_SCREEN = 600;
const MOBILE = /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i;

export function ultraSupport(d: DeviceFacts): UltraSupport {
  // An iPad says it is a Mac, but no Mac has a touch screen.
  const tablet = /Macintosh/.test(d.userAgent) && d.touchPoints > 1;
  if (d.coarsePointer || d.screenSide < SMALL_SCREEN || MOBILE.test(d.userAgent) || tablet) return 'phone';
  return d.webgpu ? 'ready' : 'slow';
}

/** The switch of the ultra mode, as the first screen and the settings show it. */
export interface UltraSwitch {
  /** Turned on, and possible here. */
  on: boolean;
  onChange: (on: boolean) => void;
  support: UltraSupport;
}

type WithGpu = Navigator & { gpu?: { requestAdapter(): Promise<unknown> } };

function factsOf(webgpu: boolean): DeviceFacts {
  return {
    coarsePointer: window.matchMedia('(pointer: coarse)').matches,
    screenSide: Math.min(window.screen.width, window.screen.height),
    userAgent: navigator.userAgent,
    touchPoints: navigator.maxTouchPoints,
    webgpu,
  };
}

/** `ultraSupport` of this device. WebGPU is taken at its word until it has been asked for a graphics card. */
export function useUltraSupport(): UltraSupport {
  const [webgpu, setWebgpu] = useState(() => 'gpu' in navigator);
  useEffect(() => {
    let live = true;
    const { gpu } = navigator as WithGpu;
    gpu?.requestAdapter().then(
      (adapter) => live && setWebgpu(!!adapter),
      () => live && setWebgpu(false),
    );
    return () => {
      live = false;
    };
  }, []);
  return ultraSupport(factsOf(webgpu));
}
