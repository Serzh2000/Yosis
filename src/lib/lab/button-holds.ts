import { BOARD_BUTTONS, type LabRuntime } from './runtime';

interface ButtonState {
  part: string;
  pin: number;
  pressed: boolean;
  latched: boolean;
}

/** A momentary button stays down while either the pointer or the context menu holds it. */
export class ButtonHolds {
  private readonly buttons = new Map<string, ButtonState>();

  constructor(private readonly runtime: LabRuntime | null) {}

  private device(part: string) {
    const device = this.runtime?.devices.get(part);
    return device?.params.momentary && (part === BOARD_BUTTONS || device.def.id === 'button')
      ? device
      : undefined;
  }

  canHold(part: string) {
    return this.device(part) !== undefined;
  }

  isLatched(part: string, pin: number) {
    return this.buttons.get(`${pin}:${part}`)?.latched ?? false;
  }

  press(part: string, pin: number, pressed: boolean) {
    return this.set(part, pin, 'pressed', pressed);
  }

  toggleLatch(part: string, pin: number) {
    return this.set(part, pin, 'latched', !this.isLatched(part, pin));
  }

  releaseAll() {
    if (!this.buttons.size) return false;
    for (const { part, pin } of this.buttons.values())
      this.device(part)?.act('set', { pin, on: false });
    this.buttons.clear();
    return true;
  }

  private set(part: string, pin: number, source: 'pressed' | 'latched', on: boolean) {
    const device = this.device(part);
    if (!device?.pins[pin]) return false;
    const key = `${pin}:${part}`;
    const before = this.buttons.get(key) ?? { part, pin, pressed: false, latched: false };
    const next = { ...before, [source]: on };
    const down = next.pressed || next.latched;
    if (down) this.buttons.set(key, next);
    else this.buttons.delete(key);
    if (down === (before.pressed || before.latched)) return false;
    device.act('set', { pin, on: down });
    return true;
  }
}
