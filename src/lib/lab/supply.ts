import { partById, partSupplyPins, preferredSupply } from './catalog';
import { padTerminal, headerFor, headerByFpgaFor } from './pads';
import type { LabLayout, LabWire, ResolvedWire } from './runtime';
import { freeSpot } from './layout-ops';

export function partPower(
  parts: LabLayout['parts'],
  wires: ResolvedWire[],
  board?: LabLayout['board'],
) {
  const headerByFpga = headerByFpgaFor(board);
  const fed = new Map<string, Set<string>>();
  const volts = new Map<string, number>();
  const supplies = new Map(
    parts.flatMap((part) => {
      const def = partById.get(part.def);
      return def ? ([[part.uid, partSupplyPins(def, part.opts)]] as const) : [];
    }),
  );
  const fiveVoltParts = new Set(
    parts.filter((part) => preferredSupply(part.def) === '5V').map((part) => part.uid),
  );
  const states = new Map<string, 'ok' | 'direction'>();
  for (const wire of wires) {
    const supply = supplies.get(wire.part)?.find((pin) => pin[0] === wire.pin);
    if (!supply) continue;
    const rail = headerByFpga.get(wire.fpga)?.rail;
    const right =
      supply[2] === 'gnd'
        ? rail === 'GND'
        : rail === '5V' || (rail === '3V3' && !fiveVoltParts.has(wire.part));
    states.set(wire.id, right ? 'ok' : 'direction');
    if (right) {
      fed.set(wire.part, (fed.get(wire.part) ?? new Set()).add(wire.pin));
      if (rail === '3V3' || rail === '5V') volts.set(wire.part, rail === '5V' ? 5 : 3.3);
    }
  }
  const unpowered = new Set<string>();
  for (const [uid, pins] of supplies)
    if ((fed.get(uid)?.size ?? 0) < pins.length) unpowered.add(uid);
  for (const uid of unpowered) volts.delete(uid);
  return { supplies, states, unpowered, volts };
}

/**
 * Every part has a plus and a minus, and works only when both are wired: there is no power
 * the bench gives by itself. A bench made for the pupil (an example's, or one saved before the
 * supply was wired by hand) comes with the supply already wired, so that it works at once:
 * VCC to its supply rail and GND to a ground contact of the board. A part plugged into a
 * breadboard takes its supply from the rails and is left alone.
 */
export function withSupply(layout: LabLayout): LabLayout {
  const pads = headerFor(layout.board);
  const minus = pads.find((pad) => pad.rail === 'GND');
  if (!minus) return layout;
  const added: LabWire[] = [];
  const wired = (terminal: string) =>
    layout.wires.some((wire) => wire.from === terminal || wire.to === terminal);
  for (const part of layout.parts) {
    const def = partById.get(part.def);
    if (part.mount || !def) continue;
    const plus = pads.find((pad) => pad.rail === preferredSupply(part.def));
    if (!plus) continue;
    for (const [pin, , polarity] of partSupplyPins(def, part.opts)) {
      const pad = polarity === 'vcc' ? plus : minus;
      if (!wired(`${part.uid}:${pin}`))
        added.push({
          id: `${part.uid}-${pin}`,
          from: `${part.uid}:${pin}`,
          to: padTerminal(pad.fpga, layout.board),
        });
    }
  }
  return added.length ? { ...layout, wires: [...layout.wires, ...added] } : layout;
}

/** Sets out parts that have no place yet (a bench saved on the old flat table), one after another. */
export function addMissing(layout: LabLayout): LabLayout {
  const placed: LabLayout = {
    ...layout,
    parts: layout.parts.filter((part) => partById.get(part.def)?.kind === 'breadboard'),
  };
  for (const part of layout.parts) {
    if (partById.get(part.def)?.kind === 'breadboard') continue;
    const { mount: _mount, ...loose } = part;
    placed.parts.push({ ...loose, ...freeSpot(placed, part.def) });
  }
  return placed;
}
