import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PrimerBoardId } from '../../../../../../../shared/boards';
import type { BoardPart } from './board-parts';
import { box, cylinder, flat, mat, metal } from './materials';
import { leadFrame, usbSocket } from './package-art';
import { liteModuleTop } from './primer-layout';
import { hdmi } from './tang-package';
import { paintSilkscreen, type SilkLabel } from './textures';

const black = mat('#191d23'),
  chip = mat('#282a32'),
  steel = mat('#c5c9cc', 0.35, 0.7),
  white = mat('#ebe8dd'),
  gold = mat('#d6ab59', 0.38, 0.54),
  pads = mat('#b9b5aa');
export const mark = (text: string, x: number, z: number, size = 1): SilkLabel => ({
  text,
  x,
  z,
  size,
});

/** The double rows leave no room for a separate pin legend at every pad.
 * Print the connector IDs and let the zoomable overlay expose ball names. */
export function primerInk(board: PrimerBoardId): SilkLabel[] {
  switch (board) {
    case 'tangprimer20k':
      return [
        ...Array.from({ length: 4 }, (_, i) => mark('PMOD' + (3 - i), -28.5 + 19 * i, -19.95, 1.1)),
        ...Array.from({ length: 5 }, (_, i) => mark('S' + (i + 1), -41, -14 + i * 8, 1.25)),
        ...Array.from({ length: 6 }, (_, i) => mark('D' + i, 37.8, 14 - 2.5 * i, 1.15)),
        mark('ETH', -32, 18),
        mark('USB', -4, 26.8),
        mark('HDMI', 15, 23),
        mark('JTAG', 33, 26.5),
        mark('TANG PRIMER 20K  •  DOCK', 1, 17.1, 1.6),
      ];
    case 'tangprimer20klite':
      return [
        mark('S1', 14.9, -23),
        mark('S2', 28, -23),
        mark('J8', 39, 1.1, 1.25),
        mark('TANG PRIMER 20K  •  LITE', -5, 18, 1.4),
        mark('SIPEED', 33, -23, 1.45),
      ];
    case 'tangprimer25k':
      return [
        mark('S1', 24, -11.8),
        mark('S2', 24, -7.1),
        mark('MODE', -24.4, -10.8, 0.85),
        mark('PWR', -16.4, -11, 0.9),
        mark('READY', -16.4, -9, 0.9),
        mark('DONE', -16.4, -7, 0.9),
        mark('JTAG', 28.5, 7.4),
        mark('PRIMER 25K', 0, 10.5, 1.4),
        mark('SDRAM', -6, -13.55, 0.8),
      ];
  }
}

/** Local text on raised parts needs its own ink plane above the carrier. */
export function print(
  group: THREE.Group,
  width: number,
  depth: number,
  y: number,
  labels: SilkLabel[],
  color = '#eeece4',
) {
  const material = new THREE.MeshBasicMaterial({
    map: paintSilkscreen(
      width,
      depth,
      labels.map((label) => ({ ...label, x: label.x + width / 2, z: label.z + depth / 2 })),
    ),
    color,
    transparent: true,
    depthWrite: false,
  });
  material.userData.own = true;
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), material);
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = y + 0.03;
  group.add(flat(plane));
}

// Batch each contact strip or capacitor bank, including its solder pads.
export function strip(
  group: THREE.Group,
  n: number,
  pitch: number,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  material: THREE.Material,
) {
  const pieces = Array.from({ length: n }, (_, i) =>
    new THREE.BoxGeometry(w, h, d).translate(x + pitch * (i - (n - 1) / 2), y + h / 2, z),
  );
  group.add(flat(new THREE.Mesh(mergeGeometries(pieces), material)));
  pieces.forEach((piece) => piece.dispose());
}
export function passives(group: THREE.Group, x: number, y: number, z: number, n: number) {
  strip(group, n, 1.2, x, y, z, 0.75, 0.3, 1.6, pads);
  strip(group, n, 1.2, x, y + 0.23, z, 0.76, 0.25, 1, mat('#bd9f77'));
}
export function capacitor(group: THREE.Group, x: number, z: number) {
  group.add(
    box(5, 0.7, 5, black, x, 0, z),
    cylinder(2.45, 4.6, steel, x, 0.7, z),
    flat(cylinder(2.15, 0.08, mat('#dddcd1'), x, 5.3, z)),
    flat(box(2.8, 0.05, 0.6, black, x, 5.39, z - 1.25)),
  );
}
export function at(group: THREE.Group, name: string, x: number, z: number, y = 0) {
  const sub = new THREE.Group();
  sub.name = name;
  sub.position.set(x, y, z);
  group.add(sub);
  return sub;
}

/** Both 20K carriers accept the same removable SODIMM with DDR3 and JTAG. */
function primer20(group: THREE.Group, lite: boolean) {
  const core = at(group, 'sodimm', 0, 0);
  core.add(
    box(70, 4.5, 5.2, chip, 0, 0, -16),
    box(68, 0.2, 30.4, gold, 0, 2.6, 0.2),
    box(68, 1, 30.4, mat('#1c2526'), 0, 2.8, 0.2),
  );
  strip(core, 100, 0.64, 0, 3.81, -12.65, 0.35, 0.08, 1.5, gold);
  for (const side of [-1, 1]) {
    core.add(
      box(1.15, 2.6, 24, steel, 34.6 * side, 0, -1.7),
      box(2, 1.6, 5, steel, 34 * side, 2.6, 6),
      box(2.8, 0.4, 2.4, metal(), 33.25 * side, 4.2, 6),
    );
    passives(core, -4, 3.8, 2 + 10 * side, 12);
    passives(core, -22, 3.8, 2 + 9 * side, 7);
  }
  print(core, 68, 30.4, 3.8, [
    mark('SIPEED', 11, -2, 2.1),
    mark('TANG', 11, 0.6, 2.2),
    mark('PRIMER', 11, 3, 2.2),
    mark('20K', 11, 6.2, 3.3),
    mark('JTAG', 17.8, 13, 1.1),
    mark('DDR3', -22, 13.2, 0.95),
  ]);
  for (const x of [21.6, 28.1]) {
    core.add(box(4.4, 1.4, 4.4, chip, x, 3.8, -5), box(4.5, 2.3, 4.5, mat('#44474c'), x, 3.8, 2.7));
    passives(core, x, 3.8, 7.4, 4);
    passives(core, x, 3.8, -9.4, 4);
  }
  if (lite) {
    for (const x of [21, 32])
      group.add(
        box(7, 2.5, 4, steel, x, 0, 23),
        box(5.2, 0.15, 2.2, black, x, 2.5, 23),
        box(2.2, 1.8, 2, chip, x - 1.2, 2.65, 23),
      );
    const module = at(group, 'pmod-led-j8', 38.7, 11.15);
    module.add(
      box(5.08, liteModuleTop - 1, 15.24, black),
      box(8, 1, 16, mat('#244a75'), 0, liteModuleTop - 1, 0),
    );
    print(module, 8, 16, liteModuleTop, [
      mark('PMOD', 0, -6, 1.3),
      mark('0', 2.5, -3.15),
      mark('1', 2.5, 2.85),
      mark('J8', 0, 5.9, 1.15),
    ]);
    passives(module, 0, liteModuleTop, 0, 2);
    return;
  }

  // The four flex connectors and the slide bank sit outside the replaceable core.
  for (const [x, w] of [
    [-26, 22],
    [-1, 15],
    [16, 6],
    [32, 9],
  ] as const) {
    group.add(box(w, 1.6, 4, white, x, 0, -32), box(w - 0.8, 0.4, 1.7, chip, x, 1.6, -33));
    strip(group, Math.floor((w - 1) / 0.5), 0.5, x, 0, -29.6, 0.25, 0.2, 1, gold);
  }
  group.add(box(6, 2.6, 10.8, mat('#ae3928'), 41, 0, -6.3));
  for (let i = 0; i < 5; i++)
    group.add(
      flat(box(4, 0.2, 1.2, black, 41, 2.6, -10.3 + i * 2)),
      flat(box(1.6, 0.75, 1.2, white, 40.2, 2.8, -10.3 + i * 2)),
    );
  group.add(box(7.4, 6.8, 9, black, -34, 0, 30.8), box(9.4, 4.2, 6, black, 40, 0, -17));
  const power = cylinder(2.65, 0.7, mat('#0f1118'), -34, 3.1, 35.45);
  power.rotation.x = Math.PI / 2;
  const audio = cylinder(2.1, 1.7, steel, 45, 1.55, -17);
  audio.rotation.z = Math.PI / 2;
  group.add(power, audio);
  capacitor(group, 3.5, 30);
  capacitor(group, 26, 30);
  for (const x of [-10, 2, 32]) {
    group.add(box(5, 1.1, 5, chip, x, 0, 22.5));
    leadFrame(group, x, 0, 22.5, 5, 5);
  }
  passives(group, 14.6, 0, 20.5, 9);
  passives(group, 23, 0, 20.5, 4);
}

function primer25(group: THREE.Group) {
  const core = at(group, 'core-25k', 0, -3.6);
  core.add(
    box(21, 2.6, 15, black),
    box(23, 0.2, 18, gold, 0, 2.6),
    box(23, 1, 18, mat('#20242c'), 0, 2.8),
  );
  for (const side of [-1, 1]) {
    strip(core, 18, 1.01, 0, 3.8, side * 8.35, 0.65, 0.07, 0.65, gold);
    strip(core, 18, 1.01, 0, 3.87, side * 8.35, 0.38, 0.05, 0.38, black);
    for (const end of [-1, 1])
      core.add(flat(cylinder(0.72, 0.12, gold, 10.25 * side, 3.8, 7.56 * end)));
    passives(core, 6.2, 3.8, side * 5.4, 4);
  }
  print(core, 23, 18, 3.8, [mark('SIPEED', -3, -6.4, 1.3), mark('TANG 25K', -3, 6.4, 1.3)]);
  group.add(
    box(4.4, 1.4, 3.4, steel, -29, 0, -10.8),
    cylinder(1.15, 0.8, chip, -29, 1.4, -10.8),
    box(2.2, 0.85, 1.5, mat('#d16637'), -20, 0, -11),
    box(2.2, 0.85, 1.5, mat('#444455'), -20, 0, -7),
    box(4.5, 1, 3, steel, 17, 0, -7.5),
  );
  strip(group, 6, 1.45, 17, 0, -11.4, 1, 0.17, 1.7, gold);
  capacitor(group, -11.5, 10.6);
  capacitor(group, 11.5, 10.6);
  passives(group, 17, 0, 5.5, 5);
  passives(group, -16, 0, 0, 4);
}

export function primerHardware(board: PrimerBoardId, parts: BoardPart[], top: number) {
  const group = new THREE.Group(),
    small = board === 'tangprimer25k';
  group.position.y = top;
  if (small) primer25(group);
  else primer20(group, board === 'tangprimer20klite');
  for (const part of parts) {
    const { id, x, z, w, d, h } = part;
    if (id.startsWith('led') || /^s\d+$/.test(id)) continue;
    const body = at(group, id, x, z);
    switch (id) {
      case 'usb':
      case 'usb-otg':
        body.rotation.y = small ? 0 : -Math.PI / 2;
        usbSocket(body, 0, 0, 0, 'C');
        break;
      case 'hdmi':
        body.rotation.y = -Math.PI / 2;
        hdmi(body, { ...part, w: d, d: w });
        break;
      case 'usb-a':
        body.add(
          box(w, h, d, steel),
          box(0.4, h - 1, d - 1, black, -w / 2, 0.5, 0),
          box(0.45, 1, d - 3, white, -w / 2 - 0.1, 1.25, 0),
        );
        for (const side of [-1, 1]) body.add(flat(box(2.4, 0.1, 2, black, -2, h, side * 3)));
        break;
      case 'ethernet':
        body.add(
          box(w, h, d, steel),
          box(w - 2, 9, 0.6, black, 0, 1.2, d / 2),
          box(6, 2, 0.6, black, 0, 10.2, d / 2),
        );
        strip(body, 8, 1, 0, 2, d / 2 + 0.3, 0.55, 0.65, 0.3, gold);
        print(body, w, d, h, [mark('HanRun', 0, 0, 2.35)], '#41444a');
        break;
      case 'fpga': {
        const size = small ? 6.5 : w;
        if (small) body.rotation.y = Math.PI / 4;
        body.add(
          box(size, h - 3.8, size, chip, 0, 3.8, 0),
          flat(cylinder(0.24, 0.04, pads, 0.65 - size / 2, h, 0.65 - size / 2)),
        );
        print(
          body,
          size,
          size,
          h,
          [
            mark('GOWIN', 0, -size * 0.11, size * 0.195),
            mark(small ? 'GW5A-LV25' : 'GW2A-LV18', 0, size * 0.12, size * 0.129),
          ],
          '#bec0c2',
        );
        break;
      }
      case 'jtag':
        body.add(box(w, h - 3.8, d, white, 0, 3.8, 0), box(w - 1, 0.1, d - 1, black, 0, h, 0));
        strip(body, 8, 1, 0, h + 0.1, 0, 0.48, 0.15, 1.5, gold);
        break;
      case 'debug':
      case 'flash':
      case 'ddr': {
        const base = id === 'debug' ? 0 : 3.8;
        body.add(box(w, h - base, d, chip, 0, base, 0));
        if (id !== 'ddr')
          leadFrame(body, 0, base, 0, w, d, id === 'debug' ? 8 : 4, id === 'debug' ? 4 : 2);
        print(
          body,
          w,
          d,
          h,
          [mark(id === 'flash' ? 'SPI' : part.title, 0, 0, w * 0.19)],
          '#b7b9bf',
        );
        break;
      }
    }
  }
  return group;
}
